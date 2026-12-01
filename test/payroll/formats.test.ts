import { describe, expect, it } from "vitest";

import {
	BRIGHTPAY_COLUMNS,
	brightPayHourly,
	brightPayRefusals,
	genericDetail,
	genericSummary,
	type RunPerson,
} from "~/payroll/formats";
import { changesBetween, type DetailLine, hoursCell, type PersonMonth } from "~/payroll/payroll";

// The files of a payroll run (TS-098f, research/contracts-model.md section 4,
// "Formats") against fixtures written out by hand: the generic summary and
// detail CSVs, and BrightPay's single CSV template with its own column names.
// The fixtures keep plain line ends; the files' are CRLF, so the fixtures'
// are made CRLF before the comparison.

const fixtures = import.meta.glob<string>("./fixtures/*.csv", {
	eager: true,
	query: "?raw",
	import: "default",
});
const fixture = (name: string) =>
	(fixtures[`./fixtures/${name}`] ?? "missing fixture").replace(/\r?\n/g, "\r\n");

const MILEAGE_NONE = {
	milesMonthMilli: 0,
	milesTaxYearMilli: 0,
	excessMonthMinor: 0,
	excessTaxYearMinor: 0,
};

/** Paid by the hour, overtime at two multipliers, a half day, two sick days, a holiday, expenses and miles. */
const BEA: PersonMonth = {
	userId: "u-bea",
	name: "Bea Hartley",
	firstName: "Bea",
	surname: "Hartley",
	email: "bea@example.com",
	worksNumber: "W-001",
	contract: {
		id: "c-bea",
		kind: "permanent",
		jobTitle: "Site lead",
		startsOn: "2026-01-05",
		endsOn: null,
		started: false,
		left: false,
	},
	pay: { basis: "hourly", amountMinor: 1500, currency: "GBP" },
	hours: {
		expected: 7875,
		regular: 1125,
		overtimeUnpaid: 0,
		overtimePaid: [
			{ multiplierBp: 15000, minutes: 120 },
			{ multiplierBp: 20000, minutes: 180 },
		],
		overtimeToil: 0,
	},
	toil: null,
	leave: [
		{
			kind: "annual",
			name: "Annual leave",
			pay: "paid",
			halfDays: 1,
			minutes: 225,
			days: ["2026-11-04"],
		},
		{
			kind: "sick",
			name: "Sick leave",
			pay: "statutory",
			halfDays: 4,
			minutes: 900,
			days: ["2026-11-12", "2026-11-13"],
		},
	],
	holidays: [{ day: "2026-11-30", name: "St Andrew's Day", minutes: 450 }],
	annualLeftMinutes: 11025,
	leavingLeftMinutes: null,
	expenses: [
		{ currency: "GBP", category: "Travel", amountMinor: 4250 },
		{ currency: "GBP", category: "Meals", amountMinor: 1299 },
	],
	mileage: {
		milesMonthMilli: 12500,
		milesTaxYearMilli: 140250,
		excessMonthMinor: 0,
		excessTaxYearMinor: 0,
	},
	flags: [],
};

/** Salaried, banking overtime, who left in the month; a name a spreadsheet would read as a formula. */
const TOBY: PersonMonth = {
	userId: "u-toby",
	name: "=HYPERLINK(1) Lee",
	firstName: "=HYPERLINK(1)",
	surname: "Lee",
	email: "toby@example.com",
	worksNumber: "+44",
	contract: {
		id: "c-toby",
		kind: "fixed_term",
		jobTitle: "@SUM(A1)",
		startsOn: "2026-03-02",
		endsOn: "2026-11-20",
		started: false,
		left: true,
	},
	pay: { basis: "yearly", amountMinor: 3_200_000, currency: "GBP" },
	hours: {
		expected: 6750,
		regular: 20,
		overtimeUnpaid: 0,
		overtimePaid: [],
		overtimeToil: 180,
	},
	// He took more time off in lieu than he banked, and more annual leave than his part year gave:
	// each balance is negative, and the leaver's is taken back from his last pay.
	toil: { earned: 270, taken: 420, expired: 0, balance: -150 },
	leave: [
		{
			kind: "toil",
			name: "Time off in lieu",
			pay: "paid",
			halfDays: 1,
			minutes: 225,
			days: ["2026-11-20"],
		},
	],
	holidays: [],
	annualLeftMinutes: -150,
	leavingLeftMinutes: -150,
	expenses: [],
	mileage: MILEAGE_NONE,
	flags: [{ kind: "toil_below_zero", words: "-Time off in lieu below nothing" }],
};

const line = (
	day: string,
	kind: DetailLine["kind"],
	minutes: number,
	more: Partial<DetailLine> = {},
) =>
	({
		day,
		kind,
		of: null,
		pay: null,
		clientCode: null,
		projectCode: null,
		workPackageCode: null,
		minutes,
		amountMinor: null,
		currency: null,
		...more,
	}) satisfies DetailLine;

const BEA_DETAIL: DetailLine[] = [
	line("2026-11-02", "regular", 450, { clientCode: "ACME", projectCode: "SITE-1" }),
	line("2026-11-03", "overtime_paid", 120, { of: "15000", projectCode: "SITE-1" }),
	line("2026-11-04", "leave", 225, { of: "annual", pay: "paid" }),
	line("2026-11-07", "overtime_paid", 180, { of: "20000", projectCode: "=SITE" }),
	line("2026-11-12", "leave", 450, { of: "sick", pay: "statutory" }),
	line("2026-11-15", "expense", 0, { of: "Travel", amountMinor: 4250, currency: "GBP" }),
	line("2026-11-30", "public_holiday", 450, { of: "St Andrew's Day" }),
];

const TOBY_DETAIL: DetailLine[] = [
	line("2026-11-09", "regular", 20, { projectCode: "SITE-1", workPackageCode: "WP-2" }),
	line("2026-11-09", "overtime_toil", 180, { projectCode: "SITE-1" }),
	line("2026-11-20", "leave", 225, { of: "toil", pay: "paid" }),
];

const RUN: RunPerson[] = [
	{ person: BEA, detail: BEA_DETAIL, changes: ["Regular hours", "Overtime paid, Double time"] },
	{ person: TOBY, detail: TOBY_DETAIL, changes: null },
];

describe("the payroll files", () => {
	it("writes the generic summary: every element once for each multiplier, kind and currency", () => {
		expect(genericSummary(RUN)).toBe(fixture("generic-summary.csv"));
	});

	it("writes the generic detail: a line per person, day, kind and project", () => {
		expect(genericDetail(RUN)).toBe(fixture("generic-detail.csv"));
	});

	it("writes BrightPay's hourly payments in its own column names", () => {
		expect(brightPayHourly(RUN)).toBe(fixture("brightpay-hourly.csv"));
		expect(BRIGHTPAY_COLUMNS).toContain("Employee works number");
		expect(BRIGHTPAY_COLUMNS).toContain("Payment 1 - Number of time and a half hours");
	});

	it("starts every cell a spreadsheet would read as a formula with an apostrophe", () => {
		for (const file of [genericSummary(RUN), genericDetail(RUN), brightPayHourly(RUN)]) {
			const cells = file.split(/\r\n|,/);
			// A plain negative number is a number, not a formula; anything else starting so is escaped.
			for (const cell of cells.filter((c) => !/^-\d+(\.\d+)?$/.test(c))) {
				expect(cell).not.toMatch(/^"?[=+\-@\t\r]/);
			}
		}
		// Negative balances stay numbers: time off in lieu, annual leave left, and the leaver's.
		expect(genericSummary(RUN)).toContain(",0.000000,-2.500000,,,0.5,");
		expect(genericSummary(RUN)).toContain(",-2.500000,-2.500000,,0.000,");
		expect(brightPayHourly(RUN)).toContain("\r\n'=HYPERLINK(1),Lee,'+44,");
		expect(genericDetail(RUN)).toContain(",'=SITE,");
		expect(genericSummary(RUN)).toContain(",'@SUM(A1),");
		expect(genericSummary(RUN)).toContain(",'-Time off in lieu below nothing,");
	});

	it("writes hours to six places from whole minutes, rounded half up once", () => {
		expect(hoursCell(450)).toBe("7.500000");
		expect(hoursCell(20)).toBe("0.333333");
		expect(hoursCell(40)).toBe("0.666667");
		expect(hoursCell(1)).toBe("0.016667");
		expect(hoursCell(-45)).toBe("-0.750000");
	});

	it("refuses BrightPay a person without a works number, or with expenses not in pounds", () => {
		const unnumbered = { ...BEA, worksNumber: null };
		const euros = {
			...TOBY,
			expenses: [{ currency: "EUR", category: "Travel", amountMinor: 900 }],
		};
		expect(brightPayRefusals([unnumbered, euros]).map((r) => r.words)).toEqual([
			"Add Bea Hartley's works number to their contract to export for BrightPay.",
			"=HYPERLINK(1) Lee's expenses in EUR can't go to BrightPay, which pays back in pounds. Export the generic CSV instead.",
		]);
		expect(brightPayRefusals([BEA, TOBY])).toEqual([]);
	});

	it("names the figures that moved between two runs", () => {
		const after: PersonMonth = {
			...BEA,
			hours: { ...BEA.hours, regular: 1575 },
			leave: BEA.leave.slice(0, 1),
		};
		expect(changesBetween(BEA, after)).toEqual(
			expect.arrayContaining(["Sick days", "Regular hours"]),
		);
		expect(changesBetween(BEA, BEA)).toEqual([]);
	});
});
