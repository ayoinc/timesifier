import { describe, expect, it } from "vitest";

import {
	type Average,
	type AveragePerson,
	averageBreaches,
	averageOn,
	LIMIT_MINUTES,
} from "~/compliance/average";
import type { Breach } from "~/compliance/judge";
import { addDays, type Day, daysFrom } from "~/time/calendar";

// The 48-hour average with running totals gives what re-summing every window
// gave (TS-153, decision 89): the windows below are summed day by day as the
// first version did, a new starter's C a week at least, and compared on
// random people.

/** The days from `first` to `last`, both included; 0 when `last` is before `first`. */
function span(first: Day, last: Day): number {
	return last < first ? 0 : daysFrom(first, last).length;
}

/** Each window summed day by day: the first version, its C a week at least. */
function summedOn(person: AveragePerson, day: Day, known: Day): Average | null {
	if (!person.heldOn(day) || person.optedOutOn(day) || day < person.startsOn) return null;
	const rule = person.periodOn(day);
	const length = rule.weeks * 7;
	let windowStartsOn: Day;
	let windowEndsOn: Day;
	if (rule.from !== null && day >= rule.from) {
		const index = Math.floor((span(rule.from, day) - 1) / length);
		windowStartsOn = addDays(rule.from, index * length);
		windowEndsOn = addDays(windowStartsOn, length - 1);
	} else {
		windowStartsOn = addDays(day, -(length - 1));
		windowEndsOn = day;
	}
	if (person.startsOn > windowStartsOn) windowStartsOn = person.startsOn;
	const seenTo = windowEndsOn < known ? windowEndsOn : known;
	let aMinutes = 0;
	let worked = 0;
	let excludedDays = 0;
	for (const each of daysFrom(windowStartsOn, seenTo)) {
		if (person.excluded.has(each)) {
			excludedDays += 1;
			continue;
		}
		const minutes = person.minutes.get(each) ?? 0;
		aMinutes += minutes;
		if (minutes > 0) worked += 1;
	}
	const perDayWorked = worked === 0 ? 0 : aMinutes / worked;
	let provisional = false;
	const unseen = span(addDays(seenTo, 1), windowEndsOn);
	if (unseen > 0) {
		const seen = span(windowStartsOn, seenTo) - excludedDays;
		aMinutes += seen === 0 ? 0 : (aMinutes / seen) * unseen;
		provisional = true;
	}
	let bMinutes = 0;
	let found = 0;
	if (excludedDays > 0 && windowEndsOn < known) {
		for (const each of daysFrom(addDays(windowEndsOn, 1), known)) {
			if (found === excludedDays) break;
			if (person.excluded.has(each)) continue;
			const minutes = person.minutes.get(each) ?? 0;
			if (minutes === 0) continue;
			bMinutes += minutes;
			found += 1;
		}
	}
	if (found < excludedDays) {
		bMinutes += (excludedDays - found) * perDayWorked;
		provisional = true;
	}
	const weeks = Math.max(span(windowStartsOn, windowEndsOn), 7) / 7;
	return {
		averageMinutes: Math.round((aMinutes + bMinutes) / weeks),
		weeks: Math.round(weeks * 10) / 10,
		provisional,
		aMinutes: Math.round(aMinutes),
		bMinutes: Math.round(bMinutes),
		excludedDays,
		windowStartsOn,
		windowEndsOn,
	};
}

/** The episodes of the first version, each window summed day by day. */
function summedBreaches(person: AveragePerson, from: Day, to: Day): Breach[] {
	const breaches: Breach[] = [];
	let open: Breach | null = null;
	for (const day of daysFrom(from, to)) {
		const average = summedOn(person, day, to);
		if (average && average.averageMinutes > LIMIT_MINUTES) {
			const { windowStartsOn, windowEndsOn, ...rest } = average;
			const figures = { ...rest };
			if (!open) {
				open = { openedOn: day, closedOn: null, windowStartsOn, windowEndsOn, figures };
				breaches.push(open);
			} else {
				Object.assign(open, { windowStartsOn, windowEndsOn, figures });
			}
		} else if (open) {
			open.closedOn = day;
			open = null;
		}
	}
	return breaches;
}

/** A small seeded generator (mulberry32), so a failure is repeatable. */
function generator(seed: number) {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
	};
}

const TO: Day = "2026-11-30";
const FROM = addDays(TO, -119);
const READ_FROM = addDays(FROM, -(52 * 7));

/** A random person: hours, leave, opt-out spells, starts, contractor spells, and periods that change. */
function randomPerson(seed: number): AveragePerson {
	const random = generator(seed);
	const days = daysFrom(READ_FROM, TO);
	const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)] as T;
	const busy = 300 + random() * 500;
	const minutes = new Map<Day, number>();
	const excluded = new Set<Day>();
	for (const day of days) {
		if (random() < 0.7) minutes.set(day, Math.round(busy + (random() - 0.5) * 240));
		if (random() < 0.04) excluded.add(day);
	}
	const optedFrom = random() < 0.3 ? pick(days) : null;
	const optedTo = optedFrom && random() < 0.5 ? addDays(optedFrom, Math.floor(random() * 90)) : null;
	const optedOutOn = (day: Day) =>
		optedFrom !== null && day >= optedFrom && (optedTo === null || day <= optedTo);
	for (const day of days) if (optedOutOn(day)) excluded.add(day);
	const heldFrom = random() < 0.2 ? pick(days) : null;
	const fixedFrom = random() < 0.3 ? pick(days) : null;
	const changesOn = random() < 0.3 ? pick(days) : null;
	const before = pick([17, 26, 52]);
	const after = pick([17, 26, 52]);
	return {
		startsOn: random() < 0.4 ? pick(days) : READ_FROM,
		minutes,
		excluded,
		optedOutOn,
		heldOn: (day) => heldFrom === null || day >= heldFrom,
		periodOn: (day) => ({
			weeks: changesOn !== null && day >= changesOn ? after : before,
			from: fixedFrom,
		}),
	};
}

describe("running totals against re-summing each window", () => {
	it("give the same episodes and figures for 300 random people", () => {
		for (let seed = 1; seed <= 300; seed += 1) {
			const person = randomPerson(seed);
			expect(averageBreaches(person, FROM, TO), `seed ${seed}`).toEqual(
				summedBreaches(person, FROM, TO),
			);
		}
	});

	it("give the same average on any day, read to any later day", () => {
		for (let seed = 301; seed <= 340; seed += 1) {
			const person = randomPerson(seed);
			const random = generator(seed);
			for (let n = 0; n < 20; n += 1) {
				const day = addDays(FROM, Math.floor(random() * 120));
				const known = addDays(day, Math.floor(random() * 60));
				expect(averageOn(person, day, known), `seed ${seed}, ${day} to ${known}`).toEqual(
					summedOn(person, day, known),
				);
			}
		}
	});
});
