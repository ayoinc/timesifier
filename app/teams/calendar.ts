import { PAGE_PARAM, pageNumberOf } from "~/lib/paging";
import { teamCalendarPath } from "~/shell/destinations";
import { addDays, Day } from "~/time/calendar";
import { calendarDays, monthAfter, monthOf } from "~/timesheet/calendar-sheets";
import { type SheetEntry, totalOf } from "~/timesheet/sheets";

/**
 * What Team › Calendar adds up and how it reads its address (TS-041). Nothing
 * here reads the database, the clock or the page. A day's figure is the sum
 * the Week view makes of the same entries (`totalOf`): an entry belongs whole
 * to the day stored with it, the day it started on where its person is, and
 * a running one counts up to `now`.
 */

/** What the calendar shows at once: a week of seven days, or a month's own days. */
export const TEAM_CALENDAR_SCALES = ["week", "month"] as const;
export type TeamCalendarScale = (typeof TEAM_CALENDAR_SCALES)[number];

const SCALE_PARAM = "scale";
const DATE_PARAM = "date";
const TEAM_PARAM = "team";
const FIELDS = new Set([SCALE_PARAM, DATE_PARAM, TEAM_PARAM, PAGE_PARAM]);

/** What an address of the calendar asks for; what it leaves out is null. */
export interface TeamCalendarQuery {
	scale: TeamCalendarScale;
	/** The day asked for; null for today where the viewer is. */
	date: Day | null;
	/** The team asked for; null for everyone the viewer sees. */
	team: string | null;
	/** The page of people, from 1. */
	page: number;
}

/**
 * Reads the calendar's address, or gives null for one it cannot read, which
 * the page answers with 400: a scale that is neither, a date the calendar
 * does not have, a team named by nothing, or a field that is not one of the
 * four. A page that is not a whole number from 1 is the first.
 */
export function teamCalendarQuery(params: URLSearchParams): TeamCalendarQuery | null {
	for (const name of params.keys()) {
		if (!FIELDS.has(name)) return null;
	}
	const scale = params.get(SCALE_PARAM) ?? "week";
	if (scale !== "week" && scale !== "month") return null;
	const date = params.get(DATE_PARAM);
	if (date !== null && !Day.safeParse(date).success) return null;
	const team = params.get(TEAM_PARAM);
	if (team === "") return null;
	return { scale, date, team, page: pageNumberOf(params) };
}

/**
 * The days the calendar of `scale` shows around `date`: the organisation's
 * week that holds it, or the days of its month, the 1st to the last.
 */
export function teamCalendarDays(scale: TeamCalendarScale, date: Day, weekStartsOn: number): Day[] {
	const { days, month } = calendarDays(scale, date, weekStartsOn);
	return month === null ? days : days.filter((day) => day.startsWith(month.slice(0, 7)));
}

/** An entry with the person it belongs to. */
export type PersonEntry = SheetEntry & { userId: string };

/** One person's time on each of the days asked for, in their order, and the sum of them. All in milliseconds. */
export interface PersonDays {
	days: number[];
	total: number;
}

/**
 * Each person's total on each of `days`, and over all of them, `now` being
 * the instant a running entry is counted up to. An entry on a day that is not
 * among `days` is left out. Somebody with no entry on them is not in the map.
 */
export function dayTotals(
	entries: readonly PersonEntry[],
	days: readonly Day[],
	now: number,
): Map<string, PersonDays> {
	const at = new Map(days.map((day, index) => [day, index]));
	const sorted = new Map<string, PersonEntry[][]>();
	for (const entry of entries) {
		const index = at.get(entry.day);
		if (index === undefined) continue;
		let theirs = sorted.get(entry.userId);
		if (!theirs) {
			theirs = days.map(() => []);
			sorted.set(entry.userId, theirs);
		}
		theirs[index]?.push(entry);
	}
	const totals = new Map<string, PersonDays>();
	for (const [userId, theirs] of sorted) {
		const each = theirs.map((onDay) => totalOf(onDay, now));
		totals.set(userId, { days: each, total: each.reduce((sum, ms) => sum + ms, 0) });
	}
	return totals;
}

/** What the calendar is showing, as its address says it: what the address leaves out is null. */
export interface TeamCalendarView {
	scale: TeamCalendarScale;
	date: Day | null;
	team: string | null;
}

/** Where each control of the calendar leads. A default is always left out, and only the pager keeps the page. */
export interface TeamCalendarSteps {
	previous: string;
	next: string;
	today: string;
	week: string;
	month: string;
	/** The calendar of the team `id`, or of everyone for null. */
	team: (id: string | null) => string;
	/** Page `number` of the people. */
	page: (number: number) => string;
}

/**
 * The address each control writes from `view`, whose first day shown is
 * `first`. Previous and Next go to the first day of the week or the month
 * before or after; Today drops the date; Week and Month keep it; the Team
 * field keeps both.
 */
export function teamCalendarSteps(
	slug: string,
	view: TeamCalendarView,
	first: Day,
): TeamCalendarSteps {
	const { scale, date, team } = view;
	const step = (by: 1 | -1) =>
		scale === "month" ? monthAfter(monthOf(first), by) : addDays(first, by * 7);
	return {
		previous: teamCalendarPath(slug, { scale, date: step(-1), team }),
		next: teamCalendarPath(slug, { scale, date: step(1), team }),
		today: teamCalendarPath(slug, { scale, team }),
		week: teamCalendarPath(slug, { scale: "week", date, team }),
		month: teamCalendarPath(slug, { scale: "month", date, team }),
		team: (id) => teamCalendarPath(slug, { scale, date, team: id }),
		page: (number) => teamCalendarPath(slug, { scale, date, team, page: number }),
	};
}
