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

/**
 * The days an entry's record is about: the day it moved from, the day it
 * moved to, and the entry's own now. A move out of a week is a change to it
 * as much as a move into it.
 */
function daysOfRecord(
	summary: { before?: Record<string, unknown>; after?: Record<string, unknown> },
	current: string | undefined,
): string[] {
	return [summary.before?.spentOn, summary.after?.spentOn, current].filter(
		(day): day is string => typeof day === "string",
	);
}

/**
 * For each of `weeks` that was returned or reopened, the changes to its
 * person's entries on its days since the last time it was, oldest first, in
 * `zone`. A week never sent back has none: it is left out. However many weeks
 * there are, the records, their entries and the names they show are each read
 * once, from the earliest return on, and sorted to their weeks here: Approvals
 * lists every waiting week at once, and D1 allows 1,000 statements a request.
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
	const returned = weeks.flatMap((week) => {
		const back = steps
			.filter((s) => s.periodId === week.id && (s.action === "returned" || s.action === "reopened"))
			.map((s) => s.createdAt.getTime());
		return back.length === 0 ? [] : [{ week, since: Math.max(...back) }];
	});
	if (returned.length === 0) return found;
	const earliest = new Date(Math.min(...returned.map((r) => r.since)));
	const records = await scope.activityRecords.select(
		(r) =>
			and(
				among(
					r.ownerId,
					returned.map(({ week }) => week.userId),
				),
				eq(r.subjectType, "time_entry"),
				gt(r.createdAt, earliest),
			),
		{ orderBy: (r) => [r.createdAt, r.id] },
	);
	const ids = [...new Set(records.map((r) => r.subjectId))];
	const entries = ids.length === 0 ? [] : await scope.timeEntries.select((e) => among(e.id, ids));
	const dayOf = new Map(entries.map((e) => [e.id, e.spentOn]));
	const byOwner = new Map<string | null, typeof records>();
	for (const r of records) {
		const own = byOwner.get(r.ownerId);
		if (own) own.push(r);
		else byOwner.set(r.ownerId, [r]);
	}
	const inWeeks = returned.map(({ week, since }) => ({
		week,
		records: (byOwner.get(week.userId) ?? []).filter(
			(r) =>
				r.createdAt.getTime() > since &&
				daysOfRecord(r.summary, dayOf.get(r.subjectId)).some(
					(day) => week.startsOn <= day && day <= week.endsOn,
				),
		),
	}));
	// A record in two of the person's weeks, as a move between them is, is shown in each.
	const shown = [...new Map(inWeeks.flatMap((w) => w.records).map((r) => [r.id, r])).values()];
	const rows = new Map(
		(await logRows(scope, shown, zone)).map(
			({ id, when, what, changesText, reason }): [string, ChangeSinceReturn] => [
				id,
				{ id, when, what, changesText, reason },
			],
		),
	);
	for (const { week, records: ofWeek } of inWeeks) {
		found.set(
			week.id,
			ofWeek.flatMap((r) => rows.get(r.id) ?? []),
		);
	}
	return found;
}
