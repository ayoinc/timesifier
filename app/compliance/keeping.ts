import type { SubjectType } from "~/activity/actions";
import type { Day } from "~/time/calendar";

/**
 * How long each kind of record is kept (TS-150, decision 86,
 * `research/workforce/compliance.md` section 3.10). Every record belongs to one
 * retention class. Nothing here reads the database: the daily job's deletions
 * are `keeping.server.ts`, `deleteExpiredContracts` and `deleteExpiredActivity`.
 *
 * - **The pay class**: contracts and their versions, leave adjustments,
 *   requests for leave other than sick and parental leave, requests for
 *   overtime, weekend and holiday work, and the activity log's records of
 *   them. Kept until 5 April seven years after the end of the tax year the
 *   record relates to. The minimum wage asks for six years from the end of
 *   the pay reference period after the one recorded (National Minimum Wage
 *   Regulations 2015, regulation 59(8)), and a pay reference period is at most
 *   a month, which Timesifier does not know; holiday records six years from
 *   when they were made (Working Time Regulations 1998, regulation 16B, from
 *   6 April 2026). Six years after the end of the tax year that follows covers
 *   both, whatever the pay period.
 * - **Sick and parental leave**, and the activity log's records of it, which
 *   name the kind: three years after the end of the tax year, as HMRC asks of
 *   "employee leave and sickness absences". It is the shortest lawful period
 *   for what is data about health. A request's log records go together, by
 *   the latest of their days: the request's last day where a record names it,
 *   else the day the record was made (`deleteExpiredActivity`).
 * - **Everything else in the activity log**: two calendar years from when it
 *   was made.
 *
 * A person's open record hold (`record_holds`) stops every one of these
 * deletions for that person's records.
 */

/** At most this many characters say why records are held (`record_holds_reason_length`). */
export const HOLD_REASON_MAX_LENGTH = 500;

/** The UK tax year ends on 5 April. */
export const TAX_YEAR_END = "04-05";

/** The pay class: years after the end of the tax year a record relates to. */
export const PAY_CLASS_KEEP_YEARS = 7;

/** Sick and parental leave: years after the end of the tax year (HMRC's three years for PAYE records). */
export const ABSENCE_KEEP_YEARS = 3;

/** The activity log's records of anything else: calendar years from when each was made. */
export const ACTIVITY_KEEP_YEARS = 2;

/** The kinds of leave kept as absence records, not in the pay class. */
export const ABSENCE_KINDS = ["sick", "parental"] as const;

/**
 * The kinds of thing whose activity records are kept with the pay class: the
 * trail of changes to the records that class keeps, and to time, expenses,
 * invoices, memberships and holds. Records of anything else are kept for
 * `ACTIVITY_KEEP_YEARS`; records of sick and parental leave, with the absence
 * class.
 */
export const PAY_CLASS_SUBJECTS = [
	"time_entry",
	"period",
	"leave",
	"leave_adjustment",
	"work_request",
	"contract",
	"expense",
	"invoice",
	"payment",
	"membership",
	"record_hold",
] as const satisfies readonly SubjectType[];

/**
 * The last day a record of a class kept `years` after its tax year may relate
 * to and be deleted on `today`: the end of the latest tax year whose `years`
 * were over before `today`. With seven, a contract that ended on Friday
 * 20 November 2026, in the tax year that ends on 5 April 2027, is kept until
 * Wednesday 5 April 2034 and deleted from Thursday 6 April 2034.
 */
export function deletableBy(today: Day, years: number): Day {
	const year = Number(today.slice(0, 4));
	const lastOver = today > `${year}-${TAX_YEAR_END}` ? year : year - 1;
	return `${lastOver - years}-${TAX_YEAR_END}`;
}

/** The pay class's `deletableBy`. */
export function payClassDeletableBy(today: Day): Day {
	return deletableBy(today, PAY_CLASS_KEEP_YEARS);
}

/**
 * The latest leave year whose adjustments may be deleted on `today`. A leave
 * year is named by the calendar year it starts in, so it ends by 31 December
 * of the year after; an adjustment is kept until that day's tax year is over
 * by the pay class.
 */
export function deletableLeaveYear(today: Day): number {
	return Number(payClassDeletableBy(today).slice(0, 4)) - 2;
}

/**
 * The instant before which an activity record of anything outside the pay
 * class is deleted at `now`: the same moment two calendar years before. A
 * record made on 1 March 2027 is kept until 1 March 2029, a leap day between
 * or not, where 730 days would end a day short.
 */
export function activityExpiry(now: Date): Date {
	const before = new Date(now.getTime());
	before.setUTCFullYear(before.getUTCFullYear() - ACTIVITY_KEEP_YEARS);
	// Two years before 29 February is 28 February: JavaScript would roll it on to 1 March.
	if (before.getUTCMonth() !== now.getUTCMonth()) before.setUTCDate(0);
	return before;
}

/** The instant before which a pay-class activity record is deleted at `now`: the start of the day after `payClassDeletableBy`. */
export function payClassActivityExpiry(now: Date): Date {
	const last = payClassDeletableBy(now.toISOString().slice(0, 10));
	return new Date(Date.parse(`${last}T00:00:00Z`) + 24 * 60 * 60 * 1000);
}

/**
 * Whether the row aliased `alias`, with `organisation_id` and `user_id`, is
 * held: its person has an open hold in its organisation. Every deletion for
 * age leaves held rows alone.
 */
export const HELD = (alias: string, person = "user_id") =>
	`exists (select 1 from record_holds h where h.organisation_id = ${alias}.organisation_id and h.user_id = ${alias}.${person} and h.lifted_at is null)`;
