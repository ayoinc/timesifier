import { describe, expect, it } from "vitest";
import { addDays, type Day, dayOf, instantAt, startOfDay, wallMinutes } from "~/time/calendar";
import {
	daySegments,
	MINUTES_PER_DAY,
	placeSegments,
	ROW_MINUTES,
	ZOOM_GEOMETRY,
} from "~/timesheet/calendar-sheets";
import {
	openSlots,
	selectDays,
	selectSlots,
	slotAt,
	spanEntry,
	spanWords,
	takesSpan,
	weekSelection,
} from "~/timesheet/selection";
import type { SheetEntry } from "~/timesheet/sheets";

// What a drag on the calendar selects (TS-161), without the page: whole slots
// of a day from the one pressed to the one reached, never over an entry, a
// day that takes no time or time past the day's end, in London and Auckland,
// on days of 23 and 25 hours; the same span on each other day that has it
// free; and the days of a month.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const LONDON = "Europe/London";
const AUCKLAND = "Pacific/Auckland";

/** In each zone: the day the clocks go forward, of 23 hours, the day they go back, of 25, and a day of 24. */
const DAYS: { zone: string; day: Day; hours: number }[] = [
	{ zone: LONDON, day: "2026-03-29", hours: 23 },
	{ zone: LONDON, day: "2026-10-25", hours: 25 },
	{ zone: LONDON, day: "2026-11-11", hours: 24 },
	{ zone: AUCKLAND, day: "2026-09-27", hours: 23 },
	{ zone: AUCKLAND, day: "2026-04-05", hours: 25 },
	{ zone: AUCKLAND, day: "2026-11-11", hours: 24 },
];

let ids = 0;
function entry(startedAt: number, endedAt: number | null, zone: string): SheetEntry {
	ids += 1;
	return {
		id: `e${ids}`,
		projectId: "p1",
		description: null,
		startedAt,
		endedAt,
		overtime: false,
		day: dayOf(startedAt, zone),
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

/**
 * Random entries from the day before `day` to the day after it, to the
 * minute: short and long, some past midnight, some across the change of the
 * clocks, one in twenty running.
 */
function randomEntries(next: (below: number) => number, day: Day, zone: string) {
	const from = startOfDay(addDays(day, -1), zone);
	return Array.from({ length: next(9) }, () => {
		const start = from + next(3 * 24 * 60) * MINUTE;
		const running = next(20) === 0;
		return entry(start, running ? null : start + (1 + next(6 * 60)) * MINUTE, zone);
	});
}

/** The free slots of `day` as the week calendar finds them at `zoom`. */
function slotsOf(
	entries: readonly SheetEntry[],
	day: Day,
	zone: string,
	zoom: keyof typeof ZOOM_GEOMETRY,
	now: number,
) {
	const { leastRows, slotMinutes } = ZOOM_GEOMETRY[zoom];
	const placed = placeSegments(daySegments(entries, [day], zone, now).get(day) ?? [], leastRows);
	return { free: openSlots(placed, slotMinutes, day, zone), slotMinutes, placed };
}

/**
 * The time of `day` its clock reads twice, both passes: from an hour before
 * the clocks go back to an hour after. Null on a day they do not.
 */
function passedTwice(day: Day, zone: string): { from: number; to: number } | null {
	const dayEnd = startOfDay(addDays(day, 1), zone);
	for (let at = startOfDay(day, zone); at < dayEnd; at += MINUTE) {
		// The first minute that is the second time its clock reading comes.
		if (instantAt(day, wallMinutes(at, day, zone), zone) !== at) {
			return { from: at - HOUR, to: at + HOUR };
		}
	}
	return null;
}

describe("a selection on one day of the week calendar", () => {
	it("has the days of 23 and 25 hours it is tested on", () => {
		for (const { zone, day, hours } of DAYS) {
			expect(startOfDay(addDays(day, 1), zone) - startOfDay(day, zone), `${zone} ${day}`).toBe(
				hours * HOUR,
			);
		}
	});

	it("for random days of entries, is whole free slots from the one pressed towards the one reached, stops at the last before an entry, covers nothing drawn on the day, and makes an entry that ends within its day", () => {
		let selections = 0;
		let stopped = 0;
		let compared = 0;
		for (const { zone, day } of DAYS) {
			const dayStart = startOfDay(day, zone);
			const dayEnd = startOfDay(addDays(day, 1), zone);
			const twice = passedTwice(day, zone);
			for (let seed = 1; seed <= 150; seed++) {
				const next = generator(seed * 7919 + day.charCodeAt(9));
				const entries = randomEntries(next, day, zone);
				// Now is after the day, so a running entry runs through it or from within it.
				const now = dayEnd + next(24 * 60) * MINUTE;
				for (const zoom of ["compact", "detailed"] as const) {
					const { free, slotMinutes, placed } = slotsOf(entries, day, zone, zoom, now);
					const slots = MINUTES_PER_DAY / slotMinutes;
					for (let pair = 0; pair < 12; pair++) {
						const anchor = next(slots) * slotMinutes;
						const head = next(slots) * slotMinutes;
						const said = `${zone} ${day} seed ${seed} ${zoom} ${anchor} to ${head}`;
						const span = selectSlots(free, slotMinutes, anchor, head);
						if (!free.includes(anchor)) {
							expect(span, said).toBeNull();
							continue;
						}
						if (span === null) throw new Error(`No selection from a free slot: ${said}`);
						selections += 1;

						// Whole slots, each free, with the slot pressed among them, and none beyond the slot reached.
						expect(span.from % slotMinutes, said).toBe(0);
						expect(span.to % slotMinutes, said).toBe(0);
						expect(takesSpan(free, slotMinutes, span), said).toBe(true);
						expect(span.from <= anchor && anchor < span.to, said).toBe(true);
						expect(span.from, said).toBeGreaterThanOrEqual(Math.min(anchor, head));
						expect(span.to, said).toBeLessThanOrEqual(Math.max(anchor, head) + slotMinutes);
						expect(span.to, said).toBeLessThanOrEqual(MINUTES_PER_DAY);

						// Short of the slot reached only where the next slot that way is not free.
						if (head >= span.to) {
							stopped += 1;
							expect(span.from, said).toBe(anchor);
							expect(free.includes(span.to), said).toBe(false);
						} else if (head < span.from) {
							stopped += 1;
							expect(span.to, said).toBe(anchor + slotMinutes);
							expect(free.includes(span.from - slotMinutes), said).toBe(false);
						}

						// No part of an entry drawn on the day is under it.
						for (const part of placed) {
							const under =
								part.row * ROW_MINUTES < span.to && part.rowEnd * ROW_MINUTES > span.from;
							expect(under, `${said} over rows ${part.row} to ${part.rowEnd}`).toBe(false);
						}

						// The entry it makes is within the day, and no entry's time is in it.
						// The hour a clock reads twice is drawn once, so a slot of it does
						// not say which pass is free: there the two are not compared.
						const made = spanEntry(day, zone, span);
						const madeEnd = made.start + made.minutes * MINUTE;
						expect(made.minutes, said).toBeGreaterThan(0);
						expect(made.start, said).toBeGreaterThanOrEqual(dayStart);
						expect(madeEnd, said).toBeLessThanOrEqual(dayEnd);
						const within = (from: number, to: number) =>
							twice !== null && from < twice.to && to > twice.from;
						for (const each of entries) {
							const end = each.endedAt ?? now;
							if (within(made.start, madeEnd) && within(each.startedAt, end)) continue;
							compared += 1;
							const overlaps = each.startedAt < madeEnd && end > made.start;
							expect(overlaps, `${said} over ${each.startedAt} to ${end}`).toBe(false);
						}
					}
				}
			}
		}
		// The cases met are not all of one kind.
		expect(selections).toBeGreaterThan(5000);
		expect(stopped).toBeGreaterThan(500);
		expect(compared).toBeGreaterThan(5000);
	});

	it("selects nothing on a day that takes no time: a locked, submitted or closed day has no free slot", () => {
		expect(selectSlots([], 30, 540, 600)).toBeNull();
		const columns = [
			{ day: "2026-11-10", free: [] },
			{ day: "2026-11-11", free: [540, 570] },
		];
		const until = Number.POSITIVE_INFINITY;
		expect(
			weekSelection(columns, 30, LONDON, { col: 0, at: 540 }, { col: 1, at: 570 }, until),
		).toBeNull();
		// Reached from an open day, it is left out.
		expect(
			weekSelection(columns, 30, LONDON, { col: 1, at: 540 }, { col: 0, at: 570 }, until)?.days,
		).toEqual(["2026-11-11"]);
	});

	it("never offers a slot the clocks skip, so a selection stops before the hour that is not there", () => {
		// London, 29 March 2026: 01:00 to 02:00 does not happen.
		const { free, slotMinutes } = slotsOf([], "2026-03-29", LONDON, "detailed", 0);
		expect(free).not.toContain(60);
		expect(free).not.toContain(90);
		expect(selectSlots(free, slotMinutes, 0, 180)).toEqual({ from: 0, to: 60 });
		expect(selectSlots(free, slotMinutes, 180, 0)).toEqual({ from: 120, to: 210 });
		// Auckland, 27 September 2026: 02:00 to 03:00 does not happen.
		const auckland = slotsOf([], "2026-09-27", AUCKLAND, "compact", 0);
		expect(selectSlots(auckland.free, 60, 0, 300)).toEqual({ from: 0, to: 120 });
	});

	it("on a day the clocks go back, the entry is the first pass of the hour it starts in", () => {
		// London, 25 October 2026: 01:00 to 02:00 happens twice.
		const made = spanEntry("2026-10-25", LONDON, { from: 60, to: 120 });
		expect(made).toEqual({ start: Date.parse("2026-10-25T00:00:00Z"), minutes: 60 });
		// To the end of the day, the wall clock's length: an hour short of the time that passes.
		expect(spanEntry("2026-10-25", LONDON, { from: 0, to: MINUTES_PER_DAY }).minutes).toBe(24 * 60);
	});

	it("names the slot under the pointer from how far down the day it is, within the day", () => {
		expect(slotAt(0, 30)).toBe(0);
		expect(slotAt(9.25 / 24, 30)).toBe(540);
		expect(slotAt(9.75 / 24, 60)).toBe(540);
		expect(slotAt(-0.2, 60)).toBe(0);
		expect(slotAt(1, 30)).toBe(MINUTES_PER_DAY - 30);
		expect(slotAt(1.4, 60)).toBe(MINUTES_PER_DAY - 60);
	});

	it("says its span and its length: 09:00 to 11:30, 2:30", () => {
		expect(spanWords({ from: 540, to: 690 }, 150)).toEqual({
			times: "09:00 to 11:30",
			length: "2:30",
		});
		expect(spanWords({ from: 1380, to: 1440 }, 60).times).toBe("23:00 to 24:00");
	});
});

describe("a selection dragged across days of the week calendar", () => {
	const WEDNESDAY = "2026-11-11";
	const at = (day: Day, hour: number) => instantAt(day, hour * 60, LONDON);
	/** Monday 9 to Friday 13 November 2026: Tuesday has an entry at 10:00, Thursday is locked. */
	const columns = [
		{ day: "2026-11-09", free: [480, 540, 600, 660] },
		{ day: "2026-11-10", free: [480, 540, 660] },
		{ day: WEDNESDAY, free: [480, 540, 600, 660] },
		{ day: "2026-11-12", free: [] },
		{ day: "2026-11-13", free: [480, 540, 600, 660] },
	];
	const later = at("2026-11-20", 0);

	it("is the same span on each day reached that has every slot of it free, earliest first", () => {
		const chosen = weekSelection(
			columns,
			60,
			LONDON,
			{ col: 2, at: 540 },
			{ col: 0, at: 600 },
			later,
		);
		expect(chosen).toEqual({
			days: ["2026-11-09", WEDNESDAY],
			span: { from: 540, to: 660 },
			minutes: 120,
		});
		const right = weekSelection(
			columns,
			60,
			LONDON,
			{ col: 2, at: 540 },
			{ col: 4, at: 480 },
			later,
		);
		expect(right?.days).toEqual([WEDNESDAY, "2026-11-13"]);
		expect(right?.span).toEqual({ from: 480, to: 600 });
	});

	it("takes its span from the day pressed alone, whatever the day reached has free", () => {
		const chosen = weekSelection(
			columns,
			60,
			LONDON,
			{ col: 1, at: 480 },
			{ col: 2, at: 660 },
			later,
		);
		expect(chosen?.span).toEqual({ from: 480, to: 600 });
		expect(chosen?.days).toEqual(["2026-11-10", WEDNESDAY]);
	});

	it("leaves out a day the span has not ended on yet, which takes no hours", () => {
		// 10:30 on Wednesday: Wednesday's 09:00 to 11:00 is not over.
		const now = at(WEDNESDAY, 10) + 30 * MINUTE;
		const chosen = weekSelection(
			columns,
			60,
			LONDON,
			{ col: 0, at: 540 },
			{ col: 4, at: 600 },
			now,
		);
		expect(chosen?.days).toEqual(["2026-11-09"]);
		// By 11:00 it is.
		const then = weekSelection(
			columns,
			60,
			LONDON,
			{ col: 0, at: 540 },
			{ col: 4, at: 600 },
			at(WEDNESDAY, 11),
		);
		expect(then?.days).toEqual(["2026-11-09", WEDNESDAY]);
	});

	it("for random weeks, every day it names takes the whole span, and the day pressed is among them", () => {
		for (let seed = 1; seed <= 300; seed++) {
			const next = generator(seed);
			const week = Array.from({ length: 7 }, (_, index) => ({
				day: addDays("2026-11-09", index),
				// One day in five takes no time; the rest have some slots taken.
				free:
					next(5) === 0
						? []
						: Array.from({ length: 24 }, (_, hour) => hour * 60).filter(() => next(4) !== 0),
			}));
			const anchor = { col: next(7), at: next(24) * 60 };
			const head = { col: next(7), at: next(24) * 60 };
			const chosen = weekSelection(week, 60, LONDON, anchor, head, later);
			const pressed = week[anchor.col];
			if (!pressed?.free.includes(anchor.at)) {
				expect(chosen, `seed ${seed}`).toBeNull();
				continue;
			}
			if (chosen === null) throw new Error(`No selection from a free slot: seed ${seed}`);
			expect(chosen.days, `seed ${seed}`).toContain(pressed.day);
			expect([...chosen.days].sort(), `seed ${seed}`).toEqual(chosen.days);
			for (const each of week) {
				const index = week.indexOf(each);
				const reached =
					Math.min(anchor.col, head.col) <= index && index <= Math.max(anchor.col, head.col);
				expect(chosen.days.includes(each.day), `seed ${seed} ${each.day}`).toBe(
					reached && takesSpan(each.free, 60, chosen.span),
				);
			}
		}
	});
});

describe("a selection of days on the month calendar", () => {
	const days = [
		{ day: "2026-11-09", open: true },
		{ day: "2026-11-10", open: true },
		{ day: "2026-11-11", open: false },
		{ day: "2026-11-12", open: true },
		{ day: "2026-11-13", open: true },
	];

	it("is the days from the one pressed to the one reached that take time, earliest first, either way", () => {
		expect(selectDays(days, "2026-11-09", "2026-11-12")).toEqual([
			"2026-11-09",
			"2026-11-10",
			"2026-11-12",
		]);
		expect(selectDays(days, "2026-11-12", "2026-11-10")).toEqual(["2026-11-10", "2026-11-12"]);
		expect(selectDays(days, "2026-11-13", "2026-11-13")).toEqual(["2026-11-13"]);
	});

	it("is none where no day between takes time", () => {
		expect(selectDays(days, "2026-11-11", "2026-11-11")).toEqual([]);
	});
});
