import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import type { Contract, ContractVersion } from "~/contracts/contracts";
import { giveContract } from "~/contracts/contracts.server";
import { ContractFields } from "~/contracts/forms";
import { organisationScope } from "~/db";
import type { Membership } from "~/organisations/membership.server";
import type { RateRow } from "~/rates/rates";
import {
	marginOf,
	overtimeCostBp,
	type ProfitExpense,
	type ProfitProject,
	profitability,
	spreadFee,
} from "~/reports/profitability";
import { profitabilityReport } from "~/reports/profitability.server";
import type { Row } from "~/reports/report";
import { reportRequest } from "~/reports/reports.server";
import { STANDARD_WEEK, weekly } from "~/schedules/schedules";
import type { Day } from "~/time/calendar";
import { freshDatabase } from "../db/database";
import { seedMember, seedOrganisation } from "../organisations/harness";
import { seedHoliday } from "../pages/leave-seed";
import { markOvertime, seedEntry, seedProject } from "../pages/periods-seed";

// Profitability (TS-071, B6) against the rules of Harvest's own help article,
// "Profitability report" (docs/research/harvest-b2b.md, [profit]):
// - Time & Materials: revenue = billable hours × billable rates + billable
//   expenses; cost = time tracked × cost rates + every expense.
// - Fixed fee: revenue = fee ÷ the days from start to end × those days in the
//   range viewed; cost as above.
// - Non-billable: cost only.
// The fixtures are the article's arithmetic with round numbers, in pence.

const RANGE = { first: "2026-10-05", last: "2026-10-11" };
const ADA = "ada";
const LINUS = "linus";

function project(id: string, fields: Partial<ProfitProject> = {}): ProfitProject {
	return {
		id,
		name: id,
		client: null,
		billingType: "hourly",
		rateMode: "project",
		currency: "GBP",
		overtimeRateMilli: 1000,
		feeMinor: null,
		startsOn: null,
		endsOn: null,
		...fields,
	};
}

function rate(fields: Partial<RateRow> & Pick<RateRow, "kind" | "amountMinor">): RateRow {
	return {
		userId: null,
		projectId: null,
		taskId: null,
		currency: "GBP",
		effectiveFrom: "2026-01-01",
		...fields,
	};
}

let next = 0;
function row(
	userId: string,
	projectId: string,
	day: string,
	minutes: number,
	billable = true,
	overtime = false,
): Row {
	next += 1;
	const start = Date.parse(`${day}T09:00:00Z`);
	return {
		entry: {
			id: `e${next}`,
			userId,
			person: userId,
			projectId,
			project: projectId,
			projectCode: null,
			clientId: null,
			client: null,
			clientCode: null,
			workPackageId: null,
			workPackageCode: null,
			workPackage: null,
			day,
			description: null,
			startedAt: start,
			endedAt: start + minutes * 60_000,
			taskId: null,
			task: null,
			billable,
			overtime,
		},
		day,
		start,
		end: start + minutes * 60_000,
		running: false,
		minutes,
	};
}

const COST_RATES = [
	rate({ kind: "cost", userId: ADA, amountMinor: 40_00 }),
	rate({ kind: "cost", userId: LINUS, amountMinor: 30_00 }),
];

function run(
	projects: ProfitProject[],
	rows: Row[],
	{
		expenses = [] as ProfitExpense[],
		billableRates = [] as RateRow[],
		costRates = COST_RATES,
		overtimeBp = (_userId: string, _day: Day): number | null => null,
	} = {},
) {
	return profitability({
		projects: new Map(projects.map((p) => [p.id, p])),
		billableRates,
		costRates,
		currency: "GBP",
		range: RANGE,
		rows,
		expenses,
		overtimeBp,
	});
}

describe("Time & Materials: revenue is billable hours × rate plus billable expenses", () => {
	it("prices billable time, costs all time, and adds every expense to cost", () => {
		const site = project("site");
		const { lines, totals } = run(
			[site],
			[
				// 3 billable hours of Ada's and 1 non-billable hour of Linus's.
				row(ADA, "site", "2026-10-05", 180),
				row(LINUS, "site", "2026-10-06", 60, false),
			],
			{
				billableRates: [rate({ kind: "billable", projectId: "site", amountMinor: 100_00 })],
				expenses: [
					{ projectId: "site", amountMinor: 50_00, currency: "GBP", billable: true },
					{ projectId: "site", amountMinor: 20_00, currency: "GBP", billable: false },
				],
			},
		);
		// Revenue: 3 h × £100 + £50 billable expense = £350.
		// Cost: 3 h × £40 + 1 h × £30 + £50 + £20 = £220.
		expect(lines).toEqual([
			expect.objectContaining({
				projectId: "site",
				revenueMinor: 350_00,
				costMinor: 220_00,
				profitMinor: 130_00,
			}),
		]);
		expect(totals).toEqual(
			expect.objectContaining({ revenueMinor: 350_00, costMinor: 220_00, profitMinor: 130_00 }),
		);
		expect(totals.margin).toBeCloseTo(130 / 350);
	});

	it("counts time with no billable rate as no revenue, and says how much", () => {
		const { lines } = run([project("site")], [row(ADA, "site", "2026-10-05", 90)]);
		expect(lines[0]).toEqual(
			expect.objectContaining({ revenueMinor: 0, costMinor: 60_00, missingRateSeconds: 90 * 60 }),
		);
	});

	it("counts time with no cost rate as costing nothing, and says how much", () => {
		const { lines } = run([project("site")], [row("grace", "site", "2026-10-05", 60)], {
			billableRates: [rate({ kind: "billable", projectId: "site", amountMinor: 100_00 })],
		});
		expect(lines[0]).toEqual(
			expect.objectContaining({ revenueMinor: 100_00, costMinor: 0, missingCostSeconds: 3600 }),
		);
	});

	it("uses the cost rate in force on the day of the time", () => {
		const { lines } = run(
			[project("site")],
			[row(ADA, "site", "2026-10-05", 60), row(ADA, "site", "2026-10-08", 60)],
			{
				costRates: [
					rate({ kind: "cost", userId: ADA, amountMinor: 40_00 }),
					rate({ kind: "cost", userId: ADA, amountMinor: 60_00, effectiveFrom: "2026-10-07" }),
				],
			},
		);
		expect(lines[0]?.costMinor).toBe(100_00);
	});

	it("bills overtime at the rate times the project's multiplier: ×1.5 earns half as much again", () => {
		const site = project("site", { overtimeRateMilli: 1500 });
		const { lines } = run(
			[site],
			[row(ADA, "site", "2026-10-05", 120), row(ADA, "site", "2026-10-05", 60, true, true)],
			{ billableRates: [rate({ kind: "billable", projectId: "site", amountMinor: 100_00 })] },
		);
		// Revenue: 2 h × £100 + 1 h × £150 = £350. Overtime costs what any hour does: 3 h × £40.
		expect(lines[0]).toEqual(
			expect.objectContaining({ revenueMinor: 350_00, costMinor: 120_00, profitMinor: 230_00 }),
		);
	});
});

describe("Fixed fee: the fee spread evenly over the project's days", () => {
	// £3,000 over the 30 days of 1 to 30 October: £100 a day.
	const fixed = project("launch", {
		billingType: "fixed_fee",
		feeMinor: 3000_00,
		startsOn: "2026-10-01",
		endsOn: "2026-10-30",
	});

	it("earns the range's share of the fee, whatever time was tracked", () => {
		expect(spreadFee(fixed, RANGE)).toBe(700_00);
		const { lines } = run([fixed], [row(ADA, "launch", "2026-10-05", 120)]);
		// Revenue: 7 days × £100 = £700. Cost: 2 h × £40 = £80.
		expect(lines[0]).toEqual(
			expect.objectContaining({ revenueMinor: 700_00, costMinor: 80_00, profitMinor: 620_00 }),
		);
	});

	it("earns only the days of the range inside the project's dates", () => {
		expect(spreadFee(fixed, { first: "2026-10-26", last: "2026-11-08" })).toBe(500_00);
		expect(spreadFee(fixed, { first: "2026-11-02", last: "2026-11-08" })).toBe(0);
	});

	it("shows a fee earned in a range with no time tracked", () => {
		const { lines } = run([fixed], []);
		expect(lines[0]).toEqual(expect.objectContaining({ revenueMinor: 700_00, costMinor: 0 }));
	});

	it("knows no revenue without the fee or the dates", () => {
		expect(spreadFee({ ...fixed, endsOn: null }, RANGE)).toBeNull();
		expect(spreadFee({ ...fixed, feeMinor: null }, RANGE)).toBeNull();
		const { lines } = run([{ ...fixed, startsOn: null }], [row(ADA, "launch", "2026-10-05", 60)]);
		expect(lines[0]).toEqual(
			expect.objectContaining({ revenueMinor: null, profitMinor: null, missingFeeOrDates: true }),
		);
	});
});

describe("Non-billable: cost only", () => {
	it("has no revenue, and its billable expenses are cost", () => {
		const internal = project("internal", { billingType: "non_billable" });
		const { lines } = run([internal], [row(LINUS, "internal", "2026-10-05", 120)], {
			billableRates: [rate({ kind: "billable", projectId: "internal", amountMinor: 100_00 })],
			expenses: [{ projectId: "internal", amountMinor: 10_00, currency: "GBP", billable: true }],
		});
		expect(lines[0]).toEqual(
			expect.objectContaining({ revenueMinor: 0, costMinor: 70_00, profitMinor: -70_00 }),
		);
	});
});

/** A permanent contract of `userId`'s from 5 January with these overtime terms. */
function contract(
	userId: string,
	terms: Pick<ContractVersion, "overtimePay" | "overtimeMultiplierBp" | "restDayMultiplierBp">,
): Contract {
	return {
		id: `contract-${userId}`,
		userId,
		kind: "permanent",
		startsOn: "2026-01-05",
		endsOn: null,
		endReason: null,
		worksNumber: null,
		priorDaysAtAllowance: false,
		versions: [
			{
				id: `version-${userId}`,
				effectiveFrom: "2026-01-05",
				costRateMinor: null,
				jobTitle: null,
				scheduleId: null,
				payBasis: "yearly",
				payMinor: 3_200_000,
				currency: "GBP",
				leaveDays: null,
				carryOverDays: 0,
				carryOverExpiresAfterDays: null,
				toilExpiresAfterDays: null,
				toilCapMinutes: null,
				optedOutOf48On: null,
				mileagePence: null,
				expenseCheck: "with_week",
				limits: [],
				optOutNotice: null,
				optOutNoticeGivenOn: null,
				wtReferenceWeeks: null,
				wtExemption: null,
				...terms,
			},
		],
	};
}

// Contracts-model.md section 3, "Cost of overtime": paid overtime costs the
// cost rate × its multiplier on the day, the rest-day one on a day not worked
// or a public holiday (D8); unpaid and TOIL overtime cost the rate alone.
describe("Cost of overtime (TS-098c)", () => {
	const TUESDAY = "2026-10-06";
	const HOLIDAY = "2026-10-07";
	const SATURDAY = "2026-10-10";

	it("overtime at its multiplier", () => {
		const contracts: Record<string, Contract[]> = {
			pat: [
				contract("pat", {
					overtimePay: "paid",
					overtimeMultiplierBp: 15000,
					restDayMultiplierBp: 20000,
				}),
			],
			ola: [
				contract("ola", {
					overtimePay: "paid",
					overtimeMultiplierBp: 15000,
					restDayMultiplierBp: null,
				}),
			],
			tia: [
				contract("tia", {
					overtimePay: "toil",
					overtimeMultiplierBp: 15000,
					restDayMultiplierBp: 20000,
				}),
			],
			una: [
				contract("una", {
					overtimePay: "unpaid",
					overtimeMultiplierBp: null,
					restDayMultiplierBp: null,
				}),
			],
		};
		// Monday to Friday, with a public holiday on the Wednesday.
		const calendar = {
			timetable: weekly(STANDARD_WEEK),
			holidays: new Map([[HOLIDAY, "Founders' Day"]]),
		};
		const cases = [
			["paid on a worked day", "pat", TUESDAY, true, 60_00],
			["paid on a Saturday, at double time", "pat", SATURDAY, true, 80_00],
			["paid on a public holiday with no rest-day multiplier", "ola", HOLIDAY, true, 60_00],
			["time off in lieu", "tia", SATURDAY, true, 40_00],
			["unpaid", "una", TUESDAY, true, 40_00],
			["regular time of a person paid overtime", "pat", SATURDAY, false, 40_00],
			["overtime of a person with no contract", ADA, TUESDAY, true, 40_00],
		] as const;
		const { lines, totals } = run(
			cases.map(([name]) => project(name, { billingType: "non_billable" })),
			cases.map(([name, who, day, overtime]) => row(who, name, day, 60, true, overtime)),
			{
				costRates: [rate({ kind: "cost", amountMinor: 40_00 })],
				overtimeBp: (userId, day) => overtimeCostBp(contracts[userId], calendar, day),
			},
		);
		expect(Object.fromEntries(lines.map((l) => [l.projectId, l.costMinor]))).toEqual(
			Object.fromEntries(cases.map(([name, , , , cost]) => [name, cost])),
		);
		expect(totals.costMinor).toBe(360_00);
	});

	it("overtime at its multiplier, read from the database", async () => {
		await freshDatabase();
		const acme = await seedOrganisation("Acme", "acme");
		const scope = organisationScope(env.DB, acme.id);
		const owner = await seedMember(acme.id, "owner", "ada@example.com");
		const pat = await seedMember(acme.id, "member", "pat@example.com");
		const tia = await seedMember(acme.id, "member", "tia@example.com");
		const site = await seedProject(acme.id, "Site");
		const build = await seedProject(acme.id, "Build");
		await seedHoliday(acme.id, HOLIDAY, "Founders' Day");
		for (const who of [pat, tia]) {
			await scope.rates.insert({
				kind: "cost",
				userId: who.userId,
				amountMinor: 40_00,
				currency: "GBP",
				effectiveFrom: "2026-01-01",
			});
		}
		const terms = (overtimePay: string) =>
			ContractFields.parse({
				kind: "permanent",
				payBasis: "yearly",
				pay: "32000",
				currency: "GBP",
				overtimePay,
				overtimeMultiplier: "15000",
				restDayMultiplier: "20000",
				// The contract sets the cost rate (TS-098d): £40 an hour, as the manual rate before it.
				costRate: "40",
			});
		for (const [who, pay] of [
			[pat, "paid"],
			[tia, "toil"],
		] as const) {
			const given = await giveContract(
				scope,
				owner.userId,
				who.userId,
				"2026-01-05",
				terms(pay),
				"2026-10-09",
			);
			expect(given.change).toBe("done");
		}
		const hour = async (who: string, project: string, day: string, overtime: boolean) => {
			const id = await seedEntry(acme.id, who, project, `${day}T12:00:00Z`, `${day}T13:00:00Z`);
			if (overtime) await markOvertime(id);
		};
		// Site: a regular hour, and paid overtime on a worked day, a public holiday and a Saturday.
		await hour(pat.userId, site, "2026-10-05", false);
		await hour(pat.userId, site, TUESDAY, true);
		await hour(pat.userId, site, HOLIDAY, true);
		await hour(pat.userId, site, SATURDAY, true);
		// Build: overtime banked as time off in lieu.
		await hour(tia.userId, build, TUESDAY, true);

		const membership = {
			organisation: {
				id: acme.id,
				name: "Acme",
				slug: "acme",
				timeZone: "UTC",
				weekStartsOn: 1,
				workModel: "both",
				internalTerm: "Work codes",
				logoVersion: null,
			},
			role: "owner",
			managesTeams: false,
			leadsProjects: false,
			user: { id: owner.userId, name: "Ada", email: owner.email },
		} as Membership;
		const request = await reportRequest(
			membership,
			new URL(
				"https://timesifier.example/app/acme/reports/profitability?range=week&from=2026-10-05",
			),
			Date.parse("2026-10-12T12:00:00Z"),
		);
		if ("problem" in request) throw new Error("The week makes no report.");
		const { lines } = await profitabilityReport(request);
		expect(Object.fromEntries(lines.map((l) => [l.projectId, l.costMinor]))).toEqual({
			[site]: 40_00 + 60_00 + 80_00 + 80_00,
			[build]: 40_00,
		});
	});
});

describe("margin", () => {
	it("is profit over revenue, and unknown without revenue", () => {
		expect(marginOf(130_00, 350_00)).toBeCloseTo(0.3714, 4);
		expect(marginOf(-70_00, 0)).toBeNull();
		expect(marginOf(null, 100)).toBeNull();
	});
});
