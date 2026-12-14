import { daysBetween } from "~/invoices/status";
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
// - C, the period's weeks, or for a new starter the weeks since they started,
//   never less than one: a first day's hours are not a week's.
//
// Excluded days are whole days of annual, holiday, sick or parental leave,
// public holidays not worked, and days under an opt-out, each by the contract
// version in force that day. A period is any 17 weeks, rolling by day, or the
// version's or the organisation's 26 or 52; or successive fixed periods from
// the organisation's `wt_reference_from`.
//
// A run judges each day's window from running totals of the person's days,
// so a window's sums are the difference of two totals, not a walk of its days.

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

/** The days of a window: its reference period, from a new starter's first day. */
interface Window {
	windowStartsOn: Day;
	windowEndsOn: Day;
}

/**
 * A person's days from `first` on as running totals, each counted before the
 * day at that index: so a window's count is the difference of two.
 */
interface Totals {
	first: Day;
	/** Excluded days before each day. */
	excluded: number[];
	/** Days worked (not excluded, some minutes) before each day. */
	worked: number[];
	/** The minutes of the first n days worked, for each n. */
	minutes: number[];
}

/** The window whose average `day` is judged on; null where the average does not hold them that day, or they had opted out. */
function windowOf(person: AveragePerson, day: Day): Window | null {
	if (!person.heldOn(day) || person.optedOutOn(day) || day < person.startsOn) return null;
	const rule = person.periodOn(day);
	const length = rule.weeks * WEEK;
	let windowStartsOn: Day;
	let windowEndsOn: Day;
	if (rule.from !== null && day >= rule.from) {
		const index = Math.floor(daysBetween(rule.from, day) / length);
		windowStartsOn = addDays(rule.from, index * length);
		windowEndsOn = addDays(windowStartsOn, length - 1);
	} else {
		windowStartsOn = addDays(day, -(length - 1));
		windowEndsOn = day;
	}
	// A new starter's period is the time since they started (regulation 4(4)).
	if (person.startsOn > windowStartsOn) windowStartsOn = person.startsOn;
	return { windowStartsOn, windowEndsOn };
}

/** `person`'s running totals from `first` to `last`. */
function totalsOf(person: AveragePerson, first: Day, last: Day): Totals {
	const totals: Totals = { first, excluded: [0], worked: [0], minutes: [0] };
	let excluded = 0;
	let worked = 0;
	let minutes = 0;
	for (const day of daysFrom(first, last)) {
		const own = person.minutes.get(day) ?? 0;
		if (person.excluded.has(day)) excluded += 1;
		else if (own > 0) {
			worked += 1;
			minutes += own;
			totals.minutes.push(minutes);
		}
		totals.excluded.push(excluded);
		totals.worked.push(worked);
	}
	return totals;
}

/** The average of `window`, read with days known up to `known`, from `totals` that cover it to `known`. */
function averageIn(window: Window, known: Day, totals: Totals): Average {
	const { windowStartsOn, windowEndsOn } = window;
	const seenTo = windowEndsOn < known ? windowEndsOn : known;
	const start = daysBetween(totals.first, windowStartsOn);
	// The index after the last day seen; the start itself when none is.
	const after = Math.max(daysBetween(totals.first, seenTo) + 1, start);
	const at = (counts: readonly number[], index: number) => counts[index] ?? 0;

	const excludedDays = at(totals.excluded, after) - at(totals.excluded, start);
	const workedBefore = at(totals.worked, start);
	const worked = at(totals.worked, after) - workedBefore;
	let aMinutes = at(totals.minutes, workedBefore + worked) - at(totals.minutes, workedBefore);
	const perDayWorked = worked === 0 ? 0 : aMinutes / worked;
	let provisional = false;

	// A fixed period not yet over: its days still to come at A's average per day so far.
	const unseen = daysBetween(seenTo, windowEndsOn);
	if (unseen > 0) {
		const seen = after - start - excludedDays;
		aMinutes += seen === 0 ? 0 : (aMinutes / seen) * unseen;
		provisional = true;
	}

	// B: the minutes of as many working days after the period as it had excluded days.
	let bMinutes = 0;
	let found = 0;
	if (excludedDays > 0 && windowEndsOn < known) {
		const next = at(totals.worked, daysBetween(totals.first, windowEndsOn) + 1);
		const available = at(totals.worked, daysBetween(totals.first, known) + 1) - next;
		found = Math.min(excludedDays, available);
		bMinutes = at(totals.minutes, next + found) - at(totals.minutes, next);
	}
	if (found < excludedDays) {
		bMinutes += (excludedDays - found) * perDayWorked;
		provisional = true;
	}

	const weeks = Math.max(daysBetween(windowStartsOn, windowEndsOn) + 1, WEEK) / WEEK;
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
 * The average of `person`'s reference period that ends on `day`, read with
 * days known up to `known` (the last day judged); null where the average does
 * not hold them that day, or they had opted out.
 */
export function averageOn(person: AveragePerson, day: Day, known: Day): Average | null {
	const window = windowOf(person, day);
	if (!window) return null;
	const last = known < window.windowStartsOn ? window.windowStartsOn : known;
	return averageIn(window, known, totalsOf(person, window.windowStartsOn, last));
}

/**
 * The episodes over the limit among the windows that end from `from` to
 * `to`: one breach for each run of days whose average is over 48 hours, with
 * the figures of its latest window, and closed on the first day back under.
 * The days are totalled once, from the earliest window's first day.
 */
export function averageBreaches(person: AveragePerson, from: Day, to: Day): Breach[] {
	const days = daysFrom(from, to).map((day) => ({ day, window: windowOf(person, day) }));
	let first: Day | null = null;
	for (const { window } of days) {
		if (window && (first === null || window.windowStartsOn < first)) first = window.windowStartsOn;
	}
	if (first === null) return [];
	const totals = totalsOf(person, first, to);

	const breaches: Breach[] = [];
	let open: Breach | null = null;
	for (const { day, window } of days) {
		const average = window ? averageIn(window, to, totals) : null;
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
