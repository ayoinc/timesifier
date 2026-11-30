import { describe, expect, it } from "vitest";

import {
	contractSetsCostOn,
	costChanges,
	costRateOf,
	type PersonCostRate,
	type VersionCost,
} from "~/contracts/cost";
import { productQuotient } from "~/money/money";
import { type ScheduleWeek, STANDARD_WEEK, weekOfMinutes } from "~/schedules/schedules";
import { addDays, type Day, daysFrom } from "~/time/calendar";

// The cost rate a contract sets (TS-098d, research/contracts-model.md section
// 3, decision 84): each basis worked out in whole minor units, rounded half up
// once, and the rows of `rates` a version writes from its day. Nothing here
// reads the database; test/pages/contracts.test.ts holds the server.

/** 37.5 hours over five days: 9:00 to 17:30 with an hour's break. */
const WEEK = STANDARD_WEEK;
const NO_HOURS: ScheduleWeek = weekOfMinutes([0, 0, 0, 0, 0, 0, 0]);
/** Three days of eight hours. */
const THREE_DAYS = weekOfMinutes([480, 480, 480, 0, 0, 0, 0]);
/** National Insurance and pension of 13.8 % of pay. */
const ON_COST = 1380;

describe("the cost rate of each basis", () => {
	it("hourly: the pay × (1 + on-cost)", () => {
		const terms = { payBasis: "hourly", payMinor: 2000, costRateMinor: null } as const;
		expect(costRateOf(terms, ON_COST, WEEK)).toBe(2276);
		expect(costRateOf(terms, 0, WEEK)).toBe(2000);
		// No hours to share it over are needed: an hour is an hour.
		expect(costRateOf(terms, ON_COST, NO_HOURS)).toBe(2276);
	});

	it("daily: the day rate ÷ the hours of their average working day, with no on-cost", () => {
		// £400 over a 7½-hour day is £53.333…, rounded to £53.33.
		const terms = { payBasis: "daily", payMinor: 40_000, costRateMinor: null } as const;
		expect(costRateOf(terms, ON_COST, WEEK)).toBe(5333);
		expect(costRateOf(terms, 0, WEEK)).toBe(5333);
		// Three days of eight hours: £400 ÷ 8 = £50.
		expect(costRateOf(terms, ON_COST, THREE_DAYS)).toBe(5000);
		expect(costRateOf(terms, ON_COST, NO_HOURS)).toBeNull();
	});

	it("yearly: the pay × (1 + on-cost) ÷ (52 × the weekly hours)", () => {
		// £42,000 × 1.138 ÷ (52 × 37.5) = £24.5107…, rounded to £24.51.
		const terms = { payBasis: "yearly", payMinor: 4_200_000, costRateMinor: null } as const;
		expect(costRateOf(terms, ON_COST, WEEK)).toBe(2451);
		// £42,000 ÷ 1,950 hours = £21.538…, rounded to £21.54.
		expect(costRateOf(terms, 0, WEEK)).toBe(2154);
		// Part time: £24,000 over 24 hours a week is £19.23 an hour.
		expect(costRateOf({ ...terms, payMinor: 2_400_000 }, 0, THREE_DAYS)).toBe(1923);
		expect(costRateOf(terms, ON_COST, NO_HOURS)).toBeNull();
	});

	it("the override, whatever the basis, the on-cost and the hours", () => {
		for (const payBasis of ["hourly", "daily", "yearly"] as const) {
			const terms = { payBasis, payMinor: 4_200_000, costRateMinor: 4500 };
			expect(costRateOf(terms, ON_COST, WEEK)).toBe(4500);
			expect(costRateOf(terms, ON_COST, NO_HOURS)).toBe(4500);
		}
	});

	it("rounds once, at the end, half up", () => {
		// 1p × 1.5 is 1.5p: up to 2p.
		expect(costRateOf({ payBasis: "hourly", payMinor: 1, costRateMinor: null }, 5000, WEEK)).toBe(
			2,
		);
		// Rounding each step would give £24.51 × … differently; one fraction is exact.
		expect(productQuotient([4_200_000, 11_380, 60], [10_000, 52, 2250])).toBe(2451);
		// Past the safe integers on the way, exact still.
		expect(productQuotient([100_000_000_000, 20_000, 60], [10_000, 52, 60])).toBe(3_846_153_846);
	});
});

const FIRST: Day = "2026-01-01";

function row(
	id: string,
	effectiveFrom: Day,
	amountMinor: number,
	source: { kind: "manual" } | { kind: "contract"; version: string } = { kind: "manual" },
): PersonCostRate {
	return {
		id,
		amountMinor,
		currency: "GBP",
		effectiveFrom,
		sourceKind: source.kind,
		sourceId: source.kind === "contract" ? source.version : null,
	};
}

function version(id: string, effectiveFrom: Day, amountMinor: number | null): VersionCost {
	return { id, effectiveFrom, amountMinor, currency: "GBP" };
}

/** The rows after `changes`, with the ids of those added made up. */
function applied(
	rows: readonly PersonCostRate[],
	from: Day,
	contract: Parameters<typeof costChanges>[1],
) {
	const { deleted, added } = costChanges(rows, contract, from);
	return [
		...rows.filter((r) => !deleted.includes(r.id)),
		...added.map((r, index) => ({ ...r, id: `added-${index}` })),
	];
}

/** The rate in force on `day`, as `resolveRate` reads a person's default. */
function inForce(rows: readonly PersonCostRate[], day: Day) {
	const found = rows
		.filter((r) => r.effectiveFrom <= day)
		.sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
	return found ? { amountMinor: found.amountMinor, currency: found.currency } : null;
}

describe("the rates a version writes", () => {
	it("a new contract writes its rate from its first day, and takes Rates' later ones within it", () => {
		const rows = [row("before", "2026-01-01", 3000), row("within", "2026-03-01", 3500)];
		const after = applied(rows, "2026-02-02", {
			endsOn: null,
			versions: [version("v1", "2026-02-02", 2451)],
		});
		expect(inForce(after, "2026-02-01")).toEqual({ amountMinor: 3000, currency: "GBP" });
		expect(inForce(after, "2026-02-02")).toEqual({ amountMinor: 2451, currency: "GBP" });
		expect(inForce(after, "2026-03-01")).toEqual({ amountMinor: 2451, currency: "GBP" });
		expect(after.find((r) => r.sourceId === "v1")?.sourceKind).toBe("contract");
	});

	it("a rate from Rates after the contract ends is kept", () => {
		const rows = [row("after", "2026-07-01", 3500)];
		const after = applied(rows, "2026-02-02", {
			endsOn: "2026-06-30",
			versions: [version("v1", "2026-02-02", 2451)],
		});
		expect(inForce(after, "2026-07-01")).toEqual({ amountMinor: 3500, currency: "GBP" });
	});

	it("a change writes a rate from its day; the version before keeps the rate it wrote", () => {
		const rows = [row("r1", "2026-02-02", 2451, { kind: "contract", version: "v1" })];
		const contract = {
			endsOn: null,
			versions: [version("v1", "2026-02-02", 9999), version("v2", "2026-05-01", 2800)],
		};
		const after = applied(rows, "2026-05-01", contract);
		// v1 is not priced again, though its rate would now come to 9999.
		expect(inForce(after, "2026-04-30")).toEqual({ amountMinor: 2451, currency: "GBP" });
		expect(inForce(after, "2026-05-01")).toEqual({ amountMinor: 2800, currency: "GBP" });
	});

	it("a version replaced on its own day takes away the rate it wrote", () => {
		const rows = [
			row("r1", "2026-02-02", 2451, { kind: "contract", version: "v1" }),
			row("r2", "2026-05-01", 2800, { kind: "contract", version: "v2" }),
		];
		const after = applied(rows, "2026-05-01", {
			endsOn: null,
			versions: [version("v1", "2026-02-02", 2451), version("v3", "2026-05-01", 3100)],
		});
		expect(after.map((r) => r.sourceId).sort()).toEqual(["v1", "v3"]);
		expect(inForce(after, "2026-05-01")).toEqual({ amountMinor: 3100, currency: "GBP" });
	});

	it("a version with no rate to work out writes none, and leaves Rates' own", () => {
		const rows = [row("before", "2026-01-01", 3000), row("within", "2026-03-01", 3500)];
		const { deleted, added } = costChanges(
			rows,
			{ endsOn: null, versions: [version("v1", "2026-02-02", null)] },
			"2026-02-02",
		);
		expect(deleted).toEqual([]);
		expect(added).toEqual([]);
	});
});

describe("whether a contract sets the rate on a day", () => {
	const contract = { startsOn: "2026-02-02", endsOn: "2026-06-30", versions: [{ id: "v1" }] };
	const rows = [
		row("before", "2026-01-01", 3000),
		row("r1", "2026-02-02", 2451, { kind: "contract", version: "v1" }),
	];

	it("on the days it covers, by a rate one of its versions wrote", () => {
		expect(contractSetsCostOn(rows, [contract], "2026-02-02")).toBe(true);
		expect(contractSetsCostOn(rows, [contract], "2026-06-30")).toBe(true);
	});

	it("not before it, not after it ends, and not where it wrote none", () => {
		expect(contractSetsCostOn(rows, [contract], "2026-02-01")).toBe(false);
		expect(contractSetsCostOn(rows, [contract], "2026-07-01")).toBe(false);
		expect(contractSetsCostOn([rows[0] as PersonCostRate], [contract], "2026-03-01")).toBe(false);
	});
});

/** A seeded generator (mulberry32), so a failing case can be run again. */
function random(seed: number) {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
	};
}

describe("a property: a version never changes an earlier day's cost", () => {
	it("for 500 random people, contracts and changes, every day before the change keeps its rate", () => {
		const WINDOW = daysFrom(addDays(FIRST, -1), addDays(FIRST, 90));
		for (let seed = 1; seed <= 500; seed++) {
			const next = random(seed);
			const day = (span: number) => addDays(FIRST, Math.floor(next() * span));
			const startsOn = day(30);
			const endsOn = next() < 0.4 ? null : addDays(startsOn, 20 + Math.floor(next() * 40));
			// The contract's versions, the first on its first day, and the rates they wrote.
			const versions: VersionCost[] = [version("v0", startsOn, Math.floor(next() * 5000))];
			for (let i = 1; i < 4; i++) {
				const from = addDays(startsOn, 1 + Math.floor(next() * 19));
				if (versions.some((v) => v.effectiveFrom === from)) continue;
				versions.push(version(`v${i}`, from, next() < 0.15 ? null : Math.floor(next() * 5000)));
			}
			const rows: PersonCostRate[] = [];
			const taken = new Set<Day>();
			for (const v of versions) {
				if (v.amountMinor === null || next() < 0.3) continue;
				rows.push(
					row(`c-${v.id}`, v.effectiveFrom, v.amountMinor, { kind: "contract", version: v.id }),
				);
				taken.add(v.effectiveFrom);
			}
			for (let i = 0; i < 4; i++) {
				const on = day(90);
				if (taken.has(on)) continue;
				taken.add(on);
				rows.push(row(`m${i}`, on, Math.floor(next() * 5000)));
			}
			// A change from a day within it: a new version there, replacing one of that day.
			const from = addDays(startsOn, Math.floor(next() * 20));
			const changed = [
				...versions.filter((v) => v.effectiveFrom !== from),
				version("new", from, next() < 0.15 ? null : Math.floor(next() * 5000)),
			];
			const after = applied(rows, from, { endsOn, versions: changed });
			for (const d of WINDOW.filter((d) => d < from)) {
				expect(inForce(after, d), `seed ${seed}, ${d}`).toEqual(inForce(rows, d));
			}
			// And at most one rate a day, as the unique index holds.
			const days = after.map((r) => r.effectiveFrom);
			expect(new Set(days).size, `seed ${seed}`).toBe(days.length);
		}
	});
});
