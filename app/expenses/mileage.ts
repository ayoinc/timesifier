import { addDays, type Day } from "~/time/calendar";

import { priceOn } from "./expenses";
import {
	HMRC_CAR_MILEAGE_FIRST_MILES,
	HMRC_CAR_MILEAGE_LATER_PENCE,
	HMRC_CAR_MILEAGE_PENCE,
} from "./starter";

/**
 * A person's business miles in a tax year and HMRC's approved amount for them
 * (TS-098e, contracts-model.md sections 3 and 4). The approved amount a
 * person may be paid tax-free for a car or van is HMRC's rate in force on the
 * first day of the tax year, from TS-119's dated seed (`HMRC_CAR_MILEAGE_PENCE`),
 * for each of the first 10,000 business miles in the tax year, and 25p for
 * each after; all three come from `starter.ts`. What is paid above it the
 * employer reports or taxes, so payroll is given the miles of the month and
 * of the tax year to date, and the amount above the approved amount.
 *
 * Miles are in thousandths, as an expense's quantity is. A claim's approved
 * amount is rounded down to the penny once, here in `approvedMinor` and
 * nowhere else: rounding down never puts it above the miles at their rate.
 * Nothing here reads the database: `rules.server.ts` does.
 */

/** The business miles of a tax year at the first rate, in thousandths. */
export const FIRST_RATE_MILLI = HMRC_CAR_MILEAGE_FIRST_MILES * 1000;

/** A UK tax year, 6 April to 5 April. */
export interface TaxYear {
	first: Day;
	last: Day;
}

/** The tax year `day` is in: from 6 April of its year, or of the year before for a day before 6 April. */
export function taxYearOf(day: Day): TaxYear {
	const year = Number(day.slice(0, 4));
	const starts = day.slice(5) >= "04-06" ? year : year - 1;
	return {
		first: `${String(starts).padStart(4, "0")}-04-06`,
		last: `${String(starts + 1).padStart(4, "0")}-04-05`,
	};
}

/** HMRC's approved pence a mile for the first 10,000 business miles of the tax year `day` is in: its rate on the year's first day. */
export function firstRatePence(day: Day): number {
	return priceOn(HMRC_CAR_MILEAGE_PENCE, taxYearOf(day).first) ?? 0;
}

/**
 * The approved amount, in pence, for a claim of `milli` thousandths of a mile
 * on `day`, after `beforeMilli` already claimed in its tax year. A claim that
 * crosses 10,000 miles is split at the boundary: the miles up to it at the
 * year's first rate, the rest at 25p. Rounded down to the penny, once.
 */
export function approvedMinor(beforeMilli: number, milli: number, day: Day): number {
	const first = Math.max(0, Math.min(milli, FIRST_RATE_MILLI - beforeMilli));
	const later = milli - first;
	return Math.floor((first * firstRatePence(day) + later * HMRC_CAR_MILEAGE_LATER_PENCE) / 1000);
}

/** A claim of mileage paid back: its miles in thousandths and what it pays, in pence. */
export interface MileageClaim {
	id: string;
	spentOn: Day;
	quantityMilli: number;
	amountMinor: number;
}

/** A claim with the miles of its tax year before it and its approved amount. */
export interface MileageLine extends MileageClaim {
	taxYear: Day;
	beforeMilli: number;
	approvedMinor: number;
}

/** `claims` in the order they count, by day and then as they were made, each with its approved amount. */
export function mileageLines(claims: readonly MileageClaim[]): MileageLine[] {
	const sorted = [...claims].sort((a, b) =>
		a.spentOn === b.spentOn ? (a.id < b.id ? -1 : 1) : a.spentOn < b.spentOn ? -1 : 1,
	);
	const counted = new Map<Day, number>();
	return sorted.map((claim) => {
		const taxYear = taxYearOf(claim.spentOn).first;
		const beforeMilli = counted.get(taxYear) ?? 0;
		counted.set(taxYear, beforeMilli + claim.quantityMilli);
		return {
			...claim,
			taxYear,
			beforeMilli,
			approvedMinor: approvedMinor(beforeMilli, claim.quantityMilli, claim.spentOn),
		};
	});
}

/** What payroll is given of a person's mileage in a month (contracts-model.md section 4). */
export interface MileageFigures {
	/** Business miles claimed in the month, in thousandths. */
	milesInMonthMilli: number;
	/** Business miles claimed in the tax year to the month's last day, in thousandths. */
	milesTaxYearMilli: number;
	/** Paid for them in the tax year to date, in pence. */
	paidTaxYearMinor: number;
	/** HMRC's approved amount for them, in pence. */
	approvedTaxYearMinor: number;
	/** What is paid above the approved amount in the tax year to date: never below nothing. */
	excessTaxYearMinor: number;
	/**
	 * How much of that the month added: the excess to its last day less the
	 * excess to the day before it, in each tax year the month touches (April
	 * touches two). Below nothing only where a later claim is paid under the
	 * approved amount after an earlier one was paid over it.
	 */
	excessInMonthMinor: number;
}

/** The amount above the approved amount in the tax year of `day`, from its first day to `day`. */
function excessTo(lines: readonly MileageLine[], day: Day): number {
	const { first } = taxYearOf(day);
	let paid = 0;
	let approved = 0;
	for (const line of lines) {
		if (line.spentOn < first || line.spentOn > day) continue;
		paid += line.amountMinor;
		approved += line.approvedMinor;
	}
	return Math.max(0, paid - approved);
}

/** The figures of the month `first` to `last` from every claim of the person, earlier ones included. */
export function mileageInMonth(
	claims: readonly MileageClaim[],
	first: Day,
	last: Day,
): MileageFigures {
	const lines = mileageLines(claims);
	const year = taxYearOf(last);
	let milesInMonthMilli = 0;
	let milesTaxYearMilli = 0;
	let paidTaxYearMinor = 0;
	let approvedTaxYearMinor = 0;
	for (const line of lines) {
		if (line.spentOn >= first && line.spentOn <= last) milesInMonthMilli += line.quantityMilli;
		if (line.spentOn >= year.first && line.spentOn <= last) {
			milesTaxYearMilli += line.quantityMilli;
			paidTaxYearMinor += line.amountMinor;
			approvedTaxYearMinor += line.approvedMinor;
		}
	}
	// The excess before the month, in the tax year its first day is in; none before a tax year's first day.
	const before = (day: Day) =>
		taxYearOf(day).first === day ? 0 : excessTo(lines, addDays(day, -1));
	const excessInMonthMinor =
		year.first <= first
			? excessTo(lines, last) - before(first)
			: excessTo(lines, addDays(year.first, -1)) - before(first) + excessTo(lines, last);
	return {
		milesInMonthMilli,
		milesTaxYearMilli,
		paidTaxYearMinor,
		approvedTaxYearMinor,
		excessTaxYearMinor: Math.max(0, paidTaxYearMinor - approvedTaxYearMinor),
		excessInMonthMinor,
	};
}
