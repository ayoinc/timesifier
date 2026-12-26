import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clockIn, clockOut, startBreak } from "~/attendance/clock.server";
import { organisationScope } from "~/db";

import { captureEmail, type Mailbox } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { row, seedTeam, value } from "../organisations/harness";
import { open, type Person, pageBody, submit, textOf } from "./harness";
import { seedEntry, seedPeriod, seedProject } from "./periods-seed";
import { KINDS, type Roles, seedRoles } from "./roles-seed";

// Clock, /app/<slug>/clock (TS-143a): where a person who clocks in and out
// does so, and the question that turns it on. While the organisation does
// not clock, the page is there for nobody, no page shows a control for it,
// no loader reads an attendance table, and Timesheet, Reports and Approvals
// ask the statements they asked before.

const CLOCK = "/app/acme/clock";
const SETTINGS = "/app/acme/settings";
const REPORTS = "/app/acme/reports";
const mainOf = (html: string) => html.match(/<main[\s\S]*<\/main>/)?.[0] ?? "";
const HOUR = 3_600_000;

let mailbox: Mailbox;
let roles: Roles;

beforeEach(async () => {
	await freshDatabase();
	mailbox = captureEmail();
	roles = await seedRoles(mailbox);
}, 30_000);

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const everyone = (from = "2026-01-01") =>
	env.DB.prepare(
		"update organisations set clocking = 'everyone', clocking_from = ?, project_tracking = 'anyone' where id = ?",
	)
		.bind(from, roles.acme.id)
		.run();

const off = () =>
	env.DB.prepare("update organisations set clocking = 'off' where id = ?")
		.bind(roles.acme.id)
		.run();

async function send(fields: Record<string, string>, who: Person, path = CLOCK) {
	const response = await submit(path, fields, who, { byScript: true });
	return { status: response.status, said: await response.text() };
}

describe("the question", () => {
	it("is No for a new organisation, and How you work says so", async () => {
		expect(
			await row("select clocking, clocking_from from organisations where id = ?", roles.acme.id),
		).toEqual({
			clocking: "off",
			clocking_from: null,
		});
		const main = mainOf(await pageBody(await open(SETTINGS, roles.people.owner)));
		expect(textOf(main)).toContain(
			"Do people clock in and out? No: nothing about clocking is shown anywhere.",
		);
		expect(main).toMatch(/<button[^>]*aria-label="Change whether people clock in and out"/);
	});

	it.each(["owner", "admin"] as const)(
		"an %s answers it: Everyone from a day, Chosen teams, and No again",
		async (kind) => {
			const who = roles.people[kind];
			const missing = await send({ intent: "clocking", clocking: "everyone" }, who, SETTINGS);
			expect(missing.status).toBe(400);
			expect(missing.said).toContain("Choose the day everyone clocks in from.");

			const on = await send(
				{ intent: "clocking", clocking: "everyone", from: "2026-11-02" },
				who,
				SETTINGS,
			);
			expect(on.status, on.said).toBe(200);
			expect(on.said).toContain("Everyone clocks in and out from Monday 2 November 2026.");
			expect(textOf(mainOf(await pageBody(await open(SETTINGS, who))))).toContain(
				"Do people clock in and out? Everyone, from Monday 2 November 2026.",
			);

			const team = await value<string>(
				"select id from teams where organisation_id = ?",
				roles.acme.id,
			);
			const chosen = await submit(
				SETTINGS,
				{ intent: "clocking", clocking: "teams", teamId: team ?? "", teamFrom: "2026-11-09" },
				who,
				{ byScript: true },
			);
			expect(chosen.status).toBe(200);
			expect(
				await row("select clocking, clocking_from from organisations where id = ?", roles.acme.id),
			).toEqual({ clocking: "teams", clocking_from: "2026-11-02" });
			expect(await value("select clocks_from from teams where id = ?", team)).toBe("2026-11-09");
			expect(textOf(mainOf(await pageBody(await open(SETTINGS, who))))).toContain(
				"Do people clock in and out? Chosen teams: Design.",
			);

			const none = await send({ intent: "clocking", clocking: "off" }, who, SETTINGS);
			expect(none.said).toContain("Clocking is off.");
			expect(await value("select clocking from organisations where id = ?", roles.acme.id)).toBe(
				"off",
			);
		},
	);

	it.each(["finance", "manager", "member"] as const)("a %s cannot answer it", async (kind) => {
		const answer = await send(
			{ intent: "clocking", clocking: "everyone", from: "2026-11-02" },
			roles.people[kind],
			SETTINGS,
		);
		expect([403, 404]).toContain(answer.status);
		expect(await value("select clocking from organisations where id = ?", roles.acme.id)).toBe(
			"off",
		);
	});
});

describe("who is shown Clock", () => {
	it.each(KINDS)(
		"while the organisation does not clock, it is 404 to a %s, page and form",
		async (kind) => {
			const who = roles.people[kind];
			expect((await open(CLOCK, who)).status).toBe(404);
			expect((await send({ intent: "in" }, who)).status).toBe(404);
			expect(await value("select count(*) from attendance_records")).toBe(0);
			// And the navigation's control is Track time, as it was.
			const html = await pageBody(await open("/app/acme/time-off", who));
			expect(html).not.toContain('href="/app/acme/clock"');
			expect(textOf(html)).toContain("Track time");
		},
	);

	it("under Everyone, each person is shown it and led to it by the timer's control", async () => {
		await seedProject(roles.acme.id, "Fit-out");
		await everyone();
		for (const kind of KINDS) {
			const who = roles.people[kind];
			const page = await open(CLOCK, who);
			expect(page.status, kind).toBe(200);
			expect(textOf(mainOf(await pageBody(page))), kind).toContain("Clock in");
			const elsewhere = await pageBody(await open("/app/acme/time-off", who));
			expect(elsewhere, kind).toContain('href="/app/acme/clock"');
			expect(textOf(elsewhere), kind).not.toContain("Track time");
		}
	});

	it("under Chosen teams, only the people of a team that clocks: the others get 404 and keep Track time", async () => {
		await seedProject(roles.acme.id, "Fit-out");
		const { member, manager, owner } = roles.people;
		// Design, the member's team, clocks; the manager manages it and is not a member of one that does.
		await env.DB.batch([
			env.DB.prepare("update teams set clocks_from = '2026-01-01' where organisation_id = ?").bind(
				roles.acme.id,
			),
			env.DB.prepare("update organisations set clocking = 'teams' where id = ?").bind(
				roles.acme.id,
			),
		]);
		expect((await open(CLOCK, member)).status).toBe(200);
		expect((await open(CLOCK, owner)).status).toBe(404);
		expect((await send({ intent: "in" }, owner)).status).toBe(404);
		expect(textOf(await pageBody(await open("/app/acme/time-off", owner)))).toContain("Track time");
		// A place in a team is a place in it, managing it or not.
		expect((await open(CLOCK, manager)).status).toBe(200);
	});

	it("a person whose clocking starts on a later day is told the day, and cannot clock in yet", async () => {
		await seedProject(roles.acme.id, "Fit-out");
		await everyone("2099-01-05");
		const { member } = roles.people;
		const page = await open(CLOCK, member);
		expect(page.status).toBe(200);
		const text = textOf(mainOf(await pageBody(page)));
		expect(text).toContain("You clock in and out from Monday 5 January 2099.");
		expect(text).not.toContain("Clock in when you start");
		const answer = await send({ intent: "in" }, member);
		expect(answer.status).toBe(403);
		expect(await value("select count(*) from attendance_records")).toBe(0);
		// Until then they track time as before.
		expect(textOf(await pageBody(await open("/app/acme/time-off", member)))).toContain(
			"Track time",
		);
	});
});

describe("the page", () => {
	it("clocks a person in, shows the break and the work, and lists the record with its worked time", async () => {
		const project = await seedProject(roles.acme.id, "Fit-out");
		await seedProject(roles.acme.id, "Snagging");
		await everyone();
		const { member } = roles.people;
		const T0 = Date.parse("2026-11-11T08:00:00Z");
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(T0);

		const before = textOf(mainOf(await pageBody(await open(CLOCK, member))));
		expect(before).toContain("Working on");
		expect(before).toContain("Nothing clocked today.");

		// Two projects: the work must be named.
		expect((await send({ intent: "in" }, member)).status).toBe(409);
		expect((await send({ intent: "in", work: project }, member)).status).toBe(200);
		vi.setSystemTime(T0 + 2 * HOUR);
		const working = textOf(mainOf(await pageBody(await open(CLOCK, member))));
		expect(working).toContain("Clocked in");
		expect(working).toContain("Working on Fit-out");
		expect(working).toContain("Start break");
		expect(working).toContain("Switch work");
		expect(working).toContain("Clock out");
		expect(working).not.toContain("End break");

		expect((await send({ intent: "break-start" }, member)).status).toBe(200);
		vi.setSystemTime(T0 + 2.5 * HOUR);
		const resting = textOf(mainOf(await pageBody(await open(CLOCK, member))));
		expect(resting).toContain("On a break");
		expect(resting).toContain("End break");
		expect(resting).not.toContain("Switch work");
		expect((await send({ intent: "break-end" }, member)).status).toBe(200);

		vi.setSystemTime(T0 + 9 * HOUR);
		expect((await send({ intent: "out" }, member)).status).toBe(200);
		const after = textOf(mainOf(await pageBody(await open(CLOCK, member))));
		// Nine hours attended less the half hour clocked: 8:30 worked, exact.
		expect(after).toContain("Attended 9:00, breaks 0:30");
		expect(after).toContain("8:30");
		expect(after).not.toContain("No break clocked");
		expect(after).toContain("Clock in");
	}, 30_000);

	it("says No break clocked of a long record with none, and that the system closed one nobody clocked out of", async () => {
		const project = await seedProject(roles.acme.id, "Fit-out");
		await everyone();
		const { member } = roles.people;
		const scope = organisationScope(env.DB, roles.acme.id);
		const T0 = Date.parse("2026-11-11T06:00:00Z");
		await clockIn(scope, {
			userId: member.user.id,
			now: T0,
			via: "phone",
			zone: "UTC",
			sitesOn: false,
			work: project,
		});
		await clockOut(scope, { userId: member.user.id, now: T0 + 7 * HOUR, via: "phone" });
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(T0 + 8 * HOUR);
		const text = textOf(mainOf(await pageBody(await open(CLOCK, member))));
		expect(text).toContain("No break clocked");
		expect(text).toContain("Attended 7:00, breaks 0:00");
		expect(text).toContain("Phone");
	});
});

describe("On site now", () => {
	const BY_SITE = `${REPORTS}?range=this-month&group=site`;

	async function clockedIn() {
		const project = await seedProject(roles.acme.id, "Fit-out");
		await everyone();
		await env.DB.prepare("update organisations set sites = 1 where id = ?")
			.bind(roles.acme.id)
			.run();
		const scope = organisationScope(env.DB, roles.acme.id);
		const [leeds] = await scope.sites.insert({ name: "Leeds", nameKey: "leeds" });
		if (!leeds) throw new Error("seed failed");
		const { member, finance } = roles.people;
		const now = Date.now();
		for (const who of [member, finance]) {
			await clockIn(scope, {
				userId: who.user.id,
				now: now - HOUR,
				via: "phone",
				zone: "UTC",
				sitesOn: true,
				siteId: leeds.id,
				work: project,
			});
		}
		await startBreak(scope, { userId: member.user.id, now: now - HOUR / 2, via: "phone" });
	}

	it.each(["owner", "admin", "finance"] as const)(
		"lists everyone clocked in at each site to a %s",
		async (kind) => {
			await clockedIn();
			const text = textOf(mainOf(await pageBody(await open(BY_SITE, roles.people[kind]))));
			expect(text).toContain("On site now");
			expect(text).toMatch(/Leeds .*linus@example\.com, since \d\d:\d\d, on a break · Phone/);
			expect(text).toContain("katherine@example.com, since");
		},
	);

	it("lists a manager their teams' people and nobody else, and a member nothing at all", async () => {
		await clockedIn();
		const manager = textOf(mainOf(await pageBody(await open(BY_SITE, roles.people.manager))));
		expect(manager).toContain("On site now");
		expect(manager).toContain("linus@example.com, since");
		expect(manager).not.toContain("katherine@example.com");

		const member = await pageBody(await open(BY_SITE, roles.people.member));
		expect(textOf(member)).not.toContain("On site now");
		expect(member).not.toContain("katherine@example.com");
	});

	it("is not there, and reads nothing, while the organisation does not clock", async () => {
		await clockedIn();
		await off();
		const prepare = vi.spyOn(env.DB, "prepare");
		const html = await pageBody(await open(BY_SITE, roles.people.owner));
		const sql = prepare.mock.calls.map(([statement]) => String(statement));
		expect(textOf(html)).not.toContain("On site now");
		expect(sql.filter((s) => /"attendance_(records|breaks)"/.test(s))).toEqual([]);
	});
});

describe("off costs nothing", () => {
	/** Clocked time, a team that clocked and a submitted week, all there, and clocking turned off. */
	async function work() {
		const { member } = roles.people;
		const project = await seedProject(roles.acme.id, "Fit-out");
		await everyone();
		const scope = organisationScope(env.DB, roles.acme.id);
		const at = Date.parse("2026-10-06T09:00:00Z");
		await clockIn(scope, {
			userId: member.user.id,
			now: at,
			via: "web",
			zone: "UTC",
			sitesOn: false,
			work: project,
		});
		await startBreak(scope, { userId: member.user.id, now: at + HOUR, via: "web" });
		await clockOut(scope, { userId: member.user.id, now: at + 2 * HOUR, via: "web" });
		await seedEntry(
			roles.acme.id,
			roles.people.owner.user.id,
			project,
			"2026-10-06T09:00:00Z",
			"2026-10-06T11:00:00Z",
			"Typed",
		);
		await seedPeriod(roles.acme.id, member.user.id, "2026-10-05");
		await env.DB.prepare("update teams set clocks_from = '2026-01-01' where organisation_id = ?")
			.bind(roles.acme.id)
			.run();
		await off();
	}

	/** The statements D1 is asked to prepare for the page at `path`, and its HTML. */
	async function statementsOf(path: string, who: Person) {
		const prepare = vi.spyOn(env.DB, "prepare");
		try {
			const response = await open(path, who);
			const html = await pageBody(response);
			return { status: response.status, html, sql: prepare.mock.calls.map(([sql]) => String(sql)) };
		} finally {
			prepare.mockRestore();
		}
	}

	const readsAttendance = (sql: string[]) =>
		sql.filter((s) => /(from|join|into|update) "(attendance_records|attendance_breaks)"/.test(s));
	/** The statement that reads which of a person's teams clock: asked only under Chosen teams. */
	const readsTeamDays = (sql: string[]) => sql.filter((s) => /"clocks_from" is not null/.test(s));

	const PAGES = [
		["Timesheet", "/app/acme?day=2026-10-06", "member"],
		["Timesheet week", "/app/acme?view=week&start=2026-10-05", "member"],
		["Reports", `${REPORTS}?range=custom&from=2026-10-05&to=2026-10-11`, "owner"],
		[
			"Reports by site",
			`${REPORTS}?range=custom&from=2026-10-05&to=2026-10-11&group=site`,
			"owner",
		],
		["Approvals", "/app/acme/approvals", "owner"],
		["Workspace settings", SETTINGS, "owner"],
		["My account", "/app/acme/account", "member"],
	] as const;

	it.each(PAGES)(
		"%s reads no attendance table and no team's day while clocking is off, though the organisation holds records",
		async (_name, path, kind) => {
			await work();
			const page = await statementsOf(path, roles.people[kind]);
			expect(page.status).toBe(200);
			expect(readsAttendance(page.sql)).toEqual([]);
			// Workspace settings lists the teams for the question's sheet; nothing else reads a team's day.
			if (path !== SETTINGS) expect(readsTeamDays(page.sql)).toEqual([]);
		},
		60_000,
	);

	it.each(["Timesheet", "Timesheet week", "Reports", "Approvals"] as const)(
		"%s asks exactly the statements of an organisation that never clocked",
		async (name) => {
			const [, path, kind] = PAGES.find(([page]) => page === name) ?? PAGES[0];
			const who = roles.people[kind];
			await work();
			const turnedOff = await statementsOf(path, who);
			// The same work in an organisation that never clocked: no record, no break, no entry inside one.
			await env.DB.batch([
				env.DB.prepare("update time_entries set attendance_id = null"),
				env.DB.prepare("delete from attendance_breaks"),
				env.DB.prepare("delete from attendance_records"),
				env.DB.prepare("update teams set clocks_from = null"),
				env.DB.prepare("update organisations set clocking_from = null"),
			]);
			const never = await statementsOf(path, who);
			expect(turnedOff.sql).toEqual(never.sql);
			expect(turnedOff.sql.length).toBe(never.sql.length);
		},
		60_000,
	);

	it("no page shows Clock, a control for it, or a word about clocking in", async () => {
		await work();
		const { owner, member } = roles.people;
		for (const [path, who] of [
			["/app/acme?day=2026-10-06", member],
			["/app/acme?view=week&start=2026-10-05", member],
			[REPORTS, owner],
			["/app/acme/approvals", owner],
			["/app/acme/account", member],
			["/app/acme/team", owner],
		] as const) {
			const html = await pageBody(await open(path, who));
			expect(html, path).not.toContain("/app/acme/clock");
			expect(textOf(html), path).not.toMatch(/clock in|clocked in|still clocked|on site now/i);
		}
		// The day a clocker could not type on is typed on again.
		const day = await pageBody(await open("/app/acme?day=2026-10-06", member));
		expect(textOf(day)).not.toContain("You clock in and out here");
	}, 60_000);

	it("the timer and typed hours work again for a person who used to clock", async () => {
		await work();
		const { member } = roles.people;
		const project = await value<string>(
			"select id from projects where organisation_id = ?",
			roles.acme.id,
		);
		const answer = await send(
			{ intent: "track", projectId: project ?? "", day: "2026-10-14", hours: "2" },
			member,
			"/app/acme?index",
		);
		expect(answer.status, answer.said).toBe(200);
	});

	it("a team's day is asked for only under Chosen teams: one statement more, and none under Everyone", async () => {
		await work();
		const { member } = roles.people;
		const path = "/app/acme/time-off";
		const base = await statementsOf(path, member);
		await everyone();
		const all = await statementsOf(path, member);
		expect(readsTeamDays(all.sql)).toEqual([]);
		expect(all.sql.length).toBe(base.sql.length);
		await env.DB.prepare("update organisations set clocking = 'teams' where id = ?")
			.bind(roles.acme.id)
			.run();
		const teams = await statementsOf(path, member);
		expect(readsTeamDays(teams.sql)).toHaveLength(1);
		expect(teams.sql.length).toBe(base.sql.length + 1);
	}, 60_000);

	it("a manager's team is theirs to manage whether or not it clocks", async () => {
		const extra = await seedTeam(roles.acme.id, "Gate", {
			members: [roles.people.finance.user.id],
		});
		expect(await value("select clocks_from from teams where id = ?", extra)).toBeNull();
	});
});
