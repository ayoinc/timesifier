import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import {
	ABSENCE_KEEP_YEARS,
	deletableBy,
	deletableLeaveYear,
	PAY_CLASS_KEEP_YEARS,
	payClassDeletableBy,
} from "~/compliance/keeping";
import { deleteExpiredRecords } from "~/compliance/keeping.server";
import { organisationScope, uuidv7 } from "~/db";
import type { KindKey } from "~/leave/kinds";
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
});
