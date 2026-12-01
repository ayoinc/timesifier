import { addDays, type Day, daysFrom } from "~/time/calendar";

import type { Breach } from "./judge";

// The 48-hour average of regulation 4 (TS-153, compliance §3.2, decision 89),
// with nothing that reads the database. The average over a reference period
// is (A + B) ÷ C:
//
// - A, the minutes worked in the period, less those of excluded days;
// - B, the minutes worked after the period over as many working days as the
//   period had excluded days, estimated at A's average per day worked until
//   they have been worked, which makes the average provisional;
// - C, the period's weeks, or for a new starter the weeks since they started.
//
// Excluded days are whole days of annual, holiday, sick or parental leave,
// public holidays not worked, and days under an opt-out, each by the contract
// version in force that day. A period is any 17 weeks, rolling by day, or the
// version's or the organisation's 26 or 52; or successive fixed periods from
// the organisation's `wt_reference_from`.

/** The limit: 48 hours a week, in minutes. */
export const LIMIT_MINUTES = 48 * 60;

/** The days in a week. */
const WEEK = 7;

/** What decides a day's reference period. */
export interface PeriodRule {
	weeks: number;
	/** The first day of the successive fixed periods; null for rolling periods. */
	from: Day | null;
}

/** One person as the average reads them. */
export interface AveragePerson {
	/** Their first day here: their first contract's, or the earlier of joining and their first entry. */
	startsOn: Day;
	/** The minutes they worked each day, every entry counted. */
	minutes: ReadonlyMap<Day, number>;
	/** Their excluded days: leave, public holidays off, and days under an opt-out. */
	excluded: ReadonlySet<Day>;
	/** Whether they had opted out of the 48-hour week on `day`, by the version in force then. */
	optedOutOn(day: Day): boolean;
	/** Whether the average holds them on `day`: not a contractor, nor deciding their own hours. */
	heldOn(day: Day): boolean;
	/** The reference period of a window that ends on `day`. */
	periodOn(day: Day): PeriodRule;
}

/** The average of the window that ends on one day, with what it was made of. */
export interface Average {
	averageMinutes: number;
	/** C in weeks, to one decimal: the period's, or a new starter's weeks since they started. */
	weeks: number;
	provisional: boolean;
	aMinutes: number;
	bMinutes: number;
	excludedDays: number;
	windowStartsOn: Day;
	windowEndsOn: Day;
}

/** The days from `first` to `last`, both included; 0 when `last` is before `first`. */
function span(first: Day, last: Day): number {
	return last < first ? 0 : daysFrom(first, last).length;
}

/**
 * The average of `person`'s reference period that ends on `day`, read with
 * days known up to `known` (the last day judged); null where the average does
 * not hold them that day, or they had opted out.
 */
export function averageOn(person: AveragePerson, day: Day, known: Day): Average | null {
	if (!person.heldOn(day) || person.optedOutOn(day) || day < person.startsOn) return null;
	const rule = person.periodOn(day);
	const length = rule.weeks * WEEK;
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
	// A new starter's period is the time since they started (regulation 4(4)).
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

	// A fixed period not yet over: its days still to come at A's average per day so far.
	const unseen = span(addDays(seenTo, 1), windowEndsOn);
	if (unseen > 0) {
		const seen = span(windowStartsOn, seenTo) - excludedDays;
		aMinutes += seen === 0 ? 0 : (aMinutes / seen) * unseen;
		provisional = true;
	}

	// B: the minutes of as many working days after the period as it had excluded days.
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

	const cDays = span(windowStartsOn, windowEndsOn);
	const weeks = cDays / WEEK;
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

/**
 * The episodes over the limit among the windows that end from `from` to
 * `to`: one breach for each run of days whose average is over 48 hours, with
 * the figures of its latest window, and closed on the first day back under.
 */
export function averageBreaches(person: AveragePerson, from: Day, to: Day): Breach[] {
	const breaches: Breach[] = [];
	let open: Breach | null = null;
	for (const day of daysFrom(from, to)) {
		const average = averageOn(person, day, to);
		if (average && average.averageMinutes > LIMIT_MINUTES) {
			const figures = {
				averageMinutes: average.averageMinutes,
				weeks: average.weeks,
				provisional: average.provisional,
				aMinutes: average.aMinutes,
				bMinutes: average.bMinutes,
				excludedDays: average.excludedDays,
			};
			if (!open) {
				open = {
					openedOn: day,
					closedOn: null,
					windowStartsOn: average.windowStartsOn,
					windowEndsOn: average.windowEndsOn,
					figures,
				};
				breaches.push(open);
			} else {
				open.windowStartsOn = average.windowStartsOn;
				open.windowEndsOn = average.windowEndsOn;
				open.figures = figures;
			}
		} else if (open) {
			open.closedOn = day;
			open = null;
		}
	}
	return breaches;
}
