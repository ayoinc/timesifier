// The instants of the time matrix (TS-124b, decision 81), worked out from the
// day it runs, so none of them is ever in the past. Each keeps the meaning the
// matrix gave it in TS-124: the next Sunday early and late, the Monday after it
// early, the next month's end and the next one on a Saturday, the next year's
// end and start, and either side of London's next clocks going back and going
// forward, which `Intl` finds rather than a table.
//
//   node scripts/time-matrix-instants.ts [<now>]
//
// prints one line an instant, the instant then what it stands for, each after
// `now` (an ISO 8601 instant; the real clock's without one).
// scripts/time-matrix.sh runs it.

export type MatrixInstant = { instant: string; meaning: string };

const HOUR = 3_600_000;
const MINUTE = 60_000;

/** Midnight UTC of the day `days` after the one `at` falls on. */
function dayAfter(at: Date, days: number): Date {
	return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() + days));
}

/** The instant `minutes` past midnight UTC of `day`. */
function at(day: Date, minutes: number): Date {
	return new Date(day.getTime() + minutes * MINUTE);
}

const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const londonOffset = new Intl.DateTimeFormat("en-GB", {
	timeZone: "Europe/London",
	timeZoneName: "shortOffset",
});

/**
 * The first instant after `from` at which London's clocks change to or from
 * summer time: `forward` to it, or back from it. London changes once a year
 * each way, so it is within a year and a day.
 */
function londonChange(from: number, forward: boolean): number {
	// Intl names London's offset "GMT+0" (or "GMT") in winter and "GMT+1" in summer.
	const summer = (instant: number) =>
		!/^GMT(\+0)?$/.test(
			londonOffset.formatToParts(instant).find((part) => part.type === "timeZoneName")?.value ?? "",
		);
	const DAY = 24 * HOUR;
	const first = Math.ceil(from / MINUTE) * MINUTE;
	for (let day = first; day < first + 367 * DAY; day += DAY) {
		if (summer(day) === summer(day + DAY)) continue;
		// The clocks change within this day: find the minute they do.
		let before = day;
		let after = day + DAY;
		while (after - before > MINUTE) {
			const middle = before + Math.floor((after - before) / 2 / MINUTE) * MINUTE;
			if (summer(middle) === summer(before)) before = middle;
			else after = middle;
		}
		if (summer(after) === forward) return after;
	}
	throw new Error("London's clocks did not change within a year");
}

/** The matrix's instants for a run at `now`, each after it, in the order of TS-124's. */
export function matrixInstants(now: Date): MatrixInstant[] {
	const later = (instant: Date) => instant.getTime() > now.getTime();
	const today = dayAfter(now, 0);

	// The Sunday after today, and the Monday after that Sunday.
	const sunday = dayAfter(today, 7 - today.getUTCDay());
	const monday = dayAfter(sunday, 1);

	// A month's end at 23:30 UTC: the next one on a Saturday, and the next on
	// another day. Neither is December's: the year's end is an instant of its own.
	let month: Date | undefined;
	let saturday: Date | undefined;
	for (let months = 0; month === undefined || saturday === undefined; months++) {
		const lastDay = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + months + 1, 0));
		const end = at(lastDay, 23 * 60 + 30);
		if (!later(end) || end.getUTCMonth() === 11) continue;
		if (end.getUTCDay() === 6) saturday ??= end;
		else month ??= end;
	}

	// The year's end at 23:30 UTC, and its start an hour later.
	let yearEnd = new Date(Date.UTC(now.getUTCFullYear(), 11, 31, 23, 30));
	if (!later(yearEnd)) yearEnd = new Date(Date.UTC(now.getUTCFullYear() + 1, 11, 31, 23, 30));
	const yearStart = new Date(yearEnd.getTime() + HOUR);

	// Half an hour either side of London's next changes, the first half hour after now.
	const back = londonChange(now.getTime() + 30 * MINUTE, false);
	const forward = londonChange(now.getTime() + 30 * MINUTE, true);

	const day = (instant: Date) => WEEKDAY[instant.getUTCDay()];
	const chosen = [
		{ instant: at(sunday, 30), meaning: "Sunday, early: typed time has no room before now (W08)" },
		{ instant: at(sunday, 23 * 60 + 30), meaning: "Sunday, late" },
		{ instant: at(monday, 30), meaning: "Monday, early" },
		{ instant: saturday, meaning: "Saturday, the month's end" },
		{ instant: month, meaning: `${day(month)}, the month's end` },
		{ instant: yearEnd, meaning: `${day(yearEnd)}, the year's end` },
		{ instant: yearStart, meaning: `${day(yearStart)}, the year's start` },
		{
			instant: new Date(back - 30 * MINUTE),
			meaning: `${day(new Date(back))}: London's clocks go back half an hour later`,
		},
		{
			instant: new Date(back + 30 * MINUTE),
			meaning: "London's clocks went back half an hour ago",
		},
		{
			instant: new Date(forward - 30 * MINUTE),
			meaning: `${day(new Date(forward))}: London's clocks go forward half an hour later`,
		},
		{
			instant: new Date(forward + 30 * MINUTE),
			meaning: "London's clocks went forward half an hour ago",
		},
	];
	// An instant chosen twice, such as a Sunday early that is also the half hour
	// before the clocks go back, is run once, standing for both.
	const byInstant = new Map<string, string>();
	for (const { instant, meaning } of chosen) {
		const key = instant.toISOString().replace(".000Z", "Z");
		const already = byInstant.get(key);
		byInstant.set(key, already === undefined ? meaning : `${already}; ${meaning}`);
	}
	return [...byInstant].map(([instant, meaning]) => ({ instant, meaning }));
}

if (import.meta.main) {
	const given = process.argv[2];
	const now = given === undefined ? new Date() : new Date(given);
	if (Number.isNaN(now.getTime())) {
		console.error(`not an instant: ${given}`);
		process.exit(2);
	}
	for (const { instant, meaning } of matrixInstants(now)) console.log(`${instant}  ${meaning}`);
}
