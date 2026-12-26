import { codedName } from "~/lib/codes";
import { lineKey, projectAndPackage } from "~/projects/work-packages";
import type { Day } from "~/time/calendar";

import type { Grouping } from "./choices";
import type { ReportDays } from "./query";

/**
 * The arithmetic of a report (TS-014a), apart from the database, so the same
 * code makes the page and the export and a property test can hold it.
 *
 * A report follows the rule the Timesheet and Team follow (docs/decisions.md
 * entry 26): an entry belongs whole to the local day it starts in, in the zone
 * of the person looking. A report holds the entries that start in its range of
 * days, each counted whole on its start day, never cut at midnight; a running
 * entry is counted up to the time of the request (TS-091, W04 and W33).
 *
 * Every figure is whole minutes (W07): an entry's length is floored to the
 * minute once, and every total is the sum of those minutes, so a total always
 * equals the sum of the rows written above it.
 */

/** One time entry with the names a report shows, as the database holds it. */
export interface ReportEntry {
	id: string;
	userId: string;
	person: string;
	projectId: string;
	project: string;
	/** The project's code (TS-115a); null for none. */
	projectCode: string | null;
	clientId: string | null;
	client: string | null;
	/** The client's code (TS-115a); null for none, or no client. */
	clientCode: string | null;
	/** The entry's work package (TS-115b), its code and its name; null for none. */
	workPackageId: string | null;
	workPackageCode: string | null;
	workPackage: string | null;
	description: string | null;
	/** The day it belongs to, stored with it when it was tracked (decision 39). */
	day: Day;
	startedAt: number;
	/** Null while it runs. */
	endedAt: number | null;
	/** The entry's task (TS-066); null for none. */
	taskId: string | null;
	task: string | null;
	billable: boolean;
	/** Whether the entry is overtime rather than regular time (TS-095). */
	overtime: boolean;
	/**
	 * The site the time was worked at (TS-140), its code and its name; null for
	 * none. Read only while the organisation works at sites and the report
	 * asks for them, and left out otherwise.
	 */
	siteId?: string | null;
	siteCode?: string | null;
	site?: string | null;
}

/** What a report counts an entry by: whose it is, where it went, and how it bills. */
export type PieceEntry = Pick<
	ReportEntry,
	| "userId"
	| "projectId"
	| "project"
	| "projectCode"
	| "clientId"
	| "client"
	| "clientCode"
	| "workPackageId"
	| "workPackageCode"
	| "workPackage"
	| "taskId"
	| "billable"
	| "overtime"
	| "siteId"
	| "siteCode"
	| "site"
>;

/**
 * Time as a report counts it: on a day, for whole minutes. An entry's `Row` is
 * one; so is a `Sum` of many entries alike.
 */
export interface Piece {
	entry: PieceEntry;
	day: Day;
	minutes: number;
}

/** An entry as a report counts it: on its stored day, for its whole length in minutes. */
export interface Row extends Piece {
	entry: ReportEntry;
	/** The day it belongs to: its person's, stored when it was tracked (TR-05). */
	day: Day;
	start: number;
	/** When it ended, or the time of the request while it runs. */
	end: number;
	/** Whether it is still running, so `end` is the time of the request. */
	running: boolean;
	/** Its length, floored to whole minutes. */
	minutes: number;
}

/**
 * Entries alike in everything a report counts them by, added up in SQL
 * (TS-113, decision 57): the sum of their whole minutes, and how many they are.
 * `day` is a day the time is counted on: the entries' own, or the first of a
 * span in which no rate changes (`app/reports/sums.server.ts`).
 */
export interface Sum extends Piece {
	entries: number;
}

const MINUTE = 60_000;

/**
 * `entry` as a report of `range` counts it, or null when its day is outside
 * the range. The day is its person's own, so each person's days are bounded by
 * their own midnights, not the viewer's (TR-05). A running entry ends at `now`.
 */
export function rowOf(entry: ReportEntry, range: ReportDays, now: number): Row | null {
	if (entry.day < range.first || entry.day > range.last) return null;
	const running = entry.endedAt === null;
	const end = entry.endedAt ?? Math.max(now, entry.startedAt);
	return {
		entry,
		day: entry.day,
		start: entry.startedAt,
		end,
		running,
		minutes: Math.max(0, Math.floor((end - entry.startedAt) / MINUTE)),
	};
}

/** The order rows are listed in: by when they start, then by entry. */
export function byStart(a: Row, b: Row): number {
	return a.start - b.start || (a.entry.id < b.entry.id ? -1 : a.entry.id > b.entry.id ? 1 : 0);
}

/** One line of a report: what is grouped on, and its time. */
export interface GroupTotal {
	/** A project's, a client's or a site's id, the empty string for no client or no site, a project and work package (`lineKey`), or a day. */
	key: string;
	/** The project's or client's code and name (`codedName`), the project's and work package's (`projectAndPackage`), or the day; null for no client or no site. */
	label: string | null;
	minutes: number;
	/** Of `minutes`, those of overtime (TS-095). */
	overtimeMinutes: number;
}

export interface Totals {
	groups: GroupTotal[];
	minutes: number;
	/** Of `minutes`, those of overtime (TS-095). */
	overtimeMinutes: number;
}

/**
 * The rows' time by `grouping`, and in all, in whole minutes, with the part of
 * it that is overtime beside it (TS-095). A project or a client is labelled
 * by its code and name, code first (TS-115a), and listed in the order of that
 * label, the time with no client last; days in their order. By work package
 * (TS-115b), a group is a project and one of its work packages, labelled
 * "ACME-001 · Website › WP2 Build", or the project alone for its time on none.
 * By site (TS-140), a group is a site, labelled as a client is, the time at no
 * site last. A group is listed only when it has a row.
 */
export function totalsOf(rows: readonly Piece[], grouping: Grouping): Totals {
	const groups = new Map<string, GroupTotal>();
	let minutes = 0;
	let overtimeMinutes = 0;
	for (const row of rows) {
		const { entry } = row;
		const [key, label] =
			grouping === "project"
				? [entry.projectId, codedName(entry.projectCode, entry.project)]
				: grouping === "work-package"
					? [
							lineKey(entry.projectId, entry.workPackageId),
							projectAndPackage(
								{ code: entry.projectCode, name: entry.project },
								entry.workPackageCode === null
									? null
									: { code: entry.workPackageCode, name: entry.workPackage ?? "" },
							),
						]
					: grouping === "client"
						? [
								entry.clientId ?? "",
								entry.client === null ? null : codedName(entry.clientCode, entry.client),
							]
						: grouping === "site"
							? [
									entry.siteId ?? "",
									entry.site == null ? null : codedName(entry.siteCode ?? null, entry.site),
								]
							: [row.day, row.day];
		const group = groups.get(key) ?? { key, label, minutes: 0, overtimeMinutes: 0 };
		group.minutes += row.minutes;
		minutes += row.minutes;
		if (entry.overtime) {
			group.overtimeMinutes += row.minutes;
			overtimeMinutes += row.minutes;
		}
		groups.set(key, group);
	}
	const ordered = [...groups.values()].sort((a, b) => {
		if (a.label === null || b.label === null) return a.label === null ? 1 : -1;
		if (grouping === "day") return a.key < b.key ? -1 : 1;
		return a.label.localeCompare(b.label, "en") || (a.key < b.key ? -1 : 1);
	});
	return { groups: ordered, minutes, overtimeMinutes };
}
