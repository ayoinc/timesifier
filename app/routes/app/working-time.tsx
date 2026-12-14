import { env } from "cloudflare:workers";
import { useState } from "react";
import * as z from "zod";
import { namesOf } from "~/approvals/refusals.server";
import {
	CHECK_ORDER,
	decisionLine,
	EXCEPTION_LABELS,
	FINDING_NOTE_MAX_LENGTH,
	FindingException,
	findingSentence,
	findingSpan,
	LONGEST_COMPENSATORY_MINUTES,
	notRecordedWords,
} from "~/compliance/findings";
import {
	type Decision,
	decideFinding,
	findingOf,
	findingsOf,
	heldPeopleOf,
} from "~/compliance/findings.server";
import { dayTotalsOf } from "~/compliance/sources.server";
import { Button } from "~/components/Button";
import { Ledger, LedgerRow, LedgerRows } from "~/components/Ledger";
import { Menu, MenuItem, MenuTrigger } from "~/components/Menu";
import { PeriodStepper } from "~/components/PeriodStepper";
import { Select } from "~/components/Select";
import { TextField } from "~/components/TextField";
import { otherAdministrators } from "~/contracts/contracts.server";
import { organisationScope } from "~/db";
import { minutesFrom } from "~/leave/entitlement";
import { parseRequest } from "~/lib/validate";
import {
	mayDecideFindingOf,
	maySeeWorkingTimeOf,
	workingTimeScopeOf,
} from "~/organisations/access";
import { accessOf } from "~/organisations/access.server";
import { membershipContext, notFound } from "~/organisations/membership.server";
import { declined, done } from "~/organisations/outcome.server";
import { NOT_ALLOWED } from "~/organisations/problems";
import { destination } from "~/shell/destinations";
import { EmptySheet, PageHeading, PageLead } from "~/shell/PageHeading";
import { peopleOf } from "~/teams/people.server";
import { TeamTabs } from "~/teams/TeamTabs";
import { viewedPeriod } from "~/teams/viewed-period.server";
import { periodLabel, WEEK_PARAM } from "~/teams/words";
import { Day, daysFrom } from "~/time/calendar";
import * as clock from "~/time/clock";
import { formatDayWithYear, formatDuration } from "~/time/format";

import type { Route } from "./+types/working-time";
import { FormSheet } from "./FormSheet";
import { useOrganisation } from "./useOrganisation";

// Team › Working time (TS-152, compliance §3.1, §5 and §6, decision 88): the
// findings of the working time checks, the 48-hour average's first, and each
// person's week with the days whose times were not recorded. Owners and admins
// see everyone; a manager the people of their teams; Finance as such, a
// member and a contractor get the organisation's 404, and a person reads
// their own findings on My account. Owners, admins and managers explain a
// finding with an exception and any compensatory rest, or acknowledge it with
// a note; never their own while another owner or admin could. Each decision
// is logged. A contractor is not checked, so is not listed. A person is
// listed for a week they were held to the checks on some day of, or left a
// finding in; for owners and admins, also anyone who has left and tracked
// time that week, by the name their account keeps (decision 88).

const { label } = destination("team");
const TITLE = "Working time";

export function meta() {
	return [{ title: `${TITLE} · ${label} · Timesifier` }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
	const membership = context.get(membershipContext);
	const { organisation } = membership;
	const access = await accessOf(membership);
	const scoped = workingTimeScopeOf(access);
	// Finance as such manages nobody here: Team is not shown to it, and nor is this.
	if (!scoped.everyone && scoped.people.length === 0) throw notFound();
	const scope = organisationScope(env.DB, organisation.id);
	const now = clock.now();
	const viewed = await viewedPeriod(membership, new URL(request.url), 0, now);
	const { startsOn, endsOn } = viewed.period;
	const [people, held, others] = await Promise.all([
		scoped.everyone ? peopleOf(scope, organisation) : peopleOf(scope, organisation, scoped.people),
		heldPeopleOf(scope),
		otherAdministrators(scope, access.userId),
	]);
	const week = daysFrom(startsOn, endsOn);
	const heldInWeek = new Set(
		held.filter((p) => week.some((day) => p.heldOn(day))).map((p) => p.userId),
	);
	// Owners and admins read everyone's, leavers' too; a manager their teams' people's alone.
	const whose = scoped.everyone ? null : scoped.people;
	const [totals, findings] = await Promise.all([
		dayTotalsOf(scope, whose, startsOn, endsOn),
		findingsOf(scope, whose, startsOn, endsOn),
	]);
	const members = new Set(people.map((p) => p.id));
	const leavers = [
		...new Set(
			[...findings.map((f) => f.userId), ...totals.keys()].filter((id) => !members.has(id)),
		),
	];
	const withFindings = new Set(findings.map((f) => f.userId));
	const leaversNamed = await namesOf(leavers);
	const listed = [
		...people.filter((p) => heldInWeek.has(p.id) || withFindings.has(p.id)),
		...leavers.map((id) => ({ id, name: leaversNamed.get(id) ?? "A former member", email: "" })),
	].sort((a, b) => a.name.localeCompare(b.name, "en") || a.email.localeCompare(b.email));
	const nameOf = new Map(listed.map((p) => [p.id, p.name]));
	const order = (check: string) => CHECK_ORDER.indexOf(check as (typeof CHECK_ORDER)[number]);
	const thisWeek = viewed.period.startsOn === viewed.current.startsOn;
	const rows = listed.map((p) => {
		const days = [...(totals.get(p.id)?.values() ?? [])];
		const minutes = days.reduce((sum, d) => sum + d.minutes, 0);
		const placed = days.filter((d) => d.notRecorded).length;
		return {
			id: p.id,
			name: p.name,
			worked: formatDuration(minutes * 60),
			times:
				notRecordedWords(placed, thisWeek ? "this week" : "that week") ??
				(days.length > 0 ? "Times recorded" : "No time tracked"),
		};
	});
	return {
		week: { label: periodLabel(viewed.period), ...viewed },
		findings: findings
			.sort((a, b) => order(a.check) - order(b.check))
			.map((f) => {
				const name = nameOf.get(f.userId) ?? "A former member";
				return {
					id: f.id,
					name,
					sentence: findingSentence(f, name),
					span: findingSpan(f),
					decision: decisionLine(f),
					note: f.note,
					/** Decided by the person themselves, as nobody else here could. */
					alone: f.decidedBy !== null && f.decidedBy === f.userId,
					canDecide: f.status === "open" && mayDecideFindingOf(access, f.userId, others),
				};
			}),
		people: rows,
		/** Whether some day of the week holds typed hours, so rest checks cannot judge it. */
		someNotRecorded: rows.some((p) => p.times.startsWith("Times not recorded")),
		today: viewed.today,
	};
}

const Id = z.string().min(1).max(64);
const Note = z.string().trim().max(FINDING_NOTE_MAX_LENGTH);

const form = z.discriminatedUnion("intent", [
	z.object({
		intent: z.literal("explain"),
		findingId: Id,
		exception: FindingException,
		restHours: z.string().trim().max(10).default(""),
		restOn: z.union([z.literal(""), Day]).default(""),
		note: Note.default(""),
	}),
	z.object({ intent: z.literal("acknowledge"), findingId: Id, note: Note.min(1) }),
]);

export async function action({ request, context }: Route.ActionArgs) {
	const membership = context.get(membershipContext);
	const { organisation, user } = membership;
	const access = await accessOf(membership);
	const input = await parseRequest(request, form);
	const scope = organisationScope(env.DB, organisation.id);
	const finding = await findingOf(scope, input.findingId);
	// A finding of somebody this person may not see is as absent as one that does not exist.
	if (!finding || !maySeeWorkingTimeOf(access, finding.userId)) {
		return declined("That finding is no longer here.", 404);
	}
	const others = await otherAdministrators(scope, user.id);
	if (!mayDecideFindingOf(access, finding.userId, others)) return declined(NOT_ALLOWED, 403);
	if (finding.status !== "open") {
		return declined("That finding has been decided already. Nothing was changed.", 409);
	}
	let decision: Decision;
	if (input.intent === "explain") {
		let rest: { minutes: number; on: string } | null = null;
		if (input.restHours !== "" || input.restOn !== "") {
			const minutes = minutesFrom(input.restHours, "hours", null);
			if (minutes === null || minutes <= 0 || minutes > LONGEST_COMPENSATORY_MINUTES) {
				return declined("Enter the compensatory rest in hours, such as 11 or 11:30.");
			}
			if (input.restOn === "") return declined("Enter the day the compensatory rest was given.");
			rest = { minutes, on: input.restOn };
		}
		decision = {
			kind: "explain",
			exception: input.exception,
			rest,
			note: input.note === "" ? null : input.note,
		};
	} else {
		decision = { kind: "acknowledge", note: input.note };
	}
	const alone = finding.userId === user.id;
	const decided = await decideFinding(
		scope,
		user.id,
		finding,
		decision,
		alone,
		new Date(clock.now()),
	);
	if (!decided) return declined("That finding has been decided already. Nothing was changed.", 409);
	return done(
		decision.kind === "acknowledge"
			? "The finding is acknowledged, with your note."
			: decision.rest
				? `The finding is explained, with compensatory rest on ${formatDayWithYear(decision.rest.on)}.`
				: "The finding is explained.",
	);
}

type LoaderData = Route.ComponentProps["loaderData"];
type Finding = LoaderData["findings"][number];

export default function WorkingTime({ loaderData }: Route.ComponentProps) {
	const organisation = useOrganisation();
	const { week, findings, people, someNotRecorded, today } = loaderData;
	// The sheet open, and the finding it is about: kept while the sheet closes, so it leaves whole.
	const [task, setTask] = useState<"explain" | "acknowledge" | null>(null);
	const [finding, setFinding] = useState<Finding | null>(null);
	const [said, setSaid] = useState<string | null>(null);
	const close = () => setTask(null);
	return (
		<>
			<PageHeading>{label}</PageHeading>
			<PageLead>
				What the working time checks found, and each person's week. Only time worked here counts:
				hours at another job are not added in.
			</PageLead>
			<TeamTabs slug={organisation.slug} current="working-time" />
			<p role="status" className="mt-4 text-body-medium text-on-surface-variant empty:hidden">
				{said}
			</p>
			<div className="mt-6 max-w-200">
				<PeriodStepper
					label="Weeks"
					period={week.label}
					previous={{ to: `?${WEEK_PARAM}=${week.previous}`, label: "Previous week" }}
					next={week.next ? { to: `?${WEEK_PARAM}=${week.next}`, label: "Next week" } : null}
					current={
						week.next
							? { to: `?${WEEK_PARAM}=${week.current.startsOn}`, label: "This week" }
							: undefined
					}
				/>
			</div>

			{findings.length > 0 ? (
				<div className="mt-6 max-w-200">
					<Ledger heading="Findings">
						<LedgerRows label="Findings">
							{findings.map((f) => (
								<LedgerRow
									key={f.id}
									title={f.sentence}
									detail={
										<>
											<span className="block">{f.span}</span>
											{f.decision && (
												<span className="block">
													{f.decision}
													{f.alone && ", by the person themselves, as nobody else here could"}
												</span>
											)}
											{f.note && <span className="block wrap-anywhere">“{f.note}”</span>}
										</>
									}
									action={
										f.canDecide && (
											<MenuTrigger>
												<Button variant="text" aria-label={`Decide ${f.name}'s finding`}>
													Decide
												</Button>
												<Menu
													align="end"
													onAction={(chosen) => {
														setFinding(f);
														setTask(chosen === "explain" ? "explain" : "acknowledge");
													}}
												>
													<MenuItem id="explain">Explain</MenuItem>
													<MenuItem id="acknowledge">Acknowledge</MenuItem>
												</Menu>
											</MenuTrigger>
										)
									}
								/>
							))}
						</LedgerRows>
					</Ledger>
				</div>
			) : (
				<EmptySheet heading="Findings">
					No findings for {week.next ? "that week" : "this week"}: nothing these people worked
					breaks a working time check that Timesifier runs.
				</EmptySheet>
			)}

			<div className="mt-10 max-w-200">
				{people.length > 0 ? (
					<Ledger
						heading={`Each person, ${week.label}`}
						note={
							someNotRecorded
								? "Rest, break and night checks need real start and end times, so days with typed hours are not judged by them. Track with the timer, or enter each start and end."
								: undefined
						}
					>
						<LedgerRows label="Each person">
							{people.map((p) => (
								<LedgerRow key={p.id} title={p.name} detail={p.times} value={p.worked} />
							))}
						</LedgerRows>
					</Ledger>
				) : (
					<EmptySheet heading="Each person">
						Nobody here is held to the working time checks: contractors are not checked.
					</EmptySheet>
				)}
			</div>

			{finding && (
				<FormSheet
					key={`explain:${finding.id}`}
					title={`Explain ${finding.name}'s finding`}
					intent="explain"
					submitLabel="Explain"
					isOpen={task === "explain"}
					onClose={close}
					onDone={setSaid}
				>
					<input type="hidden" name="findingId" value={finding.id} />
					<p className="text-body-medium text-on-surface-variant">{finding.sentence}</p>
					<Select
						label="Why the law allows it"
						name="exception"
						isRequired
						defaultValue={FindingException.options[0]}
						options={FindingException.options.map((id) => ({ id, label: EXCEPTION_LABELS[id] }))}
					/>
					<div className="flex flex-wrap gap-4 *:min-w-0 *:grow *:basis-44">
						<TextField
							label="Compensatory rest"
							name="restHours"
							inputMode="decimal"
							autoComplete="off"
							maxLength={10}
							description="Hours, such as 11 or 11:30. Leave empty if none was given."
						/>
						<TextField
							label="Given on"
							name="restOn"
							type="date"
							max={today}
							description="The day the rest was taken."
						/>
					</div>
					<TextField
						label="Note"
						name="note"
						autoComplete="off"
						maxLength={FINDING_NOTE_MAX_LENGTH}
						description="Optional. It is kept with the finding."
					/>
				</FormSheet>
			)}
			{finding && (
				<FormSheet
					key={`acknowledge:${finding.id}`}
					title={`Acknowledge ${finding.name}'s finding`}
					intent="acknowledge"
					submitLabel="Acknowledge"
					isOpen={task === "acknowledge"}
					onClose={close}
					onDone={setSaid}
				>
					<input type="hidden" name="findingId" value={finding.id} />
					<p className="text-body-medium text-on-surface-variant">{finding.sentence}</p>
					<TextField
						label="Note"
						name="note"
						autoComplete="off"
						isRequired
						maxLength={FINDING_NOTE_MAX_LENGTH}
						description="What was done about it. It is kept with the finding, and the person reads it."
					/>
				</FormSheet>
			)}
		</>
	);
}
