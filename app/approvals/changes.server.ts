import { and, eq, gt } from "drizzle-orm";

import { type LogRow, logRows } from "~/activity/log.server";
import { among, type OrganisationScope } from "~/db";
import type { Day } from "~/time/calendar";

// What changed in a week after it was returned (TS-151): the changes to its
// person's entries on its days since its last return or reopening, each with
// the reason given for it, so whoever decides it again reads what is new.

/** A week waiting to be decided: its period, whose it is and its days. */
export interface WaitingWeek {
	id: string;
	userId: string;
	startsOn: Day;
	endsOn: Day;
}

/** One change since the return, as the Approvals page lists it. */
export type ChangeSinceReturn = Pick<LogRow, "id" | "when" | "what" | "changesText" | "reason">;

/** The day an entry's record is about: the day it moved to or from, else the entry's own. */
function dayOfRecord(
	summary: { before?: Record<string, unknown>; after?: Record<string, unknown> },
	current: string | undefined,
): string | undefined {
	const after = summary.after?.spentOn;
	if (typeof after === "string") return after;
	const before = summary.before?.spentOn;
	if (typeof before === "string") return before;
	return current;
}

/**
 * For each of `weeks` that was returned or reopened, the changes to its
 * person's entries on its days since the last time it was, oldest first, in
 * `zone`. A week never sent back has none: it is left out.
 */
export async function changesSinceReturn(
	scope: OrganisationScope,
	weeks: readonly WaitingWeek[],
	zone: string,
): Promise<Map<string, ChangeSinceReturn[]>> {
	const found = new Map<string, ChangeSinceReturn[]>();
	if (weeks.length === 0) return found;
	const steps = await scope.periodEvents.select((e) =>
		among(
			e.periodId,
			weeks.map((w) => w.id),
		),
	);
	for (const week of weeks) {
		const back = steps
			.filter((s) => s.periodId === week.id && (s.action === "returned" || s.action === "reopened"))
			.map((s) => s.createdAt.getTime());
		if (back.length === 0) continue;
		const since = new Date(Math.max(...back));
		const records = await scope.activityRecords.select(
			(r) =>
				and(
					eq(r.ownerId, week.userId),
					eq(r.subjectType, "time_entry"),
					gt(r.createdAt, since),
				),
			{ orderBy: (r) => [r.createdAt, r.id] },
		);
		const ids = [...new Set(records.map((r) => r.subjectId))];
		const entries =
			ids.length === 0 ? [] : await scope.timeEntries.select((e) => among(e.id, ids));
		const dayOf = new Map(entries.map((e) => [e.id, e.spentOn]));
		const inWeek = records.filter((r) => {
			const day = dayOfRecord(r.summary, dayOf.get(r.subjectId));
			return day !== undefined && week.startsOn <= day && day <= week.endsOn;
		});
		const rows = await logRows(scope, inWeek, zone);
		found.set(
			week.id,
			rows.map(({ id, when, what, changesText, reason }) => ({
				id,
				when,
				what,
				changesText,
				reason,
			})),
		);
	}
	return found;
}
