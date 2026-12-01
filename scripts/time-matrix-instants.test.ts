import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { matrixInstants } from "./time-matrix-instants";

const repository = fileURLToPath(new URL("..", import.meta.url));

const instantsAt = (now: string) => matrixInstants(new Date(now)).map((each) => each.instant);

describe("the time matrix's instants", () => {
	it("on the Saturday before London's clocks go back, are TS-124's own: that weekend, October's and November's ends, the year's turn and both changes", () => {
		expect(instantsAt("2026-10-24T12:00:00Z")).toEqual([
			"2026-10-25T00:30:00Z", // Sunday, early, and half an hour before the clocks go back
			"2026-10-25T23:30:00Z", // Sunday, late
			"2026-10-26T00:30:00Z", // Monday, early
			"2026-10-31T23:30:00Z", // Saturday, the month's end
			"2026-11-30T23:30:00Z", // Monday, the month's end
			"2026-12-31T23:30:00Z", // the year's end
			"2027-01-01T00:30:00Z", // the year's start
			"2026-10-25T01:30:00Z", // London's clocks went back at 01:00 UTC
			"2027-03-28T00:30:00Z", // and go forward at 01:00 UTC
			"2027-03-28T01:30:00Z",
		]);
	});

	it("after the year has turned, are next year's: January's end, a Saturday's in July, and 2027's changes", () => {
		expect(instantsAt("2026-12-31T23:45:00Z")).toEqual([
			"2027-01-03T00:30:00Z",
			"2027-01-03T23:30:00Z",
			"2027-01-04T00:30:00Z",
			"2027-07-31T23:30:00Z",
			"2027-01-31T23:30:00Z",
			"2027-12-31T23:30:00Z",
			"2028-01-01T00:30:00Z",
			"2027-10-31T00:30:00Z",
			"2027-10-31T01:30:00Z",
			"2027-03-28T00:30:00Z",
			"2027-03-28T01:30:00Z",
		]);
	});

	it("once the half hour before a change has passed, take the next year's change, and a Sunday is next week's", () => {
		const instants = instantsAt("2027-03-28T00:45:00Z");
		expect(instants.slice(0, 3)).toEqual([
			"2027-04-04T00:30:00Z",
			"2027-04-04T23:30:00Z",
			"2027-04-05T00:30:00Z",
		]);
		expect(instants.slice(9)).toEqual(["2028-03-26T00:30:00Z", "2028-03-26T01:30:00Z"]);
	});

	it("are each after now and each what it stands for, every day of a year", () => {
		for (let day = 0; day < 366; day++) {
			const now = new Date(Date.parse("2026-12-01T03:00:00Z") + day * 86_400_000);
			const chosen = matrixInstants(now).flatMap(({ instant, meaning }) =>
				meaning.split("; ").map((each) => ({ at: new Date(instant), meaning: each })),
			);
			// Eleven meanings, however many instants they share.
			expect(chosen).toHaveLength(11);
			for (const { at, meaning } of chosen) {
				expect(at.getTime(), meaning).toBeGreaterThan(now.getTime());
				const time = at.toISOString().slice(11, 16);
				const lastOfMonth = new Date(at.getTime() + 86_400_000).getUTCDate() === 1;
				if (meaning.startsWith("Sunday, early"))
					expect([at.getUTCDay(), time]).toEqual([0, "00:30"]);
				if (meaning === "Sunday, late") expect([at.getUTCDay(), time]).toEqual([0, "23:30"]);
				if (meaning === "Monday, early") expect([at.getUTCDay(), time]).toEqual([1, "00:30"]);
				if (meaning.endsWith("the month's end")) {
					expect([lastOfMonth, time, at.getUTCMonth() === 11]).toEqual([true, "23:30", false]);
					expect(at.getUTCDay() === 6, meaning).toBe(meaning.startsWith("Saturday"));
				}
				if (meaning.endsWith("the year's end"))
					expect(at.toISOString().slice(5)).toBe("12-31T23:30:00.000Z");
				if (meaning.endsWith("the year's start"))
					expect(at.toISOString().slice(5)).toBe("01-01T00:30:00.000Z");
			}
		}
	});

	it("are printed one a line, with what each stands for, by the script the matrix runs: an instant chosen twice once", () => {
		const result = spawnSync(
			process.execPath,
			["scripts/time-matrix-instants.ts", "2026-10-24T12:00:00Z"],
			{ cwd: repository, encoding: "utf8" },
		);
		expect(result.status).toBe(0);
		const lines = result.stdout.trim().split("\n");
		expect(lines).toHaveLength(10);
		expect(lines[0]).toBe(
			"2026-10-25T00:30:00Z  Sunday, early: typed time has no room before now (W08); Sunday: London's clocks go back half an hour later",
		);
		expect(lines[7]).toBe("2026-10-25T01:30:00Z  London's clocks went back half an hour ago");
	});
});
