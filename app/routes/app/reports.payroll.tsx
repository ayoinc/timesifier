import { env } from "cloudflare:workers";
import { useState } from "react";
import * as z from "zod";

import { Button } from "~/components/Button";
import { DownloadLink } from "~/components/DownloadLink";
import { FilterBar } from "~/components/FilterBar";
import { Ledger, LedgerRow, LedgerRows } from "~/components/Ledger";
import { PeriodStepper } from "~/components/PeriodStepper";
import { Select } from "~/components/Select";
import { TextField } from "~/components/TextField";
import { organisationScope } from "~/db";
import { parseRequest } from "~/lib/validate";
import { mayRunPayroll } from "~/organisations/access";
import { type Membership, membershipContext, notFound } from "~/organisations/membership.server";
import { declined, done } from "~/organisations/outcome.server";
import { nameOrEmail } from "~/organisations/people";
import { brightPayRefusals } from "~/payroll/formats";
import { payrollRunPath } from "~/payroll/paths";
import {
	elementCell,
	FORMAT_LABELS,
	Month,
	monthAfter,
	monthBefore,
	monthOf,
	monthWords,
	PAY_ELEMENTS,
	PAYROLL_FORMATS,
	PayrollFormat,
} from "~/payroll/payroll";
import { changesSince, exportMonth, payrollMonth, runsOf } from "~/payroll/payroll.server";
import { ReportTabs } from "~/reports/ReportTabs";
import { viewsFor } from "~/reports/view.server";
import { reportViewPath } from "~/reports/views";
import { destination } from "~/shell/destinations";
import { ACTION_LINK } from "~/shell/links";
import { EmptySheet, PageHeading, PageLead, Section } from "~/shell/PageHeading";
import { dayOf } from "~/time/calendar";
import * as clock from "~/time/clock";
import { formatDayAndTime, formatDuration } from "~/time/format";
import type { Route } from "./+types/reports.payroll";
import { FormSheet } from "./FormSheet";

const { label: REPORTS } = destination("reports");

// Reports › Payroll (TS-098f, decision 90): a month's payroll by person, with
// every figure of research/contracts-model.md section 4 and what stops its
// export, and its exports, each a run kept with its figures. Owners, admins
// and Finance; anybody else gets the organisation's 404.

export function meta() {
	return [{ title: "Payroll · Reports · Timesifier" }];
}

function payrollOnly(membership: Membership): Membership {
	if (!mayRunPayroll(membership.role)) throw notFound();
	return membership;
}

/** The month asked for, else the one before today's in the organisation's zone. */
function monthAsked(request: Request, membership: Membership, now: number): Month {
	const asked = Month.safeParse(new URL(request.url).searchParams.get("month"));
	return asked.success
		? asked.data
		: monthBefore(monthOf(dayOf(now, membership.organisation.timeZone)));
}

export async function loader({ request, context }: Route.LoaderArgs) {
	const membership = payrollOnly(context.get(membershipContext));
	const { organisation } = membership;
	const now = clock.now();
	const month = monthAsked(request, membership, now);
	const scope = organisationScope(env.DB, organisation.id);
	const [preview, runs] = await Promise.all([
		payrollMonth(scope, organisation, month, now),
		runsOf(scope, month),
	]);
	const changes = await changesSince(scope, runs[0], preview.people);
	const when = (at: number) => formatDayAndTime(at, organisation.timeZone);
	const reportsPath = reportViewPath(organisation.slug, "payroll");
	const brightPay = brightPayRefusals(preview.people.map((p) => p.person)).map((r) => r.words);
	return {
		slug: organisation.slug,
		views: viewsFor(membership.role),
		month,
		monthLabel: monthWords(month),
		previous: `${reportsPath}?month=${monthBefore(month)}`,
		next: `${reportsPath}?month=${monthAfter(month)}`,
		refusals: preview.refusals.map((r) => r.words),
		brightPay,
		people: preview.people.map(({ person }) => {
			const changed = changes.get(person.userId);
			return {
				id: person.userId,
				name: person.name,
				detail: [
					person.worksNumber ? `Works number ${person.worksNumber}` : "No works number",
					person.contract?.jobTitle,
					person.contract?.started ? "Started this month" : null,
					person.contract?.left ? "Left this month" : null,
				]
					.filter(Boolean)
					.join(" · "),
				figures: PAY_ELEMENTS.flatMap((element) =>
					element.values(person).map((value) => ({
						label: value.ofLabel ? `${element.label}, ${value.ofLabel}` : element.label,
						value:
							// Hours read as everywhere else in the app; the files keep six places (`hoursCell`).
							element.unit === "hours"
								? `${value.value < 0 ? "−" : ""}${formatDuration(Math.abs(value.value) * 60)}`
								: elementCell(element.unit, value),
					})),
				),
				sick: person.leave.find((l) => l.kind === "sick")?.days ?? [],
				flags: person.flags.map((f) => f.words),
				changed:
					runs[0] === undefined
						? null
						: changed === null || changed === undefined
							? "New since the last export"
							: changed.length === 0
								? null
								: `Changed since the export of ${when(runs[0].createdAt)}: ${changed.join(", ")}`,
			};
		}),
		noContract: preview.noContract.map((p) => ({
			id: p.userId,
			name: p.name,
			hours: `${formatDuration(p.regularMinutes * 60)} regular, ${formatDuration(p.overtimeMinutes * 60)} overtime`,
		})),
		runs: runs.map((run) => ({
			id: run.id,
			title: `${FORMAT_LABELS[run.format]}, ${run.people === 1 ? "1 person" : `${run.people} people`}`,
			detail: `Exported ${when(run.createdAt)} by ${run.createdByName}${run.replacesRunId ? ". Replaces the export before it" : ""}${run.leftOut.length > 0 ? `. Not in it since: ${run.leftOut.join(", ")}` : ""}.`,
			href: payrollRunPath(organisation.slug, run.id),
		})),
		// BrightPay is offered only where nothing stops it for BrightPay alone.
		formats: PAYROLL_FORMATS.filter((id) => id !== "brightpay" || brightPay.length === 0).map(
			(id) => ({ id, label: FORMAT_LABELS[id] }),
		),
	};
}

const form = z.object({ intent: z.literal("export"), month: Month, format: PayrollFormat });

export async function action({ request, context }: Route.ActionArgs) {
	// The role is checked before the form is read.
	const membership = payrollOnly(context.get(membershipContext));
	const input = await parseRequest(request, form);
	const { organisation, user } = membership;
	const exported = await exportMonth(
		organisationScope(env.DB, organisation.id),
		organisation,
		{ id: user.id, name: nameOrEmail(user) },
		input.month,
		input.format,
		clock.now(),
	);
	if (!exported.ok) return declined(exported.refusals.map((r) => r.words).join(" "), 409);
	const { people } = exported.run;
	return done(
		`Exported ${monthWords(input.month)} for ${people === 1 ? "1 person" : `${people} people`}. Download it under Exports.`,
	);
}

export default function Payroll({ loaderData }: Route.ComponentProps) {
	const { month, monthLabel, refusals, brightPay, people, noContract, runs, formats } = loaderData;
	const [exporting, setExporting] = useState(false);
	const [said, setSaid] = useState<string | null>(null);

	return (
		<>
			<PageHeading>{REPORTS}</PageHeading>
			<PageLead>
				A month's payroll by person, from approved weeks, for your payroll software. The export runs
				once every week of the month is approved or locked.
			</PageLead>
			<ReportTabs slug={loaderData.slug} current="payroll" views={loaderData.views} search="" />

			<div className="mt-8 max-w-200">
				<FilterBar name="Choose a month">
					<div className="min-w-0 grow basis-44">
						<TextField label="Month" name="month" type="month" defaultValue={month} />
					</div>
				</FilterBar>
			</div>
			<div className="mt-8">
				<PeriodStepper
					label="Months"
					period={monthLabel}
					previous={{ to: loaderData.previous, label: "Previous month" }}
					next={{ to: loaderData.next, label: "Next month" }}
				/>
			</div>
			<p role="status" className="mt-4 text-body-medium text-on-surface-variant empty:hidden">
				{said}
			</p>

			<Section id="stops" heading="What stops the export" className="max-w-200">
				{refusals.length === 0 ? (
					<p className="text-body-large">Nothing stops the export of {monthLabel}.</p>
				) : (
					<ul className="list-disc ps-6 text-body-large">
						{refusals.map((words) => (
							<li key={words}>{words}</li>
						))}
					</ul>
				)}
				{brightPay.length > 0 && (
					<>
						<p className="mt-4 text-body-large">BrightPay alone also needs:</p>
						<ul className="list-disc ps-6 text-body-large">
							{brightPay.map((words) => (
								<li key={words}>{words}</li>
							))}
						</ul>
					</>
				)}
				{refusals.length > 0 ? (
					<p className="mt-4 text-body-large">
						{monthLabel} can be exported once nothing above stops it.
					</p>
				) : people.length > 0 ? (
					<div className="mt-4">
						<Button onPress={() => setExporting(true)}>Export {monthLabel}</Button>
					</div>
				) : null}
			</Section>

			{people.length === 0 ? (
				<EmptySheet heading="Nobody with a contract this month">
					People with a permanent, fixed-term or zero-hours contract on a day of the month are
					listed here.
				</EmptySheet>
			) : (
				<Section id="people" heading="By person" className="max-w-200">
					<Ledger heading={monthLabel}>
						<LedgerRows label="People in the payroll">
							{people.map((p) => (
								<LedgerRow
									key={p.id}
									title={<span className="wrap-anywhere">{p.name}</span>}
									detail={p.detail}
								>
									<dl className="flex flex-col text-body-medium">
										{p.figures.map((f) => (
											<div key={f.label} className="flex gap-x-4">
												<dt className="min-w-0 grow text-on-surface-variant">{f.label}</dt>
												<dd className="shrink-0 text-end tabular-nums">{f.value}</dd>
											</div>
										))}
									</dl>
									{p.sick.length > 0 && (
										<p className="mt-2 text-body-medium">Sick days: {p.sick.join(", ")}</p>
									)}
									{p.flags.map((flag) => (
										<p key={flag} className="mt-2 text-body-medium text-error">
											{flag}
										</p>
									))}
									{p.changed && <p className="mt-2 text-body-medium">{p.changed}</p>}
								</LedgerRow>
							))}
						</LedgerRows>
					</Ledger>
				</Section>
			)}

			{noContract.length > 0 && (
				<Section
					id="no-contract"
					heading="No contract"
					lead="Time tracked this month by people with no contract for it. They are not exported."
					className="max-w-200"
				>
					<Ledger heading="Hours">
						<LedgerRows>
							{noContract.map((p) => (
								<LedgerRow key={p.id} title={p.name} detail={p.hours} />
							))}
						</LedgerRows>
					</Ledger>
				</Section>
			)}

			<Section id="exports" heading="Exports" className="max-w-200">
				{runs.length === 0 ? (
					<p className="text-body-large">{monthLabel} hasn't been exported.</p>
				) : (
					<Ledger heading="Newest first">
						<LedgerRows>
							{runs.map((run) => (
								<LedgerRow
									key={run.id}
									title={run.title}
									detail={run.detail}
									action={
										<DownloadLink href={run.href} className={ACTION_LINK}>
											Download
										</DownloadLink>
									}
								/>
							))}
						</LedgerRows>
					</Ledger>
				)}
			</Section>

			<FormSheet
				title={`Export ${monthLabel}`}
				intent="export"
				submitLabel="Export"
				isOpen={exporting}
				onClose={() => setExporting(false)}
				onDone={setSaid}
			>
				<input type="hidden" name="month" value={month} />
				<Select label="Format" name="format" isRequired options={formats} defaultValue="generic" />
			</FormSheet>
		</>
	);
}
