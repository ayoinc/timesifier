/**
 * An entry's site (TS-140, attendance.md section 3.13), apart from the
 * database. In order:
 *
 * 1. its attendance record's site (TS-143a gives one; until then there is none);
 * 2. the project's only site;
 * 3. the picker's choice, asked only for a project with two or more sites.
 *
 * Otherwise it has none, and reads "No site", as every entry made before
 * sites does. An entry being changed that stays on its project keeps the site
 * it has (`kept`) unless the person chooses another: a site archived or taken
 * off the project since still names where that time was worked.
 */

/**
 * What a writer of time is told of the site: given only while the
 * organisation works at sites, so that with sites off a writer reads nothing
 * and writes no site. `siteId` is the picker's choice: an id, null for "No
 * site", or left out where the picker was not shown.
 */
export interface SiteWish {
	siteId?: string | null;
}

export interface EntrySiteInput {
	/** The site of the entry's attendance record; null for none. */
	attendance: string | null;
	/** The active sites of the entry's project. */
	projectSites: readonly string[];
	/** The picker's choice: an id, null for "No site", undefined where it was not shown. */
	chosen: string | null | undefined;
	/** The site the entry has already, when it stays on its project; undefined for a new entry or a new project. */
	kept?: string | null;
}

/** The site the entry is at, or a refusal: the site chosen is not one of the project's. */
export function entrySite(
	input: EntrySiteInput,
): { ok: true; siteId: string | null } | { ok: false; reason: "no-site" } {
	const { attendance, projectSites, chosen, kept } = input;
	if (attendance !== null) return { ok: true, siteId: attendance };
	const [only, second] = projectSites;
	if (only !== undefined && second === undefined) return { ok: true, siteId: only };
	if (only === undefined || chosen === undefined) return { ok: true, siteId: kept ?? null };
	if (chosen === null || chosen === kept || projectSites.includes(chosen)) {
		return { ok: true, siteId: chosen };
	}
	return { ok: false, reason: "no-site" };
}

/** What a person is told when the site chosen is not one of the project's. */
export const SITE_REFUSAL = "Choose one of this project's sites.";
