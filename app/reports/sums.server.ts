import { type SQL, type SQLWrapper, sql } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";

import { among, latestAmong } from "~/db";
import type { Pricing } from "~/projects/money.server";
import type { RateRow } from "~/rates/rates";

import type { Sum } from "./report";
import { entriesIn, type ReportRequest } from "./reports.server";

/**
 * A report's time added up in SQL (TS-113, D4, docs/decisions.md entry 57),
 * in one statement, instead of reading its entries 200 at a time.
 *
 * Each entry counts its whole minutes on its stored day, a running one up to
 * the time of the request, as `rowOf` counts it, so every sum is the sum of
 * what the entries were one by one. The lines are the entries grouped by
 * person, project, whether billable and whether overtime: what the Time view,
 * Utilisation and Dashboards add up. When money is priced, the lines are also
 * apart by task on a project billed by task, and by span of days in which no
 * rate of the organisation starts: every entry of a line is then priced at
 * the same rate, so pricing a line once (`priceTime`, by its minutes) is
 * pricing each of its entries and adding them up. How many lines there are is
 * bounded by people × projects × (tasks) × (rate changes in the range + 1),
 * whatever the number of entries; Profitability keeps overtime apart by day,
 * adding at most the days of the range. `byDay` adds the time of each day, alone,
 * by project for a week's timetable, by person for a day's people, or by
 * person and line (project and work package) for Allocation's weeks (TS-116).
 * `bySite` keeps the lines apart by site too (TS-140), and `bySiteMonth` adds
 * the time of each person at each site in each calendar month, for Pay rules;
 * neither is asked for while the organisation works at no site, and the
 * statement is then the one it has always been.
 */

export interface ReportSums {
	/** By person, project, billable and overtime, and when money is priced by task and span of rates. */
	sums: Sum[];
	/** By day, and by project too for a timetable; none unless asked for. */
	days: Sum[];
	/** The report's entries, in all. */
	entries: number;
	/** By person, site and calendar month (TS-140); none unless `bySiteMonth` was asked for. */
	siteMonths: SiteMonth[];
}

/** One person's whole minutes at one site in one calendar month, regular and overtime apart (TS-140). */
export interface SiteMonth {
	userId: string;
	/** Null for time at no site. */
	siteId: string | null;
	/** The month, as `2026-12`. */
	month: string;
	overtime: boolean;
	minutes: number;
}

export interface SumsOptions {
	/**
	 * The rates money is priced by. Given, each line is the time of a span of
	 * days in which none of them starts, counted on that span's first day; the
	 * time of a project billed by task is kept apart by task. With
	 * `overtimeByDay`, overtime is kept apart by its day instead, for a cost
	 * that depends on the day (TS-098c: a rest day's multiplier).
	 */
	money?: {
		rates: readonly Pick<RateRow, "effectiveFrom">[];
		byTask: readonly string[];
		overtimeByDay?: boolean;
	};
	byDay?: "day" | "day-and-project" | "day-and-person" | "day-person-and-line";
	/** Keeps every line apart by site, and names each line's site from `request.sites` (TS-140). */
	bySite?: boolean;
	/** Adds each person's time at each site in each calendar month (TS-140). */
	bySiteMonth?: boolean;
}

/**
 * The `money` option for pricing by `pricing`'s billable rates, and by
 * `costRates` too for a report that counts cost: every rate's first day, and
 * the projects billed by task.
 */
export function pricedBy(
	pricing: Pricing,
	costRates: readonly RateRow[] = [],
): NonNullable<SumsOptions["money"]> {
	return {
		rates: [...pricing.rates, ...costRates],
		byTask: [...pricing.projects.values()]
			.filter((project) => project.rateMode === "task")
			.map((project) => project.id),
	};
}

export async function sumsOf(
	request: Pick<ReportRequest, "scope" | "days" | "people" | "tag" | "now" | "site" | "sites">,
	options: SumsOptions = {},
): Promise<ReportSums> {
	const { scope, days, now, people } = request;
	if (!people.everyone && people.people.length === 0) {
		return { sums: [], days: [], entries: 0, siteMonths: [] };
	}
	const { money, byDay, bySite = false, bySiteMonth = false } = options;
	// The first day of each span of rates: the range's, and each day a rate starts within it.
	const starts = [
		...new Set(
			(money?.rates ?? [])
				.map((rate) => rate.effectiveFrom)
				.filter((day) => day > days.first && day <= days.last),
		),
	].sort();
	// The first day of the span of rates `day` is in.
	const spanOf = (day: SQLWrapper) =>
		starts.length > 0
			? sql`coalesce(${latestAmong(day, starts)}, ${days.first})`
			: sql`${days.first}`;

	const groupings: (readonly Key[])[] = [
		[
			"user",
			"project",
			"workPackage",
			"billable",
			"overtime",
			...(money ? (["task", "span"] as const) : []),
			...(bySite ? (["site"] as const) : []),
		],
	];
	if (byDay === "day") groupings.push(["day", "overtime"]);
	if (byDay === "day-and-project") groupings.push(["day", "project", "overtime"]);
	if (byDay === "day-and-person") groupings.push(["day", "user", "overtime"]);
	if (byDay === "day-person-and-line") {
		groupings.push(["day", "user", "project", "workPackage", "overtime"]);
	}
	// Always the last grouping, so its lines are told from a day's by their number.
	const siteMonthGrouping = bySiteMonth
		? groupings.push(["user", "site", "month", "overtime"]) - 1
		: -1;

	const [lines, projects, clients, packages] = await Promise.all([
		scope.timeEntries.sums(
			(e): Record<Key, SQL | AnySQLiteColumn> => ({
				// The site and the month are read only when asked for: otherwise the statement names neither.
				...((bySite || bySiteMonth
					? { site: e.siteId, month: sql`substr(${e.spentOn}, 1, 7)` }
					: {}) as Record<"site" | "month", SQL | AnySQLiteColumn>),
				user: e.userId,
				project: e.projectId,
				workPackage: e.workPackageId,
				billable: e.billable,
				overtime: e.overtime,
				task:
					money && money.byTask.length > 0
						? sql`case when ${among(e.projectId, money.byTask)} then ${e.taskId} end`
						: sql`null`,
				span: money?.overtimeByDay
					? sql`case when ${e.overtime} = 1 then ${e.spentOn} else ${spanOf(e.spentOn)} end`
					: spanOf(e.spentOn),
				day: e.spentOn,
			}),
			(e) => ({
				// D1 binds a number as a real: cast, so the division drops the seconds as `rowOf` does.
				minutes: sql<number>`max(0, (coalesce(${e.endedAt}, max(cast(${now} as integer), ${e.startedAt})) - ${e.startedAt}) / 60000)`,
				entries: sql<number>`1`,
			}),
			groupings,
			entriesIn(request),
		),
		scope.projects.select(),
		scope.clients.select(),
		scope.workPackages.select(),
	]);
	const projectsById = new Map(projects.map((p) => [p.id, p]));
	const clientsById = new Map(clients.map((c) => [c.id, c]));
	const packagesById = new Map(packages.map((wp) => [wp.id, wp]));
	const sitesById = new Map((request.sites ?? []).map((site) => [site.id, site]));

	const sums: Sum[] = [];
	const siteMonths: SiteMonth[] = [];
	const byDays: Sum[] = [];
	let entries = 0;
	for (const line of lines) {
		if (line.grouping === siteMonthGrouping) {
			siteMonths.push({
				userId: text(line.user),
				siteId: line.site === null ? null : text(line.site),
				month: text(line.month),
				overtime: line.overtime === 1,
				minutes: line.minutes,
			});
			continue;
		}
		const projectId = text(line.project);
		const project = projectsById.get(projectId);
		const clientId = project?.clientId ?? null;
		const client = clientId === null ? undefined : clientsById.get(clientId);
		const workPackageId = line.workPackage === null ? null : text(line.workPackage);
		const wp = workPackageId === null ? undefined : packagesById.get(workPackageId);
		const sum: Sum = {
			entry: {
				userId: text(line.user),
				projectId,
				project: project?.name ?? "",
				projectCode: project?.code ?? null,
				clientId,
				client: client?.name ?? null,
				clientCode: client?.code ?? null,
				workPackageId,
				workPackageCode: wp?.code ?? null,
				workPackage: wp?.name ?? null,
				taskId: line.task === null ? null : text(line.task),
				billable: line.billable === 1,
				overtime: line.overtime === 1,
				...(bySite ? siteOf(line.site === null ? null : text(line.site), sitesById) : {}),
			},
			day: text(line.grouping === 0 ? line.span : line.day) || days.first,
			minutes: line.minutes,
			entries: line.entries,
		};
		if (line.grouping === 0) {
			sums.push(sum);
			entries += line.entries;
		} else byDays.push(sum);
	}
	return { sums, days: byDays, entries, siteMonths };
}

/** A line's site as a report names it: its id, code and name, each null for no site. */
function siteOf(
	siteId: string | null,
	sites: ReadonlyMap<string, { code: string | null; name: string }>,
) {
	const site = siteId === null ? undefined : sites.get(siteId);
	return { siteId, siteCode: site?.code ?? null, site: site?.name ?? null };
}

type Key =
	| "user"
	| "project"
	| "workPackage"
	| "billable"
	| "overtime"
	| "task"
	| "span"
	| "day"
	| "site"
	| "month";

function text(value: string | number | null): string {
	return value === null ? "" : String(value);
}
