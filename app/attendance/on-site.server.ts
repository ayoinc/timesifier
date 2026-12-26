import { and, asc, isNull } from "drizzle-orm";

import { among, type OrganisationScope } from "~/db";
import { codedName } from "~/lib/codes";
import { namesOf } from "~/notifications/notify.server";
import { type Access, isAdministrator, isFinance } from "~/organisations/access";
import { NO_SITE } from "~/sites/sites";
import { formatTime } from "~/time/format";

import { VIA_LABELS, type Via } from "./attendance";

/**
 * Whose attendance a person may read (TS-143a, attendance.md section 5):
 * times, breaks, site and device. Owners, admins and Finance read everyone's;
 * a person who manages a team reads their teams' people's; nobody else reads
 * another's. A delivery manager is shown minutes alone, which the time
 * entries on their project already are, and never a record.
 */
export function attendanceReaders(access: Access): { everyone: true } | { people: string[] } {
	return isAdministrator(access.role) || isFinance(access.role)
		? { everyone: true }
		: { people: [...access.managed] };
}

/** Who is clocked in at one site. */
export interface OnSite {
	/** The site's id, or `none`. */
	key: string;
	label: string;
	people: { id: string; name: string; since: string; onBreak: boolean; via: string }[];
}

/**
 * "On site now": who is clocked in at each site, as `access` may read it, the
 * sites by name and "No site" last. Null for a person who may read nobody's
 * attendance, who is sent nothing. Times are on the clock in `zone`. Called
 * only while the organisation clocks.
 */
export async function onSiteNow(
	scope: OrganisationScope,
	access: Access,
	zone: string,
): Promise<OnSite[] | null> {
	const readers = attendanceReaders(access);
	if (!("everyone" in readers) && readers.people.length === 0) return null;
	const open = await scope.attendanceRecords.select(
		(r) =>
			and(isNull(r.outAt), "everyone" in readers ? undefined : among(r.userId, readers.people)),
		{ orderBy: (r) => [asc(r.inAt)] },
	);
	if (open.length === 0) return [];
	const [names, sites, breaks] = await Promise.all([
		namesOf(open.map((r) => r.userId)),
		scope.sites.select((s) =>
			among(
				s.id,
				open.flatMap((r) => (r.siteId ? [r.siteId] : [])),
			),
		),
		scope.attendanceBreaks.select((b) =>
			and(
				isNull(b.endedAt),
				among(
					b.attendanceId,
					open.map((r) => r.id),
				),
			),
		),
	]);
	const resting = new Set(breaks.map((b) => b.attendanceId));
	const groups = new Map<string, OnSite>();
	for (const site of [...sites].sort((a, b) => a.nameKey.localeCompare(b.nameKey, "en"))) {
		groups.set(site.id, { key: site.id, label: codedName(site.code, site.name), people: [] });
	}
	groups.set("none", { key: "none", label: NO_SITE, people: [] });
	for (const record of open) {
		const group = groups.get(record.siteId ?? "none") ?? groups.get("none");
		group?.people.push({
			id: record.userId,
			name: names.get(record.userId) ?? "A former member",
			since: formatTime(record.inAt.getTime(), zone),
			onBreak: resting.has(record.id),
			via: VIA_LABELS[record.inVia as Via] ?? record.inVia,
		});
	}
	return [...groups.values()].filter((group) => group.people.length > 0);
}
