import { and, eq, gte, lte } from "drizzle-orm";

import { changes, recordStatement } from "~/activity/activity.server";
import { contractSetsCostOn } from "~/contracts/cost";
import { personCostRatesOf } from "~/contracts/cost.server";
import { contractsOf } from "~/contracts/read.server";
import { type OrganisationScope, uuidv7 } from "~/db";
import { leaveContext } from "~/leave/leave.server";
import { codedName } from "~/lib/codes";
import { organisationMoney, pricingOf } from "~/projects/money.server";
import type { RateRow } from "~/rates/rates";
import type { Day } from "~/time/calendar";

import {
	costRateFor,
	overtimeCostBp,
	type ProfitLine,
	type ProfitProject,
	type ProfitTotals,
	profitability,
} from "./profitability";
import type { ReportDays } from "./query";
import type { ReportRequest } from "./reports.server";
import { pricedBy, sumsOf } from "./sums.server";

/**
 * Profitability (TS-071) read from the database: the projects as pricing
 * reads them (`pricingOf`), their fees and dates, every rate, and the
 * expenses of the range; and the cost rates each person is given, which
 * owners, admins and Finance set. Who may read any of it is the page's
 * check: `maySeeRates`, never a manager.
 */

/** Every cost rate of the organisation, as `resolveRate` reads it. */
export async function costRatesOf(scope: OrganisationScope): Promise<RateRow[]> {
	const rows = await scope.rates.select((r) => eq(r.kind, "cost"));
	return rows.map((r) => ({
		kind: "cost",
		userId: r.userId,
		projectId: r.projectId,
		taskId: r.taskId,
		amountMinor: r.amountMinor,
		currency: r.currency,
		effectiveFrom: r.effectiveFrom,
	}));
}

/**
 * The projects as profitability reads them, by id, with the billable rates.
 * A project and its client are named by code and name, code first (TS-115a).
 */
async function profitProjects(
	scope: OrganisationScope,
	currency: string,
): Promise<{ projects: Map<string, ProfitProject>; billableRates: RateRow[] }> {
	const [pricing, rows, clients] = await Promise.all([
		pricingOf(scope, currency),
		scope.projects.select(),
		scope.clients.select(),
	]);
	const clientNames = new Map(clients.map((c) => [c.id, codedName(c.code, c.name)]));
	const projects = new Map<string, ProfitProject>();
	for (const row of rows) {
		const priced = pricing.projects.get(row.id);
		if (!priced) continue;
		projects.set(row.id, {
			...priced,
			name: codedName(row.code, row.name),
			client: row.clientId ? (clientNames.get(row.clientId) ?? null) : null,
			feeMinor: row.feeMinor,
			startsOn: row.startsOn,
			endsOn: row.endsOn,
		});
	}
	return { projects, billableRates: pricing.rates };
}

export interface ProfitabilityReport {
	currency: string;
	lines: ProfitLine[];
	totals: ProfitTotals;
	/** The people whose time in the range has no cost rate, by name, with the seconds of it. */
	missingCost: { id: string; name: string; seconds: number }[];
}

/**
 * The Profitability report of `request`'s range: every project's revenue,
 * cost and profit, and the totals in the organisation's currency. Time is
 * read as sums (`sumsOf`) apart by person, project, task where it bills by
 * task, overtime, and span of days in which no billable or cost rate starts,
 * so each sum is priced once at the rates every one of its entries has
 * (docs/decisions.md entry 57); overtime is apart by day too, as a day may be
 * a rest day with a multiplier of its own (TS-098c).
 */
export async function profitabilityReport(request: ReportRequest): Promise<ProfitabilityReport> {
	const { scope, days } = request;
	const { currency } = await organisationMoney(scope.organisationId);
	const [{ projects, billableRates }, costRates, expenses] = await Promise.all([
		profitProjects(scope, currency),
		costRatesOf(scope),
		expensesOf(scope, days, request.people),
	]);
	const { sums: read } = await sumsOf(request, {
		money: { ...pricedBy({ projects, rates: billableRates }, costRates), overtimeByDay: true },
	});
	const { lines, totals } = profitability({
		projects,
		billableRates,
		costRates,
		currency,
		range: days,
		rows: read,
		expenses,
		overtimeBp: await overtimeCosts(
			scope,
			read.filter((piece) => piece.entry.overtime).map((piece) => piece.entry.userId),
			days,
		),
	});
	const missing = new Map<string, number>();
	for (const piece of read) {
		const { userId, projectId } = piece.entry;
		if (costRateFor(costRates, currency, { userId, projectId, day: piece.day }) === null) {
			missing.set(userId, (missing.get(userId) ?? 0) + piece.minutes * 60);
		}
	}
	const names = new Map(request.choices.map((p) => [p.id, p.name]));
	return {
		currency,
		lines,
		totals,
		missingCost: [...missing]
			.map(([id, seconds]) => ({ id, name: names.get(id) ?? "", seconds }))
			.sort((a, b) => a.name.localeCompare(b.name, "en")),
	};
}

/**
 * What each person's overtime costs at on a day (`overtimeCostBp`), for the
 * people with overtime in `days`: their contracts, read once, and the
 * calendar of the range, read once when any of them has overtime paid.
 */
export async function overtimeCosts(
	scope: OrganisationScope,
	userIds: readonly string[],
	days: ReportDays,
): Promise<(userId: string, day: Day) => number | null> {
	const none = () => null;
	const ids = [...new Set(userIds)];
	if (ids.length === 0) return none;
	const contracts = await contractsOf(scope, ids);
	const paid = ids.filter((id) =>
		contracts.get(id)?.some((c) => c.versions.some((v) => v.overtimePay === "paid")),
	);
	if (paid.length === 0) return none;
	const { timetables, holidays } = await leaveContext(scope, paid, days.first, days.last);
	const calendars = new Map(paid.map((id) => [id, { timetable: timetables(id), holidays }]));
	return (userId, day) => {
		const calendar = calendars.get(userId);
		return calendar ? overtimeCostBp(contracts.get(userId), calendar, day) : null;
	};
}

/** The expenses spent in `days` by the people of the report. */
async function expensesOf(
	scope: OrganisationScope,
	days: ReportDays,
	people: ReportRequest["people"],
) {
	const rows = await scope.expenses.select((x) =>
		and(gte(x.spentOn, days.first), lte(x.spentOn, days.last)),
	);
	return rows
		.filter((x) => people.everyone || people.people.includes(x.userId))
		.map((x) => ({
			projectId: x.projectId,
			amountMinor: x.amountMinor,
			currency: x.currency,
			billable: x.billable,
		}));
}

/** One person's cost rates, latest first. */
export interface PersonCostRates {
	id: string;
	name: string;
	address: string | null;
	/** The rate in force today, or null for none; `fromContract` when a contract that covers today sets it, so Rates may not. */
	current: { amountMinor: number; effectiveFrom: Day; fromContract: boolean } | null;
	/** Every rate they have been given, the latest first, each said as set by a contract or on Rates. */
	rates: { id: string; amountMinor: number; effectiveFrom: Day; fromContract: boolean }[];
}

/** Each person among `people`, with their cost rates in the organisation's currency. */
export async function personCostRates(
	scope: OrganisationScope,
	people: readonly { id: string; name: string; address: string | null }[],
	currency: string,
	today: Day,
): Promise<PersonCostRates[]> {
	const ids = people.map((p) => p.id);
	const [rows, contracts] = await Promise.all([
		personCostRatesOf(scope, ids),
		contractsOf(scope, ids),
	]);
	return people.map((person) => {
		const all = rows.get(person.id) ?? [];
		const theirs = all
			.filter((r) => r.currency === currency)
			.sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || a.id.localeCompare(b.id))
			.map((r) => ({
				id: r.id,
				amountMinor: r.amountMinor,
				effectiveFrom: r.effectiveFrom,
				fromContract: r.sourceKind === "contract",
			}));
		const current = theirs.find((r) => r.effectiveFrom <= today) ?? null;
		return {
			...person,
			current: current && {
				amountMinor: current.amountMinor,
				effectiveFrom: current.effectiveFrom,
				fromContract: contractSetsCostOn(all, contracts.get(person.id) ?? [], today),
			},
			rates: theirs,
		};
	});
}

/**
 * Gives `userId` a cost rate of `amountMinor` an hour in `currency` from the
 * local day `effectiveFrom`. A rate already given from that day is changed;
 * earlier and later rates stay, so work before the date keeps its cost.
 * Refused (`contract`) while a contract sets their cost rate on that day
 * (TS-098d): the contract is changed instead.
 */
export async function setCostRate(
	scope: OrganisationScope,
	actor: string,
	rate: { userId: string; amountMinor: number; currency: string; effectiveFrom: Day },
): Promise<"done" | "contract"> {
	const [rows, contracts] = await Promise.all([
		personCostRatesOf(scope, [rate.userId]).then((found) => found.get(rate.userId) ?? []),
		contractsOf(scope, [rate.userId]).then((found) => found.get(rate.userId) ?? []),
	]);
	if (contractSetsCostOn(rows, contracts, rate.effectiveFrom)) return "contract";
	const held = rows.find((r) => r.effectiveFrom === rate.effectiveFrom);
	const fields = ["amountMinor", "currency", "effectiveFrom"] as const;
	if (held) {
		if (
			held.amountMinor === rate.amountMinor &&
			held.currency === rate.currency &&
			held.sourceKind === "manual"
		) {
			return "done";
		}
		await scope.batch([
			// A rate a version no longer holds (one replaced since) becomes Rates' own.
			scope.rates.statements.update(
				{
					amountMinor: rate.amountMinor,
					currency: rate.currency,
					sourceKind: "manual",
					sourceId: null,
				},
				(r) => eq(r.id, held.id),
			),
			recordStatement(
				scope,
				actor,
				"rate.updated",
				// The organisation's, not the person's: a manager reads their people's records and never sees money.
				{ type: "rate", id: held.id },
				changes(held, rate, fields),
			),
		]);
		return "done";
	}
	const id = uuidv7();
	await scope.batch([
		scope.rates.statements.insert({
			id,
			kind: "cost",
			userId: rate.userId,
			amountMinor: rate.amountMinor,
			currency: rate.currency,
			effectiveFrom: rate.effectiveFrom,
		}),
		recordStatement(
			scope,
			actor,
			"rate.created",
			{ type: "rate", id },
			changes(null, { ...rate, kind: "cost" }, ["kind", "userId", ...fields]),
		),
	]);
	return "done";
}

/** Sets a project's first and last day; false when the organisation has no such project. */
export async function setProjectDates(
	scope: OrganisationScope,
	actor: string,
	projectId: string,
	dates: { startsOn: Day; endsOn: Day },
): Promise<boolean> {
	const [project] = await scope.projects.select((p) => eq(p.id, projectId), { limit: 1 });
	if (!project) return false;
	const summary = changes(project, dates, ["startsOn", "endsOn"]);
	if (!summary.before && !summary.after) return true;
	await scope.batch([
		scope.projects.statements.update(dates, (p) => eq(p.id, projectId)),
		recordStatement(scope, actor, "project.updated", { type: "project", id: projectId }, summary),
	]);
	return true;
}
