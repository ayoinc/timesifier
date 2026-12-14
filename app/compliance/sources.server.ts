import { and, gte, isNotNull, lte, sql } from "drizzle-orm";

import { among, type OrganisationScope } from "~/db";
import type { Day } from "~/time/calendar";
import { hasRealTimes } from "~/time/times-from";

// Where the working time checks read a person's days from (TS-152,
// compliance §3.1). Totals (the averages) read every entry's duration, typed
// hours included, since typed hours have real durations. Instants (rest,
// breaks, night time) read only times Timesifier observed: entries whose
// `times_from` is `timer` or `set`. A day with any time placed (`typed`,
// `import`, `unknown`) is a day whose times were not recorded: instant
// checks skip it, never reading an invented 09:00 start as fact, and it
// neither opens nor clears a finding (owner's answer C6). Attendance records,
// when Attendance lands, cover such a day and make it recorded.

const MS_A_MINUTE = 60_000;

/** A stretch of observed work, in instants. */
export interface Interval {
	start: number;
	end: number;
}

type Entries = OrganisationScope["timeEntries"];
type EntryTable = Parameters<NonNullable<Parameters<Entries["select"]>[0]>>[0];

/** The finished entries of `people`, or of everyone when null, from `from` to `to`. */
const finishedOf = (people: readonly string[] | null, from: Day, to: Day) => (e: EntryTable) =>
	and(
		people === null ? undefined : among(e.userId, people),
		gte(e.spentOn, from),
		lte(e.spentOn, to),
		isNotNull(e.endedAt),
	);

/** One person's day: the minutes they worked, and whether its times were recorded. */
export interface DayTotal {
	minutes: number;
	/** Whether some of its time has a start Timesifier placed and no record covers it. */
	notRecorded: boolean;
}

/**
 * Each of `people`'s days from `from` to `to` that holds finished time, or
 * everyone's of the organisation when `people` is null, leavers' too:
 * minutes worked, every entry counted, and whether the times were recorded.
 * One statement, whatever the number of days.
 */
export async function dayTotalsOf(
	scope: OrganisationScope,
	people: readonly string[] | null,
	from: Day,
	to: Day,
): Promise<Map<string, Map<Day, DayTotal>>> {
	const result = new Map<string, Map<Day, DayTotal>>();
	if (people?.length === 0 || from > to) return result;
	const lines = await scope.timeEntries.sums(
		(e) => ({ userId: e.userId, spentOn: e.spentOn }),
		(e) => ({
			ms: sql<number>`${e.endedAt} - ${e.startedAt}`,
			// The real times, `REAL_TIMES`, as a fixed comparison: a list goes to D1 by `among` (decision 40).
			placed: sql<number>`CASE WHEN ${e.timesFrom} = 'timer' OR ${e.timesFrom} = 'set' THEN 0 ELSE 1 END`,
		}),
		[["userId", "spentOn"]],
		finishedOf(people, from, to),
	);
	for (const line of lines) {
		const userId = String(line.userId);
		const days = result.get(userId) ?? new Map<Day, DayTotal>();
		days.set(String(line.spentOn), {
			minutes: Math.round(line.ms / MS_A_MINUTE),
			notRecorded: line.placed > 0,
		});
		result.set(userId, days);
	}
	return result;
}

/** The days of `totals` whose times were not recorded, by person. */
export function notRecordedOf(
	totals: ReadonlyMap<string, ReadonlyMap<Day, DayTotal>>,
): Map<string, Set<Day>> {
	const result = new Map<string, Set<Day>>();
	for (const [userId, days] of totals) {
		const placed = new Set([...days].filter(([, day]) => day.notRecorded).map(([day]) => day));
		if (placed.size > 0) result.set(userId, placed);
	}
	return result;
}

/**
 * The observed work of `people` from `from` to `to`, by person and day, for
 * the checks of instants: only days whose times were all recorded. A day with
 * any placed time is left out whole, so a check sees nothing of it.
 */
export async function instantsOf(
	scope: OrganisationScope,
	people: readonly string[],
	from: Day,
	to: Day,
): Promise<Map<string, Map<Day, Interval[]>>> {
	const result = new Map<string, Map<Day, Interval[]>>();
	if (people.length === 0 || from > to) return result;
	const rows = await scope.timeEntries.select(finishedOf(people, from, to), {
		orderBy: (e) => [e.startedAt],
	});
	const placed = new Set<string>();
	for (const row of rows) {
		if (!row.endedAt) continue;
		if (!hasRealTimes(row.timesFrom)) {
			placed.add(`${row.userId} ${row.spentOn}`);
			continue;
		}
		const days = result.get(row.userId) ?? new Map<Day, Interval[]>();
		const intervals = days.get(row.spentOn) ?? [];
		intervals.push({ start: row.startedAt.getTime(), end: row.endedAt.getTime() });
		days.set(row.spentOn, intervals);
		result.set(row.userId, days);
	}
	for (const key of placed) {
		const [userId, day] = key.split(" ") as [string, Day];
		result.get(userId)?.delete(day);
	}
	return result;
}
