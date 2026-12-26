import { and, asc, eq, isNull, ne, or } from "drizzle-orm";

import { changes, record, recordStatement } from "~/activity/activity.server";
import { among, type OrganisationScope, type ScopedStatement, uuidv7 } from "~/db";
import { CODE_PROBLEM, codeKey, isCodeClash, typedCode } from "~/lib/codes";
import { isNameClash, nameKey, RECORD_NAME_PROBLEM, recordName } from "~/lib/names";
import { nameHas } from "~/projects/search.server";
import * as clock from "~/time/clock";
import { timeZones } from "~/workspace/general.server";

import { SITE_ADDRESS_MAX_LENGTH, SITE_POSTCODE_MAX_LENGTH, type SiteChoice } from "./sites";

/**
 * An organisation's sites (TS-140, attendance.md sections 2.2 and 5). Owners
 * and admins keep the list on Workspace settings › Sites, link each site to
 * the projects worked at it, and name the people whose home site it is; a
 * manager names their own people's. Who may is the page's check: nothing here
 * asks a role. A site is archived, never deleted: an archived site is offered
 * to no entry, and the entries that have it keep it. Every change is recorded
 * in the activity log as the act of `actor`.
 *
 * Nothing here is called while the organisation's `sites` is off.
 */

export const SITE_NAME_TAKEN = "A site with this name already exists.";
export const SITE_CODE_TAKEN = "A site with this code already exists.";
export const SITE_ADDRESS_PROBLEM = `Enter an address of up to ${SITE_ADDRESS_MAX_LENGTH} characters.`;
export const SITE_POSTCODE_PROBLEM = `Enter a postcode of up to ${SITE_POSTCODE_MAX_LENGTH} characters.`;
export const SITE_ZONE_PROBLEM = "Choose a time zone from the list.";
export const SITE_PROJECT_UNKNOWN = "Choose projects of this organisation.";
export const SITE_PERSON_UNKNOWN = "Choose members of this organisation.";
export const SITE_PERSON_NOT_YOURS = "You set the home sites of the people in your teams only.";

/** What a write answered: the site's name as stored, a sentence for the person, or null for no such site here. */
export type SiteResult = { ok: true; name: string } | { ok: false; problem: string } | null;

/** A site's fields as a form sends them. */
export interface TypedSite {
	name: string;
	code?: string;
	address?: string;
	postcode?: string;
	/** An IANA zone, or empty for the organisation's. */
	timeZone?: string;
}

/**
 * Every site of the organisation, active and archived, by name, each with the
 * projects worked at it by name and the ids of the people whose home site it
 * is; those whose name or code has the words typed in the filter, when there
 * are some, narrowed in SQL.
 */
export async function listSites(scope: OrganisationScope, query: string) {
	const [sites, links, projects, people] = await Promise.all([
		scope.sites.select(
			nameKey(query) === ""
				? undefined
				: (s) => or(nameHas(s.nameKey, query), nameHas(s.codeKey, query)),
			{ orderBy: (s) => [asc(s.nameKey)] },
		),
		scope.projectSites.select(),
		scope.projects.select(undefined, { orderBy: (p) => [asc(p.nameKey)] }),
		scope.sitePeople.select(),
	]);
	return sites.map((site) => {
		const linked = new Set(links.filter((l) => l.siteId === site.id).map((l) => l.projectId));
		return {
			id: site.id,
			name: site.name,
			code: site.code,
			address: site.address,
			postcode: site.postcode,
			/** Its own zone, or null for the organisation's. */
			timeZone: site.timeZone,
			archived: site.archivedAt !== null,
			projects: projects
				.filter((project) => linked.has(project.id))
				.map((project) => ({
					id: project.id,
					name: project.name,
					code: project.code,
					archived: project.archivedAt !== null,
				})),
			people: people.filter((p) => p.siteId === site.id).map((p) => p.userId),
		};
	});
}

/** The organisation's active sites, by name: what a report is filtered by, and what later cards clock in at. */
export async function activeSites(scope: OrganisationScope): Promise<SiteChoice[]> {
	const sites = await scope.sites.select((s) => isNull(s.archivedAt), {
		orderBy: (s) => [asc(s.nameKey)],
	});
	return sites.map(({ id, name, code }) => ({ id, name, code }));
}

/** Every site of the organisation, archived ones too, by name: what time already tracked may be at. */
export async function everySite(
	scope: OrganisationScope,
): Promise<(SiteChoice & { archived: boolean })[]> {
	const sites = await scope.sites.select(undefined, { orderBy: (s) => [asc(s.nameKey)] });
	return sites.map(({ id, name, code, archivedAt }) => ({
		id,
		name,
		code,
		archived: archivedAt !== null,
	}));
}

/** A site's fields as they are stored, or the sentence that says what is wrong with them. */
function storedFields(typed: TypedSite) {
	const name = recordName(typed.name);
	if (name === null) return { ok: false as const, problem: RECORD_NAME_PROBLEM };
	const code = typedCode(typed.code);
	if (code === false) return { ok: false as const, problem: CODE_PROBLEM };
	const address = (typed.address ?? "").trim();
	if (address.length > SITE_ADDRESS_MAX_LENGTH) {
		return { ok: false as const, problem: SITE_ADDRESS_PROBLEM };
	}
	const postcode = (typed.postcode ?? "").trim();
	if (postcode.length > SITE_POSTCODE_MAX_LENGTH) {
		return { ok: false as const, problem: SITE_POSTCODE_PROBLEM };
	}
	const timeZone = (typed.timeZone ?? "").trim();
	if (timeZone !== "" && !timeZones().includes(timeZone)) {
		return { ok: false as const, problem: SITE_ZONE_PROBLEM };
	}
	return {
		ok: true as const,
		fields: {
			name,
			nameKey: nameKey(name),
			code,
			codeKey: code === null ? null : codeKey(code),
			address: address === "" ? null : address,
			postcode: postcode === "" ? null : postcode,
			timeZone: timeZone === "" ? null : timeZone,
		},
	};
}

/** Whether another site of the organisation, archived or not, already has this name or this code. */
async function taken(
	scope: OrganisationScope,
	fields: { nameKey: string; codeKey: string | null },
	except?: string,
): Promise<string | null> {
	const found = await scope.sites.select((s) =>
		and(
			or(
				eq(s.nameKey, fields.nameKey),
				fields.codeKey === null ? undefined : eq(s.codeKey, fields.codeKey),
			),
			except ? ne(s.id, except) : undefined,
		),
	);
	if (found.some((site) => site.nameKey === fields.nameKey)) return SITE_NAME_TAKEN;
	return found.length > 0 ? SITE_CODE_TAKEN : null;
}

/** What a failed write says when another request took the name or the code first. */
function clash(error: unknown): { ok: false; problem: string } | null {
	if (isNameClash(error)) return { ok: false, problem: SITE_NAME_TAKEN };
	if (isCodeClash(error)) return { ok: false, problem: SITE_CODE_TAKEN };
	return null;
}

const SITE_FIELDS = ["name", "code", "address", "postcode", "timeZone"] as const;

/** Adds a site with the fields typed. */
export async function createSite(
	scope: OrganisationScope,
	actor: string,
	typed: TypedSite,
): Promise<SiteResult> {
	const stored = storedFields(typed);
	if (!stored.ok) return stored;
	const problem = await taken(scope, stored.fields);
	if (problem) return { ok: false, problem };
	const id = uuidv7();
	try {
		await scope.batch([
			scope.sites.statements.insert({ id, ...stored.fields }),
			recordStatement(
				scope,
				actor,
				"site.created",
				{ type: "site", id },
				changes(null, stored.fields, SITE_FIELDS),
			),
		]);
	} catch (error) {
		const refused = clash(error);
		if (refused) return refused;
		throw error;
	}
	return { ok: true, name: stored.fields.name };
}

/** Gives the site `id` the fields typed. Its own name or code in other letters is no clash. */
export async function changeSite(
	scope: OrganisationScope,
	actor: string,
	id: string,
	typed: TypedSite,
): Promise<SiteResult> {
	const [site] = await scope.sites.select((s) => eq(s.id, id), { limit: 1 });
	if (!site) return null;
	const stored = storedFields(typed);
	if (!stored.ok) return stored;
	const problem = await taken(scope, stored.fields, id);
	if (problem) return { ok: false, problem };
	const summary = changes(site, stored.fields, SITE_FIELDS);
	const update = scope.sites.statements.update(stored.fields, (s) => eq(s.id, id));
	try {
		if (!summary.after || Object.keys(summary.after).length === 0) await scope.batch([update]);
		else {
			await scope.batch([
				update,
				recordStatement(scope, actor, "site.updated", { type: "site", id }, summary),
			]);
		}
	} catch (error) {
		const refused = clash(error);
		if (refused) return refused;
		throw error;
	}
	return { ok: true, name: stored.fields.name };
}

/** Archives the site `id`, or restores it with `archived` false. Its entries, projects and people are not touched. */
export async function setSiteArchived(
	scope: OrganisationScope,
	actor: string,
	id: string,
	archived: boolean,
): Promise<SiteResult> {
	const [changed] = await scope.sites.update(
		{ archivedAt: archived ? new Date(clock.now()) : null },
		(s) => eq(s.id, id),
	);
	if (!changed) return null;
	await record(scope, actor, archived ? "site.archived" : "site.restored", { type: "site", id });
	return { ok: true, name: changed.name };
}

/**
 * Makes `projectIds` the projects worked at the site `id`: those ticked.
 * Refused when one is not a project of the organisation. An entry already
 * tracked keeps its site whatever is unticked here.
 */
export async function setSiteProjects(
	scope: OrganisationScope,
	actor: string,
	id: string,
	projectIds: readonly string[],
): Promise<SiteResult | { ok: true; name: string; count: number }> {
	const wanted = [...new Set(projectIds)];
	const [[site], known, links] = await Promise.all([
		scope.sites.select((s) => eq(s.id, id), { limit: 1 }),
		wanted.length === 0 ? [] : scope.projects.select((p) => among(p.id, wanted)),
		scope.projectSites.select((l) => eq(l.siteId, id)),
	]);
	if (!site) return null;
	if (known.length !== wanted.length) return { ok: false, problem: SITE_PROJECT_UNKNOWN };
	const now = links.map((l) => l.projectId);
	const added = wanted.filter((projectId) => !now.includes(projectId));
	const removed = now.filter((projectId) => !wanted.includes(projectId));
	const statements: ScopedStatement<unknown>[] = [];
	if (added.length > 0) {
		statements.push(
			scope.projectSites.statements.insertMany(
				added.map((projectId) => ({ projectId, siteId: id })),
			),
		);
	}
	if (removed.length > 0) {
		statements.push(
			scope.projectSites.statements.delete((l) =>
				and(eq(l.siteId, id), among(l.projectId, removed)),
			),
		);
	}
	const [first, ...rest] = statements;
	if (first) {
		await scope.batch([
			first,
			...rest,
			recordStatement(
				scope,
				actor,
				"site.updated",
				{ type: "site", id },
				changes({ projects: now.length }, { projects: wanted.length }, ["projects"]),
			),
		]);
	}
	return { ok: true, name: site.name, count: wanted.length };
}

/**
 * Makes `userIds` the people whose home site is `id`: those ticked. With
 * `among`, the people a manager may set (`maySetHomeSiteOf`), only they are
 * changed: everyone else whose home site it is stays so, and a person ticked
 * who is not among them is refused. Each person added or taken off is
 * recorded with them as its owner, so they and their managers read it.
 */
export async function setSitePeople(
	scope: OrganisationScope,
	actor: string,
	id: string,
	userIds: readonly string[],
	only?: ReadonlySet<string>,
): Promise<SiteResult | { ok: true; name: string; count: number }> {
	const wanted = [...new Set(userIds)];
	if (only && wanted.some((userId) => !only.has(userId))) {
		return { ok: false, problem: SITE_PERSON_NOT_YOURS };
	}
	const [[site], members, homes] = await Promise.all([
		scope.sites.select((s) => eq(s.id, id), { limit: 1 }),
		wanted.length === 0 ? [] : scope.memberships.select((m) => among(m.userId, wanted)),
		scope.sitePeople.select((p) => eq(p.siteId, id)),
	]);
	if (!site) return null;
	if (members.length !== wanted.length) return { ok: false, problem: SITE_PERSON_UNKNOWN };
	const now = homes.map((p) => p.userId);
	const added = wanted.filter((userId) => !now.includes(userId));
	const removed = now.filter(
		(userId) => !wanted.includes(userId) && (only === undefined || only.has(userId)),
	);
	const statements: ScopedStatement<unknown>[] = [];
	if (added.length > 0) {
		statements.push(
			scope.sitePeople.statements.insertMany(added.map((userId) => ({ siteId: id, userId }))),
		);
	}
	if (removed.length > 0) {
		statements.push(
			scope.sitePeople.statements.delete((p) => and(eq(p.siteId, id), among(p.userId, removed))),
		);
	}
	for (const [userIdsOf, action] of [
		[added, "site.member_added"],
		[removed, "site.member_removed"],
	] as const) {
		for (const userId of userIdsOf) {
			statements.push(recordStatement(scope, actor, action, { type: "site", id, ownerId: userId }));
		}
	}
	const [first, ...rest] = statements;
	if (first) await scope.batch([first, ...rest]);
	return { ok: true, name: site.name, count: now.length + added.length - removed.length };
}
