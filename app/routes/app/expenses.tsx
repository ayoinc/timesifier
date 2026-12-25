import { env } from "cloudflare:workers";
import { and, eq, isNull } from "drizzle-orm";
import { useCallback, useEffect, useState } from "react";
import { Form, Link, useFetcher } from "react-router";
import * as z from "zod";
import { namesOf } from "~/approvals/refusals.server";
import { Button } from "~/components/Button";
import { Ledger, LedgerRow, LedgerRows, LedgerTotal } from "~/components/Ledger";
import { Select } from "~/components/Select";
import { contractsOf } from "~/contracts/read.server";
import { among, type OrganisationScope, organisationScope } from "~/db";
import { categoryKeepers, listCategories } from "~/expenses/categories.server";
import { UsualCategoriesSheet } from "~/expenses/ExpenseCategories";
import {
	type CategoryChoice,
	ExpenseFields,
	type ExpenseValues,
	type ProjectChoice,
} from "~/expenses/ExpenseFields";
import {
	amountText,
	askToAddCategories,
	EXPENSE_NOTES_MAX_LENGTH,
	quantityText,
	RECEIPT_MAX_BYTES,
} from "~/expenses/expenses";
import {
	changeExpense,
	deleteExpense,
	type ExpenseInput,
	expensesOf,
	recordExpense,
	termsOf,
} from "~/expenses/expenses.server";
import { receiptPath } from "~/expenses/paths";
import { flagSentence, type MileageSpan, mileageSpans } from "~/expenses/rules";
import { acceptForPayroll, otherAcceptors, weekRulesOf } from "~/expenses/rules.server";
import { overDaysRefusal } from "~/leave/rules";
import { daysOver } from "~/leave/rules.server";
import { parseRequest } from "~/lib/validate";
import { type LockReason, lockDateNotice } from "~/locks/locks";
import { lockNoticeOf } from "~/locks/locks.server";
import { formatMoney, totalsByCurrency } from "~/money/money";
import {
	isAdministrator,
	mayAcceptForPayroll,
	maySeeExpensesOf,
	maySeePayOf,
} from "~/organisations/access";
import { accessOf } from "~/organisations/access.server";
import { membershipContext, notFound } from "~/organisations/membership.server";
import { declined, done } from "~/organisations/outcome.server";
import type { Outcome } from "~/organisations/problems";
import type { PeriodDays } from "~/periods/periods";
import { type NotMoved, submitPeriod, withdrawPeriod } from "~/periods/submission.server";
import { activeProjects } from "~/projects/projects.server";
import { recentProjectIds } from "~/projects/recent.server";
import { peopleToChoose } from "~/reports/reports.server";
import { destination, destinationPath } from "~/shell/destinations";
import { TEXT_LINK } from "~/shell/links";
import { EmptySheet, PageHeading, PageLead, Section } from "~/shell/PageHeading";
import { TagIds } from "~/tags/tags";
import { tagOptions } from "~/tags/tags.server";
import { viewedPeriod } from "~/teams/viewed-period.server";
import { dayLabel, periodLabel, WEEK_PARAM } from "~/teams/words";
import { Day, dayOf } from "~/time/calendar";
import * as clock from "~/time/clock";
import { formatDay } from "~/time/format";
import { zoneOfMember } from "~/time/zones.server";
import { PeriodHeader } from "~/timesheet/Submission";
import { periodState } from "~/timesheet/sheets";
import { type PeriodSubmission, periodOf } from "~/timesheet/timesheet.server";

import type { Route } from "./+types/expenses";
import { FormSheet } from "./FormSheet";
import { useOrganisation } from "./useOrganisation";

// Expenses (TS-070, B9), under Track: a person's costs on a project, a week at
// a time, each with its category, amount or quantity, note, whether it is
// billable and whether they ask to be paid back, and a receipt. A week's
// expenses are submitted, withdrawn, approved and returned with its time:
// the week's one submission is at the foot of this page as of the Timesheet,
// and a submitted or approved week, the lock date and an invoice lock them.
// Whoever may see somebody's time sees their expenses here too, by choosing
// them; only the person adds and changes their own (app/organisations/access.ts).

const { label } = destination("expenses");

/** The query that names whose expenses are shown. */
const PERSON_PARAM = "person";

/** The locale amounts are written in, as the rest of the pages write dates. */
const LOCALE = "en-GB";

export function meta() {
	return [{ title: `${label} · Timesifier` }];
}

const LOCK_WORDS: Record<LockReason, string> = {
	"locked-through": "Locked by the organisation's lock date",
	submitted: "Locked while the week is submitted",
	approved: "Locked: the week is approved",
	invoiced: "Locked: it is on an invoice",
};

export async function loader({ request, context }: Route.LoaderArgs) {
	const membership = context.get(membershipContext);
	const { organisation, user } = membership;
	const url = new URL(request.url);
	const scope = organisationScope(env.DB, organisation.id);
	const access = await accessOf(membership);
	const [viewed, choices, terms, tags, lockDate] = await Promise.all([
		viewedPeriod(membership, url),
		peopleToChoose(scope, access),
		termsOf(organisation.id),
		tagOptions(scope),
		lockNoticeOf(organisation.id),
	]);
	const personId = url.searchParams.get(PERSON_PARAM) || user.id;
	const person = choices.find(({ id }) => id === personId);
	if (!person || !maySeeExpensesOf(access, personId)) throw notFound();
	const own = personId === user.id;
	const { period } = viewed;

	const [expenses, rules, others, week] = await Promise.all([
		expensesOf(scope, personId, period.startsOn, period.endsOn),
		weekRulesOf(scope, personId, period.startsOn, period.endsOn),
		otherAcceptors(scope, user.id),
		periodOf(scope, personId, period.startsOn),
	]);
	const [acceptors, zone] = await Promise.all([
		namesOf(expenses.flatMap((e) => (e.acceptedBy ? [e.acceptedBy] : []))),
		zoneOfMember(membership),
	]);
	// The rules of the contract (TS-098e): a limit's amount only to those who see the person's pay.
	const whose = own ? "your" : `${person.name}'s`;
	const seesAmount = maySeePayOf(access, personId);
	const accepts = mayAcceptForPayroll(access, personId, others) && week?.status === "approved";
	const money = (minor: number, currency: string) => formatMoney(minor, currency, LOCALE);
	const sum = (rows: typeof expenses) =>
		totalsByCurrency(rows.map(({ amountMinor, currency }) => ({ amountMinor, currency })))
			.map(({ amountMinor, currency }) => money(amountMinor, currency))
			.join(" + ");

	// What the person needs to record and change their own: the active projects,
	// with the ones they recently tracked time to first, the categories, and where
	// their week stands.
	let form: {
		projects: ProjectChoice[];
		recent: string[];
		categories: CategoryChoice[];
		submission: PeriodSubmission;
		/** With no active category: whether the usual ones may be added, or who to ask (TS-119). */
		noCategories: { usual: boolean; ask: string | null } | null;
		/** Whether the person keeps the categories, and so has the sheet that adds the usual ones. */
		keepsCategories: boolean;
		/** Where their contract prices their mileage itself (TS-098e). */
		mileage: MileageSpan[];
	} | null = null;
	if (own) {
		const [projects, recent, categories, submission, contracts] = await Promise.all([
			activeProjects(scope),
			recentProjectIds(scope, user.id),
			listCategories(scope),
			submissionOf(scope, user.id, period, viewed),
			contractsOf(scope, [user.id]),
		]);
		const clientIds = [
			...new Set(projects.flatMap((p) => (p.clientId === null ? [] : [p.clientId]))),
		];
		const clients =
			clientIds.length === 0 ? [] : await scope.clients.select((c) => among(c.id, clientIds));
		const clientOf = new Map(clients.map((c) => [c.id, c]));
		const active = categories.filter((c) => !c.archived);
		const administers = isAdministrator(membership.role);
		form = {
			projects: projects.map((p) => {
				const client = p.clientId === null ? undefined : clientOf.get(p.clientId);
				return {
					id: p.id,
					name: p.name,
					clientName: client?.name ?? null,
					currency: p.currency ?? client?.currency ?? terms.currency,
					billable: p.billingType !== "non_billable",
				};
			}),
			recent,
			categories: active.map(({ id, name, unitName, prices }) => ({ id, name, unitName, prices })),
			submission,
			keepsCategories: administers,
			mileage: mileageSpans(contracts.get(user.id) ?? []),
			noCategories:
				active.length > 0
					? null
					: {
							// Offered only to an organisation with no category at all, archived or not.
							usual: administers && categories.length === 0,
							ask: administers ? null : askToAddCategories(await categoryKeepers(scope)),
						},
		};
	}

	return {
		week: {
			label: periodLabel(period),
			previous: viewed.previous,
			next: viewed.next,
			startsOn: period.startsOn,
		},
		// The day a new expense is dated at first: today in the current week, else the week's first day.
		firstDay:
			period.startsOn <= viewed.today && viewed.today <= period.endsOn
				? viewed.today
				: period.startsOn,
		person: { id: person.id, name: person.name, own },
		choices: choices.length > 1 ? choices : [],
		currency: terms.currency,
		tags,
		// The lock date with the owner's or admin's reason, for a week that holds days on or before it.
		lockNotice:
			lockDate && period.startsOn <= lockDate.lockedThrough
				? lockDateNotice(lockDate, formatDay)
				: null,
		expenses: expenses.map((e) => ({
			id: e.id,
			title: `${e.category} · ${e.project}`,
			day: dayLabel(e.spentOn),
			amount: money(e.amountMinor, e.currency),
			quantity:
				e.quantityMilli === null || e.unitPriceMinor === null
					? null
					: `${quantityText(e.quantityMilli)} × ${money(e.unitPriceMinor, e.currency)} per ${e.unitName ?? "unit"}`,
			flags: [
				e.billable ? "Billable" : "Not billable",
				...(e.reimbursable ? ["Reimburse me"] : []),
			].join(" · "),
			notes: e.notes,
			// In the order of the organisation's tags (by name), not of their ids.
			tags: tags
				.filter((tag) => e.tagIds.includes(tag.id))
				.map((tag) => tag.name)
				.join(", "),
			receipt:
				e.receiptName === null
					? null
					: { name: e.receiptName, to: receiptPath(organisation.slug, e.id) },
			lock: e.lock === null ? null : LOCK_WORDS[e.lock],
			// Over a limit of the contract, and where it stands for payroll (TS-098e).
			limits: (rules.flags.get(e.id) ?? []).map((f) => flagSentence(f, whose, seesAmount)),
			payroll: !rules.asked.has(e.id)
				? null
				: e.acceptedAt === null
					? "Not yet accepted for payroll."
					: `Accepted for payroll by ${(e.acceptedBy && acceptors.get(e.acceptedBy)) || "a former member"} on ${formatDay(dayOf(e.acceptedAt, zone))}.`,
			accept: accepts && rules.asked.has(e.id) && e.acceptedAt === null,
			// What its sheet offers when its project or category has since been archived.
			project: {
				id: e.projectId,
				name: e.project,
				clientName: null,
				currency: e.currency,
				billable: e.billable,
			},
			category: { id: e.categoryId, name: e.category, unitName: e.unitName, prices: [] },
			values: {
				spentOn: e.spentOn,
				projectId: e.projectId,
				categoryId: e.categoryId,
				amount: amountText(e.amountMinor, e.currency),
				quantity: e.quantityMilli === null ? "" : quantityText(e.quantityMilli),
				notes: e.notes ?? "",
				billable: e.billable,
				reimbursable: e.reimbursable,
				receiptName: e.receiptName,
				tagIds: e.tagIds,
			} satisfies ExpenseValues,
		})),
		total: sum(expenses),
		billable: sum(expenses.filter((e) => e.billable)),
		reimbursable: sum(expenses.filter((e) => e.reimbursable)),
		form,
	};
}

/**
 * Where `userId`'s week stands, for its one submission at the foot of the
 * page; a day over its limit holds the week back here as on the Timesheet (TS-090).
 */
async function submissionOf(
	scope: OrganisationScope,
	userId: string,
	period: PeriodDays,
	{ today }: { today: Day },
): Promise<PeriodSubmission> {
	const [row, running, over] = await Promise.all([
		periodOf(scope, userId, period.startsOn),
		scope.timeEntries.select((e) => and(eq(e.userId, userId), isNull(e.endedAt)), { limit: 1 }),
		daysOver(scope, userId, period.startsOn, period.endsOn, clock.now()),
	]);
	const status = row?.status ?? null;
	return {
		period,
		state: periodState(status),
		status,
		comment: row?.status === "returned" ? row.comment : null,
		parts: row?.parts ?? null,
		runsInWeek: running.some(
			({ spentOn }) => period.startsOn <= spentOn && spentOn <= period.endsOn,
		),
		started: period.startsOn <= today,
		over,
	};
}

const Id = z.string().min(1).max(64);
/** A checkbox sends its value only while it is ticked. */
const Ticked = z
	.literal("on")
	.optional()
	.transform((value) => value === "on");
const Typed = z.string().max(32).optional().default("");

const fields = {
	spentOn: Day,
	projectId: Id,
	categoryId: Id,
	amount: Typed,
	quantity: Typed,
	notes: z.string().trim().max(EXPENSE_NOTES_MAX_LENGTH).optional(),
	billable: Ticked,
	reimbursable: Ticked,
	// A file field left empty arrives as an empty string: no receipt.
	receipt: z
		.union([z.instanceof(File), z.literal("")])
		.optional()
		.transform((file) => (file === "" ? undefined : file)),
	removeReceipt: Ticked,
	tagIds: TagIds,
};

const form = z.discriminatedUnion("intent", [
	z.object({ intent: z.literal("record"), ...fields }),
	z.object({ intent: z.literal("change"), expenseId: Id, ...fields }),
	z.object({ intent: z.literal("delete"), expenseId: Id }),
	z.object({ intent: z.literal("submit"), startsOn: Day }),
	z.object({ intent: z.literal("withdraw"), startsOn: Day }),
	z.object({ intent: z.literal("accept"), expenseId: Id }),
]);

/** Room for the receipt and the rest of the form. */
const MAX_BYTES = RECEIPT_MAX_BYTES + 64 * 1024;

export async function action({ request, context }: Route.ActionArgs) {
	const input = await parseRequest(request, form, { maxBytes: MAX_BYTES });
	const membership = context.get(membershipContext);
	const { organisation, user } = membership;
	const scope = organisationScope(env.DB, organisation.id);

	const expense = (fields: Extract<typeof input, { spentOn: string }>): ExpenseInput => ({
		spentOn: fields.spentOn,
		projectId: fields.projectId,
		categoryId: fields.categoryId,
		amount: fields.amount,
		quantity: fields.quantity,
		notes: fields.notes || null,
		billable: fields.billable,
		reimbursable: fields.reimbursable,
		receipt: fields.receipt ?? null,
		removeReceipt: fields.removeReceipt,
		tagIds: fields.tagIds,
	});

	switch (input.intent) {
		case "record": {
			const made = await recordExpense(scope, user.id, expense(input));
			return made.ok ? done("Expense recorded.") : declined(made.problem, made.status);
		}
		case "change": {
			const changed = await changeExpense(scope, user.id, input.expenseId, expense(input));
			return changed.ok ? done("Expense saved.") : declined(changed.problem, changed.status);
		}
		case "accept": {
			const accepted = await acceptForPayroll(
				scope,
				await accessOf(membership),
				input.expenseId,
				new Date(clock.now()),
			);
			if (!accepted.ok) return declined(accepted.problem, accepted.status);
			return done(
				accepted.already
					? "That expense was already accepted for payroll."
					: "Accepted for payroll.",
			);
		}
		case "delete": {
			const deleted = await deleteExpense(scope, user.id, input.expenseId);
			return deleted.ok ? done("Expense deleted.") : declined(deleted.problem, deleted.status);
		}
		case "submit": {
			const submitted = await submitPeriod(scope, {
				userId: user.id,
				startsOn: input.startsOn,
				zone: await zoneOfMember(membership),
				weekStartsOn: organisation.weekStartsOn,
				now: clock.now(),
			});
			if (submitted.ok) {
				return done(
					submitted.alone
						? "Week submitted and approved automatically: nobody else can approve it."
						: "Week submitted. Its time and expenses are locked until it is decided.",
				);
			}
			const problem: Record<NotMoved, string> = {
				"not-yet": "A week can be submitted once it has begun.",
				running: "Stop the timer before you submit the week.",
				"not-from-here": "This week is already submitted or approved.",
				over: overDaysRefusal(("over" in submitted && submitted.over) || []),
			};
			return declined(problem[submitted.reason], 409);
		}
		case "withdraw": {
			const withdrawn = await withdrawPeriod(scope, {
				userId: user.id,
				startsOn: input.startsOn,
				weekStartsOn: organisation.weekStartsOn,
			});
			return withdrawn.ok
				? done("Submission withdrawn. You can change the week's time and expenses again.")
				: declined("Only a submission nobody has decided yet can be withdrawn.", 409);
		}
	}
}

type Loaded = Route.ComponentProps["loaderData"];
type Shown = Loaded["expenses"][number];
type Task = "usual" | "record" | "change" | "delete";

export default function Expenses({ loaderData }: Route.ComponentProps) {
	const { week, person, choices, expenses, form } = loaderData;
	const organisation = useOrganisation();
	const [task, setTask] = useState<Task | null>(null);
	const [target, setTarget] = useState<Shown | null>(null);
	const [said, setSaid] = useState<string | null>(null);
	// Accepting an expense for payroll (TS-098e): the page holds the answer, as the button goes once it is done.
	const accepting = useFetcher<Outcome>();
	useEffect(() => {
		const answer = accepting.data;
		if (answer) setSaid(answer.ok ? answer.said : answer.problem);
	}, [accepting.data]);
	const close = useCallback(() => setTask(null), []);
	const open = (next: Task, on: Shown | null) => {
		setTarget(on);
		setTask(next);
	};
	const keep = person.own ? "" : `&${PERSON_PARAM}=${person.id}`;
	const canRecord = form !== null && form.projects.length > 0 && form.categories.length > 0;
	// Why the person cannot record an expense of their own, said wherever
	// "Record expense" is missing: with no category, how to add them or whom to
	// ask (TS-119); otherwise there is no project.
	const cannotRecord =
		form === null || canRecord
			? null
			: form.noCategories
				? (form.noCategories.ask ?? (
						<>
							There are no expense categories yet.{" "}
							{form.noCategories.usual && "Add the usual ones, or choose your own in "}
							<Link
								to={`${destinationPath(organisation.slug, "settings")}#expense-categories`}
								className={TEXT_LINK}
							>
								{form.noCategories.usual ? "Workspace settings" : "Add them in Workspace settings"}
							</Link>
							.
						</>
					))
				: "There are no active projects to record an expense on yet.";

	return (
		<>
			<PageHeading>{label}</PageHeading>
			{loaderData.lockNotice && (
				<p className="mt-2 max-w-160 text-body-large">{loaderData.lockNotice}</p>
			)}
			<PageLead>
				{person.own
					? "Costs you spend on a project, submitted with your week's time."
					: `The expenses of ${person.name}.`}
			</PageLead>
			<p role="status" className="mt-4 text-body-medium text-on-surface-variant empty:hidden">
				{said}
			</p>

			{choices.length > 0 && (
				<Form method="get" className="mt-6 flex max-w-200 flex-wrap items-end gap-4">
					<input type="hidden" name={WEEK_PARAM} value={week.startsOn} />
					<div className="min-w-60">
						<Select
							label="Whose expenses"
							name={PERSON_PARAM}
							options={choices.map(({ id, name }) => ({ id, label: name }))}
							defaultValue={person.id}
						/>
					</div>
					<Button type="submit" variant="outlined">
						Show
					</Button>
				</Form>
			)}

			{canRecord && (
				<div className="mt-6">
					<Button onPress={() => open("record", null)}>Record expense</Button>
				</div>
			)}
			{form?.noCategories?.usual && (
				<div className="mt-6">
					<Button onPress={() => open("usual", null)}>Add the usual categories</Button>
				</div>
			)}

			<p className="mt-6 flex max-w-200 items-center justify-between gap-4 text-body-large">
				<Link to={`?${WEEK_PARAM}=${week.previous}${keep}`} className={TEXT_LINK}>
					← Previous week
				</Link>
				{week.next ? (
					<Link to={`?${WEEK_PARAM}=${week.next}${keep}`} className={TEXT_LINK}>
						Next week →
					</Link>
				) : (
					<span className="text-on-surface-variant">This is the current week</span>
				)}
			</p>

			{/* With expenses in the week there is no empty state to say it in. */}
			{cannotRecord && expenses.length > 0 && (
				<p className="mt-6 max-w-160 text-body-large text-on-surface-variant">{cannotRecord}</p>
			)}

			<Section id="week" heading={`Week of ${week.label}`} className="max-w-200">
				{expenses.length === 0 ? (
					<EmptySheet heading="Expenses">
						{form === null
							? `${person.name} recorded no expenses this week.`
							: canRecord
								? "No expenses this week. Record one with its receipt, and it goes with your week's time when you submit it."
								: cannotRecord}
					</EmptySheet>
				) : (
					<Ledger heading="Expenses" note={`${expenses.length}`}>
						<LedgerRows label={`Expenses, week of ${week.label}`}>
							{expenses.map((e) => (
								<LedgerRow
									key={e.id}
									title={<span className="wrap-anywhere">{e.title}</span>}
									detail={
										<>
											{e.day} · {e.flags}
											{e.quantity && <span className="block">{e.quantity}</span>}
											{e.notes && <span className="block wrap-anywhere">“{e.notes}”</span>}
											{e.tags && <span className="block wrap-anywhere">Tags: {e.tags}</span>}
											{e.receipt && (
												<span className="block">
													<a
														href={e.receipt.to}
														className={`${TEXT_LINK} wrap-anywhere`}
														target="_blank"
														rel="noopener"
													>
														Receipt: {e.receipt.name}
													</a>
												</span>
											)}
											{e.lock && <span className="block">{e.lock}</span>}
											{e.limits.map((line) => (
												<span key={line} className="block text-error">
													{line}
												</span>
											))}
											{e.payroll && <span className="block">{e.payroll}</span>}
										</>
									}
									value={e.amount}
									action={
										e.accept ? (
											<Button
												variant="text"
												aria-label={`Accept for payroll: ${e.title}, ${e.day}`}
												isPending={
													accepting.state !== "idle" &&
													accepting.formData?.get("expenseId") === e.id
												}
												pendingLabel="Accepting…"
												onPress={() =>
													accepting.submit(
														{ intent: "accept", expenseId: e.id },
														{ method: "post" },
													)
												}
											>
												Accept for payroll
											</Button>
										) : (
											person.own &&
											e.lock === null && (
												<span className="flex gap-1">
													<Button
														variant="text"
														aria-label={`Change ${e.title}, ${e.day}`}
														onPress={() => open("change", e)}
													>
														Change
													</Button>
													<Button
														variant="outlined-danger"
														aria-label={`Delete ${e.title}, ${e.day}`}
														onPress={() => open("delete", e)}
													>
														Delete
													</Button>
												</span>
											)
										)
									}
								/>
							))}
						</LedgerRows>
						{loaderData.billable && <LedgerTotal label="Billable" value={loaderData.billable} />}
						{loaderData.reimbursable && (
							<LedgerTotal label="To pay back" value={loaderData.reimbursable} />
						)}
						<LedgerTotal label="Total" value={loaderData.total} />
					</Ledger>
				)}
			</Section>

			{form && (
				<div className="mt-10 max-w-200 border-t-2 border-on-surface pt-6">
					<PeriodHeader
						title={`Time and expenses, week of ${week.label}`}
						submission={form.submission}
						onSaid={setSaid}
					/>
				</div>
			)}

			{/* There for whoever keeps the categories, not only while there are none:
			    its answer arrives with the page's new data, which has categories, and
			    a sheet taken away by then would never say what it did. */}
			{form?.keepsCategories && (
				<UsualCategoriesSheet
					currency={loaderData.currency}
					isOpen={task === "usual"}
					onClose={close}
					onDone={setSaid}
					action={destinationPath(organisation.slug, "settings")}
				/>
			)}

			{form && (
				<>
					<FormSheet
						title="Record an expense"
						intent="record"
						submitLabel="Record"
						encType="multipart/form-data"
						isOpen={task === "record"}
						onClose={close}
						onDone={setSaid}
					>
						<ExpenseFields
							projects={form.projects}
							categories={form.categories}
							tags={loaderData.tags}
							currency={loaderData.currency}
							recent={form.recent}
							mileage={form.mileage}
							values={{
								spentOn: loaderData.firstDay,
								projectId: form.projects[0]?.id ?? "",
								categoryId: form.categories[0]?.id ?? "",
								amount: "",
								quantity: "",
								notes: "",
								billable: form.projects[0]?.billable ?? false,
								reimbursable: false,
								receiptName: null,
								tagIds: [],
							}}
						/>
					</FormSheet>
					<FormSheet
						title="Change the expense"
						intent="change"
						submitLabel="Save"
						encType="multipart/form-data"
						isOpen={task === "change"}
						onClose={close}
						onDone={setSaid}
					>
						{target && (
							<>
								<input type="hidden" name="expenseId" value={target.id} />
								<ExpenseFields
									projects={withChoice(form.projects, target.project)}
									categories={withChoice(form.categories, target.category)}
									tags={loaderData.tags}
									currency={loaderData.currency}
									recent={form.recent}
									mileage={form.mileage}
									values={target.values}
								/>
							</>
						)}
					</FormSheet>
					<FormSheet
						title="Delete this expense?"
						intent="delete"
						submitVariant="danger"
						submitLabel="Delete"
						isOpen={task === "delete"}
						onClose={close}
						onDone={setSaid}
					>
						{target && (
							<>
								<input type="hidden" name="expenseId" value={target.id} />
								<p className="wrap-anywhere">
									{target.title}, {target.day}, {target.amount}. Its receipt is deleted with it.
								</p>
							</>
						)}
					</FormSheet>
				</>
			)}
		</>
	);
}

/** The choices offered, with the expense's own when it has since been archived. */
function withChoice<Choice extends { id: string }>(choices: Choice[], own: Choice): Choice[] {
	return choices.some(({ id }) => id === own.id) ? choices : [...choices, own];
}
