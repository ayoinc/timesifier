import * as z from "zod";

import { decimalAmount, decimalHours } from "~/contractors/contractors";
import {
	CONTRACT_KINDS,
	MULTIPLIER_LABELS,
	type Multiplier,
	PayBasis,
} from "~/contracts/contracts";
import { KindKey, LeavePay } from "~/leave/kinds";
import { BASIS_POINTS } from "~/money/money";
import { addDays, Day, monthDays } from "~/time/calendar";
import { formatDayAndTime, formatMonth, LOCALE } from "~/time/format";

/**
 * The monthly payroll export (TS-098f, decision 90; research/contracts-model.md
 * section 4). A month's figures for each person are a `PersonMonth`: whole
 * minutes, half days and minor units, worked out from stored days
 * (`spent_on`) by `payroll.server.ts`. Nothing here reads the database or a
 * clock.
 *
 * Every figure a file or a comparison reads is an element of `PAY_ELEMENTS`,
 * the one list of them. A format maps elements to its columns in one place
 * (`formats.ts`), so a new element, such as TS-098j's holiday accrued on
 * irregular hours or TS-130's named pay elements with their codes, is a row
 * here, a field of `PersonMonth`, and a column there. Stored runs read the
 * same: a field a later element adds is optional, so an earlier run still parses.
 *
 * Rounding happens in one place: a figure's whole minutes become hours with
 * `decimalHours`, six decimal places rounded half up, once, as the cells are
 * written (`hoursCell`). No figure is a sum of rounded figures.
 */

/** A calendar month, "2026-11". */
export const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Not a month.");
export type Month = z.infer<typeof Month>;

/** The formats a month exports in. */
export const PAYROLL_FORMATS = ["generic", "brightpay"] as const;
export const PayrollFormat = z.enum(PAYROLL_FORMATS);
export type PayrollFormat = z.infer<typeof PayrollFormat>;

export const FORMAT_LABELS: Record<PayrollFormat, string> = {
	generic: "Generic CSV, a summary and a detail",
	brightpay: "BrightPay, hourly payments",
};

/** The month `day` is in. */
export function monthOf(day: Day): Month {
	return day.slice(0, 7);
}

/** The month before `month`. */
export function monthBefore(month: Month): Month {
	return monthOf(addDays(`${month}-01`, -1));
}

/** The month after `month`. */
export function monthAfter(month: Month): Month {
	return monthOf(addDays(monthDays(month).last, 1));
}

/** The month in words with its year: "November 2026". */
export function monthWords(month: Month): string {
	return formatMonth(`${month}-01`);
}

const SHORT_DAY = new Intl.DateTimeFormat(LOCALE, {
	weekday: "short",
	day: "numeric",
	month: "short",
	timeZone: "UTC",
});

/** A day as payroll's sentences write it: "Mon 24 Nov". */
export function shortDay(day: Day): string {
	return SHORT_DAY.format(new Date(`${day}T00:00:00Z`)).replace(",", "");
}

/** Two days as a sentence writes them: "Tue 10 to Thu 12", or "Fri 28 Nov to Tue 2 Dec" across months. */
export function shortRange(first: Day, last: Day): string {
	if (first === last) return shortDay(first);
	if (first.slice(0, 7) !== last.slice(0, 7)) return `${shortDay(first)} to ${shortDay(last)}`;
	const dayOnly = (day: Day) => shortDay(day).split(" ").slice(0, 2).join(" ");
	return `${dayOnly(first)} to ${dayOnly(last)}`;
}

/**
 * The warning of a reopened week or a changed contract whose days a run
 * already holds (section 4, "Reopening is allowed and warned"): each month's
 * latest such run, by when it was made in `zone`, and that the next export
 * lists the change. Null where no run holds them.
 */
export function exportedSentence(
	runs: readonly { month: Month; at: number }[],
	zone: string,
): string | null {
	const [first, ...more] = [...runs].sort((a, b) => (a.month < b.month ? -1 : 1));
	if (!first) return null;
	const when = (run: { at: number }) => formatDayAndTime(run.at, zone);
	const exported = [
		`${monthWords(first.month)}'s payroll was exported on ${when(first)}`,
		...more.map((run) => `${monthWords(run.month)}'s on ${when(run)}`),
	].join(", and ");
	return more.length === 0
		? `${exported}. Export it again to send the change: the next export lists what changed.`
		: `${exported}. Export them again to send the change: the next exports list what changed.`;
}

/** What a person's row may be flagged with (section 4, "Flags"). */
export const FLAG_KINDS = [
	"toil_below_zero",
	"outside_contract",
	"expense_over_limit",
	"average_48",
] as const;
export const FlagKind = z.enum(FLAG_KINDS);

const Flag = z.object({ kind: FlagKind, words: z.string() });
export type Flag = z.infer<typeof Flag>;

/** Paid overtime at one multiplier, in whole minutes. */
const PaidOvertime = z.object({ multiplierBp: z.number().int(), minutes: z.number().int() });

/** One kind of leave in the month, on working days. */
const LeaveLine = z.object({
	kind: KindKey,
	name: z.string(),
	pay: LeavePay,
	halfDays: z.number().int(),
	minutes: z.number().int(),
	/** Each day taken, a half day included. */
	days: z.array(Day),
});
export type LeaveLine = z.infer<typeof LeaveLine>;

/**
 * One person's month: every figure of section 4, as stored in a run's
 * `payroll_run_people.figures`. Minutes, half days, minor units and
 * thousandths of a mile, all whole.
 */
export const PersonMonth = z.object({
	userId: z.string(),
	name: z.string(),
	/** First name and surname, as BrightPay asks for them: the name split at its last space. */
	firstName: z.string(),
	surname: z.string(),
	email: z.string(),
	worksNumber: z.string().nullable(),
	/** The employee contract the month's last covered day is under; null under "No contract". */
	contract: z
		.object({
			id: z.string(),
			kind: z.enum(CONTRACT_KINDS),
			jobTitle: z.string().nullable(),
			startsOn: Day,
			endsOn: Day.nullable(),
			/** Their first employee contract started in the month. */
			started: z.boolean(),
			/** Their last employee contract ended in the month, and no other follows it. */
			left: z.boolean(),
		})
		.nullable(),
	/** To check against, never to calculate (section 4). */
	pay: z
		.object({ basis: PayBasis, amountMinor: z.number().int(), currency: z.string() })
		.nullable(),
	hours: z.object({
		expected: z.number().int(),
		regular: z.number().int(),
		overtimeUnpaid: z.number().int(),
		overtimePaid: z.array(PaidOvertime),
		overtimeToil: z.number().int(),
	}),
	/** Time off in lieu in the month and its balance at the month's end; null where none of their contracts banks it. */
	toil: z
		.object({
			earned: z.number().int(),
			taken: z.number().int(),
			expired: z.number().int(),
			balance: z.number().int(),
		})
		.nullable(),
	leave: z.array(LeaveLine),
	/** Public holidays on their working days. */
	holidays: z.array(z.object({ day: Day, name: z.string(), minutes: z.number().int() })),
	/** Annual leave left at the month's end, from the contract; null where no contract gives the year. */
	annualLeftMinutes: z.number().int().nullable(),
	/** On leaving in the month: the leave untaken, or below nothing overtaken. */
	leavingLeftMinutes: z.number().int().nullable(),
	/** Reimbursable expenses of approved weeks, accepted where their contract asks it, by currency and category. */
	expenses: z.array(
		z.object({ currency: z.string(), category: z.string(), amountMinor: z.number().int() }),
	),
	mileage: z.object({
		milesMonthMilli: z.number().int(),
		milesTaxYearMilli: z.number().int(),
		excessMonthMinor: z.number().int(),
		excessTaxYearMinor: z.number().int(),
	}),
	flags: z.array(Flag),
});
export type PersonMonth = z.infer<typeof PersonMonth>;

/** The kinds of a detail line: time by how it is paid, leave and public holidays, and expenses. */
export const DETAIL_KINDS = [
	"regular",
	"overtime_unpaid",
	"overtime_paid",
	"overtime_toil",
	"leave",
	"public_holiday",
	"expense",
] as const;

/** One line of the detail file: a person's day, kind and project. */
export const DetailLine = z.object({
	day: Day,
	kind: z.enum(DETAIL_KINDS),
	/** The multiplier of paid overtime, the leave kind's key, or the expense's category. */
	of: z.string().nullable(),
	/** How a day of leave is paid. */
	pay: LeavePay.nullable(),
	clientCode: z.string().nullable(),
	projectCode: z.string().nullable(),
	workPackageCode: z.string().nullable(),
	minutes: z.number().int(),
	amountMinor: z.number().int().nullable(),
	currency: z.string().nullable(),
});
export type DetailLine = z.infer<typeof DetailLine>;
export const DetailLines = z.array(DetailLine);

/** A run's people's changes since the run it replaces: the elements whose figures moved. */
export const Changes = z.array(z.string());

// The cells: the one place figures become text.

/** Whole minutes as hours, six decimal places, rounded half up once: 450 is "7.500000". */
export function hoursCell(minutes: number): string {
	const sign = minutes < 0 ? "-" : "";
	return `${sign}${decimalHours(Math.abs(minutes) * 60)}`;
}

/** Half days as days: 3 is "1.5". */
export function daysCell(halfDays: number): string {
	return String(halfDays / 2);
}

/** Thousandths of a mile as miles: 12500 is "12.500". */
export function milesCell(milli: number): string {
	return `${Math.trunc(milli / 1000)}.${String(milli % 1000).padStart(3, "0")}`;
}

/** A multiplier as a figure: 15000 is "1.5", 13333 is "1.3333". */
export function multiplierCell(bp: number): string {
	return String(bp / BASIS_POINTS);
}

/** A multiplier in words: "Time and a half". */
export function multiplierLabel(bp: number): string {
	return MULTIPLIER_LABELS[bp as Multiplier] ?? `${multiplierCell(bp)}×`;
}

/** What an element is counted in, and so how its cell is written. */
export type Unit = "hours" | "days" | "money" | "miles";

/** One value of an element for a person: `of` tells apart a multiplier, a kind or a currency. */
export interface ElementValue {
	of: string | null;
	/** Words for `of`: "Time and a half", "Sick leave". */
	ofLabel?: string;
	value: number;
	currency?: string;
}

/** A figure of section 4 as files and comparisons read it. */
export interface PayElement {
	key: string;
	label: string;
	unit: Unit;
	values(person: PersonMonth): ElementValue[];
}

const one = (value: number): ElementValue[] => [{ of: null, value }];
const kinds = (person: PersonMonth, pick: (line: LeaveLine) => number): ElementValue[] =>
	person.leave.map((line) => ({ of: line.kind, ofLabel: line.name, value: pick(line) }));

/**
 * Every figure of a person's month (section 4), in the order a summary lists
 * them. A new figure is a row here; each format's columns are in `formats.ts`.
 */
export const PAY_ELEMENTS: readonly PayElement[] = [
	{
		key: "expected_hours",
		label: "Hours expected",
		unit: "hours",
		values: (p) => one(p.hours.expected),
	},
	{
		key: "regular_hours",
		label: "Regular hours",
		unit: "hours",
		values: (p) => one(p.hours.regular),
	},
	{
		key: "overtime_unpaid_hours",
		label: "Overtime not paid",
		unit: "hours",
		values: (p) => one(p.hours.overtimeUnpaid),
	},
	{
		key: "overtime_paid_hours",
		label: "Overtime paid",
		unit: "hours",
		values: (p) =>
			p.hours.overtimePaid.map((o) => ({
				of: `x${multiplierCell(o.multiplierBp)}`,
				ofLabel: multiplierLabel(o.multiplierBp),
				value: o.minutes,
			})),
	},
	{
		key: "overtime_toil_hours",
		label: "Overtime banked as time off in lieu",
		unit: "hours",
		values: (p) => one(p.hours.overtimeToil),
	},
	{
		key: "toil_earned_hours",
		label: "Time off in lieu earned",
		unit: "hours",
		values: (p) => (p.toil ? one(p.toil.earned) : []),
	},
	{
		key: "toil_taken_hours",
		label: "Time off in lieu taken",
		unit: "hours",
		values: (p) => (p.toil ? one(p.toil.taken) : []),
	},
	{
		key: "toil_expired_hours",
		label: "Time off in lieu expired",
		unit: "hours",
		values: (p) => (p.toil ? one(p.toil.expired) : []),
	},
	{
		key: "toil_balance_hours",
		label: "Time off in lieu held at the month's end",
		unit: "hours",
		values: (p) => (p.toil ? one(p.toil.balance) : []),
	},
	{
		key: "leave_days",
		label: "Leave, days",
		unit: "days",
		values: (p) => kinds(p, (l) => l.halfDays),
	},
	{
		key: "leave_hours",
		label: "Leave, hours",
		unit: "hours",
		values: (p) => kinds(p, (l) => l.minutes),
	},
	{
		key: "public_holiday_days",
		label: "Public holidays, days",
		unit: "days",
		values: (p) => (p.holidays.length > 0 ? one(p.holidays.length * 2) : []),
	},
	{
		key: "public_holiday_hours",
		label: "Public holidays, hours",
		unit: "hours",
		values: (p) =>
			p.holidays.length > 0 ? one(p.holidays.reduce((sum, h) => sum + h.minutes, 0)) : [],
	},
	{
		key: "annual_leave_left_hours",
		label: "Annual leave left at the month's end",
		unit: "hours",
		values: (p) => (p.annualLeftMinutes === null ? [] : one(p.annualLeftMinutes)),
	},
	{
		key: "leaving_leave_left_hours",
		label: "Leave untaken on leaving, or overtaken below nothing",
		unit: "hours",
		values: (p) => (p.leavingLeftMinutes === null ? [] : one(p.leavingLeftMinutes)),
	},
	{
		key: "reimburse",
		label: "Expenses to reimburse",
		unit: "money",
		values: (p) => {
			const totals = new Map<string, number>();
			for (const e of p.expenses)
				totals.set(e.currency, (totals.get(e.currency) ?? 0) + e.amountMinor);
			return [...totals]
				.sort(([a], [b]) => (a < b ? -1 : 1))
				.map(([currency, value]) => ({ of: currency, ofLabel: currency, value, currency }));
		},
	},
	{
		key: "miles_month",
		label: "Business miles in the month",
		unit: "miles",
		values: (p) => one(p.mileage.milesMonthMilli),
	},
	{
		key: "miles_tax_year",
		label: "Business miles in the tax year to date",
		unit: "miles",
		values: (p) => one(p.mileage.milesTaxYearMilli),
	},
	{
		key: "mileage_excess_month",
		label: "Mileage paid above the approved amount in the month",
		unit: "money",
		values: (p) => [
			{ of: "GBP", ofLabel: "GBP", value: p.mileage.excessMonthMinor, currency: "GBP" },
		],
	},
	{
		key: "mileage_excess_tax_year",
		label: "Mileage paid above the approved amount in the tax year to date",
		unit: "money",
		values: (p) => [
			{ of: "GBP", ofLabel: "GBP", value: p.mileage.excessTaxYearMinor, currency: "GBP" },
		],
	},
];

/** The cell of one value of an element. */
export function elementCell(unit: Unit, value: ElementValue): string {
	switch (unit) {
		case "hours":
			return hoursCell(value.value);
		case "days":
			return daysCell(value.value);
		case "miles":
			return milesCell(value.value);
		case "money":
			return decimalAmount(value.value, value.currency ?? "GBP");
	}
}

/** The name of one value of an element, as a change names it: "Overtime paid, time and a half". */
function valueName(element: PayElement, value: ElementValue): string {
	return value.ofLabel ? `${element.label}, ${value.ofLabel}` : element.label;
}

/** Everything else about a person that a change names, besides the elements. */
const PERSON_FIELDS: readonly { label: string; of: (p: PersonMonth) => unknown }[] = [
	{ label: "Works number", of: (p) => p.worksNumber },
	{ label: "Contract", of: (p) => p.contract },
	{ label: "Pay", of: (p) => p.pay },
	{ label: "Sick days", of: (p) => p.leave.find((l) => l.kind === "sick")?.days ?? [] },
	{ label: "Flags", of: (p) => p.flags.map((f) => f.words) },
];

/**
 * What changed for a person between the run before and now: the name of each
 * figure that moved, in the order of `PAY_ELEMENTS`. Empty when nothing did.
 */
export function changesBetween(before: PersonMonth, after: PersonMonth): string[] {
	const changed: string[] = [];
	for (const field of PERSON_FIELDS) {
		if (JSON.stringify(field.of(before)) !== JSON.stringify(field.of(after))) {
			changed.push(field.label);
		}
	}
	for (const element of PAY_ELEMENTS) {
		const was = new Map(element.values(before).map((v) => [`${v.of}`, v]));
		const now = element.values(after);
		const names = new Set<string>();
		for (const value of now) {
			if (was.get(`${value.of}`)?.value !== value.value) names.add(valueName(element, value));
			was.delete(`${value.of}`);
		}
		for (const gone of was.values()) if (gone.value !== 0) names.add(valueName(element, gone));
		changed.push(...names);
	}
	return changed;
}

/**
 * What stops a month's export, each with its sentence (section 4, "What it
 * refuses"). `brightpay` stops BrightPay's file alone (`brightPayRefusals`).
 */
export type Refusal =
	| { kind: "not_ended"; words: string }
	| { kind: "week"; userId: string; words: string }
	| { kind: "leave"; userId: string; words: string }
	| { kind: "expenses"; userId: string; words: string }
	| { kind: "day_over_24"; userId: string; words: string }
	| { kind: "day_over_limit"; userId: string; words: string }
	| { kind: "brightpay"; userId: string; words: string };

export function notEnded(month: Month): Refusal {
	const from = addDays(monthDays(month).last, 1);
	return {
		kind: "not_ended",
		words: `${monthWords(month)} hasn't ended yet. It can be exported from ${shortDay(from)}.`,
	};
}

export function weekNotApproved(userId: string, name: string, weekStartsOn: Day): Refusal {
	return {
		kind: "week",
		userId,
		words: `${name}'s week of ${shortDay(weekStartsOn)} isn't approved.`,
	};
}

/** A day holding more than its limit (D8, `dayLimit`): it blocks Submit already, and the export checks again. */
export function dayOverLimit(userId: string, name: string, day: Day): Refusal {
	return {
		kind: "day_over_limit",
		userId,
		words: `${name}'s ${shortDay(day)} holds more than its limit.`,
	};
}

export function leaveWaiting(userId: string, name: string, startsOn: Day, endsOn: Day): Refusal {
	return {
		kind: "leave",
		userId,
		words: `Leave waiting: ${name}, ${shortRange(startsOn, endsOn)}.`,
	};
}

export function expensesWaiting(
	userId: string,
	name: string,
	count: number,
	total: string,
): Refusal {
	const expenses = count === 1 ? "1 expense" : `${count} expenses`;
	return {
		kind: "expenses",
		userId,
		words: `Expenses waiting to be accepted for payroll: ${name}, ${expenses}, ${total}.`,
	};
}

export function dayOver24(userId: string, name: string, day: Day): Refusal {
	return {
		kind: "day_over_24",
		userId,
		words: `${name}'s ${shortDay(day)} holds more than 24 hours.`,
	};
}

/** A name as BrightPay's two columns take it: the surname after the last space, the rest first. */
export function splitName(name: string): { firstName: string; surname: string } {
	const trimmed = name.trim();
	const at = trimmed.lastIndexOf(" ");
	return at < 0
		? { firstName: trimmed, surname: "" }
		: { firstName: trimmed.slice(0, at), surname: trimmed.slice(at + 1) };
}
