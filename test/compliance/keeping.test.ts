import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { deleteExpiredActivity } from "~/activity/activity.server";
import {
	ABSENCE_KEEP_YEARS,
	deletableBy,
	deletableLeaveYear,
	PAY_CLASS_KEEP_YEARS,
	payClassDeletableBy,
} from "~/compliance/keeping";
import { deleteExpiredRecords, holdablePeople, placeHold } from "~/compliance/keeping.server";
import { organisationScope, uuidv7 } from "~/db";
import type { KindKey } from "~/leave/kinds";
import type { Day } from "~/time/calendar";
import { freshDatabase } from "../db/database";
import { value } from "../organisations/harness";
import { kindOf, seedLeave } from "../pages/leave-seed";

// The retention classes (TS-150, decision 86, research/workforce/compliance.md
// section 3.10): the days each class's records may relate to and be deleted
// on, and the daily job's deletion of leave and work records by them, which
// leaves a held person's records alone.

describe("the days a class has run out by", () => {
	it("is the pay class's seven years after the tax year, never early for the minimum wage", () => {
		expect(PAY_CLASS_KEEP_YEARS).toBe(7);
		// A contract that ended on 20 November 2026, in the tax year to 5 April 2027: kept to 5 April 2034.
		expect(payClassDeletableBy("2034-04-05") < "2026-11-20").toBe(true);
		expect(payClassDeletableBy("2034-04-06") >= "2026-11-20").toBe(true);
		// One that ended on 5 April 2026, the tax year's last day: kept to 5 April 2033.
		expect(payClassDeletableBy("2033-04-05")).toBe("2025-04-05");
		expect(payClassDeletableBy("2033-04-06")).toBe("2026-04-05");
		// The minimum wage keeps a record six years from the end of the pay period
		// after the one recorded; with a period of a month or less, the record of
		// any day is deletable no sooner than that.
		for (const last of ["2026-04-05", "2026-04-06", "2026-11-20", "2027-01-31", "2027-03-31"]) {
			const [year = 0, month = 0] = last.split("-").map(Number);
			// The end of the month after the next is no sooner than the next pay period's end.
			const nextEnds = new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
			const sixYearsOn = `${Number(nextEnds.slice(0, 4)) + 6}${nextEnds.slice(4)}`;
			expect(payClassDeletableBy(sixYearsOn) < last, last).toBe(true);
		}
	});

	it("is three years after the tax year for sick and parental leave", () => {
		expect(ABSENCE_KEEP_YEARS).toBe(3);
		expect(deletableBy("2030-04-05", ABSENCE_KEEP_YEARS)).toBe("2026-04-05");
		expect(deletableBy("2030-04-06", ABSENCE_KEEP_YEARS)).toBe("2027-04-05");
	});

	it("deletes a leave year's adjustments once the tax year its last day falls in is seven years over", () => {
		// The leave year 2025 ends by 31 December 2026, in the tax year to 5 April 2027.
		expect(deletableLeaveYear("2034-04-05")).toBe(2024);
		expect(deletableLeaveYear("2034-04-06")).toBe(2025);
	});
});

describe("the daily deletion of leave and work records", () => {
	const ACME = "acme";

	beforeEach(async () => {
		await freshDatabase();
		await env.DB.batch([
			env.DB.prepare(
				"insert into organisations (id, name, slug, created_at, updated_at) values (?, 'Acme', 'acme', 0, 0)",
			).bind(ACME),
			...["grace", "mona", "ada"].flatMap((person) => [
				env.DB.prepare(
					"insert into users (id, name, email, email_verified, created_at, updated_at) values (?, ?, ?, 1, 0, 0)",
				).bind(person, person, `${person}@example.com`),
				env.DB.prepare(
					"insert into memberships (id, organisation_id, user_id, role, created_at, updated_at) values (?, ?, ?, 'member', 0, 0)",
				).bind(`m-${person}`, ACME, person),
			]),
		]);
	}, 30_000);

	const leaveOf = (person: string, key: KindKey, last: string) =>
		seedLeave(ACME, person, key, last, last);

	const workOf = (person: string, last: string) =>
		env.DB.prepare(
			"insert into work_requests (id, organisation_id, user_id, kind, starts_on, ends_on, minutes_per_day, status, created_at, updated_at) values (?, ?, ?, 'overtime', ?, ?, 60, 'approved', 0, 0)",
		)
			.bind(uuidv7(), ACME, person, last, last)
			.run();

	const left = (table: string, person: string) =>
		value<number>(`select count(*) from ${table} where user_id = ?`, person);

	it("keeps annual leave seven years after its tax year, sick and parental leave three, and requests for work seven", async () => {
		// The tax year to 5 April 2026.
		await leaveOf("grace", "annual", "2026-04-05");
		await leaveOf("grace", "sick", "2026-04-05");
		await leaveOf("grace", "parental", "2026-04-05");
		await workOf("grace", "2026-04-05");
		// The tax year to 5 April 2027.
		await leaveOf("mona", "annual", "2026-04-06");
		await leaveOf("mona", "sick", "2026-04-06");

		// 6 April 2029: sick and parental leave of the tax year to 5 April 2026 go.
		expect(await deleteExpiredRecords(env.DB, new Date("2029-04-05T03:17:00Z"))).toEqual({
			leaveRequests: 0,
			absences: 0,
			leaveAdjustments: 0,
			workRequests: 0,
		});
		expect(await deleteExpiredRecords(env.DB, new Date("2029-04-06T03:17:00Z"))).toEqual({
			leaveRequests: 0,
			absences: 2,
			leaveAdjustments: 0,
			workRequests: 0,
		});
		expect(await left("leave_requests", "grace")).toBe(1);
		expect(await left("leave_requests", "mona")).toBe(2);
		// A year on, Mona's sick leave goes.
		await deleteExpiredRecords(env.DB, new Date("2030-04-06T03:17:00Z"));
		expect(await left("leave_requests", "mona")).toBe(1);
		// 6 April 2033: Grace's annual leave and her request for work go; Mona's annual leave a year later.
		expect(await deleteExpiredRecords(env.DB, new Date("2033-04-05T03:17:00Z"))).toEqual({
			leaveRequests: 0,
			absences: 0,
			leaveAdjustments: 0,
			workRequests: 0,
		});
		expect(await deleteExpiredRecords(env.DB, new Date("2033-04-06T03:17:00Z"))).toEqual({
			leaveRequests: 1,
			absences: 0,
			leaveAdjustments: 0,
			workRequests: 1,
		});
		expect(await left("leave_requests", "grace")).toBe(0);
		expect(await left("work_requests", "grace")).toBe(0);
		expect(await left("leave_requests", "mona")).toBe(1);
		await deleteExpiredRecords(env.DB, new Date("2034-04-06T03:17:00Z"));
		expect(await left("leave_requests", "mona")).toBe(0);
	});

	it("deletes nothing of a person whose records are held, until the hold is lifted", async () => {
		await leaveOf("grace", "annual", "2026-04-05");
		await leaveOf("grace", "sick", "2026-04-05");
		await workOf("grace", "2026-04-05");
		await env.DB.prepare(
			"insert into leave_adjustments (id, organisation_id, user_id, kind_id, leave_year, minutes, reason, created_by, created_at, updated_at) values (?, ?, 'grace', ?, 2024, 450, 'Opening balance', 'ada', 0, 0)",
		)
			.bind(uuidv7(), ACME, await kindOf(ACME, "annual"))
			.run();
		// Mona's are not held: hers go as usual.
		await leaveOf("mona", "annual", "2026-04-05");
		const scope = organisationScope(env.DB, ACME);
		const placedAt = new Date("2026-11-30T12:00:00Z");
		const [hold] = await scope.recordHolds.insert({
			userId: "grace",
			reason: "Tribunal claim",
			placedBy: "ada",
			placedAt,
		});

		await deleteExpiredRecords(env.DB, new Date("2040-04-06T03:17:00Z"));
		expect(await left("leave_requests", "grace")).toBe(2);
		expect(await left("work_requests", "grace")).toBe(1);
		expect(await left("leave_adjustments", "grace")).toBe(1);
		expect(await left("leave_requests", "mona")).toBe(0);

		if (!hold) throw new Error("no hold");
		await scope.recordHolds.update({ liftedBy: "ada", liftedAt: placedAt }, (h) =>
			eq(h.id, hold.id),
		);
		await deleteExpiredRecords(env.DB, new Date("2040-04-06T03:17:00Z"));
		expect(await left("leave_requests", "grace")).toBe(0);
		expect(await left("work_requests", "grace")).toBe(0);
		expect(await left("leave_adjustments", "grace")).toBe(0);
	});

	it("allows one open hold a person, and a reason of 1 to 500 characters", async () => {
		const hold = (userId: string, reason: string, liftedAt: number | null = null) =>
			env.DB.prepare(
				"insert into record_holds (id, organisation_id, user_id, reason, placed_by, placed_at, lifted_by, lifted_at, created_at, updated_at) values (?, ?, ?, ?, 'ada', 1, null, ?, 0, 0)",
			)
				.bind(uuidv7(), ACME, userId, reason, liftedAt)
				.run();
		await hold("grace", "Claim", 2);
		await hold("grace", "Claim");
		await expect(hold("grace", "Another claim")).rejects.toThrow(/UNIQUE/);
		await expect(hold("mona", "  ")).rejects.toThrow(/record_holds_reason_length/);
		await expect(hold("mona", "x".repeat(501))).rejects.toThrow(/record_holds_reason_length/);
		await expect(hold("mona", "Claim", 0)).rejects.toThrow(/record_holds_lifted_after_placed/);
	});

	it("keeps the log's records of sick and parental leave three years after the tax year, of other leave seven, and of a held person's for good", async () => {
		const scope = organisationScope(env.DB, ACME);
		/** The log of one request for leave, asked for on day `asked` and approved on `approved`, at 09:00. */
		const logOf = async (person: string, key: KindKey, last: Day, asked: Day, approved: Day) => {
			const id = uuidv7();
			const kindId = await kindOf(ACME, key);
			await scope.activityRecords.insert({
				actorId: person,
				action: "leave.requested",
				subjectType: "leave",
				subjectId: id,
				ownerId: person,
				summary: { after: { kindId, startsOn: last, endsOn: last, status: "pending" } },
				createdAt: new Date(`${asked}T09:00:00Z`),
			});
			await scope.activityRecords.insert({
				actorId: "ada",
				action: "leave.approved",
				subjectType: "leave",
				subjectId: id,
				ownerId: person,
				summary: { before: { status: "pending" }, after: { status: "approved" } },
				createdAt: new Date(`${approved}T09:00:00Z`),
			});
			return id;
		};
		const logged = (id: string) =>
			value<number>("select count(*) from activity_records where subject_id = ?", id);
		const sweep = (at: string) => deleteExpiredActivity(env.DB, new Date(at));

		// Requests whose last day is 5 April 2026, in the tax year to 5 April 2026.
		const sick = await logOf("grace", "sick", "2026-04-05", "2026-03-30", "2026-04-01");
		const parental = await logOf("grace", "parental", "2026-04-05", "2025-10-01", "2025-10-02");
		const annual = await logOf("grace", "annual", "2026-04-05", "2026-03-30", "2026-04-01");
		// Sick leave asked for and approved after the tax year of its last day: the
		// approval is of the next tax year, and the request's records go together.
		const late = await logOf("grace", "sick", "2026-04-03", "2026-04-07", "2026-04-08");
		// Mona's records are held.
		const held = await logOf("mona", "sick", "2026-04-05", "2026-03-30", "2026-04-01");
		await scope.recordHolds.insert({
			userId: "mona",
			reason: "Tribunal claim",
			placedBy: "ada",
			placedAt: new Date("2026-11-30T12:00:00Z"),
		});

		// 5 April 2029 keeps everything; 6 April 2029 ends sick and parental leave's three years.
		expect(await sweep("2029-04-05T03:17:00Z")).toBe(0);
		expect(await sweep("2029-04-06T03:17:00Z")).toBe(4);
		expect(await logged(sick)).toBe(0);
		expect(await logged(parental)).toBe(0);
		expect(await logged(annual)).toBe(2);
		expect(await logged(late)).toBe(2);
		// A year on, the late request's records go, both on the same day.
		expect(await sweep("2030-04-05T03:17:00Z")).toBe(0);
		expect(await sweep("2030-04-06T03:17:00Z")).toBe(2);
		expect(await logged(late)).toBe(0);
		// Annual leave is the pay class's: kept to 5 April 2033.
		expect(await sweep("2033-04-05T03:17:00Z")).toBe(0);
		expect(await sweep("2033-04-06T03:17:00Z")).toBe(2);
		expect(await logged(annual)).toBe(0);
		expect(await logged(held)).toBe(2);
	});

	describe("the people whose records may be held, in an organisation with many entries", () => {
		const PEOPLE = ["ada", "bo", "grace", "mona"];
		const ENTRIES = 6000;

		beforeEach(async () => {
			// Bo has left: his membership is gone, his time entries stay.
			await env.DB.batch([
				env.DB.prepare(
					"insert into users (id, name, email, email_verified, created_at, updated_at) values ('bo', 'bo', 'bo@example.com', 1, 0, 0), ('stranger', 'stranger', 'stranger@example.com', 1, 0, 0)",
				),
				env.DB.prepare(
					"insert into projects (id, organisation_id, name, name_key, created_at, updated_at) values ('site', ?, 'Site', 'site', 0, 0)",
				).bind(ACME),
				env.DB.prepare(
					`with recursive n(i) as (select 0 union all select i + 1 from n where i < ?2 - 1)
					insert into time_entries (id, organisation_id, user_id, project_id, started_at, ended_at, spent_on, created_at, updated_at)
					select 'entry-' || i, ?1, json_extract(?3, '$[' || (i % 4) || ']'), 'site', i * 60000, i * 60000 + 30000, '2026-01-05', 0, 0 from n`,
				).bind(ACME, ENTRIES, JSON.stringify(PEOPLE)),
			]);
			expect(await value<number>("select count(*) from time_entries")).toBe(ENTRIES);
		});

		it("are found by reading about as many rows as there are people, not entries", async () => {
			const scope = organisationScope(env.DB, ACME);
			const { result, read } = await rowsRead(() => holdablePeople(scope));
			expect(result.map((p) => [p.id, p.isMember])).toEqual([
				["ada", true],
				["bo", false],
				["grace", true],
				["mona", true],
			]);
			expect(read).toBeLessThan(100);
		});

		it("are checked one person at a time when a hold is placed", async () => {
			const scope = organisationScope(env.DB, ACME);
			const placed = await rowsRead(() =>
				placeHold(scope, "ada", "bo", "Tribunal claim", new Date("2026-11-30T12:00:00Z")),
			);
			expect(placed.result).toEqual({ ok: true });
			expect(placed.read).toBeLessThan(50);
			const refused = await rowsRead(() =>
				placeHold(scope, "ada", "stranger", "A claim", new Date("2026-11-30T12:00:00Z")),
			);
			expect(refused.result).toEqual({ ok: false, reason: "unknown" });
			expect(refused.read).toBeLessThan(50);
		});
	});

	it("refuses the second of two holds placed at once, as already held", async () => {
		const scope = organisationScope(env.DB, ACME);
		const at = new Date("2026-11-30T12:00:00Z");
		const placed = await Promise.all([
			placeHold(scope, "ada", "grace", "Tribunal claim", at),
			placeHold(scope, "ada", "grace", "Tribunal claim", at),
		]);
		expect(placed).toContainEqual({ ok: true });
		expect(placed).toContainEqual({ ok: false, reason: "held" });
		expect(await value<number>("select count(*) from record_holds")).toBe(1);
		expect(
			await value<number>(
				"select count(*) from activity_records where action = 'record_hold.placed'",
			),
		).toBe(1);
	});
});

/**
 * What `run` returns, and the rows the database read for it, as D1 reports
 * them for each statement run on its own or in a batch. Drizzle's selects
 * through `raw()` report no count; here they read only holds, memberships
 * and accounts, never entries.
 */
async function rowsRead<T>(run: () => Promise<T>): Promise<{ result: T; read: number }> {
	let read = 0;
	const tally = <R extends D1Result>(result: R) => {
		read += result.meta.rows_read ?? 0;
		return result;
	};
	const counting = (statement: D1PreparedStatement): D1PreparedStatement => {
		const { bind, all, run: runIt } = statement;
		return Object.assign(statement, {
			bind: (...values: unknown[]) => counting(bind.apply(statement, values)),
			all: async () => tally(await all.call(statement)),
			run: async () => tally(await runIt.call(statement)),
			first: async (column?: string) => {
				const row = (tally(await all.call(statement)).results[0] ?? null) as Record<
					string,
					unknown
				> | null;
				return column === undefined ? row : (row?.[column] ?? null);
			},
		});
	};
	const prepare = env.DB.prepare.bind(env.DB);
	const batch = env.DB.batch.bind(env.DB);
	const prepared = vi
		.spyOn(env.DB, "prepare")
		.mockImplementation((query) => counting(prepare(query)));
	const batched = vi
		.spyOn(env.DB, "batch")
		.mockImplementation(async (statements) => (await batch(statements)).map(tally));
	try {
		return { result: await run(), read };
	} finally {
		prepared.mockRestore();
		batched.mockRestore();
	}
}
