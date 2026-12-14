import { and, eq, gte, inArray, lte } from "drizzle-orm";

import { among, type OrganisationScope } from "~/db";

import { type Day, daysFrom } from "./calendar";

// A correction's reason (TS-151, compliance §3.11, decision 87): a change to,
// or a deletion of, an entry whose day lies in a week that was ever submitted
// needs one, on the web and through the API. Such a week can only be open
// again because it was returned, reopened or withdrawn, so its approver may
// already have read what is being changed. The reason goes into the entry's
// row of the activity log, `activity_records.reason`, which holds at most
// `REASON_MAX_LENGTH` characters (app/time/entries.ts).

/**
 * The days among `days` in a week of `userId`'s that was ever submitted: a
 * period of theirs on record that holds the day, with a `submitted` step in
 * `period_events`. A period is written only when it is first submitted, and
 * neither it nor its steps are ever deleted while its person is a member, so
 * this stays true through a return, a reopening or a withdrawal.
 */
export async function everSubmittedDays(
	scope: OrganisationScope,
	userId: string,
	days: readonly Day[],
): Promise<Set<Day>> {
	if (days.length === 0) return new Set();
	const sorted = [...days].sort();
	const first = sorted[0] as Day;
	const last = sorted.at(-1) as Day;
	const periods = await scope.periods.select((p) =>
		and(eq(p.userId, userId), lte(p.startsOn, last), gte(p.endsOn, first)),
	);
	if (periods.length === 0) return new Set();
	const steps = await scope.periodEvents.select((e) =>
		and(
			among(
				e.periodId,
				periods.map((p) => p.id),
			),
			eq(e.action, "submitted"),
		),
	);
	const submitted = periods.filter((p) => steps.some((step) => step.periodId === p.id));
	return new Set(days.filter((day) => submitted.some((p) => p.startsOn <= day && day <= p.endsOn)));
}

/**
 * Every day of `userId`'s weeks that were submitted and are open again,
 * returned or withdrawn: a change to an entry on one, or a move of an entry
 * onto one, needs a reason. An entry's edit sheet may move it to any date, so
 * it is told them all, not only the shown week's. A period is written only
 * when it is first submitted, so its status alone says it was. Days a lock
 * holds are among them; the caller takes out those whose locks it has read.
 */
export async function reopenedDays(scope: OrganisationScope, userId: string): Promise<Day[]> {
	const periods = await scope.periods.select((p) =>
		and(eq(p.userId, userId), inArray(p.status, ["returned", "withdrawn"])),
	);
	return periods.flatMap((p) => daysFrom(p.startsOn, p.endsOn));
}

/** A reason as it is kept: its text trimmed, or null when there is none. */
export function reasonOf(reason: string | null | undefined): string | null {
	const text = reason?.trim() ?? "";
	return text === "" ? null : text;
}

/**
 * The refusal of a change to an entry of `userId` on `days` (its day before
 * and after the change) that gives no reason where one is needed; null when
 * it may go ahead.
 */
export async function reasonRefusal(
	scope: OrganisationScope,
	userId: string,
	days: readonly Day[],
	reason: string | null,
) {
	if (reason !== null) return null;
	return (await everSubmittedDays(scope, userId, days)).size > 0
		? { ok: false as const, reason: "reason-required" as const }
		: null;
}
