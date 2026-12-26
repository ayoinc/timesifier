import { describe, expect, it } from "vitest";
import { teamCalendarPath } from "~/shell/destinations";
import {
	dayTotals,
	type PersonEntry,
	teamCalendarDays,
	teamCalendarQuery,
	teamCalendarSteps,
} from "~/teams/calendar";
import { addDays, type Day, dayOf, instantAt } from "~/time/calendar";
import { weekSheet } from "~/timesheet/sheets";

// Team › Calendar (TS-041), without the database: a person's day is their
// Week view's day, the days it shows, how it reads its address and what each
// of its controls writes.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const LONDON = "Europe/London";
const AUCKLAND = "Pacific/Auckland";
const PEOPLE = ["ada", "grace", "linus"];

let ids = 0;
/** An entry as its writer stores it: its day is the one it starts on in `zone` (TS-111). */
function entry(userId: string, startedAt: number, endedAt: number | null, zone: string) {
	ids += 1;
	return {
		id: `e${ids}`,
		userId,
		projectId: `p${ids % 3}`,
		description: null,
		startedAt,
		endedAt,
		overtime: ids % 5 === 0,
		day: dayOf(startedAt, zone),
		workPackageId: null,
	} satisfies PersonEntry;
}

/** A small seeded generator, so a failing case can be run again. */
function generator(seed: number) {
	let state = seed >>> 0;
	return (below: number) => {
		state = (state * 1664525 + 1013904223) >>> 0;
		return state % below;
	};
}

describe("a person's day on the team calendar", () => {
	it("for random sets of entries, each person's day is their Week view's day and each row's total the sum of its days", () => {
		for (const zone of [LONDON, AUCKLAND]) {
			for (let weekStartsOn = 1; weekStartsOn <= 7; weekStartsOn++) {
				for (let seed = 1; seed <= 30; seed++) {
					const next = generator(seed * 8 + weekStartsOn);
					// The week of the clocks' change in either zone, or an ordinary one.
					const date = ["2026-03-29", "2026-04-05", "2026-11-11"][next(3)] as Day;
					const days = teamCalendarDays("week", date, weekStartsOn);
					expect(days).toHaveLength(7);
					const first = days[0] as Day;
					const now = instantAt(days.at(-1) as Day, 12 * 60, zone);
					// From the day before the week to the day after it, some across
					// midnight, some of nothing at all, and some still running.
					const from = instantAt(addDays(first, -1), 0, zone);
					const entries = Array.from({ length: next(80) }, () => {
						const start = from + next(9 * 24 * 60) * MINUTE;
						const running = start < now && next(20) === 0;
						return entry(
							PEOPLE[next(PEOPLE.length)] as string,
							start,
							running ? null : start + next(20 * 60) * MINUTE,
							zone,
						);
					});
					// One across midnight for certain: whole on the day it starts.
					const late = instantAt(days[2] as Day, 23 * 60, zone);
					entries.push(entry("ada", late, late + 3 * HOUR, zone));

					const totals = dayTotals(entries, days, now);
					for (const person of PEOPLE) {
						// The Week view reads one person's entries of the week.
						const sheet = weekSheet(
							entries.filter((each) => each.userId === person),
							days,
							now,
						);
						const theirs = totals.get(person) ?? { days: days.map(() => 0), total: 0 };
						const where = `${zone}, week from ${first}, seed ${seed}, ${person}`;
						expect(theirs.days, where).toEqual(sheet.days.map((each) => each.total));
						expect(theirs.total, where).toBe(sheet.total);
						expect(theirs.total, where).toBe(theirs.days.reduce((sum, ms) => sum + ms, 0));
					}
					const ada = totals.get("ada");
					expect(ada?.days[2], "the entry across midnight").toBeGreaterThanOrEqual(3 * HOUR);
				}
			}
		}
	});

	it("leaves out whoever has no entry on the days, and an entry on another day", () => {
		const days = teamCalendarDays("week", "2026-11-11", 1);
		const before = instantAt("2026-11-08", 9 * 60, LONDON);
		const within = instantAt("2026-11-09", 9 * 60, LONDON);
		const totals = dayTotals(
			[
				entry("ada", before, before + HOUR, LONDON),
				entry("grace", before, before + HOUR, LONDON),
				entry("grace", within, within + 2 * HOUR, LONDON),
			],
			days,
			within,
		);
		expect(totals.has("ada")).toBe(false);
		expect(totals.get("grace")).toEqual({ days: [2 * HOUR, 0, 0, 0, 0, 0, 0], total: 2 * HOUR });
	});
});

describe("the days the team calendar shows", () => {
	it("are the organisation's week that holds the day, or the month's own days", () => {
		expect(teamCalendarDays("week", "2026-11-11", 1)).toEqual([
			"2026-11-09",
			"2026-11-10",
			"2026-11-11",
			"2026-11-12",
			"2026-11-13",
			"2026-11-14",
			"2026-11-15",
		]);
		expect(teamCalendarDays("week", "2026-11-11", 7)[0]).toBe("2026-11-08");
		const november = teamCalendarDays("month", "2026-11-11", 1);
		expect(november[0]).toBe("2026-11-01");
		expect(november.at(-1)).toBe("2026-11-30");
		expect(november).toHaveLength(30);
		expect(teamCalendarDays("month", "2028-02-29", 3)).toHaveLength(29);
	});
});

describe("the team calendar's address", () => {
	const read = (query: string) => teamCalendarQuery(new URLSearchParams(query));

	it("reads the scale, the date, the team and the page, each with its default", () => {
		expect(read("")).toEqual({ scale: "week", date: null, team: null, page: 1 });
		expect(read("scale=month&date=2026-11-01&team=t1&page=2")).toEqual({
			scale: "month",
			date: "2026-11-01",
			team: "t1",
			page: 2,
		});
		for (const page of ["0", "-1", "1.5", "two", ""]) {
			expect(read(`page=${page}`)?.page, page).toBe(1);
		}
	});

	it("does not read a scale it has not, a date the calendar has not, a team named by nothing, or another field", () => {
		for (const query of [
			"scale=year",
			"scale=",
			"date=tomorrow",
			"date=2026-02-30",
			"date=",
			"team=",
			"colour=red",
			"week=2026-11-09",
		]) {
			expect(read(query), query).toBeNull();
		}
	});

	it("leaves a default out, so each view has one address", () => {
		expect(teamCalendarPath("acme")).toBe("/app/acme/team/calendar");
		expect(teamCalendarPath("acme", { scale: "week", date: null, team: null, page: 1 })).toBe(
			"/app/acme/team/calendar",
		);
		expect(
			teamCalendarPath("acme", { scale: "month", date: "2026-11-01", team: "t1", page: 2 }),
		).toBe("/app/acme/team/calendar?scale=month&date=2026-11-01&team=t1&page=2");
	});

	it("each control's address keeps and drops what it should", () => {
		const at = "/app/acme/team/calendar";
		// November for one team, as the card's example has it.
		const month = teamCalendarSteps(
			"acme",
			{ scale: "month", date: "2026-11-01", team: "t1" },
			"2026-11-01",
		);
		expect(month.previous).toBe(`${at}?scale=month&date=2026-10-01&team=t1`);
		expect(month.next).toBe(`${at}?scale=month&date=2026-12-01&team=t1`);
		expect(month.today).toBe(`${at}?scale=month&team=t1`);
		expect(month.week).toBe(`${at}?date=2026-11-01&team=t1`);
		expect(month.month).toBe(`${at}?scale=month&date=2026-11-01&team=t1`);
		expect(month.team(null)).toBe(`${at}?scale=month&date=2026-11-01`);
		expect(month.team("t2")).toBe(`${at}?scale=month&date=2026-11-01&team=t2`);
		expect(month.page(1)).toBe(`${at}?scale=month&date=2026-11-01&team=t1`);
		expect(month.page(2)).toBe(`${at}?scale=month&date=2026-11-01&team=t1&page=2`);

		// A week asked for by a day in its middle steps from its first day.
		const week = teamCalendarSteps(
			"acme",
			{ scale: "week", date: "2026-11-11", team: null },
			"2026-11-09",
		);
		expect(week.previous).toBe(`${at}?date=2026-11-02`);
		expect(week.next).toBe(`${at}?date=2026-11-16`);
		expect(week.today).toBe(at);
		expect(week.week).toBe(`${at}?date=2026-11-11`);
		expect(week.month).toBe(`${at}?scale=month&date=2026-11-11`);
		expect(week.team("t1")).toBe(`${at}?date=2026-11-11&team=t1`);
		expect(week.page(3)).toBe(`${at}?date=2026-11-11&page=3`);

		// With nothing asked for, only what a control chooses is written.
		const bare = teamCalendarSteps("acme", { scale: "week", date: null, team: null }, "2026-11-09");
		expect(bare.month).toBe(`${at}?scale=month`);
		expect(bare.team("t1")).toBe(`${at}?team=t1`);
		expect(bare.page(2)).toBe(`${at}?page=2`);

		// The month before January and after December is another year's.
		const january = teamCalendarSteps(
			"acme",
			{ scale: "month", date: "2027-01-15", team: null },
			"2027-01-01",
		);
		expect(january.previous).toBe(`${at}?scale=month&date=2026-12-01`);
		expect(january.next).toBe(`${at}?scale=month&date=2027-02-01`);
	});
});
