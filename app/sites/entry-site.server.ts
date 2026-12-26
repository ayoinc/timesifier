import { and, asc, eq, isNull } from "drizzle-orm";

import { among, type OrganisationScope } from "~/db";

import { entrySite, type SiteWish } from "./entry-site";
import type { SiteChoice } from "./sites";

/**
 * An entry's site read from the database (TS-140): what every writer of time
 * asks, as it asks `entryPackageOf` and `entryTeamOf`. Without a wish, which
 * is how a writer is called while the organisation works at no site, nothing
 * is read and the answer holds no site, so the entry is written with none, as
 * it was before sites.
 */

/** What a writer spreads into the row it writes: `siteId`, or nothing with sites off. */
export type SiteFields = { siteId?: string | null };

/** The active sites of each of `projectIds`, or of every project, by project id, each list by name. One or two statements. */
export async function sitesOfProjects(
	scope: OrganisationScope,
	projectIds?: readonly string[],
): Promise<Map<string, SiteChoice[]>> {
	const links = await scope.projectSites.select(
		projectIds === undefined ? undefined : (l) => among(l.projectId, projectIds),
	);
	const byProject = new Map<string, SiteChoice[]>();
	if (links.length === 0) return byProject;
	const sites = await scope.sites.select(
		(s) => and(isNull(s.archivedAt), among(s.id, [...new Set(links.map((link) => link.siteId))])),
		{ orderBy: (s) => [asc(s.nameKey)] },
	);
	for (const { id, name, code } of sites) {
		for (const link of links) {
			if (link.siteId !== id) continue;
			byProject.set(link.projectId, [...(byProject.get(link.projectId) ?? []), { id, name, code }]);
		}
	}
	return byProject;
}

/**
 * The site of an entry of `projectId` (`entrySite`). `kept` is the entry
 * being changed: staying on its project with no choice made, it keeps its
 * site and nothing is read. An entry written inside an attendance record does
 * not come here (TS-143a): clocking gives it the record's site, and a change
 * of what it was for passes no wish, so it keeps that site.
 */
export async function entrySiteOf(
	scope: OrganisationScope,
	projectId: string,
	wish: SiteWish | undefined,
	kept: { projectId: string; siteId: string | null } | null = null,
): Promise<{ ok: true; fields: SiteFields } | { ok: false; reason: "no-site" }> {
	if (wish === undefined) return { ok: true, fields: {} };
	const stays = kept !== null && kept.projectId === projectId;
	if (stays && wish.siteId === undefined) return { ok: true, fields: {} };
	const projectSites = (await sitesOfProjects(scope, [projectId])).get(projectId) ?? [];
	const site = entrySite({
		attendance: null,
		projectSites: projectSites.map(({ id }) => id),
		chosen: wish.siteId,
		kept: stays ? kept.siteId : undefined,
	});
	return site.ok ? { ok: true, fields: { siteId: site.siteId } } : site;
}

/**
 * The site an entry put back or copied keeps: its own while it is still a
 * site of the organisation, else none. Nothing is read for an entry with no
 * site, which is every entry of an organisation that never worked at one.
 */
export async function keptSite(
	scope: OrganisationScope,
	siteId: string | null | undefined,
): Promise<SiteFields> {
	if (!siteId) return {};
	const [site] = await scope.sites.select((s) => eq(s.id, siteId), { limit: 1 });
	return site ? { siteId } : {};
}

/** `entrySiteOf` for many new entries at once: each project's only site, read in one or two statements. */
export async function onlySites(
	scope: OrganisationScope,
	projectIds: readonly string[],
): Promise<(projectId: string) => SiteFields> {
	if (projectIds.length === 0) return () => ({});
	const byProject = await sitesOfProjects(scope, projectIds);
	return (projectId) => {
		const [only, second] = byProject.get(projectId) ?? [];
		return only !== undefined && second === undefined ? { siteId: only.id } : {};
	};
}
