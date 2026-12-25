import { describe, expect, it } from "vitest";
import { addDays, dayOf, instantAt } from "~/time/calendar";
import { calendarDays, monthAfter, monthSheet } from "~/timesheet/calendar-sheets";
import { type SheetEntry, totalOf } from "~/timesheet/sheets";
import { projectTotals, yearSheet } from "~/timesheet/year-sheet";

// The month's totals by project and the year view (TS-039), without the
// database: every total is the sum of its parts, on the lengths in
// milliseconds before they are written, and an entry is counted whole in the
// month and the year of its stored day.

const HOUR = 3_600_000;
const MINUTE = 60_000;
const LONDON = "Europe/London";
const AUCKLAND = "Pacific/Auckland";
const YEAR = "2026-01-01";

let ids = 0;
/** An entry as its writer stores it: its day is the one it starts on in `zone` (TS-111), unless `day` says another. */
function entry(
	startedAt: number,
	endedAt: number | null,
	{ projectId = "p1", zone = LONDON, day = dayOf(startedAt, zone) } = {},
): SheetEntry {
	ids += 1;
	return {
		id: `e${ids}`,
		projectId,
		description: null,
		startedAt,
		endedAt,
		overtime: ids % 5 === 0,
		day,
		workPackageId: null,
	};
}

/** A small seeded generator, so a failing case can be run again. */
function generator(seed: number) {
	let state = seed >>> 0;
	return (below: number) => {
		state = (state * 1664525 + 1013904223) >>> 0;
		return state % below;
	};
}

const sum = (totals: readonly { total: number }[]) =>
	totals.reduce((all, each) => all + each.total, 0);

describe("the month by project and the year", () => {
	it("for random sets of entries, every total is the sum of its parts", () => {
		for (const zone of [LONDON, AUCKLAND]) {
			for (let weekStartsOn = 1; weekStartsOn <= 7; weekStartsOn++) {
				for (let seed = 1; seed <= 6; seed++) {
					const next = generator(seed * 31 + weekStartsOn);
					// From two days before the year to two days after it, so both of its ends are crossed.
					const from = instantAt("2025-12-30", 0, zone);
					const entries = Array.from({ length: 40 + next(160) }, () => {
						const start = from + next(369 * 24 * 60) * MINUTE;
						const running = next(25) === 0;
						return entry(start, running ? null : start + next(20 * 60) * MINUTE, {
							projectId: `p${next(5)}`,
							zone,
						});
					});
					// Some instant of the year: a running entry is counted up to it everywhere.
					const now = instantAt(addDays(YEAR, next(365)), next(24 * 60), zone);
					const said = `${zone}, weeks from ${weekStartsOn}, seed ${seed}`;
					const year = yearSheet(entries, YEAR, now);

					expect(year.months).toHaveLength(12);
					for (const { month, total } of year.months) {
						const last = addDays(monthAfter(month, 1), -1);
						const { days } = calendarDays("month", month, weekStartsOn);
						const ofMonth = monthSheet(entries, days, month, now);
						const dayTotals = ofMonth.weeks.flatMap((week) => week.days.filter((d) => d.inMonth));
						expect(ofMonth.total, `${said}, ${month}: its days`).toBe(sum(dayTotals));
						expect(ofMonth.total, `${said}, ${month}: its projects`).toBe(
							sum(projectTotals(entries, month, last, now)),
						);
						expect(total, `${said}, ${month}: the year's month is the month view's`).toBe(
							ofMonth.total,
						);
						expect(total, `${said}, ${month}: its entries`).toBe(
							totalOf(
								entries.filter((e) => month <= e.day && e.day <= last),
								now,
							),
						);
					}
					expect(year.total, `${said}: its months`).toBe(sum(year.months));
					expect(year.total, `${said}: its projects`).toBe(sum(year.projects));
					expect(year.total, `${said}: its entries`).toBe(
						totalOf(
							entries.filter((e) => e.day.startsWith("2026-")),
							now,
						),
					);
				}
			}
		}
	});

	it("counts an entry across midnight on 31 January in January alone, and one across midnight on 31 December in the first year alone, a running one too", () => {
		for (const zone of [LONDON, AUCKLAND]) {
			const january = entry(
				instantAt("2026-01-31", 23 * 60 + 30, zone),
				instantAt("2026-02-01", 30, zone),
				{ zone },
			);
			const december = entry(
				instantAt("2026-12-31", 23 * 60 + 30, zone),
				instantAt("2027-01-01", 30, zone),
				{ zone, projectId: "p2" },
			);
			// Started at 23:00 on 31 December and still running two hours into the new year.
			const running = entry(instantAt("2026-12-31", 23 * 60, zone), null, {
				zone,
				projectId: "p3",
			});
			const now = instantAt("2027-01-01", 60, zone);
			const entries = [january, december, running];

			const first = yearSheet(entries, YEAR, now);
			expect(first.months.map((each) => each.total)).toEqual([
				HOUR,
				...Array.from({ length: 10 }, () => 0),
				3 * HOUR,
			]);
			expect(first.total).toBe(4 * HOUR);
			expect(first.projects).toEqual([
				{ projectId: "p3", total: 2 * HOUR },
				{ projectId: "p1", total: HOUR },
				{ projectId: "p2", total: HOUR },
			]);
			expect(projectTotals(entries, "2026-02-01", "2026-02-28", now)).toEqual([]);

			const second = yearSheet(entries, "2027-01-01", now);
			expect(second.total).toBe(0);
			expect(second.projects).toEqual([]);
			expect(second.months.every((each) => each.total === 0)).toBe(true);
		}
	});

	it("follows the stored day where it differs from the start in the person's zone now", () => {
		// Tracked in Auckland, where it was already 1 February and 1 January; the person is in London now.
		const start = instantAt("2026-01-31", 23 * 60 + 30, LONDON);
		const storedLater = entry(start, start + HOUR, { day: "2026-02-01" });
		const eve = instantAt("2025-12-31", 22 * 60, LONDON);
		const storedNextYear = entry(eve, eve + HOUR, { day: "2026-01-01", projectId: "p2" });
		const now = instantAt("2026-06-01", 0, LONDON);

		const year = yearSheet([storedLater, storedNextYear], YEAR, now);
		expect(year.months.slice(0, 3).map((each) => each.total)).toEqual([HOUR, HOUR, 0]);
		expect(year.total).toBe(2 * HOUR);
		expect(yearSheet([storedLater, storedNextYear], "2025-01-01", now).total).toBe(0);
		expect(projectTotals([storedLater], "2026-01-01", "2026-01-31", now)).toEqual([]);
		expect(projectTotals([storedLater], "2026-02-01", "2026-02-28", now)).toEqual([
			{ projectId: "p1", total: HOUR },
		]);
	});

	it("lists the projects with an entry, the most time first, equal totals in the order given, and one of no length too", () => {
		const nine = instantAt("2026-11-11", 9 * 60, LONDON);
		const entries = [
			entry(nine, nine + HOUR, { projectId: "zebra" }),
			entry(nine, nine + HOUR, { projectId: "apple" }),
			entry(nine, nine + 2 * HOUR, { projectId: "mango" }),
			entry(nine, nine, { projectId: "empty" }),
			entry(nine - 40 * 24 * HOUR, nine, { projectId: "earlier" }),
		];
		const byName = ["apple", "earlier", "empty", "mango", "zebra"];
		const november = projectTotals(entries, "2026-11-01", "2026-11-30", nine, byName);
		expect(november).toEqual([
			{ projectId: "mango", total: 2 * HOUR },
			{ projectId: "apple", total: HOUR },
			{ projectId: "zebra", total: HOUR },
			{ projectId: "empty", total: 0 },
		]);
		// The order of the entries does not decide it.
		expect(projectTotals([...entries].reverse(), "2026-11-01", "2026-11-30", nine, byName)).toEqual(
			november,
		);
	});
});
