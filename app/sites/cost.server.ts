import { organisationMoney } from "~/projects/money.server";
import { costRatesOf, overtimeCosts } from "~/reports/profitability.server";
import type { ReportRequest } from "~/reports/reports.server";
import { type SiteMonth, sumsOf } from "~/reports/sums.server";

import { type SiteCosts, siteCosts } from "./cost";

/**
 * Labour cost by site read from the database (TS-140): the report's time
 * apart by site, by span of days in which no cost rate starts and, for
 * overtime, by day, in one statement of sums; the cost rates; and the
 * contracts of those with overtime. Who may read it is the page's check:
 * `maySeeRates`, never a manager or a member.
 */
export async function siteCostsOf(
	report: ReportRequest,
): Promise<SiteCosts & { currency: string }> {
	const { scope, days } = report;
	const [{ currency }, costRates] = await Promise.all([
		organisationMoney(scope.organisationId),
		costRatesOf(scope),
	]);
	const { sums } = await sumsOf(report, {
		bySite: true,
		money: { rates: costRates, byTask: [], overtimeByDay: true },
	});
	const overtimeBp = await overtimeCosts(
		scope,
		sums.filter((piece) => piece.entry.overtime).map((piece) => piece.entry.userId),
		days,
	);
	return { ...siteCosts(sums, costRates, currency, overtimeBp), currency };
}

/**
 * Each person's whole minutes at each site in each calendar month of the
 * report's days, regular and overtime apart (TS-140): what Pay rules read.
 * One statement, grouped in SQL.
 */
export async function siteMonthMinutes(
	report: Pick<ReportRequest, "scope" | "days" | "people" | "now" | "site" | "sites">,
): Promise<SiteMonth[]> {
	const { siteMonths } = await sumsOf(report, { bySiteMonth: true });
	return siteMonths;
}
