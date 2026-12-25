import { env } from "cloudflare:workers";
import { and, asc, desc, eq, gte, lte } from "drizzle-orm";

import { type PersonPlan, plansOf, total } from "~/allocations/allocations.server";
import type { HeldWeek, PartStatus } from "~/approvals/parts";
import { partsOf } from "~/approvals/parts.server";
import {
	among,
	type Filter,
	type OrganisationScope,
	organisationScope,
	type ScopedAccessor,
} from "~/db";
import { type DayKind, dayLabel } from "~/leave/days";
import { daysOf } from "~/leave/leave.server";
import type { DayRule } from "~/leave/rules";
import { dayRulesOf } from "~/leave/rules.server";
import type { LockNotice, LockReason } from "~/locks/locks";
import { heldWeeksOn, lockNoticeOf, lockReasonsOn } from "~/locks/locks.server";
import type { Membership } from "~/organisations/membership.server";
import {
	type PeriodDays,
	PeriodStatus,
	periodAfter,
	periodContaining,
	periodOfWeek,
} from "~/periods/periods";
import { lineKey } from "~/projects/work-packages";
import { packageRules } from "~/projects/work-packages.server";
import { hoursLabel } from "~/schedules/schedules";
import { addDays, type Day, dayOf, daysFrom } from "~/time/calendar";
import { runningEntry } from "~/time/entries.server";
import { zoneOfMember } from "~/time/zones.server";

import { calendarDays, type DayStatus } from "./calendar-sheets";
import { copySourceDay, copySourceWeek } from "./copy.server";
import type { GettingStarted } from "./GettingStarted";
import { gettingStarted, type Marks } from "./getting-started.server";

import {
	durationOf,
	HISTORY_LENGTH,
	type HistoryRow,
	historyRows,
	type PeriodState,
	periodState,
	type SheetEntry,
	totalOf,
	type WeekSheet,
	weekSheet,
} from "./sheets";
import type { CalendarScale, Zoom } from "./views";
import type { ChosenView } from "./views.server";
import { type YearSheet, yearSheet } from "./year-sheet";

/**
 * What the views of Timesheet read (TS-012a, TS-013, TS-046, TS-052, TS-056). Every
 * query is the person's own entries, periods and time shares: these pages show
 * nobody else's time, whatever the role (TS-013, "Who may"; TS-116).
 */

type TimeEntries = OrganisationScope["timeEntries"] extends ScopedAccessor<infer T> ? T : never;

/**
 * The entries of `userId` whose day is from `first` to `last` (TS-111). The
 * organisation, the person and the day are the columns of the index
 * `time_entries_organisation_id_user_id_spent_on_idx`, in its order, so the
 * query is answered from it (TS-013).
 */
export function onDays(userId: string, first: Day, last: Day): Filter<TimeEntries> {
	return (e) => and(eq(e.userId, userId), gte(e.spentOn, first), lte(e.spentOn, last));
}

/** The entries of `userId` whose day is from `first` to `last`, earliest first, as the sheets read them. */
export async function entriesOn(
	scope: OrganisationScope,
	userId: string,
	first: Day,
	last: Day,
): Promise<SheetEntry[]> {
	const rows = await scope.timeEntries.select(onDays(userId, first, last), {
		orderBy: (e) => [asc(e.startedAt)],
	});
	return rows.map(toSheetEntry);
}

export function toSheetEntry(row: TimeEntries["$inferSelect"]): SheetEntry {
	return {
		id: row.id,
		projectId: row.projectId,
		description: row.description,
		startedAt: row.startedAt.getTime(),
		endedAt: row.endedAt?.getTime() ?? null,
		overtime: row.overtime,
		day: row.spentOn,
		workPackageId: row.workPackageId,
	};
}

/** A project as the views name it, its code first (TS-115a). An archived one is still named (TS-013). */
export interface ProjectName {
	id: string;
	name: string;
	code: string | null;
	archived: boolean;
}

/** Every project of the organisation, by name: the active ones are offered, all are named. */
async function projectsOf(scope: OrganisationScope): Promise<ProjectName[]> {
	const rows = await scope.projects.select(undefined, { orderBy: (p) => [asc(p.nameKey)] });
	return rows.map(({ id, name, code, archivedAt }) => ({
		id,
		name,
		code,
		archived: archivedAt !== null,
	}));
}

/** The period of `userId` that starts on `startsOn`, once it has been submitted; null before. */
export async function periodOf(scope: OrganisationScope, userId: string, startsOn: Day) {
	// Found by range, so a week drawn after the day weeks start on changed finds its period (TR-12).
	const week = { startsOn, endsOn: addDays(startsOn, 6) };
	const rows = await scope.periods.select((p) =>
		and(eq(p.userId, userId), lte(p.startsOn, week.endsOn), gte(p.endsOn, week.startsOn)),
	);
	const { row: period } = periodOfWeek(rows, week);
	if (!period) return null;
	return {
		...period,
		status: PeriodStatus.parse(period.status),
		parts: await submissionParts(scope, period.id),
	};
}

/** One part of a week held in parts (TS-117), as its person sees it on their timesheet. */
export interface SubmissionPart {
	/** The project's name; null for the line part, the rest of the week. */
	project: string | null;
	status: PartStatus;
	/** The reason given with its return, while it stands returned. */
	comment: string | null;
}

/**
 * The parts of the period `periodId`, the line part first, then by project
 * name, as Approvals lists them; null for a week decided whole.
 */
async function submissionParts(
	scope: OrganisationScope,
	periodId: string,
): Promise<SubmissionPart[] | null> {
	const parts = (await partsOf(scope, [periodId])).get(periodId);
	if (!parts) return null;
	const ids = parts.flatMap((p) => (p.projectId === null ? [] : [p.projectId]));
	const names = new Map(
		ids.length === 0
			? []
			: (await scope.projects.select((p) => among(p.id, ids))).map((p) => [p.id, p.name]),
	);
	return parts
		.map((p) => ({
			project: p.projectId === null ? null : (names.get(p.projectId) ?? ""),
			status: p.status as PartStatus,
			comment: p.status === "returned" ? p.comment : null,
		}))
		.sort((a, b) =>
			a.project === null ? -1 : b.project === null ? 1 : a.project.localeCompare(b.project, "en"),
		);
}

/** What every view shows: the projects, and the person's running entry for the timer. */
async function common(scope: OrganisationScope, userId: string) {
	const [projects, running] = await Promise.all([projectsOf(scope), runningEntry(scope, userId)]);
	return { projects, running: running ? toSheetEntry(running) : null };
}

/** What every view of Timesheet is given. */
export interface TimesheetBase {
	/** The zone the person's days are counted in. */
	zone: string;
	/** The time of the request. */
	now: number;
	today: Day;
	/** Every project of the organisation, by name; an archived one is named, not offered. */
	projects: ProjectName[];
	/** The person's running entry, wherever it started, for the timer. */
	running: SheetEntry | null;
	/** The weekday the organisation's weeks start on, 0 for Sunday: the browser draws a period from it before the server answers (TS-114). */
	weekStartsOn: number;
}

/**
 * Why each locked day of those a view shows is locked, by day; a day that is
 * not locked is not here. Track time opened on one of these days reads it from
 * the page instead of asking the server (TS-114).
 */
export type LockReasons = Partial<Record<Day, LockReason>>;

/** Where a period stands, and what its one submission action reads (TS-046): the Day, Week and Calendar views'. */
export interface PeriodSubmission {
	period: PeriodDays;
	state: PeriodState;
	status: PeriodStatus | null;
	/** Why it was returned, while it stands returned. */
	comment: string | null;
	/** Whether a timer runs on a day of the week: the week cannot be submitted while one does. */
	runsInWeek: boolean;
	/** Whether the week has begun: a week to come cannot be submitted. */
	started: boolean;
	/** The days of the week over their limit: the week cannot be submitted until each is corrected (TS-090). */
	over: DayRule[];
	/** Whether the lock date has reached a day of a returned week, which holds it until the date moves back (TR-07). */
	heldByLock?: boolean;
	/** Its parts, each decided apart (TS-117); null for a week decided whole. */
	parts: SubmissionPart[] | null;
}

/** One day of the person's week as leave sees it (TS-061). */
export interface DayAway {
	day: Day;
	/** What the day is: leave, a public holiday, a day not worked, or a working day. */
	kind: DayKind["kind"];
	/** Its name: "Annual leave", "Annual leave (half day)", the holiday's name, "Not a working day"; null for a working day. */
	label: string | null;
	/** The minutes expected of the person on it. */
	expectedMinutes: number;
	/** Its start and finish as the person's schedule sets them, "09:00–17:30" (TS-097); null on a day not worked or taken whole. */
	hours: string | null;
	/** The same, in minutes after midnight, for the calendar's working hours band; null as `hours` is. */
	band: { start: number; finish: number } | null;
}

/** The person's week as leave sees it: each day, and the minutes expected over it. */
export interface WeekAway {
	days: DayAway[];
	expectedMinutes: number;
}

async function weekAway(
	scope: OrganisationScope,
	userId: string,
	period: PeriodDays,
): Promise<WeekAway> {
	const statuses = await daysOf(scope, userId, period.startsOn, period.endsOn);
	return {
		days: statuses.map((status) => ({
			day: status.day,
			kind: status.is.kind,
			label: dayLabel(status),
			expectedMinutes: status.expectedMinutes,
			hours: status.hours && status.expectedMinutes > 0 ? hoursLabel(status.hours) : null,
			band:
				status.hours && status.expectedMinutes > 0
					? { start: status.hours.start, finish: status.hours.finish }
					: null,
		})),
		expectedMinutes: statuses.reduce((sum, s) => sum + s.expectedMinutes, 0),
	};
}

export interface DayData extends TimesheetBase {
	view: "day";
	day: Day;
	/** The day's entries, earliest first. */
	entries: SheetEntry[];
	total: number;
	/** Whether the day is in a submitted or approved period, or on or before the lock date. */
	locked: boolean;
	/** Why the day is locked, or null when it is not (`app/locks/locks.ts`). */
	lockReason: LockReason | null;
	/** Why each locked day of the period is locked. */
	lockReasons: LockReasons;
	/** The period, when it is returned and held in parts, with the parts not back with the person (TS-117b). */
	heldWeeks: HeldWeek[];
	/** The organisation's lock date and its reason, or null when it has none (TS-065). */
	lockDate: LockNotice | null;
	/** The seven days of the period the day is in, each with its total, and the period's: the Week view's sums (TS-056). */
	week: Pick<WeekSheet, "days" | "total">;
	/** The period the day is in, for the submission in the view's header row (TS-056, W29). */
	submission: PeriodSubmission;
	/** The steps of getting started and whether each is done, or null when the list is not shown (TS-056). */
	gettingStarted: GettingStarted | null;
	/** The days of the period as leave sees them, and the time expected over it (TS-061). */
	away: WeekAway;
	/** Each day of the period with its limit, what is left and what is over (TS-090). */
	rules: DayRule[];
	/**
	 * The day an empty, open day copies its entries from (taste HT-F): the last
	 * working day with time in the three weeks before; null when the day has
	 * time, is locked or takes none, or there is nothing to copy.
	 */
	copyFrom: Day | null;
	/**
	 * Why an empty day that takes time has nothing to copy (sweep S2-13): it is
	 * yet to come, or no working day of the three weeks before has time. Null
	 * when it can copy, and when it has time or takes none, where the copy is
	 * not offered at all.
	 */
	copyRefusal: string | null;
}

export interface WeekData extends TimesheetBase, PeriodSubmission {
	view: "week";
	days: Day[];
	sheet: WeekSheet;
	/** The lines (`lineKey`) with time in the week before that still take time, which "Copy last week's rows" adds (TS-052, TS-115b). */
	lastWeekLines: string[];
	/**
	 * Why the week's hours cannot be copied from a week of the three before
	 * (taste HT-F, sweep S2-13): it has not begun, its days so far are locked, or
	 * none of the three has time. Null when it can.
	 */
	copyWeekRefusal: string | null;
	/** The days of the week in a submitted or approved period, or on or before the lock date. */
	lockedDays: Day[];
	/** Why each of them is locked. */
	lockReasons: LockReasons;
	/** The week, when it is returned and held in parts, with the parts not back with the person (TS-117b). */
	heldWeeks: HeldWeek[];
	/** The organisation's lock date and its reason, or null when it has none (TS-065). */
	lockDate: LockNotice | null;
	/** The days of the week as leave sees them, and the time expected over it (TS-061). */
	away: WeekAway;
	/** Each day of the week with its limit, what is left and what is over (TS-090). */
	rules: DayRule[];
	/**
	 * The person's time shares over the week, one per line, each beside the
	 * time tracked on it (TS-116, decision 78). Empty when they have none.
	 */
	plans: LinePlan[];
}

/** One line of a person's time shares over a week, beside the time tracked on it (TS-116). */
export interface LinePlan {
	/** The share's line (`lineKey`): its project and work package, or the project alone for a whole-project share. */
	line: string;
	projectId: string;
	workPackageId: string | null;
	/** The whole minutes the line's shares plan over the week: a share changed during the week is two shares of one line. */
	plannedMinutes: number;
	/** The time on the line that week: on its work package, or on every line of the project for a whole-project share. */
	trackedSeconds: number;
}

export interface HistoryData extends TimesheetBase {
	view: "history";
	rows: HistoryRow[];
}

export interface CalendarData extends TimesheetBase {
	view: "calendar";
	scale: CalendarScale;
	zoom: Zoom;
	/** The day the calendar is on: the address's, or today. */
	date: Day;
	/** The days shown: one period, the periods that cover the month, or the year's own days (`calendarDays`). */
	days: Day[];
	/** The first day of the month shown, on the month's scale. */
	month: Day | null;
	/**
	 * The year's figures, on the year's scale (TS-039); null on the others. A
	 * year is answered with its totals alone: it has no entries here, and its
	 * locks, leave, day rules and submission are not read and are empty.
	 */
	year: YearSheet | null;
	/**
	 * The entries that start on the days shown, and those that start the day
	 * before and may run past its midnight onto the first of them: the views
	 * add up only the first, and draw both.
	 */
	entries: SheetEntry[];
	/** The days shown that are in a submitted or approved period. */
	lockedDays: Day[];
	/** Why each of them is locked. */
	lockReasons: LockReasons;
	/** The returned weeks held in parts among the days shown, with the parts not back with the person (TS-117b). */
	heldWeeks: HeldWeek[];
	/** The days shown as leave sees them (TS-061), which Track time reads as the Day view does. */
	away: WeekAway;
	/** What each day is besides its time: leave, a public holiday or a day not worked, muted when nothing is expected on it. */
	statuses: Partial<Record<Day, DayStatus>>;
	/** Each day shown with its limit, what is left and what is over (TS-090). */
	rules: DayRule[];
	/** The period shown and its submission, on the week's scale; null on the month's, which shows several. */
	submission: PeriodSubmission | null;
}

export type TimesheetData = DayData | WeekData | CalendarData | HistoryData;

/**
 * The data of the view `chosen` for the person behind `membership`, at `now`.
 * `marks` are what their browser holds of getting started.
 */
export async function timesheetData(
	membership: Membership,
	chosen: ChosenView,
	now: number,
	marks: Marks,
): Promise<TimesheetData> {
	const { user, organisation } = membership;
	const scope = organisationScope(env.DB, organisation.id);
	const zone = await zoneOfMember(membership);
	const today = dayOf(now, zone);
	const { projects, running } = await common(scope, user.id);
	const base: TimesheetBase = {
		zone,
		now,
		today,
		projects,
		running,
		weekStartsOn: organisation.weekStartsOn,
	};

	switch (chosen.view) {
		case "day": {
			const day = chosen.day ?? today;
			const period = periodContaining(day, organisation.weekStartsOn);
			const [ofDay, steps] = await Promise.all([
				dayData(scope, user.id, day, period, zone, now),
				gettingStarted(scope, user.id, {
					hasActiveProject: projects.some((p) => !p.archived),
					weekOpened: marks.week,
					putAway: marks.away,
				}),
			]);
			return { ...base, ...ofDay, gettingStarted: steps };
		}
		case "week": {
			const period = periodContaining(chosen.start ?? today, organisation.weekStartsOn);
			return {
				...base,
				...(await weekData(scope, user.id, period, zone, now, projects, organisation.weekStartsOn)),
			};
		}
		case "calendar": {
			const date = chosen.date ?? today;
			const { days, month } = calendarDays(chosen.scale, date, organisation.weekStartsOn);
			const first = days[0] as Day;
			const last = days.at(-1) as Day;
			if (chosen.scale === "year") {
				// One statement, the person's entries whose stored day is in the year,
				// added up here: the browser is sent the totals and no entry.
				const ofYear = await entriesOn(scope, user.id, first, last);
				return {
					...base,
					view: "calendar",
					scale: chosen.scale,
					zoom: chosen.zoom,
					date,
					days,
					month: null,
					year: yearSheet(
						ofYear,
						first,
						now,
						projects.map((p) => p.id),
					),
					entries: [],
					lockedDays: [],
					lockReasons: {},
					heldWeeks: [],
					away: { days: [], expectedMinutes: 0 },
					statuses: {},
					rules: [],
					submission: null,
				};
			}
			const [entries, reasons, away, heldWeeks] = await Promise.all([
				entriesOn(scope, user.id, addDays(first, -1), last),
				lockReasonsOn(scope, user.id, days),
				weekAway(scope, user.id, { startsOn: first, endsOn: last }),
				heldWeeksOn(scope, user.id, days, zone),
			]);
			const period = month === null ? { startsOn: first, endsOn: last } : null;
			const [rules, row] = await Promise.all([
				dayRulesOf(scope, user.id, days, entries, now),
				period ? periodOf(scope, user.id, period.startsOn) : null,
			]);
			return {
				...base,
				view: "calendar",
				scale: chosen.scale,
				zoom: chosen.zoom,
				date,
				days,
				month,
				year: null,
				entries,
				lockedDays: days.filter((day) => reasons.has(day)),
				lockReasons: Object.fromEntries(reasons),
				heldWeeks,
				away,
				statuses: Object.fromEntries(
					away.days.flatMap(({ day, label, expectedMinutes }) =>
						label === null ? [] : [[day, { label, quiet: expectedMinutes === 0 }]],
					),
				),
				rules,
				submission: period ? submissionOf(period, row, entries, rules, zone, now) : null,
			};
		}
		case "history": {
			const current = periodContaining(today, organisation.weekStartsOn);
			return { ...base, ...(await historyData(scope, user.id, current, now)) };
		}
	}
}

/**
 * The entries of `userId` in `period`, each of its days with its limit, and
 * where the period stands. The Week view and the Day view read all three from
 * here, so the totals, the limits and the submission each shows are the same.
 */
async function periodWithEntries(
	scope: OrganisationScope,
	userId: string,
	period: PeriodDays,
	zone: string,
	now: number,
): Promise<{ entries: SheetEntry[]; rules: DayRule[]; submission: PeriodSubmission }> {
	const days = daysFrom(period.startsOn, period.endsOn);
	const [entries, row, locks] = await Promise.all([
		entriesOn(scope, userId, period.startsOn, period.endsOn),
		periodOf(scope, userId, period.startsOn),
		lockReasonsOn(scope, userId, days, { now }),
	]);
	const rules = await dayRulesOf(scope, userId, days, entries, now);
	const submission = submissionOf(period, row, entries, rules, zone, now);
	submission.heldByLock =
		submission.state === "returned" && [...locks.values()].includes("locked-through");
	return { entries, rules, submission };
}

/** Where `period` stands, given its row of `periods` (null before it is submitted), the entries read around it and its days' limits. */
function submissionOf(
	period: PeriodDays,
	row: { status: PeriodStatus; comment: string | null; parts: SubmissionPart[] | null } | null,
	entries: readonly SheetEntry[],
	rules: readonly DayRule[],
	zone: string,
	now: number,
): PeriodSubmission {
	const status = row?.status ?? null;
	const inPeriod = (day: Day) => period.startsOn <= day && day <= period.endsOn;
	return {
		period,
		state: periodState(status),
		status,
		comment: row?.status === "returned" ? row.comment : null,
		parts: row?.parts ?? null,
		runsInWeek: entries.some((entry) => entry.endedAt === null && inPeriod(entry.day)),
		started: period.startsOn <= dayOf(now, zone),
		over: rules.filter((rule) => rule.overMinutes > 0 && inPeriod(rule.day)),
	};
}

async function dayData(
	scope: OrganisationScope,
	userId: string,
	day: Day,
	period: PeriodDays,
	zone: string,
	now: number,
): Promise<Omit<DayData, keyof TimesheetBase | "gettingStarted">> {
	const [{ entries: ofPeriod, rules, submission }, reasons, lockDate, away] = await Promise.all([
		periodWithEntries(scope, userId, period, zone, now),
		lockReasonsOn(scope, userId, daysFrom(period.startsOn, period.endsOn)),
		lockNoticeOf(scope.organisationId),
		weekAway(scope, userId, period),
	]);
	const entries = ofPeriod.filter((entry) => entry.day === day);
	const heldWeeks =
		submission.state === "returned"
			? await heldWeeksOn(scope, userId, daysFrom(period.startsOn, period.endsOn), zone)
			: [];
	const { days, total } = weekSheet(ofPeriod, daysFrom(period.startsOn, period.endsOn), now);
	const rule = rules.find((r) => r.day === day);
	const fits =
		entries.length === 0 &&
		!reasons.has(day) &&
		rule?.closedReason == null &&
		rule?.leftMinutes !== 0;
	const begun = day <= dayOf(now, zone);
	const source = fits && begun ? await copySourceDay(scope, userId, day) : null;
	return {
		copyFrom: source?.day ?? null,
		copyRefusal:
			!fits || source
				? null
				: begun
					? "No working day in the last three weeks has time to copy."
					: "A day's entries can be copied once the day has come.",
		view: "day" as const,
		day,
		entries,
		total: totalOf(entries, now),
		locked: reasons.has(day),
		lockReason: reasons.get(day) ?? null,
		lockReasons: Object.fromEntries(reasons),
		heldWeeks,
		lockDate,
		week: { days, total },
		submission,
		away,
		rules,
	};
}

async function weekData(
	scope: OrganisationScope,
	userId: string,
	period: PeriodDays,
	zone: string,
	now: number,
	projects: readonly ProjectName[],
	weekStartsOn: number,
): Promise<Omit<WeekData, keyof TimesheetBase>> {
	const days = daysFrom(period.startsOn, period.endsOn);
	const before = periodAfter(period, -1);
	const [{ entries, rules, submission }, previous, reasons, lockDate, away, plans] =
		await Promise.all([
			periodWithEntries(scope, userId, period, zone, now),
			entriesOn(scope, userId, before.startsOn, before.endsOn),
			lockReasonsOn(scope, userId, days),
			lockNoticeOf(scope.organisationId),
			weekAway(scope, userId, period),
			plansOf(scope, [userId], period.startsOn, period.endsOn, weekStartsOn),
		]);
	const active = new Set(projects.filter((p) => !p.archived).map((p) => p.id));
	const packages = await packageRules(scope, [...new Set(previous.map((e) => e.projectId))]);
	const today = dayOf(now, zone);
	const open = days.some((day) => !reasons.has(day) && day <= today);
	const source = open ? await copySourceWeek(scope, userId, period) : null;
	const projectOrder = projects.map((p) => p.id);
	const sheet = weekSheet(entries, days, now, { projectOrder });
	const heldWeeks =
		submission.state === "returned" ? await heldWeeksOn(scope, userId, days, zone) : [];
	return {
		view: "week" as const,
		copyWeekRefusal:
			period.startsOn > today
				? "Hours can be copied once the week has begun."
				: !open
					? "The week's days so far are locked."
					: source === null
						? "No week in the last three has time to copy."
						: null,
		...submission,
		days,
		sheet,
		// Each project and work package of the week before that still takes time (TS-115b).
		lastWeekLines: [
			...new Set(
				previous
					.filter(
						(e) =>
							active.has(e.projectId) &&
							(e.workPackageId === null
								? !packages.required(e.projectId)
								: packages.open(e.projectId, e.workPackageId) !== null),
					)
					.map((e) => lineKey(e.projectId, e.workPackageId)),
			),
		],
		lockedDays: days.filter((day) => reasons.has(day)),
		lockReasons: Object.fromEntries(reasons),
		heldWeeks,
		lockDate,
		away,
		rules,
		plans: linePlans(plans.get(userId), sheet, projectOrder),
	};
}

/**
 * The person's shares over the week, one per line, in the grid's order of
 * projects (TS-116, decision 78). What each tracked is read from the week's
 * grid, so it is the same time its rows add up: a work package's rows, or every
 * row of the project for a whole-project share, overtime included.
 */
function linePlans(
	plan: PersonPlan | undefined,
	sheet: WeekSheet,
	projectOrder: readonly string[],
): LinePlan[] {
	const byLine = new Map<string, LinePlan>();
	for (const { share, planned } of plan?.shares ?? []) {
		const line = lineKey(share.projectId, share.workPackageId);
		const known = byLine.get(line);
		if (known) {
			known.plannedMinutes += total(planned);
			continue;
		}
		const tracked = sheet.rows
			.filter(
				(row) =>
					row.projectId === share.projectId &&
					(share.workPackageId === null || row.workPackageId === share.workPackageId),
			)
			.reduce((sum, row) => sum + row.total, 0);
		byLine.set(line, {
			line,
			projectId: share.projectId,
			workPackageId: share.workPackageId,
			plannedMinutes: total(planned),
			trackedSeconds: Math.floor(tracked / 1000),
		});
	}
	const rank = (projectId: string) => {
		const at = projectOrder.indexOf(projectId);
		return at === -1 ? projectOrder.length : at;
	};
	return [...byLine.values()].sort(
		(a, b) => rank(a.projectId) - rank(b.projectId) || a.line.localeCompare(b.line),
	);
}

async function historyData(
	scope: OrganisationScope,
	userId: string,
	current: PeriodDays,
	now: number,
): Promise<Omit<HistoryData, keyof TimesheetBase>> {
	const oldest = periodAfter(current, -(HISTORY_LENGTH - 1));
	const [entries, periods] = await Promise.all([
		entriesOn(scope, userId, oldest.startsOn, current.endsOn),
		scope.periods.select((p) => and(eq(p.userId, userId), gte(p.startsOn, oldest.startsOn)), {
			orderBy: (p) => [desc(p.startsOn)],
		}),
	]);
	return {
		view: "history" as const,
		rows: historyRows(
			current,
			periods.map((p) => ({ ...p, status: PeriodStatus.parse(p.status) })),
			entries,
			now,
		),
	};
}

/**
 * What the Track time sheet needs to offer a day (taste HT-C): the sheet opens
 * over any page of the organisation, so it reads this itself, for the date
 * chosen in it. The projects (an archived one is named, not offered), and the
 * day as the rules see it: whether it is locked and why, and its limit
 * (TS-090), so the sheet says what is left and holds back what the server
 * would refuse.
 */
export interface TrackDay {
	today: Day;
	day: Day;
	projects: ProjectName[];
	rule: DayRule | null;
	lockReason: LockReason | null;
	/** The day's week, when it is returned and held in parts, with the parts not back with the person (TS-117b). */
	heldWeeks: HeldWeek[];
}

export async function trackDayData(
	membership: Membership,
	day: Day | null,
	now: number,
): Promise<TrackDay> {
	const { user, organisation } = membership;
	const scope = organisationScope(env.DB, organisation.id);
	const zone = await zoneOfMember(membership);
	const today = dayOf(now, zone);
	const shown = day ?? today;
	const [projects, entries, reasons, heldWeeks] = await Promise.all([
		projectsOf(scope),
		entriesOn(scope, user.id, shown, shown),
		lockReasonsOn(scope, user.id, [shown]),
		heldWeeksOn(scope, user.id, [shown], zone),
	]);
	const [rule] = await dayRulesOf(scope, user.id, [shown], entries, now);
	return {
		today,
		day: shown,
		projects,
		rule: rule ?? null,
		lockReason: reasons.get(shown) ?? null,
		heldWeeks,
	};
}

/** One day of the month the day title's picker shows (taste HT-D): its total, for its dot and its name. */
export interface PickerMonth {
	today: Day;
	/** The month's first day. */
	month: Day;
	/** The days of the weeks that hold the month, with the time that starts on each. */
	days: { day: Day; total: number; inMonth: boolean }[];
}

export async function pickerMonthData(
	membership: Membership,
	date: Day | null,
	now: number,
): Promise<PickerMonth> {
	const { user, organisation } = membership;
	const scope = organisationScope(env.DB, organisation.id);
	const zone = await zoneOfMember(membership);
	const today = dayOf(now, zone);
	const { days, month } = calendarDays("month", date ?? today, organisation.weekStartsOn);
	const first = days[0] as Day;
	const last = days.at(-1) as Day;
	const entries = await entriesOn(scope, user.id, first, last);
	const shownMonth = month as Day;
	const totals = new Map<Day, number>();
	for (const entry of entries) {
		totals.set(entry.day, (totals.get(entry.day) ?? 0) + durationOf(entry, now));
	}
	return {
		today,
		month: shownMonth,
		days: days.map((d) => ({
			day: d,
			total: totals.get(d) ?? 0,
			inMonth: d.slice(0, 7) === shownMonth.slice(0, 7),
		})),
	};
}
