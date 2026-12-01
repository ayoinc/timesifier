import { env } from "cloudflare:workers";
import { and, desc, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import { changes, recordStatement, recordStatementWhen } from "~/activity/activity.server";
import { among, type OrganisationScope, users, uuidv7 } from "~/db";
import { nameOrEmail } from "~/organisations/people";
import { dayOf } from "~/time/calendar";

import {
	ABSENCE_KEEP_YEARS,
	ABSENCE_KINDS,
	deletableBy,
	deletableLeaveYear,
	HELD,
	payClassDeletableBy,
} from "./keeping";

/** What the daily job deleted for age, by table. */
export interface Deleted {
	leaveRequests: number;
	absences: number;
	leaveAdjustments: number;
	workRequests: number;
}

/**
 * Deletes, in every organisation, the leave and work records whose class has
 * run out at `now` (TS-150, `keeping.ts`), and none of a person whose records
 * are held; run by the daily job. Requests for leave are kept by their last
 * day: sick and parental leave three years after the end of its tax year,
 * every other kind seven. A request for overtime, weekend or holiday work is
 * kept seven. A leave adjustment is kept seven after the end of the tax year
 * its leave year ends in. Contracts are `deleteExpiredContracts`'s.
 */
export async function deleteExpiredRecords(database: D1Database, now: Date): Promise<Deleted> {
	const today = dayOf(now.getTime(), "UTC");
	const absence = `exists (select 1 from leave_kinds k where k.organisation_id = r.organisation_id and k.id = r.kind_id and k.key in (select value from json_each(?2)))`;
	const results = await database.batch([
		database
			.prepare(
				`delete from leave_requests as r where r.ends_on <= ?1 and not ${absence} and not ${HELD("r")}`,
			)
			.bind(payClassDeletableBy(today), JSON.stringify(ABSENCE_KINDS)),
		database
			.prepare(
				`delete from leave_requests as r where r.ends_on <= ?1 and ${absence} and not ${HELD("r")}`,
			)
			.bind(deletableBy(today, ABSENCE_KEEP_YEARS), JSON.stringify(ABSENCE_KINDS)),
		database
			.prepare(`delete from leave_adjustments as a where a.leave_year <= ?1 and not ${HELD("a")}`)
			.bind(deletableLeaveYear(today)),
		database
			.prepare(`delete from work_requests as w where w.ends_on <= ?1 and not ${HELD("w")}`)
			.bind(payClassDeletableBy(today)),
	]);
	const [leaveRequests = 0, absences = 0, leaveAdjustments = 0, workRequests = 0] = results.map(
		(r) => r.meta.changes,
	);
	return { leaveRequests, absences, leaveAdjustments, workRequests };
}

/** A hold as the Records page lists it. */
export interface HoldLine {
	id: string;
	userId: string;
	person: string;
	reason: string;
	placedBy: string;
	placedAt: Date;
	liftedBy: string | null;
	liftedAt: Date | null;
}

/** The organisation's holds, open ones first, then newest first. */
export async function holdsOf(scope: OrganisationScope): Promise<HoldLine[]> {
	const holds = await scope.recordHolds.select(undefined, {
		orderBy: (h) => [desc(h.placedAt)],
	});
	const names = await namesOf(
		holds.flatMap((h) => [h.userId, h.placedBy, h.liftedBy].filter((id) => id !== null)),
	);
	return holds
		.map((h) => ({
			id: h.id,
			userId: h.userId,
			person: names.get(h.userId) ?? "A former member",
			reason: h.reason,
			placedBy: (h.placedBy && names.get(h.placedBy)) ?? "A former member",
			placedAt: h.placedAt,
			liftedBy: h.liftedAt ? ((h.liftedBy && names.get(h.liftedBy)) ?? "A former member") : null,
			liftedAt: h.liftedAt,
		}))
		.sort((a, b) => Number(a.liftedAt !== null) - Number(b.liftedAt !== null));
}

/**
 * The tables whose rows of a person the organisation keeps after they leave,
 * each with an index led by `(organisation_id, user_id)`.
 */
const KEPT_OF_A_PERSON = [
	"time_entries",
	"expenses",
	"contracts",
	"leave_requests",
	"work_requests",
] as const;

/**
 * The people whose records may be held: every member, and everybody who left
 * with records the organisation keeps (time, expenses, contracts, leave or
 * requests for work), by name.
 */
export async function holdablePeople(
	scope: OrganisationScope,
): Promise<{ id: string; name: string; isMember: boolean }[]> {
	// Each table's people by a loose index scan: from its lowest user_id, each
	// step seeks the next one up on the table's `(organisation_id, user_id, …)`
	// index, so a table costs about as many rows read as it has people, however
	// many entries they have. The scope's accessors would read every row.
	const found = await env.DB.batch<{ user_id: string }>(
		KEPT_OF_A_PERSON.map((table) =>
			env.DB.prepare(
				`with recursive people(user_id) as (
					select (select user_id from ${table} where organisation_id = ?1 order by user_id limit 1)
					union all
					select (select user_id from ${table} where organisation_id = ?1 and user_id > people.user_id order by user_id limit 1)
					from people where people.user_id is not null
				)
				select user_id from people where user_id is not null`,
			).bind(scope.organisationId),
		),
	);
	const members = new Set((await scope.memberships.select()).map((m) => m.userId));
	const ids = [
		...new Set([...members, ...found.flatMap((r) => r.results.map((row) => row.user_id))]),
	];
	const names = await namesOf(ids);
	return ids
		.map((id) => ({ id, name: names.get(id) ?? "A former member", isMember: members.has(id) }))
		.sort((a, b) => a.name.localeCompare(b.name, "en") || (a.id < b.id ? -1 : 1));
}

/** Whether `userId` is a member of the organisation or left records it keeps: one index seek a table. */
async function keepsRecordsOf(scope: OrganisationScope, userId: string): Promise<boolean> {
	const found = await env.DB.prepare(
		`select ${["memberships", ...KEPT_OF_A_PERSON]
			.map((table) => `exists (select 1 from ${table} where organisation_id = ?1 and user_id = ?2)`)
			.join(" or ")} as kept`,
	)
		.bind(scope.organisationId, userId)
		.first<{ kept: number }>();
	return found?.kept === 1;
}

/** What placing a hold came to. */
export type Placed = { ok: true } | { ok: false; reason: "unknown" | "held" };

/**
 * Holds `userId`'s records from `now`, saying why, recorded in the activity
 * log as the organisation's own record, so a manager of the person never reads
 * the reason. Refused for somebody the organisation keeps no records of, and
 * for a person whose records are already held.
 */
export async function placeHold(
	scope: OrganisationScope,
	actorId: string,
	userId: string,
	reason: string,
	now: Date,
): Promise<Placed> {
	if (!(await keepsRecordsOf(scope, userId))) return { ok: false, reason: "unknown" };
	const [open] = await scope.recordHolds.select(
		(h) => and(eq(h.userId, userId), isNull(h.liftedAt)),
		{ limit: 1 },
	);
	if (open) return { ok: false, reason: "held" };
	const id = uuidv7();
	try {
		await scope.batch([
			scope.recordHolds.statements.insert({ id, userId, reason, placedBy: actorId, placedAt: now }),
			recordStatement(
				scope,
				actorId,
				"record_hold.placed",
				{ type: "record_hold", id, ownerId: null },
				changes(null, { userId, reason }, ["userId", "reason"]),
			),
		]);
	} catch (error) {
		// Another hold on them was placed since the check: `record_holds_one_open_per_person` refused this one, and the batch wrote nothing.
		if (isOpenHoldClash(error)) return { ok: false, reason: "held" };
		throw error;
	}
	return { ok: true };
}

/** Whether `error`, or one of its causes, is the index allowing one open hold a person refusing another. */
function isOpenHoldClash(error: unknown): boolean {
	const clash = /UNIQUE constraint failed: record_holds\.organisation_id, record_holds\.user_id/;
	for (let at: unknown = error; at instanceof Error; at = at.cause) {
		if (clash.test(at.message)) return true;
	}
	return false;
}

/** Lifts the open hold `holdId` at `now`; false when there is none to lift. */
export async function liftHold(
	scope: OrganisationScope,
	actorId: string,
	holdId: string,
	now: Date,
): Promise<boolean> {
	const [hold] = await scope.recordHolds.select((h) => and(eq(h.id, holdId), isNull(h.liftedAt)), {
		limit: 1,
	});
	if (!hold) return false;
	const [, lifted] = await scope.batch([
		recordStatementWhen(
			scope,
			scope.recordHolds.exists((h) => and(eq(h.id, holdId), isNull(h.liftedAt))),
			actorId,
			"record_hold.lifted",
			{ type: "record_hold", id: holdId, ownerId: null },
			{ before: { userId: hold.userId } },
		),
		scope.recordHolds.statements.update({ liftedBy: actorId, liftedAt: now }, (h) =>
			and(eq(h.id, holdId), isNull(h.liftedAt)),
		),
	]);
	return lifted.length === 1;
}

/** Each person's name, or their address when they have none. */
async function namesOf(ids: readonly string[]): Promise<Map<string, string>> {
	const wanted = [...new Set(ids)];
	if (wanted.length === 0) return new Map();
	const rows = await drizzle(env.DB)
		.select({ id: users.id, name: users.name, email: users.email })
		.from(users)
		.where(among(users.id, wanted));
	return new Map(rows.map((row) => [row.id, nameOrEmail(row)]));
}
