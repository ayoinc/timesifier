import { describe, expect, it } from "vitest";

import { attendedMs, breaksMs, flagsOf, NO_BREAK_CLOCKED, workedMs } from "~/attendance/attendance";
import {
	clockIn,
	clockOut,
	endBreak,
	NOT_ON_BREAK,
	ON_BREAK,
	startBreak,
	switchWork,
} from "~/attendance/clock.server";
import { lineKey } from "~/projects/work-packages";

import {
	addProject,
	breaksIn,
	entriesOf,
	HOUR,
	MINUTE,
	recordsIn,
	seedClocking,
	T0,
	ZONE,
} from "./harness";

// Breaks (TS-143a, attendance.md section 3.8): a break is two instants of the
// server's clock, taken off attended time; a record of more than 6 hours with
// none says "No break clocked"; and a break nobody clocked is never deducted.

const web = { via: "web" as const };
const record = (hours: number) => ({ inAt: T0, outAt: T0 + hours * HOUR, closedBySystem: false });

describe("worked time", () => {
	it("is attended time less the breaks clocked, to the millisecond", () => {
		const breaks = [
			{ startedAt: T0 + 2 * HOUR, endedAt: T0 + 2 * HOUR + 15 * MINUTE + 7_001 },
			{ startedAt: T0 + 5 * HOUR, endedAt: T0 + 5 * HOUR + 30 * MINUTE },
		];
		expect(attendedMs(record(8), T0)).toBe(8 * HOUR);
		expect(breaksMs(record(8), breaks, T0)).toBe(45 * MINUTE + 7_001);
		expect(workedMs(record(8), breaks, T0)).toBe(8 * HOUR - 45 * MINUTE - 7_001);
	});

	it("an unclocked break is never deducted: a long day with none is all worked", () => {
		for (const hours of [4, 6, 6.5, 9, 12, 16]) {
			expect(workedMs(record(hours), [], T0), `${hours} hours`).toBe(hours * HOUR);
		}
	});

	it("counts a record still open, and a break still being taken, to now", () => {
		const open = { inAt: T0, outAt: null, closedBySystem: false };
		const now = T0 + 3 * HOUR;
		expect(attendedMs(open, now)).toBe(3 * HOUR);
		expect(workedMs(open, [{ startedAt: T0 + 2 * HOUR, endedAt: null }], now)).toBe(2 * HOUR);
	});
});

describe("No break clocked", () => {
	it("is said of a record of more than 6 hours with no break, and of no other", () => {
		expect(NO_BREAK_CLOCKED).toBe("No break clocked");
		expect(flagsOf(record(6), [], T0)).toEqual([]);
		expect(flagsOf({ ...record(6), outAt: T0 + 6 * HOUR + 1 }, [], T0)).toEqual([NO_BREAK_CLOCKED]);
		expect(flagsOf(record(9), [], T0)).toEqual([NO_BREAK_CLOCKED]);
		expect(flagsOf(record(9), [{ startedAt: T0 + HOUR, endedAt: T0 + HOUR + MINUTE }], T0)).toEqual(
			[],
		);
		// Still open after 6 hours with none: it says so already.
		expect(flagsOf({ inAt: T0, outAt: null, closedBySystem: false }, [], T0 + 7 * HOUR)).toEqual([
			NO_BREAK_CLOCKED,
		]);
	});
});

describe("clocking a break", () => {
	it("stores two instants; the entry ends as it starts and another begins on the same work as it ends", async () => {
		const { scope, bea, projectId } = await seedClocking();
		const step = (now: number) => ({ userId: bea, now, ...web });
		await clockIn(scope, { ...step(T0), zone: ZONE, sitesOn: false, work: projectId });
		const from = T0 + 4 * HOUR + 12_345;
		const to = from + 31 * MINUTE + 501;
		expect(await startBreak(scope, step(from))).toEqual({ ok: true });
		expect(await endBreak(scope, step(to))).toEqual({ ok: true });
		await clockOut(scope, step(T0 + 9 * HOUR));

		const [stored] = await recordsIn(bea);
		expect(await breaksIn(stored?.id ?? "")).toEqual([
			{ started_at: from, ended_at: to, via: "web" },
		]);
		expect((await entriesOf(bea)).map((e) => [e.project_id, e.started_at, e.ended_at])).toEqual([
			[projectId, T0, from],
			[projectId, to, T0 + 9 * HOUR],
		]);
	});

	it("one break at a time: a second start, a second end and a switch during one are refused, and write nothing", async () => {
		const { scope, bea, projectId } = await seedClocking();
		const other = await addProject(scope, "Snagging");
		const step = (now: number) => ({ userId: bea, now, ...web });
		await clockIn(scope, { ...step(T0), zone: ZONE, sitesOn: false, work: projectId });
		expect(await endBreak(scope, step(T0 + HOUR))).toEqual({ ok: false, problem: NOT_ON_BREAK });

		// Two starts at once: one break.
		const both = await Promise.all([
			startBreak(scope, step(T0 + 2 * HOUR)),
			startBreak(scope, step(T0 + 2 * HOUR)),
		]);
		expect(both.some((answer) => answer.ok)).toBe(true);
		const [stored] = await recordsIn(bea);
		expect(await breaksIn(stored?.id ?? "")).toHaveLength(1);
		expect(await startBreak(scope, step(T0 + 2 * HOUR + MINUTE))).toEqual({
			ok: false,
			problem: ON_BREAK,
		});
		expect(
			await switchWork(scope, {
				...step(T0 + 2 * HOUR + MINUTE),
				sitesOn: false,
				work: lineKey(other, null),
			}),
		).toEqual({ ok: false, problem: ON_BREAK });
		expect((await entriesOf(bea)).filter((e) => e.ended_at === null)).toEqual([]);

		// Two ends at once: one entry starts.
		await Promise.all([endBreak(scope, step(T0 + 3 * HOUR)), endBreak(scope, step(T0 + 3 * HOUR))]);
		expect((await entriesOf(bea)).filter((e) => e.ended_at === null)).toHaveLength(1);
		expect(await breaksIn(stored?.id ?? "")).toEqual([
			{ started_at: T0 + 2 * HOUR, ended_at: T0 + 3 * HOUR, via: "web" },
		]);
	});
});
