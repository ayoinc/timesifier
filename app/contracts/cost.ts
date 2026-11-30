import { BASIS_POINTS, productQuotient } from "~/money/money";
import { type ScheduleWeek, weekMinutesOf } from "~/schedules/schedules";
import type { Day } from "~/time/calendar";

import type { ContractTerms } from "./contracts";

/**
 * The cost rate a contract sets (TS-098d, research/contracts-model.md section
 * 3, decision 84): what an hour of the person costs the organisation, in minor
 * units of the contract's currency, from each version's day. A version
 * writes it to the person's default cost rate (`rates`, `source_kind`
 * `contract`), which Profitability and the Contractors report already price
 * time by, day by day. Nothing here reads the database.
 */

/** Weeks in a year, as a yearly pay is shared over its hours. */
export const WEEKS_A_YEAR = 52;

/** Minutes in an hour: the rate is an hour's, the schedule's hours are minutes. */
const MINUTES_AN_HOUR = 60;

/** What Rates answers a cost rate from a day a contract sets one on. */
export const COST_FROM_CONTRACT =
	"Their cost rate comes from their contract on that day. Change the contract instead, from Team.";

/**
 * The cost rate an hour `terms` set, in minor units of `terms.currency`, with
 * the organisation's employer on-cost `onCostBp` and the person's schedule
 * `week` on the version's day:
 *
 * - the override, `costRateMinor`, where the version has one;
 * - hourly: the pay × (1 + on-cost);
 * - daily: the day rate ÷ the hours of their average working day, the week's
 *   hours over its worked days (a contractor's day rate carries no on-cost);
 * - yearly: the pay × (1 + on-cost) ÷ (52 × the week's hours), so leave is paid
 *   for within the hours.
 *
 * Each is one fraction of whole numbers, rounded half up once, at the end
 * (`productQuotient`). Null where the week has no hours to share a day's or a
 * year's pay over: the version then sets no rate.
 */
export function costRateOf(
	terms: Pick<ContractTerms, "payBasis" | "payMinor" | "costRateMinor">,
	onCostBp: number,
	week: ScheduleWeek,
): number | null {
	if (terms.costRateMinor !== null) return terms.costRateMinor;
	const onCost = BASIS_POINTS + onCostBp;
	switch (terms.payBasis) {
		case "hourly":
			return productQuotient([terms.payMinor, onCost], [BASIS_POINTS]);
		case "daily": {
			const minutes = weekMinutesOf(week);
			const weekMinutes = minutes.reduce((sum, m) => sum + m, 0);
			const workedDays = minutes.filter((m) => m > 0).length;
			if (weekMinutes === 0) return null;
			return productQuotient([terms.payMinor, MINUTES_AN_HOUR, workedDays], [weekMinutes]);
		}
		case "yearly": {
			const weekMinutes = weekMinutesOf(week).reduce((sum, m) => sum + m, 0);
			if (weekMinutes === 0) return null;
			return productQuotient(
				[terms.payMinor, onCost, MINUTES_AN_HOUR],
				[BASIS_POINTS, WEEKS_A_YEAR, weekMinutes],
			);
		}
	}
}

/** A person's default cost rate (no project, no task), as the rows of `rates` hold it. */
export interface PersonCostRate {
	id: string;
	amountMinor: number;
	currency: string;
	effectiveFrom: Day;
	sourceKind: "manual" | "contract";
	/** The contract version that wrote it; null for one set on Rates. */
	sourceId: string | null;
}

/** A version of a contract with the cost rate it sets: null for none. */
export interface VersionCost {
	id: string;
	effectiveFrom: Day;
	amountMinor: number | null;
	currency: string;
}

/** What `costChanges` writes: the rows it deletes and those it adds. */
export interface CostChanges {
	deleted: string[];
	added: Omit<PersonCostRate, "id">[];
}

/** The version of `versions` (in order of their days) in force on `day`, or null before the first. */
function versionCovering(versions: readonly VersionCost[], day: Day): VersionCost | null {
	let found: VersionCost | null = null;
	for (const v of versions) {
		if (v.effectiveFrom > day) break;
		found = v;
	}
	return found;
}

/**
 * What brings a person's default cost rates `rows` in line with `contract`
 * from `from` on, `from` being the day a version was given or changed:
 *
 * - each version from `from` on writes its rate from its day, once; a version
 *   that already wrote one keeps it, so a later on-cost or schedule never
 *   re-prices it;
 * - within the contract and from `from` on, a rate a replaced version wrote
 *   is taken away, and so is one set on Rates where a version with a rate
 *   covers its day.
 *
 * Nothing before `from` is touched: days before a change keep the cost they
 * had. Ending a contract changes no rate, so it has no changes here.
 */
export function costChanges(
	rows: readonly PersonCostRate[],
	contract: { endsOn: Day | null; versions: readonly VersionCost[] },
	from: Day,
): CostChanges {
	const versions = [...contract.versions].sort((a, b) =>
		a.effectiveFrom.localeCompare(b.effectiveFrom),
	);
	const ids = new Set(versions.map((v) => v.id));
	const deleted = rows
		.filter(
			(r) =>
				r.effectiveFrom >= from && (contract.endsOn === null || r.effectiveFrom <= contract.endsOn),
		)
		.filter((r) =>
			r.sourceKind === "contract" && r.sourceId !== null
				? !ids.has(r.sourceId)
				: versionCovering(versions, r.effectiveFrom)?.amountMinor != null,
		)
		.map((r) => r.id);
	const kept = rows.filter((r) => !deleted.includes(r.id));
	const added = versions
		.filter((v) => v.effectiveFrom >= from && v.amountMinor !== null)
		.filter((v) => !kept.some((r) => r.sourceId === v.id))
		.map((v) => ({
			amountMinor: v.amountMinor as number,
			currency: v.currency,
			effectiveFrom: v.effectiveFrom,
			sourceKind: "contract" as const,
			sourceId: v.id,
		}));
	return { deleted, added };
}

/**
 * Whether a contract sets `userId`'s cost rate on `day`, so that Rates may
 * not: the rate in force that day (`rows`, theirs) was written by a version
 * of the contract that covers it. A day after a contract ends, or under a
 * contract that set none, takes a rate from Rates as before.
 */
export function contractSetsCostOn(
	rows: readonly PersonCostRate[],
	contracts: readonly { startsOn: Day; endsOn: Day | null; versions: readonly { id: string }[] }[],
	day: Day,
): boolean {
	const inForce = rows
		.filter((r) => r.effectiveFrom <= day)
		.reduce<PersonCostRate | null>(
			(latest, r) => (latest === null || r.effectiveFrom > latest.effectiveFrom ? r : latest),
			null,
		);
	if (inForce?.sourceKind !== "contract") return false;
	const covering = contracts.find(
		(c) => c.startsOn <= day && (c.endsOn === null || day <= c.endsOn),
	);
	return covering?.versions.some((v) => v.id === inForce.sourceId) ?? false;
}
