import { type Day, exactInstantAt, instantAt } from "~/time/calendar";
import { placeOnDay } from "~/time/grid";

import { freeSlots, MINUTES_PER_DAY, type PlacedSegment } from "./calendar-sheets";

/**
 * What a drag on the calendar selects (TS-161). Nothing here reads the page,
 * the database or the clock: the calendars measure where the pointer is, and
 * this says which slots and days that makes.
 *
 * On the week calendar a selection is whole slots of one day, from the slot
 * pressed to the one under the pointer. It never covers an entry, a day that
 * takes no time, or time past the day's end: it stops at the last free slot
 * before one. Dragged across to other days, each day it reaches takes the
 * same span when every slot of it is free there. On the month calendar it is
 * the days from the one pressed to the one under the pointer that take time.
 */

/** A stretch of a day on its wall clock, in minutes after midnight: from `from` up to, not including, `to`. */
export interface SlotSpan {
	from: number;
	to: number;
}

/** A day of the week calendar and the starts of its free slots: none on a day that takes no time. */
export interface DaySlots {
	day: Day;
	free: readonly number[];
}

/** A slot of the week calendar: its day's place among the days shown, and its start. */
export interface SlotAt {
	col: number;
	at: number;
}

const twoDigits = (value: number) => String(value).padStart(2, "0");
/** Minutes after midnight as a wall-clock time: `09:30`, and `24:00` for the day's end. */
export const clockOfMinutes = (minutes: number) =>
	`${twoDigits(Math.floor(minutes / 60))}:${twoDigits(minutes % 60)}`;

/**
 * The starts of the slots of `slotMinutes` on `day` that can start an entry:
 * those no part drawn on the day covers (`freeSlots`), less any the clocks
 * skip in `zone`.
 */
export function openSlots(
	placed: readonly PlacedSegment[],
	slotMinutes: number,
	day: Day,
	zone: string,
): number[] {
	return freeSlots(placed, slotMinutes).filter(
		(minutes) => exactInstantAt(day, minutes, zone) !== null,
	);
}

/** The start of the slot at `fraction` of the way down a day's column, kept within the day. */
export function slotAt(fraction: number, slotMinutes: number): number {
	const last = MINUTES_PER_DAY - slotMinutes;
	const start = Math.floor((fraction * MINUTES_PER_DAY) / slotMinutes) * slotMinutes;
	return Math.max(0, Math.min(last, start));
}

/**
 * The slots selected on one day by pressing the slot at `anchor` and moving
 * to the one at `head`, earlier or later: every slot from the first towards
 * the second while each is free. Null when the slot pressed is not free.
 */
export function selectSlots(
	free: readonly number[],
	slotMinutes: number,
	anchor: number,
	head: number,
): SlotSpan | null {
	const open = new Set(free);
	if (!open.has(anchor)) return null;
	const step = head < anchor ? -slotMinutes : slotMinutes;
	let last = anchor;
	while (last !== head && open.has(last + step)) last += step;
	return { from: Math.min(anchor, last), to: Math.max(anchor, last) + slotMinutes };
}

/** Whether every slot of `span` is free. */
export function takesSpan(free: readonly number[], slotMinutes: number, span: SlotSpan): boolean {
	const open = new Set(free);
	for (let at = span.from; at < span.to; at += slotMinutes) if (!open.has(at)) return false;
	return true;
}

/**
 * The entry `span` makes on `day` in `zone`: it starts at the span's start,
 * the first time the clock reads it, and lasts the span's length on the wall
 * clock, in whole minutes. On a day the clocks go back it is the first of the
 * two passes it starts in, so it covers no time the span does not show; and
 * it never runs past the end of its day (`placeOnDay`, with the start kept).
 */
export function spanEntry(
	day: Day,
	zone: string,
	span: SlotSpan,
): { start: number; minutes: number } {
	const start = instantAt(day, span.from, zone);
	const minutes = span.to - span.from;
	const placed = placeOnDay(day, zone, start, minutes, Number.POSITIVE_INFINITY, {
		keepStart: true,
	});
	return { start, minutes: placed.fits ? minutes : placed.minutesLeft };
}

/** What a drag on the week calendar has selected. */
export interface WeekSelection {
	/** The days it is on, earliest first: the day pressed, and each other day reached that takes the span. */
	days: Day[];
	span: SlotSpan;
	/** How long an entry of it lasts: the same on every day. */
	minutes: number;
}

/**
 * The selection made on the week calendar by pressing the slot `anchor` and
 * moving to `head`. The span is the one the day pressed takes
 * (`selectSlots`). Each other day from the one pressed to the one reached
 * joins when every slot of the span is free on it and the span has ended
 * there by `until`: a day that has not got that far takes no hours (TS-091).
 * Null when the slot pressed is not free.
 */
export function weekSelection(
	columns: readonly DaySlots[],
	slotMinutes: number,
	zone: string,
	anchor: SlotAt,
	head: SlotAt,
	until: number,
): WeekSelection | null {
	const pressed = columns[anchor.col];
	if (!pressed) return null;
	const span = selectSlots(pressed.free, slotMinutes, anchor.at, head.at);
	if (span === null) return null;
	const first = Math.max(0, Math.min(anchor.col, head.col));
	const last = Math.min(columns.length - 1, Math.max(anchor.col, head.col));
	const days: Day[] = [];
	let { minutes } = spanEntry(pressed.day, zone, span);
	for (let col = first; col <= last; col++) {
		const column = columns[col] as DaySlots;
		if (col !== anchor.col) {
			if (!takesSpan(column.free, slotMinutes, span)) continue;
			const entry = spanEntry(column.day, zone, span);
			if (entry.start + entry.minutes * 60_000 > until) continue;
			minutes = Math.min(minutes, entry.minutes);
		}
		days.push(column.day);
	}
	return { days, span, minutes };
}

/** A span and its length as the calendar writes them: `09:00 to 11:30, 2:30`. */
export function spanWords(span: SlotSpan, minutes: number): { times: string; length: string } {
	return {
		times: `${clockOfMinutes(span.from)} to ${clockOfMinutes(span.to)}`,
		length: `${Math.floor(minutes / 60)}:${twoDigits(minutes % 60)}`,
	};
}

/**
 * The days selected on the month calendar by pressing `anchor` and moving to
 * `head`, earlier or later: each day between the two, both included, that
 * takes time. `days` are the days shown, in order.
 */
export function selectDays(
	days: readonly { day: Day; open: boolean }[],
	anchor: Day,
	head: Day,
): Day[] {
	const first = anchor < head ? anchor : head;
	const last = anchor < head ? head : anchor;
	return days
		.filter((each) => each.open && first <= each.day && each.day <= last)
		.map((d) => d.day);
}
