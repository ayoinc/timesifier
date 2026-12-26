import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { viaOf } from "~/attendance/attendance";
import {
	CLOCKING_ANSWERS,
	CLOCKING_QUESTION,
	type ClockingPlace,
	clocksOn,
} from "~/attendance/clocking";
import { clockersAmong, placeOf } from "~/attendance/clocking.server";
import {
	changeClocking,
	EVERYONE_NEEDS_DAY,
	NO_TEAMS,
	TEAMS_NEED_ONE,
} from "~/attendance/settings.server";
import { startWorkModel } from "~/workspace/general.server";

import { row, seedTeam, value } from "../organisations/harness";
import { seedClocking } from "./harness";

// "Do people clock in and out?" (TS-143a, attendance.md section 3.2): No for
// every organisation that exists and for a new one; or Chosen teams, each
// with a "Clocks in from" day; or Everyone from a chosen day. `clocksOn` says
// whether one person clocks on one day.

const place = (place: Partial<ClockingPlace>): ClockingPlace => ({
	clocking: "off",
	clockingFrom: null,
	teamsClockFrom: [],
	...place,
});

describe("clocksOn", () => {
	it("nobody clocks while the answer is No, whatever days are kept from before", () => {
		const off = place({ clockingFrom: "2026-01-01", teamsClockFrom: ["2026-01-01"] });
		expect(clocksOn(off, "2026-11-11")).toBe(false);
	});

	it("under Everyone a person clocks on the organisation's day and after it, and not before", () => {
		const everyone = place({ clocking: "everyone", clockingFrom: "2026-11-11" });
		expect(clocksOn(everyone, "2026-11-10")).toBe(false);
		expect(clocksOn(everyone, "2026-11-11")).toBe(true);
		expect(clocksOn(everyone, "2027-01-01")).toBe(true);
		// A team's day says nothing under Everyone.
		expect(
			clocksOn(
				place({ clocking: "everyone", clockingFrom: "2026-12-01", teamsClockFrom: ["2026-01-01"] }),
				"2026-11-11",
			),
		).toBe(false);
	});

	it("under Chosen teams a person clocks once a team of theirs does, and not from the organisation's day", () => {
		const teams = (teamsClockFrom: (string | null)[]) =>
			place({ clocking: "teams", clockingFrom: "2026-01-01", teamsClockFrom });
		expect(clocksOn(teams([]), "2026-11-11")).toBe(false);
		expect(clocksOn(teams([null]), "2026-11-11")).toBe(false);
		expect(clocksOn(teams(["2026-11-12"]), "2026-11-11")).toBe(false);
		expect(clocksOn(teams(["2026-11-11"]), "2026-11-11")).toBe(true);
		// In two teams, the earlier day decides.
		expect(clocksOn(teams(["2026-12-01", null, "2026-11-01"]), "2026-11-11")).toBe(true);
	});
});

describe("the question", () => {
	it("offers No first, then Chosen teams, then Everyone", () => {
		expect(CLOCKING_QUESTION).toBe("Do people clock in and out?");
		expect(CLOCKING_ANSWERS.map((answer) => [answer.value, answer.label])).toEqual([
			["off", "No"],
			["teams", "Chosen teams"],
			["everyone", "Everyone"],
		]);
	});

	it("is No for a new organisation unless its creator says yes, and then Everyone from today in its zone", async () => {
		const { organisationId } = await seedClocking({ clocking: "off", clockingFrom: null });
		await startWorkModel(env.DB, "acme", "internal", "anyone");
		expect(
			await row("select clocking, clocking_from from organisations where id = ?", organisationId),
		).toEqual({
			clocking: "off",
			clocking_from: null,
		});
		await startWorkModel(env.DB, "acme", "internal", "anyone", false, true);
		const answered = await row<{ clocking: string; clocking_from: string }>(
			"select clocking, clocking_from from organisations where id = ?",
			organisationId,
		);
		expect(answered?.clocking).toBe("everyone");
		expect(answered?.clocking_from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
	});

	it("Everyone needs its day; Chosen teams needs a team with one; and each change is recorded", async () => {
		const { scope, organisationId, bea, cal } = await seedClocking({
			clocking: "off",
			clockingFrom: null,
		});
		expect(await changeClocking(env.DB, scope, { clocking: "everyone" }, bea)).toEqual({
			ok: false,
			problem: EVERYONE_NEEDS_DAY,
		});
		expect(await changeClocking(env.DB, scope, { clocking: "teams", teams: [] }, bea)).toEqual({
			ok: false,
			problem: NO_TEAMS,
		});
		const gate = await seedTeam(organisationId, "Gate", { members: [bea] });
		const office = await seedTeam(organisationId, "Office", { members: [cal] });
		expect(
			await changeClocking(
				env.DB,
				scope,
				{ clocking: "teams", teams: [{ id: gate, clocksFrom: null }] },
				bea,
			),
		).toEqual({ ok: false, problem: TEAMS_NEED_ONE });
		expect(await value("select clocking from organisations where id = ?", organisationId)).toBe(
			"off",
		);

		expect(
			await changeClocking(
				env.DB,
				scope,
				{
					clocking: "teams",
					teams: [
						{ id: gate, clocksFrom: "2026-11-09" },
						{ id: office, clocksFrom: null },
					],
				},
				bea,
			),
		).toEqual({ ok: true });
		const answer = { clocking: "teams" as const, clockingFrom: null };
		expect(await placeOf(scope, bea, answer)).toEqual({
			...answer,
			teamsClockFrom: ["2026-11-09"],
		});
		expect(await placeOf(scope, cal, answer)).toEqual({ ...answer, teamsClockFrom: [] });
		expect([...(await clockersAmong(scope, [bea, cal], answer, "2026-11-11"))]).toEqual([bea]);
		expect([...(await clockersAmong(scope, [bea, cal], answer, "2026-11-08"))]).toEqual([]);

		expect(
			await changeClocking(env.DB, scope, { clocking: "everyone", from: "2026-12-01" }, bea),
		).toEqual({ ok: true });
		expect(
			await row("select clocking, clocking_from from organisations where id = ?", organisationId),
		).toEqual({
			clocking: "everyone",
			clocking_from: "2026-12-01",
		});
		// The team keeps its day, so it is offered again.
		expect(await value("select clocks_from from teams where id = ?", gate)).toBe("2026-11-09");
		const actions = await env.DB.prepare(
			"select action from activity_records where organisation_id = ? order by id",
		)
			.bind(organisationId)
			.all<{ action: string }>();
		expect(actions.results.map((r) => r.action)).toEqual([
			"team.clocking_changed",
			"organisation.settings_changed",
			"organisation.settings_changed",
		]);
	});
});

it("the device is a phone when the browser says it is mobile, and a browser otherwise", () => {
	expect(viaOf(new Headers({ "Sec-CH-UA-Mobile": "?1" }))).toBe("phone");
	expect(viaOf(new Headers({ "Sec-CH-UA-Mobile": "?0" }))).toBe("web");
	expect(
		viaOf(new Headers({ "User-Agent": "Mozilla/5.0 (iPhone) AppleWebKit Mobile/15E148 Safari" })),
	).toBe("phone");
	expect(viaOf(new Headers({ "User-Agent": "Mozilla/5.0 (Macintosh) Safari" }))).toBe("web");
	expect(viaOf(new Headers())).toBe("web");
});
