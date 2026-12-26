import { env } from "cloudflare:workers";
import { useState } from "react";
import { Form, useNavigation } from "react-router";
import * as z from "zod";

import {
	attendedMs,
	breaksMs,
	flagsOf,
	NO_SITE_WORK,
	VIA_LABELS,
	type Via,
	viaOf,
	workedMs,
} from "~/attendance/attendance";
import {
	type ClockChoices,
	clockChoices,
	clockIn,
	clockOut,
	endBreak,
	NOT_A_CLOCKER,
	openClock,
	recordsOf,
	type Stepped,
	startBreak,
	switchWork,
} from "~/attendance/clock.server";
import { clocksOn } from "~/attendance/clocking";
import { Button } from "~/components/Button";
import { Digits } from "~/components/Digits";
import { Ledger, LedgerRow, LedgerRows } from "~/components/Ledger";
import { Select } from "~/components/Select";
import { among, organisationScope } from "~/db";
import { codedName } from "~/lib/codes";
import { parseRequest } from "~/lib/validate";
import { membershipContext, notFound } from "~/organisations/membership.server";
import { declined, done } from "~/organisations/outcome.server";
import { lineKey, workPackageLabel } from "~/projects/work-packages";
import { PageHeading, PageLead } from "~/shell/PageHeading";
import { useSubmitting } from "~/shell/submitting";
import { NO_SITE } from "~/sites/sites";
import { dayOf } from "~/time/calendar";
import * as clock from "~/time/clock";
import {
	formatDay,
	formatDayWithYear,
	formatDuration,
	formatTime,
	formatTimeRange,
} from "~/time/format";
import { zoneOfMember } from "~/time/zones.server";
import { formatElapsed } from "~/timesheet/durations";
import { elapsedSeconds, useNow } from "~/timesheet/live";
import { inTerms, termsOf } from "~/workspace/work-model";

import type { Route } from "./+types/clock";

// `/clock` (TS-143a, attendance.md sections 3.7 and 3.8): where a person who
// clocks in and out does so. One page, drawn for a phone first: Clock in,
// Start break, End break, Switch work and Clock out, then today's records as
// a ledger. It is no destination: the timer's control in the navigation leads
// to it, in the place of Track time. It is there only for a person who
// clocks; for everyone else the layout answers the stranger's 404. A person clocks
// themselves and nobody else: no form names a person, and every instant is
// the server's clock, whatever the request says. Nothing here changes a
// record once it is written: that is a correction (TS-144).

const label = "Clock";

export function meta() {
	return [{ title: `${label} · Timesifier` }];
}

export async function loader({ context }: Route.LoaderArgs) {
	const membership = context.get(membershipContext);
	const { organisation, user } = membership;
	if (organisation.clocking === "off") throw notFound();
	const scope = organisationScope(env.DB, organisation.id);
	const zone = await zoneOfMember(membership);
	const now = clock.now();
	const today = dayOf(now, zone);
	const clocksToday = clocksOn(organisation, today);
	const [open, records] = await Promise.all([
		openClock(scope, user.id),
		recordsOf(scope, [user.id], today, today),
	]);
	// What may be chosen: before clocking in, and while working, to switch.
	const choices: ClockChoices | null =
		open === null
			? clocksToday
				? await clockChoices(scope, user.id, today, organisation.sites)
				: null
			: open.onBreak
				? null
				: await clockChoices(scope, user.id, open.record.spentOn, organisation.sites);
	const projectIds = [...new Set(records.flatMap((r) => r.entries.map((e) => e.projectId)))];
	const packageIds = [
		...new Set(records.flatMap((r) => r.entries.flatMap((e) => e.workPackageId ?? []))),
	];
	const siteIds = [...new Set(records.flatMap((r) => r.record.siteId ?? []))];
	const [projects, packages, sites] = await Promise.all([
		projectIds.length > 0 ? scope.projects.select((p) => among(p.id, projectIds)) : [],
		packageIds.length > 0 ? scope.workPackages.select((w) => among(w.id, packageIds)) : [],
		siteIds.length > 0 ? scope.sites.select((s) => among(s.id, siteIds)) : [],
	]);
	const workLabel = (projectId: string, workPackageId: string | null) => {
		const project = projects.find((p) => p.id === projectId);
		const wp = packages.find((w) => w.id === workPackageId);
		const named = project ? codedName(project.code, project.name) : "";
		return wp ? `${named} › ${workPackageLabel(wp)}` : named;
	};
	const siteLabel = (siteId: string | null) => {
		const site = sites.find((s) => s.id === siteId);
		return site ? codedName(site.code, site.name) : null;
	};
	const running = open?.running ?? null;
	return {
		now,
		/** `out`, `in` or `break`; `not-yet` for a person whose clocking starts on a later day. */
		state: open ? (open.onBreak ? "break" : "in") : clocksToday ? "out" : "not-yet",
		/** The day the person first clocks, for `not-yet`. */
		from:
			organisation.clocking === "everyone"
				? organisation.clockingFrom
				: ([...organisation.teamsClockFrom].sort()[0] ?? null),
		sitesOn: organisation.sites,
		choices,
		open: open && {
			inAt: open.record.inAt.getTime(),
			since: formatTime(open.record.inAt.getTime(), zone),
			day: open.record.spentOn === today ? null : formatDay(open.record.spentOn),
			site: siteLabel(open.record.siteId),
			siteId: open.record.siteId,
			breakStartedAt: open.onBreak?.startedAt.getTime() ?? null,
			work: running ? workLabel(running.projectId, running.workPackageId) : null,
			workStartedAt: running?.startedAt.getTime() ?? null,
			workKey: running ? lineKey(running.projectId, running.workPackageId) : null,
		},
		records: records.map(({ record, breaks, entries }) => {
			const instants = {
				inAt: record.inAt.getTime(),
				outAt: record.outAt?.getTime() ?? null,
				closedBySystem: record.closedBySystem,
			};
			const taken = breaks.map((b) => ({
				startedAt: b.startedAt.getTime(),
				endedAt: b.endedAt?.getTime() ?? null,
			}));
			return {
				id: record.id,
				times: formatTimeRange(instants.inAt, instants.outAt, zone),
				day: record.spentOn === today ? null : formatDay(record.spentOn),
				site: organisation.sites ? (siteLabel(record.siteId) ?? NO_SITE) : null,
				via: VIA_LABELS[record.inVia as Via] ?? record.inVia,
				attended: formatDuration(attendedMs(instants, now) / 1000),
				breaks: formatDuration(breaksMs(instants, taken, now) / 1000),
				worked: formatDuration(workedMs(instants, taken, now) / 1000),
				flags: flagsOf(instants, taken, now),
				breakTimes: taken.map((b) => formatTimeRange(b.startedAt, b.endedAt, zone)),
				entries: entries.map((e) => ({
					id: e.id,
					times: formatTimeRange(e.startedAt.getTime(), e.endedAt?.getTime() ?? null, zone),
					work: workLabel(e.projectId, e.workPackageId),
					overtime: e.overtime,
				})),
			};
		}),
	};
}

/** Each thing the page can ask for. None carries a time or a person: both are the server's. */
const form = z.discriminatedUnion("intent", [
	z.object({
		intent: z.literal("in"),
		siteId: z.string().min(1).max(64).optional(),
		work: z.string().min(1).max(160).optional(),
	}),
	z.object({ intent: z.literal("break-start") }),
	z.object({ intent: z.literal("break-end") }),
	z.object({ intent: z.literal("switch"), work: z.string().min(1).max(160) }),
	z.object({ intent: z.literal("out") }),
]);

export async function action({ request, context }: Route.ActionArgs) {
	const input = await parseRequest(request, form);
	const membership = context.get(membershipContext);
	const { organisation, user } = membership;
	if (organisation.clocking === "off") throw notFound();
	const scope = organisationScope(env.DB, organisation.id);
	// The server's clock, and what the browser says it is: nothing else of the request is read as a fact.
	const step = { userId: user.id, now: clock.now(), via: viaOf(request.headers) };
	const terms = termsOf(organisation.workModel, organisation.internalTerm);
	const answer = (stepped: Stepped, said: string) =>
		stepped.ok ? done(said) : declined(inTerms(stepped.problem, terms), 409);
	switch (input.intent) {
		case "in": {
			const zone = await zoneOfMember(membership);
			if (!clocksOn(organisation, dayOf(step.now, zone))) return declined(NOT_A_CLOCKER, 403);
			return answer(
				await clockIn(scope, {
					...step,
					zone,
					sitesOn: organisation.sites,
					siteId: input.siteId,
					work: input.work,
				}),
				"You are clocked in.",
			);
		}
		case "break-start":
			return answer(await startBreak(scope, step), "Your break has started.");
		case "break-end":
			return answer(await endBreak(scope, step), "Your break has ended.");
		case "switch":
			return answer(
				await switchWork(scope, { ...step, sitesOn: organisation.sites, work: input.work }),
				"Work switched.",
			);
		case "out":
			return answer(await clockOut(scope, step), "You are clocked out.");
	}
}

export default function Clock({ loaderData, actionData }: Route.ComponentProps) {
	const { state, open, choices, records } = loaderData;
	const busy = useNavigation().state !== "idle";
	const submitting = useSubmitting();
	const now = useNow(open !== null, loaderData.now);
	const [siteId, setSiteId] = useState<string | null>(choices?.siteId ?? null);
	const atSite = open ? open.siteId : siteId;
	const work = choices?.work[atSite ?? NO_SITE_WORK] ?? [];
	const firstWork =
		work.find((option) => option.key.startsWith(choices?.recent ?? " "))?.key ?? work[0]?.key;
	const others = work.filter((option) => option.key !== open?.workKey);

	return (
		<>
			<PageHeading>{label}</PageHeading>
			<PageLead>
				{state === "not-yet"
					? loaderData.from
						? `You clock in and out from ${formatDayWithYear(loaderData.from)}. Until then, fill in your timesheet.`
						: "You do not clock in and out yet."
					: "Clock in when you start and out when you finish. Your time comes from this clock."}
			</PageLead>
			{/* What the last step did, or why it was not made. Always here, so it is read out. */}
			<p role="status" className="mt-4 text-body-medium text-on-surface-variant empty:hidden">
				{actionData?.ok && !busy ? actionData.said : null}
			</p>
			<p role="alert" className="mt-4 text-body-medium text-error empty:hidden">
				{actionData && !actionData.ok && !busy ? actionData.problem : null}
			</p>

			<div className="mt-8 max-w-120">
				{state === "out" && choices && (
					<Form method="post" className="flex flex-col gap-6">
						<input type="hidden" name="intent" value="in" />
						{choices.sites.length > 0 && (
							<Select
								label="Site"
								name="siteId"
								options={choices.sites.map((site) => ({
									id: site.id,
									label: codedName(site.code, site.name),
								}))}
								value={siteId}
								onChange={setSiteId}
								isRequired
							/>
						)}
						{work.length > 1 && (
							<Select
								key={atSite ?? NO_SITE_WORK}
								label="Working on"
								name="work"
								options={work.map((option) => ({ id: option.key, label: option.label }))}
								defaultValue={firstWork}
								isRequired
							/>
						)}
						{work.length === 0 && (choices.sites.length === 0 || siteId !== null) && (
							<p className="text-body-large text-on-surface-variant">
								There is nothing you can put time on here yet. Ask an owner or admin.
							</p>
						)}
						<div>
							<Button type="submit" {...submitting("intent", "in")}>
								Clock in
							</Button>
						</div>
					</Form>
				)}

				{open && (
					<section
						aria-label="Your clock"
						className="flex flex-col gap-2 border-2 border-on-surface px-4 py-5 @sm:px-5"
					>
						<p className="text-label-large text-on-surface-variant">
							{state === "break" ? "On a break" : "Clocked in"}
							{open.day ? `, from ${open.day}` : ""}
							{open.site ? ` at ${open.site}` : ""}
						</p>
						<p role="timer" aria-label="Time since you clocked in" className="text-display-small">
							<Digits value={formatElapsed(elapsedSeconds(open.inAt, now))} />
						</p>
						<p className="text-body-large">
							Since {open.since}
							{state === "break" && open.breakStartedAt !== null
								? `. Break: ${formatElapsed(elapsedSeconds(open.breakStartedAt, now))}`
								: open.work
									? `. Working on ${open.work}`
									: ""}
						</p>
						<div className="mt-3 flex flex-wrap gap-3">
							{state === "break" ? (
								<Form method="post">
									<input type="hidden" name="intent" value="break-end" />
									<Button type="submit" {...submitting("intent", "break-end")}>
										End break
									</Button>
								</Form>
							) : (
								<Form method="post">
									<input type="hidden" name="intent" value="break-start" />
									<Button type="submit" variant="tonal" {...submitting("intent", "break-start")}>
										Start break
									</Button>
								</Form>
							)}
							<Form method="post">
								<input type="hidden" name="intent" value="out" />
								<Button
									type="submit"
									variant={state === "break" ? "outlined" : "filled"}
									{...submitting("intent", "out")}
								>
									Clock out
								</Button>
							</Form>
						</div>
					</section>
				)}

				{state === "in" && others.length > 0 && (
					<Form method="post" className="mt-8 flex flex-col gap-4">
						<input type="hidden" name="intent" value="switch" />
						<Select
							key={open?.workKey ?? ""}
							label="Switch to"
							name="work"
							options={others.map((option) => ({ id: option.key, label: option.label }))}
							defaultValue={others[0]?.key}
							isRequired
							description="The work you are on ends now, and this starts at the same moment."
						/>
						<div>
							<Button type="submit" variant="outlined" {...submitting("intent", "switch")}>
								Switch work
							</Button>
						</div>
					</Form>
				)}
			</div>

			<div className="mt-10 max-w-200">
				<Ledger heading="Today" note={records.length}>
					{records.length === 0 ? (
						<p className="border-t border-outline-variant px-4 py-6 text-body-large text-on-surface-variant @sm:px-5">
							Nothing clocked today.
						</p>
					) : (
						<LedgerRows label="Today's clock records">
							{records.map((record) => (
								<LedgerRow
									key={record.id}
									title={
										<span className="tabular-nums">
											{record.day ? `${record.day}, ` : ""}
											{record.times}
											{record.site ? ` · ${record.site}` : ""}
										</span>
									}
									detail={
										<span className="wrap-anywhere">
											<span className="block">
												Attended {record.attended}, breaks {record.breaks}
												{record.breakTimes.length > 0 ? ` (${record.breakTimes.join(", ")})` : ""}.{" "}
												{record.via}.
											</span>
											{record.entries.map((entry) => (
												<span key={entry.id} className="block tabular-nums">
													{entry.times} {entry.work}
													{entry.overtime ? " (overtime)" : ""}
												</span>
											))}
											{record.flags.map((flag) => (
												<span key={flag} className="block text-on-surface">
													{flag}
												</span>
											))}
										</span>
									}
									value={record.worked}
								/>
							))}
						</LedgerRows>
					)}
				</Ledger>
				<p className="mt-2 max-w-160 text-body-medium text-on-surface-variant">
					The figure at the end of a row is time worked: time attended less the breaks you clocked.
					Times are exact and are never rounded. A record is changed only by a correction.
				</p>
			</div>
		</>
	);
}
