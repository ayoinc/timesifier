import { MOST_WORK_MINUTES_A_DAY } from "~/leave/rules";

/**
 * An attendance record and its breaks as instants (TS-143a, attendance.md
 * sections 2.1, 3.7 and 3.8), apart from the database: how long a person
 * attended and worked, what a record is flagged with, and when the system
 * reminds and closes. Times are exact: nothing here rounds one, and only a
 * break that was clocked is ever taken off.
 */

/** How a clock event was captured. It describes the device and nothing more. */
export const VIAS = ["web", "phone", "kiosk", "manager", "system"] as const;
export type Via = (typeof VIAS)[number];

/**
 * `phone` when the browser says it is a mobile one (`Sec-CH-UA-Mobile: ?1`,
 * or a user agent that carries `Mobile`), `web` otherwise.
 */
export function viaOf(headers: Headers): "phone" | "web" {
	if (headers.get("Sec-CH-UA-Mobile")?.trim() === "?1") return "phone";
	return /\bMobile\b/.test(headers.get("User-Agent") ?? "") ? "phone" : "web";
}

/** What `via` is called where a record is shown. */
export const VIA_LABELS: Record<Via, string> = {
	web: "Browser",
	phone: "Phone",
	kiosk: "Kiosk",
	manager: "Manager",
	system: "System",
};

/** A clock-open reminder goes to a person this long after a clock-in nobody clocked out of. */
export const CLOCK_OPEN_AFTER_MS = 12 * 60 * 60_000;

/** The key of the work offered to a record at no site (`ClockChoices.work`). No site's id is this word. */
export const NO_SITE_WORK = "none";

/** The system closes a record this long after its clock-in: the most work a day takes. */
export const CLOSE_AFTER_MS = MOST_WORK_MINUTES_A_DAY * 60_000;

/** A record longer than this with no break clocked says so. */
export const NO_BREAK_AFTER_MS = 6 * 60 * 60_000;

export const NO_BREAK_CLOCKED = "No break clocked";
export const CLOSED_BY_SYSTEM = "Closed by the system: no clock-out";

/** A record as these rules read it: instants in milliseconds, `outAt` null while it is open. */
export interface Attended {
	inAt: number;
	outAt: number | null;
	closedBySystem: boolean;
}

/** A break as these rules read it; `endedAt` null while it is being taken. */
export interface BreakTaken {
	startedAt: number;
	endedAt: number | null;
}

/** How long the record has lasted: to its clock-out, or to `now` while it is open. */
export function attendedMs(record: Attended, now: number): number {
	return Math.max(0, (record.outAt ?? now) - record.inAt);
}

/** How long its clocked breaks took, the one being taken counted to the record's end or `now`. */
export function breaksMs(record: Attended, breaks: readonly BreakTaken[], now: number): number {
	const end = record.outAt ?? now;
	return breaks.reduce((sum, each) => sum + Math.max(0, (each.endedAt ?? end) - each.startedAt), 0);
}

/** Worked time: attended time less every break that was clocked, and nothing else. */
export function workedMs(record: Attended, breaks: readonly BreakTaken[], now: number): number {
	return attendedMs(record, now) - breaksMs(record, breaks, now);
}

/** What the record is flagged with, for its person and for whoever reads their attendance. */
export function flagsOf(record: Attended, breaks: readonly BreakTaken[], now: number): string[] {
	const flags: string[] = [];
	if (record.closedBySystem) flags.push(CLOSED_BY_SYSTEM);
	if (breaks.length === 0 && attendedMs(record, now) > NO_BREAK_AFTER_MS) {
		flags.push(NO_BREAK_CLOCKED);
	}
	return flags;
}
