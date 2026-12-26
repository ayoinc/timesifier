import { BASIS_POINTS, roundHalfUp } from "~/money/money";
import type { RateRow } from "~/rates/rates";
import { costRateFor } from "~/reports/profitability";
import type { Piece } from "~/reports/report";
import type { Day } from "~/time/calendar";

/**
 * Labour cost by site (TS-140, attendance.md section 3.13), apart from the
 * database. An entry costs the cost rate `resolveRate` gives for its person
 * and project on its day, times its minutes; from TS-098d that rate comes
 * from the contract. Paid overtime costs the rate times the contract's
 * multiplier (TS-098c); unpaid overtime, and overtime banked as time off in
 * lieu, cost the hours at the rate, as regular time does. Time with no cost
 * rate costs nothing and is counted beside the amount, never hidden.
 *
 * Example K1: the Leeds site, 7 to 13 December. Bea has 2,160 regular minutes
 * and 20 paid overtime minutes at 1.5 times, at £21.60 an hour. Regular:
 * 2,160 × 36p = 77,760p. Overtime: 20 × 36p × 1.5 = 1,080p. Total: £788.40.
 *
 * Only those who see cost rates see an amount (`maySeeRates`): the page asks
 * for this for nobody else.
 */

const MINUTES_PER_HOUR = 60;

/** What the time at one site cost. */
export interface SiteCost {
	/** In the minor unit of the organisation's currency, rounded half up, once. */
	costMinor: number;
	/** The seconds of its time that no cost rate covers, and so are not in `costMinor`. */
	missingSeconds: number;
}

export interface SiteCosts {
	/** By site id, the empty string for time at no site: the keys of a report grouped by site. */
	sites: Map<string, SiteCost>;
	/** Every site together, rounded once from the exact sum, so it never drifts by the sites' roundings. */
	total: SiteCost;
}

/** The cost in hand before it is rounded: minutes × hourly rate, with paid overtime in basis points beside it. */
interface Tally {
	minuteMinor: number;
	paidOvertime: number;
	missingSeconds: number;
}

const rounded = ({ minuteMinor, paidOvertime, missingSeconds }: Tally): SiteCost => ({
	// Rounded once; scaled to basis points only when paid overtime needs them, as Profitability does.
	costMinor:
		paidOvertime === 0
			? roundHalfUp(minuteMinor, MINUTES_PER_HOUR)
			: roundHalfUp(minuteMinor * BASIS_POINTS + paidOvertime, MINUTES_PER_HOUR * BASIS_POINTS),
	missingSeconds,
});

/**
 * The cost of `rows` by site. Each row is time alike in its person, project,
 * site and whether overtime, on a day (or the first day of a span) on which
 * no cost rate starts, with overtime on its own day (`sumsOf` with `bySite`
 * and `money.overtimeByDay`), so costing a row once is costing each of its
 * entries. `overtimeBp` is the multiplier a person's overtime on a day is
 * paid at, in basis points, or null where it is not paid.
 */
export function siteCosts(
	rows: readonly Piece[],
	costRates: readonly RateRow[],
	currency: string,
	overtimeBp: (userId: string, day: Day) => number | null,
): SiteCosts {
	const tallies = new Map<string, Tally>();
	const all: Tally = { minuteMinor: 0, paidOvertime: 0, missingSeconds: 0 };
	for (const { entry, day, minutes } of rows) {
		const key = entry.siteId ?? "";
		const tally = tallies.get(key) ?? { minuteMinor: 0, paidOvertime: 0, missingSeconds: 0 };
		tallies.set(key, tally);
		const rate = costRateFor(costRates, currency, {
			userId: entry.userId,
			projectId: entry.projectId,
			day,
		});
		for (const each of [tally, all]) {
			if (rate === null) {
				each.missingSeconds += minutes * 60;
				continue;
			}
			const multiplier = entry.overtime ? overtimeBp(entry.userId, day) : null;
			if (multiplier === null) each.minuteMinor += minutes * rate.amountMinor;
			else each.paidOvertime += minutes * rate.amountMinor * multiplier;
		}
	}
	return {
		sites: new Map([...tallies].map(([key, tally]) => [key, rounded(tally)])),
		total: rounded(all),
	};
}
