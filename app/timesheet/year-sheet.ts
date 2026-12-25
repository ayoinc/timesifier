import type { Day } from "~/time/calendar";

import { durationOf, type SheetEntry } from "./sheets";

/**
 * What the month's "By project" sheet and the year view add up (TS-039).
 * Like `sheets.ts`, nothing here reads the database or the clock. An entry
 * belongs whole to its stored day (decision 26), which alone decides the
 * month and the year it is counted in; a running entry counts up to `now`.
 * Regular time and overtime are counted together, as the month's total does.
 */

/** One project's time over some days. */
export interface ProjectTotal {
	projectId: string;
	total: number;
}

/**
 * Each project's total over the entries whose stored day is from `first` to
 * `last`, the most time first. A project has a total if it has an entry on
 * those days, whatever its length. Two equal totals keep the order of
 * `projectOrder`, the projects by name; one it does not name comes last.
 */
export function projectTotals(
	entries: readonly SheetEntry[],
	first: Day,
	last: Day,
	now: number,
	projectOrder: readonly string[] = [],
): ProjectTotal[] {
	const totals = new Map<string, number>();
	for (const entry of entries) {
		if (entry.day < first || entry.day > last) continue;
		totals.set(entry.projectId, (totals.get(entry.projectId) ?? 0) + durationOf(entry, now));
	}
	const places = new Map(projectOrder.map((id, at) => [id, at]));
	const place = (id: string) => places.get(id) ?? Number.MAX_SAFE_INTEGER;
	return [...totals]
		.map(([projectId, total]) => ({ projectId, total }))
		.sort(
			(a, b) =>
				b.total - a.total ||
				place(a.projectId) - place(b.projectId) ||
				a.projectId.localeCompare(b.projectId),
		);
}

export interface YearSheet {
	/** The first day of the year. */
	year: Day;
	/** The twelve months, January first, each by its first day with the time of its own days. */
	months: { month: Day; total: number }[];
	/** Each project with an entry in the year, the most time first. */
	projects: ProjectTotal[];
	/** The sum of the months. */
	total: number;
}

/**
 * The year view's figures for the calendar year `year` is in: all twelve
 * months, one with no time at nothing, the projects' totals and the year's.
 */
export function yearSheet(
	entries: readonly SheetEntry[],
	year: Day,
	now: number,
	projectOrder: readonly string[] = [],
): YearSheet {
	const prefix = year.slice(0, 5);
	const months = Array.from({ length: 12 }, (_, at) => ({
		month: `${prefix}${String(at + 1).padStart(2, "0")}-01`,
		total: 0,
	}));
	for (const entry of entries) {
		if (!entry.day.startsWith(prefix)) continue;
		const month = months[Number(entry.day.slice(5, 7)) - 1];
		if (month) month.total += durationOf(entry, now);
	}
	return {
		year: `${prefix}01-01`,
		months,
		projects: projectTotals(entries, `${prefix}01-01`, `${prefix}12-31`, now, projectOrder),
		total: months.reduce((sum, each) => sum + each.total, 0),
	};
}
