import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import {
	CLOCK_OPEN_AFTER_MS,
	CLOSE_AFTER_MS,
	CLOSED_BY_SYSTEM,
	flagsOf,
} from "~/attendance/attendance";
import { clockIn, clockOut, startBreak } from "~/attendance/clock.server";
import { runClockPass } from "~/attendance/pass.server";
import { changeClocking } from "~/attendance/settings.server";

import { value } from "../organisations/harness";
import { breaksIn, entriesOf, HOUR, MINUTE, recordsIn, seedClocking, T0, ZONE } from "./harness";

// A clock nobody clocked out of (TS-143a, attendance.md section 3.7), on a
// fixed clock: its person gets one `clock-open` reminder 12 hours after the
// clock-in, and the system closes it at 16 hours with `out_via = 'system'`,
// `closed_by_system = 1` and the flag "Closed by the system: no clock-out".

const web = { via: "web" as const };

const notifications = async (userId: string) =>
	(
		await env.DB.prepare(
			"select kind, title, path, key from notifications where user_id = ? order by created_at, id",
		)
			.bind(userId)
			.all<{ kind: string; title: string; path: string; key: string | null }>()
	).results;

describe("the clock-open reminder", () => {
	it("goes once, 12 hours after the clock-in, and not a minute before", async () => {
		const { scope, bea, projectId } = await seedClocking();
		await clockIn(scope, {
			userId: bea,
			now: T0,
			...web,
			zone: ZONE,
			sitesOn: false,
			work: projectId,
		});
		expect(CLOCK_OPEN_AFTER_MS).toBe(12 * HOUR);

		expect(await runClockPass(T0 + 12 * HOUR - MINUTE)).toEqual({ reminded: 0, closed: 0 });
		expect(await notifications(bea)).toEqual([]);

		expect(await runClockPass(T0 + 12 * HOUR)).toEqual({ reminded: 1, closed: 0 });
		const [record] = await recordsIn(bea);
		expect(await notifications(bea)).toEqual([
			{
				kind: "clock-open",
				title: "You are still clocked in from Wednesday 11 November.",
				path: "/clock",
				key: `clock-open:${record?.id}`,
			},
		]);
		// The pass runs every minute: the person is told once.
		expect(await runClockPass(T0 + 12 * HOUR + MINUTE)).toEqual({ reminded: 0, closed: 0 });
		expect(await runClockPass(T0 + 15 * HOUR)).toEqual({ reminded: 0, closed: 0 });
		expect(await notifications(bea)).toHaveLength(1);
		expect(record?.out_at).toBeNull();
	});

	it("is not sent for a clock that was clocked out of", async () => {
		const { scope, bea, projectId } = await seedClocking();
		await clockIn(scope, {
			userId: bea,
			now: T0,
			...web,
			zone: ZONE,
			sitesOn: false,
			work: projectId,
		});
		await clockOut(scope, { userId: bea, now: T0 + 8 * HOUR, ...web });
		expect(await runClockPass(T0 + 13 * HOUR)).toEqual({ reminded: 0, closed: 0 });
		expect(await notifications(bea)).toEqual([]);
	});
});

describe("the system's close", () => {
	it("closes the record at 16 hours exactly, however late the pass runs, and says so", async () => {
		const { scope, bea, projectId } = await seedClocking();
		await clockIn(scope, {
			userId: bea,
			now: T0,
			...web,
			zone: ZONE,
			sitesOn: false,
			work: projectId,
		});
		expect(CLOSE_AFTER_MS).toBe(16 * HOUR);

		expect(await runClockPass(T0 + 16 * HOUR - MINUTE)).toMatchObject({ closed: 0 });
		expect((await recordsIn(bea))[0]?.out_at).toBeNull();

		// The run that finds it is seven minutes late; the record ends where 16 hours fall.
		const late = T0 + 16 * HOUR + 7 * MINUTE;
		expect(await runClockPass(late)).toMatchObject({ closed: 1 });
		const [record] = await recordsIn(bea);
		expect(record).toMatchObject({
			in_at: T0,
			out_at: T0 + 16 * HOUR,
			out_captured_at: late,
			out_via: "system",
			closed_by_system: 1,
		});
		expect(
			flagsOf(
				{ inAt: T0, outAt: T0 + 16 * HOUR, closedBySystem: true },
				[{ startedAt: 1, endedAt: 2 }],
				late,
			),
		).toEqual([CLOSED_BY_SYSTEM]);
		expect(CLOSED_BY_SYSTEM).toBe("Closed by the system: no clock-out");

		// Its last entry ends at the same instant and stays a timer's; the entries still tile the record.
		const entries = await entriesOf(bea);
		expect(entries.at(-1)?.ended_at).toBe(T0 + 16 * HOUR);
		expect(new Set(entries.map((e) => e.times_from))).toEqual(new Set(["timer"]));
		expect(entries.reduce((sum, e) => sum + ((e.ended_at ?? 0) - e.started_at), 0)).toBe(16 * HOUR);

		expect((await notifications(bea)).at(-1)).toMatchObject({
			kind: "system",
			title: "Your clock from Wednesday 11 November was closed by the system.",
		});
		expect(
			await value(
				"select count(*) from activity_records where action = 'attendance.closed' and actor_id is null",
			),
		).toBe(1);
		// A second run finds nothing to close.
		expect(await runClockPass(late + MINUTE)).toEqual({ reminded: 0, closed: 0 });
	});

	it("ends the break being taken with the record", async () => {
		const { scope, bea, projectId } = await seedClocking();
		await clockIn(scope, {
			userId: bea,
			now: T0,
			...web,
			zone: ZONE,
			sitesOn: false,
			work: projectId,
		});
		await startBreak(scope, { userId: bea, now: T0 + 4 * HOUR, ...web });
		await runClockPass(T0 + 17 * HOUR);
		const [record] = await recordsIn(bea);
		expect(record?.out_at).toBe(T0 + 16 * HOUR);
		expect(await breaksIn(record?.id ?? "")).toEqual([
			{ started_at: T0 + 4 * HOUR, ended_at: T0 + 16 * HOUR, via: "web" },
		]);
		expect((await entriesOf(bea)).at(-1)?.ended_at).toBe(T0 + 4 * HOUR);
	});

	it("a clock-out the pass has not reached yet closes where the system would have closed it", async () => {
		const { scope, bea, projectId } = await seedClocking();
		await clockIn(scope, {
			userId: bea,
			now: T0,
			...web,
			zone: ZONE,
			sitesOn: false,
			work: projectId,
		});
		expect(await clockOut(scope, { userId: bea, now: T0 + 20 * HOUR, ...web })).toEqual({
			ok: true,
		});
		expect((await recordsIn(bea))[0]).toMatchObject({
			out_at: T0 + 16 * HOUR,
			out_captured_at: T0 + 20 * HOUR,
			out_via: "web",
			closed_by_system: 0,
		});
	});

	it("turning clocking off closes the clocks still open, since nobody can reach Clock any more", async () => {
		const { scope, bea, cal, projectId } = await seedClocking();
		await clockIn(scope, {
			userId: bea,
			now: T0,
			...web,
			zone: ZONE,
			sitesOn: false,
			work: projectId,
		});
		await changeClocking(env.DB, scope, { clocking: "off" }, cal);
		const [record] = await recordsIn(bea);
		expect(record).toMatchObject({ out_via: "system", closed_by_system: 1 });
		expect(record?.out_at).not.toBeNull();
		expect(await value("select count(*) from time_entries where ended_at is null")).toBe(0);
		// Nothing was deleted.
		expect(await value("select count(*) from attendance_records")).toBe(1);
	});
});
