import { env } from "cloudflare:workers";
import { and, asc, eq, gte, isNull, lte, type SQL, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { data } from "react-router";

import {
	among,
	type Filter,
	type OrganisationScope,
	organisationScope,
	type ScopedAccessor,
	users,
} from "~/db";
import { expectedMinutes, leaveHalfDays, leaveMinutes } from "~/leave/days";
import { calendarOf, leaveContext, shortNoticeCounts } from "~/leave/leave.server";
import { type Access, type TimeScope, timeScopeOf } from "~/organisations/access";
import { accessOf } from "~/organisations/access.server";
import { type Membership, notFound } from "~/organisations/membership.server";
import { addressLine, nameOrEmail, shownName } from "~/organisations/people";
import { NO_SITE_KEY, type SiteChoice } from "~/sites/sites";
import { everySite } from "~/sites/sites.server";
import { type Day, dayOf, daysFrom } from "~/time/calendar";
import { zoneOfMember } from "~/time/zones.server";
import { hasClients } from "~/workspace/work-model";

import type { Grouping } from "./choices";
import {
	parseReportQuery,
	type RangeProblem,
	type ReportDays,
	type ReportQuery,
	rangeDays,
} from "./query";
import { type Piece, type ReportEntry, type Row, rowOf } from "./report";

/**
 * A report read from the database (TS-014a, TS-014b). Whose time it holds is
 * `timeScopeOf` (docs/security.md, "Whose time"): a member's own, a manager's
 * and the people of the teams they manage, an owner's, admin's or Finance's everyone's.
 * The people are passed to SQL; nothing is filtered afterwards. Every read goes
 * through the organisation's scope.
 */

/**
 * How many entries one page of an export reads (TS-113): a year of a company
 * of 300 is about a hundred pages, each one query through the index.
 */
export const EXPORT_PAGE_SIZE = 2_000;

/** A person a report can be narrowed to, by the name lists show them by (`shownName`). */
export interface Person {
	id: string;
	name: string;
	/** Their address, shown under the name when they have given none. */
	address: string | null;
	email: string;
}

/** What a report's page needs whether or not its range makes a report. */
interface ReportChoices {
	scope: OrganisationScope;
	/** What the address asks for, its days as typed. */
	query: ReportQuery;
	/** The grouping used: by project when Clients is turned off and the address asks for client, or sites are off and it asks for site. */
	grouping: Grouping;
	/** The viewer's zone, which the days are counted in (docs/decisions.md entry 26). */
	zone: string;
	/** Whose entries the report reads. */
	people: TimeScope;
	/** Whether the viewer may see everyone's time: an owner, an admin or Finance. */
	seesEveryone: boolean;
	/** The people the viewer may narrow the report to, themselves included, by name. */
	choices: Person[];
	showClients: boolean;
	now: number;
	/** Only the time with this tag, on the entry or on its project (TS-085). */
	tag?: string;
	/**
	 * Every site of the organisation, archived ones too, by name (TS-140); null
	 * while it works at none, and then nothing of a report reads a site.
	 */
	sites?: (SiteChoice & { archived: boolean })[] | null;
	/** Only the time at this site, or at none (`NO_SITE_KEY`); never set while `sites` is null. */
	site?: string;
	/** What the viewer may see and do, for the views that read more than time (TS-068, TS-084). */
	access: Access;
	/** Today in the viewer's zone. */
	today: Day;
	/** The day the organisation's weeks start on, for the way back to today's week. */
	weekStartsOn: number;
}

/** Everything a report needs to be read, from the address of its page or of its export. */
export interface ReportRequest extends ReportChoices {
	days: ReportDays;
}

/** A custom range that makes no report: the page shows the form again with `problem` under its field. */
export interface RefusedReport extends ReportChoices {
	problem: RangeProblem;
}

/**
 * Reads the report the address asks for. An address the form did not write
 * is answered 400; one that names a person the viewer may not see, or who is
 * not a member, 404, as a stranger's address is. A custom range that cannot be
 * reported on is a `RefusedReport`, for the page to say why (TS-091, W05).
 */
export async function reportRequest(
	membership: Membership,
	url: URL,
	now: number,
): Promise<ReportRequest | RefusedReport> {
	const parsed = parseReportQuery(url.searchParams);
	if (!parsed) throw data("Bad Request", { status: 400 });
	const { query, problem } = parsed;

	const { organisation } = membership;
	const scope = organisationScope(env.DB, organisation.id);
	const access = await accessOf(membership);
	const whose = timeScopeOf(access);
	const choices = await peopleToChoose(scope, access);
	if (query.person !== undefined && !choices.some(({ id }) => id === query.person)) {
		throw notFound();
	}

	const zone = await zoneOfMember(membership);
	const today = dayOf(now, zone);
	const showClients = hasClients(organisation.workModel);
	// Sites are read only while the organisation works at them (TS-140): off, the report runs the statements it always has.
	const sites = organisation.sites ? await everySite(scope) : null;
	const site = sites ? query.site : undefined;
	if (site !== undefined && site !== NO_SITE_KEY && !sites?.some(({ id }) => id === site)) {
		throw notFound();
	}
	const report: ReportChoices = {
		scope,
		query,
		grouping:
			(query.group === "client" && !showClients) || (query.group === "site" && !sites)
				? "project"
				: query.group,
		sites,
		site,

		zone,
		people: query.person === undefined ? whose : { everyone: false, people: [query.person] },
		seesEveryone: whose.everyone,
		choices,
		showClients,
		now,
		tag: query.tag,
		access,
		today,
		weekStartsOn: organisation.weekStartsOn,
	};
	if (problem) return { ...report, problem };
	return { ...report, days: rangeDays(query, today, organisation.weekStartsOn) };
}

/**
 * An entry has `tagId` when it has the tag itself or its project has it
 * (TS-085), each read from the organisation's own rows.
 */
function taggedWith(
	organisationId: string,
	entryId: SQLiteColumn,
	projectId: SQLiteColumn,
	tagId: string,
): SQL {
	return sql`(${entryId} in (select time_entry_id from entry_tags where organisation_id = ${organisationId} and tag_id = ${tagId}) or ${projectId} in (select project_id from project_tags where organisation_id = ${organisationId} and tag_id = ${tagId}))`;
}

/**
 * The members of the organisation whose time `access` may see, by name: every
 * member for an owner or admin, the person and the people of the teams they
 * manage for a manager, the person alone for anybody else.
 */
export async function peopleToChoose(scope: OrganisationScope, access: Access): Promise<Person[]> {
	const whose = timeScopeOf(access);
	const members = await scope.memberships.select(
		whose.everyone ? undefined : (m) => among(m.userId, whose.people),
	);
	const accounts = await accountsOf(members.map((m) => m.userId));
	return members
		.map(({ userId }) => {
			const account = accounts.get(userId) ?? { name: null, email: "" };
			return {
				id: userId,
				name: shownName(account),
				address: addressLine(account),
				email: account.email,
			};
		})
		.sort((a, b) => a.name.localeCompare(b.name, "en") || (a.id < b.id ? -1 : 1));
}

/** The name and address of each of these people. */
async function accountsOf(
	ids: readonly string[],
): Promise<Map<string, { name: string | null; email: string }>> {
	const rows = await drizzle(env.DB)
		.select({ id: users.id, name: users.name, email: users.email })
		.from(users)
		.where(among(users.id, ids));
	return new Map(rows.map((row) => [row.id, row]));
}

/**
 * How each of these people is named in an export: their name, or their whole
 * address when they have given none, so a file read by a machine tells
 * everyone apart.
 */
async function namesOf(ids: readonly string[]): Promise<Map<string, string>> {
	const accounts = await accountsOf(ids);
	return new Map([...accounts].map(([id, account]) => [id, nameOrEmail(account)]));
}

/** The table of time entries, as the organisation's scope reaches it. */
type EntryTable = OrganisationScope["timeEntries"] extends ScopedAccessor<infer T> ? T : never;

/**
 * The entries a report holds: those whose stored day is in its days
 * (docs/decisions.md entries 26 and 39), of the people it reads, with its tag
 * when it has one, and at its site when it has one (TS-140). The pages of its list and export and its sums all read
 * through this one filter, so they hold the same entries.
 */
export function entriesIn(
	request: Pick<ReportRequest, "scope" | "days" | "people" | "tag" | "site">,
): Filter<EntryTable> {
	const { scope, days, people, tag, site } = request;
	return (e) =>
		and(
			gte(e.spentOn, days.first),
			lte(e.spentOn, days.last),
			people.everyone ? undefined : among(e.userId, people.people),
			tag === undefined ? undefined : taggedWith(scope.organisationId, e.id, e.projectId, tag),
			site === undefined ? undefined : site === NO_SITE_KEY ? isNull(e.siteId) : eq(e.siteId, site),
		);
}

/** Where a page of entries ends: the next page starts after it. */
interface PageEnd {
	day: Day;
	startedAt: Date;
	id: string;
}

/**
 * The entries of `request`, page by page in the order of their day, their
 * start and their id. Each page is one query of at most `pageSize` entries
 * that starts after the last of the page before (keyset paging, TS-113): it
 * reads its entries through the index on `(organisation_id, spent_on,
 * started_at, id)` from where the last page ended, never skipping rows by
 * offset, and nothing is kept from one page to the next but names.
 */
export async function* entryPages(
	request: Pick<ReportRequest, "scope" | "days" | "people" | "tag" | "site" | "sites">,
	pageSize = EXPORT_PAGE_SIZE,
): AsyncGenerator<ReportEntry[]> {
	const { scope } = request;
	const within = entriesIn(request);
	const [projects, clients, tasks, packages] = await Promise.all([
		scope.projects.select(),
		scope.clients.select(),
		scope.tasks.select(),
		scope.workPackages.select(),
	]);
	const projectsById = new Map(projects.map((p) => [p.id, p]));
	const packagesById = new Map(packages.map((wp) => [wp.id, wp]));
	const clientsById = new Map(clients.map((c) => [c.id, c]));
	const taskNames = new Map(tasks.map((t) => [t.id, t.name]));
	const names = new Map<string, string>();
	const sitesById = request.sites ? new Map(request.sites.map((s) => [s.id, s])) : null;

	let after: PageEnd | undefined;
	for (;;) {
		const last = after;
		const rows = await scope.timeEntries.select(
			(e) =>
				and(
					last === undefined
						? undefined
						: sql`(${e.spentOn}, ${e.startedAt}, ${e.id}) > (${last.day}, ${last.startedAt.getTime()}, ${last.id})`,
					within(e),
				),
			{ orderBy: (e) => [asc(e.spentOn), asc(e.startedAt), asc(e.id)], limit: pageSize },
		);
		const unnamed = [...new Set(rows.map((r) => r.userId))].filter((id) => !names.has(id));
		if (unnamed.length > 0) for (const [id, name] of await namesOf(unnamed)) names.set(id, name);

		yield rows.map((row) => {
			const project = projectsById.get(row.projectId);
			const clientId = project?.clientId ?? null;
			const client = clientId === null ? undefined : clientsById.get(clientId);
			const wp = row.workPackageId === null ? undefined : packagesById.get(row.workPackageId);
			return {
				id: row.id,
				userId: row.userId,
				person: names.get(row.userId) ?? "",
				projectId: row.projectId,
				project: project?.name ?? "",
				projectCode: project?.code ?? null,
				clientId,
				client: client?.name ?? null,
				clientCode: client?.code ?? null,
				workPackageId: row.workPackageId,
				workPackageCode: wp?.code ?? null,
				workPackage: wp?.name ?? null,
				description: row.description,
				day: row.spentOn,
				startedAt: row.startedAt.getTime(),
				endedAt: row.endedAt?.getTime() ?? null,
				taskId: row.taskId,
				task: row.taskId === null ? null : (taskNames.get(row.taskId) ?? null),
				billable: row.billable,
				overtime: row.overtime,
				...(sitesById
					? {
							siteId: row.siteId,
							siteCode: (row.siteId && sitesById.get(row.siteId)?.code) || null,
							site: (row.siteId && sitesById.get(row.siteId)?.name) || null,
						}
					: {}),
			};
		});
		const end = rows.at(-1);
		if (rows.length < pageSize || !end) return;
		after = { day: end.spentOn, startedAt: end.startedAt, id: end.id };
	}
}

/** The first `limit` rows of the report, in the order of their day, start and id: what its page lists. */
export async function firstRowsOf(request: ReportRequest, limit: number): Promise<Row[]> {
	const pages = entryPages(request, limit);
	const first = await pages.next();
	await pages.return(undefined);
	return (first.done ? [] : first.value).flatMap((entry) => {
		const row = rowOf(entry, request.days, request.now);
		return row ? [row] : [];
	});
}

/** One person's line in a report: the time they worked, the time expected of them, and their leave (TS-061). */
export interface PersonLine {
	id: string;
	name: string;
	/** Their address, shown under the name when they have given none. */
	address: string | null;
	/** Seconds of tracked time in the range. Leave is never in it. */
	worked: number;
	/** Of `worked`, the seconds of overtime (TS-095). */
	overtime: number;
	/** Minutes expected over the range: the working week, less public holidays and approved leave. */
	expectedMinutes: number;
	/** Minutes of approved leave in the range, and the half days they make. */
	leaveMinutes: number;
	leaveHalfDays: number;
	/** Requests for leave starting in the range that were made at short notice (TS-090). */
	shortNotice: number;
}

/**
 * Each person the report holds, with what they worked, what was expected of
 * them and their leave over its days. Worked time comes from `pieces`, the
 * report's sums (`sumsOf`), each its entries' whole minutes, so it adds up as
 * the report's totals do; leave is read beside it and never added to it.
 */
export async function peopleOfReport(
	request: ReportRequest,
	pieces: readonly Piece[],
): Promise<PersonLine[]> {
	const { people, choices, days, scope } = request;
	const listed = people.everyone ? choices : choices.filter((c) => people.people.includes(c.id));
	if (listed.length === 0) return [];
	const ids = listed.map((p) => p.id);
	const [context, shortNotice] = await Promise.all([
		leaveContext(scope, ids, days.first, days.last),
		shortNoticeCounts(scope, ids, days.first, days.last),
	]);
	const range = daysFrom(days.first, days.last);
	const worked = new Map<string, number>();
	const overtime = new Map<string, number>();
	for (const row of pieces) {
		const { userId } = row.entry;
		worked.set(userId, (worked.get(userId) ?? 0) + row.minutes * 60);
		if (row.entry.overtime) overtime.set(userId, (overtime.get(userId) ?? 0) + row.minutes * 60);
	}
	return listed.map((person) => {
		const calendar = calendarOf(context, person.id);
		return {
			id: person.id,
			name: person.name,
			address: person.address,
			worked: worked.get(person.id) ?? 0,
			overtime: overtime.get(person.id) ?? 0,
			expectedMinutes: expectedMinutes(calendar, range),
			leaveMinutes: leaveMinutes(calendar, range),
			leaveHalfDays: leaveHalfDays(calendar, range),
			shortNotice: shortNotice.get(person.id) ?? 0,
		};
	});
}
