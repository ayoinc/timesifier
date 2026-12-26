import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { clockIn, clockOut } from "~/attendance/clock.server";
import { SUBMITTED_FROM_THE_CLOCK, submitClockedWeeks } from "~/attendance/pass.server";
import { daysOver } from "~/leave/rules.server";
import { submitPeriod } from "~/periods/submission.server";

import { row, value } from "../organisations/harness";
import { HOUR, type Seeded, seedClocking, ZONE } from "./harness";

// The week that submits itself (TS-143a, attendance.md section 3.2): once
// the last day of a clocker's week has ended where they are, with nothing
// open, the hourly pass submits it, "Submitted from the clock"; and a day
// over its limit from attended time does not hold their week back.

const web = { via: "web" as const };
/** Monday 9 November 2026, 08:00 in London: the first day of the week of 9 to 15 November. */
const MONDAY = Date.parse("2026-11-09T08:00:00Z");
/** The week has ended in London at midnight on Monday 16 November. */
const WEEK_ENDED = Date.parse("2026-11-16T00:00:00Z");

async function worked(seeded: Seeded, userId: string, hours = 8) {
	const { scope, projectId } = seeded;
	await clockIn(scope, {
		userId,
		now: MONDAY,
		...web,
		zone: ZONE,
		sitesOn: false,
		work: projectId,
	});
	await clockOut(scope, { userId, now: MONDAY + hours * HOUR, ...web });
}

const periodOf = (userId: string) =>
	row<{ status: string; starts_on: string; ends_on: string }>(
		"select status, starts_on, ends_on from periods where user_id = ?",
		userId,
	);

describe("the week that submits itself", () => {
	it("is submitted once its last day has ended where the person is, and not an hour before", async () => {
		const seeded = await seedClocking();
		await worked(seeded, seeded.bea);

		expect(await submitClockedWeeks(WEEK_ENDED - HOUR)).toBe(0);
		expect(await periodOf(seeded.bea)).toBeNull();

		expect(await submitClockedWeeks(WEEK_ENDED)).toBe(1);
		expect(await periodOf(seeded.bea)).toMatchObject({
			starts_on: "2026-11-09",
			ends_on: "2026-11-15",
		});
		expect((await periodOf(seeded.bea))?.status).toMatch(/^(submitted|approved)$/);
		// The step is the system's, and says why.
		expect(
			await row(
				"select actor_id from period_events where action = 'submitted' and period_id = (select id from periods where user_id = ?)",
				seeded.bea,
			),
		).toEqual({ actor_id: null });
		const told = await value<string>(
			"select body from notifications where user_id = ? and kind = 'system'",
			seeded.bea,
		);
		expect(told).toContain(SUBMITTED_FROM_THE_CLOCK);
		// The next hour submits nothing again.
		expect(await submitClockedWeeks(WEEK_ENDED + HOUR)).toBe(0);
		expect(await value("select count(*) from periods")).toBe(1);
	});

	it("waits for a person whose zone is behind, and leaves a week with a clock still open", async () => {
		const seeded = await seedClocking();
		await env.DB.prepare("update users set time_zone = 'America/Los_Angeles' where id = ?")
			.bind(seeded.cal)
			.run();
		await worked(seeded, seeded.bea);
		await worked(seeded, seeded.cal);
		// Midnight in London: Cal's Sunday has eight hours left.
		expect(await submitClockedWeeks(WEEK_ENDED)).toBe(1);
		expect(await periodOf(seeded.cal)).toBeNull();
		// Cal clocks in again before their week ends; it is not submitted while that clock is open.
		await clockIn(seeded.scope, {
			userId: seeded.cal,
			now: WEEK_ENDED + 9 * HOUR,
			...web,
			zone: "America/Los_Angeles",
			sitesOn: false,
			work: seeded.projectId,
		});
		expect(await submitClockedWeeks(WEEK_ENDED + 9 * HOUR)).toBe(0);
		await clockOut(seeded.scope, { userId: seeded.cal, now: WEEK_ENDED + 10 * HOUR, ...web });
		expect(await submitClockedWeeks(WEEK_ENDED + 10 * HOUR)).toBe(1);
		expect(await periodOf(seeded.cal)).toMatchObject({ starts_on: "2026-11-09" });
	});

	it("submits nothing for a person who does not clock, a week with no clocked time, or a week returned", async () => {
		// Chosen teams, and Bea in none of them: her typed week is hers to submit.
		const seeded = await seedClocking({ clocking: "teams", clockingFrom: null });
		await worked(seeded, seeded.bea);
		expect(await submitClockedWeeks(WEEK_ENDED)).toBe(0);

		const everyone = await seedClocking();
		expect(await submitClockedWeeks(WEEK_ENDED)).toBe(0);
		await worked(everyone, everyone.bea);
		await everyone.scope.periods.insert({
			userId: everyone.bea,
			startsOn: "2026-11-09",
			endsOn: "2026-11-15",
			status: "returned",
			submittedAt: new Date(MONDAY),
		});
		expect(await submitClockedWeeks(WEEK_ENDED)).toBe(0);
		expect((await periodOf(everyone.bea))?.status).toBe("returned");
	});

	it("reads no organisation that does not clock", async () => {
		const seeded = await seedClocking({ clocking: "off", clockingFrom: null });
		// Records from when it did clock are still there.
		await env.DB.prepare(
			"insert into attendance_records (id, organisation_id, user_id, spent_on, in_at, out_at, in_captured_at, out_captured_at, in_via, out_via, created_at, updated_at) values ('r', ?, ?, '2026-11-09', 1000, 2000, 1000, 2000, 'web', 'web', 0, 0)",
		)
			.bind(seeded.organisationId, seeded.bea)
			.run();
		expect(await submitClockedWeeks(WEEK_ENDED)).toBe(0);
		expect(await value("select count(*) from periods")).toBe(0);
	});
});

describe("over-limit days", () => {
	it("do not hold back the week of a person who clocks, and still hold back one who does not", async () => {
		const seeded = await seedClocking();
		// Twelve hours attended on a day of seven and a half: over, where overtime is not allowed.
		await env.DB.prepare("update organisations set overtime_policy = 'none' where id = ?")
			.bind(seeded.organisationId)
			.run();
		await worked(seeded, seeded.bea, 12);
		const step = {
			userId: seeded.bea,
			startsOn: "2026-11-09",
			zone: ZONE,
			weekStartsOn: 1,
			now: WEEK_ENDED,
		};
		expect(
			await daysOver(seeded.scope, seeded.bea, "2026-11-09", "2026-11-15", WEEK_ENDED),
		).toEqual([]);
		expect((await submitPeriod(seeded.scope, step)).ok).toBe(true);

		// The same time for a person of an organisation that does not clock is over, and refused.
		await env.DB.batch([
			env.DB.prepare("delete from periods"),
			env.DB.prepare("update organisations set clocking = 'off' where id = ?").bind(
				seeded.organisationId,
			),
		]);
		const refused = await submitPeriod(seeded.scope, step);
		expect(refused).toMatchObject({ ok: false, reason: "over" });
	});
});
