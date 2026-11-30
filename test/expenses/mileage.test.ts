import { describe, expect, it } from "vitest";

import {
	approvedMinor,
	FIRST_RATE_MILLI,
	firstRatePence,
	type MileageClaim,
	mileageInMonth,
	mileageLines,
	taxYearOf,
} from "~/expenses/mileage";
import { HMRC_CAR_MILEAGE_LATER_PENCE } from "~/expenses/starter";
import { addDays, type Day } from "~/time/calendar";

// HMRC's approved amount for a car or van (TS-098e, contracts-model.md
// section 3): the tax year's rate from TS-119's dated seed for the first
// 10,000 business miles of a tax year, 25p after, rounded down once a claim.

/** A seeded generator, so a failing case can be run again. */
function random(seed: number): () => number {
	let state = seed;
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
	};
}

const miles = (n: number) => n * 1000;

describe("the tax year", () => {
	it("runs 6 April to 5 April: 5 April is in the year before, 6 April starts the next", () => {
		expect(taxYearOf("2027-04-05")).toEqual({ first: "2026-04-06", last: "2027-04-05" });
		expect(taxYearOf("2027-04-06")).toEqual({ first: "2027-04-06", last: "2028-04-05" });
		expect(taxYearOf("2027-01-01")).toEqual({ first: "2026-04-06", last: "2027-04-05" });
	});

	it("starts the count of miles again on 6 April", () => {
		const lines = mileageLines([
			{ id: "a", spentOn: "2027-04-05", quantityMilli: miles(9_000), amountMinor: 0 },
			{ id: "b", spentOn: "2027-04-06", quantityMilli: miles(2_000), amountMinor: 0 },
		]);
		expect(lines.map((l) => l.beforeMilli)).toEqual([0, 0]);
		// All of the second at 55p: none of the year before counts.
		expect(lines[1]?.approvedMinor).toBe(2_000 * 55);
	});
});

describe("the rate", () => {
	it("is the seed's: 45p for a claim on 5 April 2026, 55p from 6 April 2026", () => {
		expect(firstRatePence("2026-04-05")).toBe(45);
		expect(firstRatePence("2026-04-06")).toBe(55);
		expect(approvedMinor(0, miles(100), "2026-04-05")).toBe(4_500);
		expect(approvedMinor(0, miles(100), "2026-04-06")).toBe(5_500);
	});
});

describe("the approved amount", () => {
	it("is £6,000 for gov.uk's 12,000 miles: 10,000 at 55p and 2,000 at 25p", () => {
		expect(approvedMinor(0, miles(12_000), "2026-06-01")).toBe(600_000);
		// The same miles in claims come to the same.
		const claims: MileageClaim[] = [4_000, 4_000, 4_000].map((n, i) => ({
			id: String(i),
			spentOn: addDays("2026-06-01", i),
			quantityMilli: miles(n),
			amountMinor: n * 55,
		}));
		const total = mileageLines(claims).reduce((sum, l) => sum + l.approvedMinor, 0);
		expect(total).toBe(600_000);
	});

	it("splits a claim that crosses 10,000 miles at the boundary", () => {
		// 9,900 before, 300 now: 100 at 55p and 200 at 25p.
		expect(approvedMinor(miles(9_900), miles(300), "2026-06-01")).toBe(100 * 55 + 200 * 25);
		// Exactly to the boundary is all at 55p; after it, all at 25p.
		expect(approvedMinor(miles(9_700), miles(300), "2026-06-01")).toBe(300 * 55);
		expect(approvedMinor(FIRST_RATE_MILLI, miles(300), "2026-06-01")).toBe(
			300 * HMRC_CAR_MILEAGE_LATER_PENCE,
		);
	});

	it("never exceeds the rate × the miles, and a claim crossing 10,000 splits at it (property)", () => {
		const next = random(98_005);
		for (let run = 0; run < 2_000; run++) {
			const day: Day = addDays("2025-01-01", Math.floor(next() * 900));
			const rate = firstRatePence(day);
			const before = Math.floor(next() * miles(14_000));
			const milli = 1 + Math.floor(next() * miles(3_000));
			const approved = approvedMinor(before, milli, day);
			expect(approved).toBeLessThanOrEqual((rate * milli) / 1000);
			expect(approved).toBeLessThanOrEqual((55 * milli) / 1000);
			const first = Math.max(0, Math.min(milli, FIRST_RATE_MILLI - before));
			expect(approved).toBe(
				Math.floor((first * rate + (milli - first) * HMRC_CAR_MILEAGE_LATER_PENCE) / 1000),
			);
		}
	});
});

describe("the month's figures", () => {
	it("give the miles of the month and of the tax year, and what is paid above the approved amount", () => {
		// Paid at 60p a mile: 5p above 55p for each of the first 10,000, 35p after.
		const claims: MileageClaim[] = [
			{ id: "1", spentOn: "2026-10-10", quantityMilli: miles(9_000), amountMinor: 9_000 * 60 },
			{ id: "2", spentOn: "2026-11-10", quantityMilli: miles(2_000), amountMinor: 2_000 * 60 },
		];
		const november = mileageInMonth(claims, "2026-11-01", "2026-11-30");
		expect(november.milesInMonthMilli).toBe(miles(2_000));
		expect(november.milesTaxYearMilli).toBe(miles(11_000));
		expect(november.paidTaxYearMinor).toBe(11_000 * 60);
		expect(november.approvedTaxYearMinor).toBe(10_000 * 55 + 1_000 * 25);
		expect(november.excessTaxYearMinor).toBe(11_000 * 60 - (10_000 * 55 + 1_000 * 25));
		// October's excess was 9,000 × 5p; November added the rest.
		expect(november.excessInMonthMinor).toBe(november.excessTaxYearMinor - 9_000 * 5);
	});

	it("count April's first five days in the tax year before", () => {
		const claims: MileageClaim[] = [
			{ id: "1", spentOn: "2027-04-05", quantityMilli: miles(10), amountMinor: 10 * 60 },
			{ id: "2", spentOn: "2027-04-06", quantityMilli: miles(10), amountMinor: 10 * 60 },
		];
		const april = mileageInMonth(claims, "2027-04-01", "2027-04-30");
		expect(april.milesInMonthMilli).toBe(miles(20));
		expect(april.milesTaxYearMilli).toBe(miles(10));
		// 5p above on each: both in the month, one in each tax year.
		expect(april.excessInMonthMinor).toBe(100);
		expect(april.excessTaxYearMinor).toBe(50);
	});
});
