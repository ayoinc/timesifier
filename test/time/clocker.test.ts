import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clockIn, clockOut } from "~/attendance/clock.server";
import { CLOCKER_REFUSAL } from "~/attendance/clocking";
import { type OrganisationScope, organisationScope } from "~/db";
import { makeToken } from "~/integrations/api-tokens.server";
import { API_SCOPES } from "~/integrations/scopes";
import { mayWrite } from "~/leave/rules";
import { runningEntry, startTimer, stopTimer } from "~/time/entries.server";
import { addHours, deleteEntry, editEntry, setCellHours } from "~/time/manual.server";
import { copyDay } from "~/timesheet/copy.server";

import { captureEmail, type Mailbox, ORIGIN } from "../auth/harness";
import { freshDatabase } from "../db/database";
import harvestExport from "../integrations/fixtures/harvest-time-export.csv?raw";
import { createOrganisation, value } from "../organisations/harness";
import { type Person, person, submit } from "../pages/harness";
import { seedEntry, seedProject } from "../pages/periods-seed";

// "clocker" (TS-143a, attendance.md section 3.2, rule 2): on a day a person
// clocks in and out, their time comes from the clock. Every writer refuses
// time outside their attendance, in the same words: the timer, typed hours,
// the grid, an edit, a copy, the API and the import. What an entry was for
// may still change. A person who does not clock, and a day before clocking
// began, are written as they always were.

const ZONE = "UTC";
/** Wednesday 7 October 2026: the fixture's week, and a working day. */
const DAY = "2026-10-07";
const BEFORE = "2026-10-01";
const NOW = Date.parse("2026-10-07T12:00:00Z");
const HOUR = 3_600_000;

let mailbox: Mailbox;
let ada: Person;
let acme: { id: string; slug: string };
let scope: OrganisationScope;
let site: string;
let other: string;

beforeEach(async () => {
	await freshDatabase();
	mailbox = captureEmail();
	ada = await person(mailbox, "ada@example.com");
	acme = await createOrganisation(ada.cookie, "Acme");
	await env.DB.batch([
		env.DB.prepare("update users set name = 'Ada Lovelace', time_zone = 'UTC' where id = ?").bind(
			ada.user.id,
		),
		// Everyone clocks from Monday 5 October; time before it was typed.
		env.DB.prepare(
			"update organisations set clocking = 'everyone', clocking_from = '2026-10-05', project_tracking = 'anyone', time_zone = 'UTC' where id = ?",
		).bind(acme.id),
	]);
	scope = organisationScope(env.DB, acme.id);
	site = await seedProject(acme.id, "Site");
	other = await seedProject(acme.id, "Snagging");
}, 30_000);

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const typedOn = (day: string, at = NOW) =>
	addHours(scope, ada.user.id, {
		projectId: site,
		description: null,
		day,
		minutes: 60,
		zone: ZONE,
		now: at,
	});

const entries = () => value<number>("select count(*) from time_entries");

/** Ada clocked in at 08:00 and out at 11:00 on `DAY`; her entry's id. */
async function clocked(): Promise<string> {
	const at = Date.parse(`${DAY}T08:00:00Z`);
	const step = { userId: ada.user.id, via: "web" as const };
	await clockIn(scope, { ...step, now: at, zone: ZONE, sitesOn: false, work: site });
	await clockOut(scope, { ...step, now: at + 3 * HOUR });
	return (await value<string>("select id from time_entries where attendance_id is not null")) ?? "";
}

describe("clocker: every writer refuses time outside attendance", () => {
	it("the rule itself: a change that moves time is refused whatever the day has left", () => {
		const roomy = { regularMinutes: 450, closed: null, noOvertime: null, approvedMinutes: 0 };
		const change = {
			overtime: false,
			beforeMs: 0,
			afterMs: HOUR,
			othersMs: 0,
			weekOvertimeBefore: 0,
			weekOvertimeAfter: 0,
		};
		const rules = { overtimeWeekCap: null };
		expect(mayWrite(roomy as never, rules, change)).toEqual({ ok: true });
		expect(mayWrite(roomy as never, rules, { ...change, clocker: true })).toEqual({
			ok: false,
			message: CLOCKER_REFUSAL,
		});
		// Taking time off the day is a change of the clock's time too.
		expect(
			mayWrite(roomy as never, rules, { ...change, beforeMs: HOUR, afterMs: 0, clocker: true }),
		).toEqual({ ok: false, message: CLOCKER_REFUSAL });
		expect(CLOCKER_REFUSAL).toBe(
			"You clock in and out here. Time comes from your clock; ask for a correction.",
		);
	});

	it("the timer", async () => {
		const started = await startTimer(scope, {
			userId: ada.user.id,
			projectId: site,
			description: null,
			zone: ZONE,
			now: NOW,
		});
		expect(started).toMatchObject({ ok: false, message: CLOCKER_REFUSAL });
		expect(await entries()).toBe(0);
	});

	it("typed hours, and hours typed into the grid", async () => {
		expect(await typedOn(DAY)).toMatchObject({ ok: false, message: CLOCKER_REFUSAL });
		expect(
			await setCellHours(scope, ada.user.id, {
				projectId: site,
				day: DAY,
				minutes: 90,
				zone: ZONE,
				now: NOW,
			}),
		).toMatchObject({ ok: false, message: CLOCKER_REFUSAL });
		expect(await entries()).toBe(0);
	});

	it("a copy onto a day the person clocks", async () => {
		expect((await typedOn(BEFORE)).ok).toBe(true);
		const copied = await copyDay(scope, ada.user.id, DAY, ZONE, NOW);
		expect(copied).toMatchObject({ ok: false, problem: CLOCKER_REFUSAL });
		expect(await entries()).toBe(1);
	});

	it("the API", async () => {
		const token = await makeToken(scope, ada.user.id, "Test", API_SCOPES);
		const response = await exports.default.fetch(
			new Request(`${ORIGIN}/api/v1/time_entries`, {
				method: "POST",
				headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
				body: JSON.stringify({ project_id: site, hours: 1, spent_date: DAY }),
			}),
		);
		expect(response.status).toBeGreaterThanOrEqual(400);
		expect(JSON.stringify(await response.json())).toContain(CLOCKER_REFUSAL);
		expect(await entries()).toBe(0);
	});

	it("the import: the rows of 5 to 9 October are refused, each with the reason", async () => {
		const body = new FormData();
		body.set("intent", "upload");
		body.set("kind", "time");
		body.set("file", new File([harvestExport], "harvest.csv", { type: "text/csv" }));
		const path = `/app/${acme.slug}/integrations/import`;
		const uploaded = await exports.default.fetch(
			new Request(`${ORIGIN}${path}?kind=time`, {
				method: "POST",
				headers: { Origin: ORIGIN, Cookie: ada.cookie, "CF-Connecting-IP": ada.client },
				body,
				redirect: "manual",
			}),
		);
		const importId =
			new URL(uploaded.headers.get("Location") ?? "", ORIGIN).searchParams.get("import") ?? "";
		await submit(`${path}?kind=time`, { intent: "import", importId }, ada);
		// Ada's rows are all on days she clocks: none is written.
		expect(
			await value(
				"select count(*) from time_entries where user_id = ? and spent_on >= '2026-10-05'",
				ada.user.id,
			),
		).toBe(0);
	});

	it("an edit that moves a clocked entry, its deletion, and a new length in its cell", async () => {
		const id = await clocked();
		const start = Date.parse(`${DAY}T08:00:00Z`);
		const edit = (startedAt: number, endedAt: number, projectId = site) =>
			editEntry(
				scope,
				ada.user.id,
				ZONE,
				id,
				{ projectId, description: "Plastering", startedAt, endedAt },
				NOW,
			);

		expect(await edit(start, start + 2 * HOUR)).toMatchObject({
			ok: false,
			message: CLOCKER_REFUSAL,
		});
		expect(await edit(start - HOUR, start + 3 * HOUR)).toMatchObject({
			ok: false,
			message: CLOCKER_REFUSAL,
		});
		expect(await deleteEntry(scope, ada.user.id, id)).toMatchObject({
			ok: false,
			message: CLOCKER_REFUSAL,
		});
		expect(
			await setCellHours(scope, ada.user.id, {
				projectId: site,
				day: DAY,
				minutes: 60,
				zone: ZONE,
				now: NOW,
			}),
		).toMatchObject({ ok: false, message: CLOCKER_REFUSAL });
		expect(await value("select ended_at - started_at from time_entries where id = ?", id)).toBe(
			3 * HOUR,
		);

		// What the time was for may change: the project and the description, the times as they are.
		expect((await edit(start, start + 3 * HOUR, other)).ok).toBe(true);
		expect(
			await env.DB.prepare(
				"select project_id, description, times_from, attendance_id is not null as clocked from time_entries where id = ?",
			)
				.bind(id)
				.first(),
		).toEqual({ project_id: other, description: "Plastering", times_from: "timer", clocked: 1 });
	});

	it("a clocked entry still running is not the timer's to stop, nor to replace", async () => {
		const at = Date.parse(`${DAY}T08:00:00Z`);
		await clockIn(scope, {
			userId: ada.user.id,
			via: "web",
			now: at,
			zone: ZONE,
			sitesOn: false,
			work: site,
		});
		expect(await stopTimer(scope, ada.user.id, at + HOUR)).toBeNull();
		expect((await runningEntry(scope, ada.user.id))?.endedAt).toBeNull();
	});
});

describe("clocker: nothing changes for time that is not the clock's", () => {
	it("a day before clocking began is typed, timed and edited as before", async () => {
		const added = await typedOn(BEFORE);
		if (!added.ok) throw new Error("not added");
		const id = added.entry?.id ?? "";
		const start = added.entry?.startedAt.getTime() ?? 0;
		expect(
			(
				await editEntry(
					scope,
					ada.user.id,
					ZONE,
					id,
					{ projectId: site, description: null, startedAt: start, endedAt: start + 2 * HOUR },
					NOW,
				)
			).ok,
		).toBe(true);
		expect((await deleteEntry(scope, ada.user.id, id)).ok).toBe(true);
	});

	it("a person of an organisation that does not clock is refused nothing", async () => {
		await env.DB.prepare("update organisations set clocking = 'off' where id = ?")
			.bind(acme.id)
			.run();
		expect((await typedOn(DAY)).ok).toBe(true);
		const entry = await seedEntry(
			acme.id,
			ada.user.id,
			site,
			`${BEFORE}T09:00:00Z`,
			`${BEFORE}T10:00:00Z`,
			"Typed",
		);
		expect((await deleteEntry(scope, ada.user.id, entry)).ok).toBe(true);
		const started = await startTimer(scope, {
			userId: ada.user.id,
			projectId: site,
			description: null,
			zone: ZONE,
			now: NOW,
		});
		expect(started.ok).toBe(true);
	});

	it("under Chosen teams, a person in no team that clocks is refused nothing", async () => {
		await env.DB.prepare("update organisations set clocking = 'teams' where id = ?")
			.bind(acme.id)
			.run();
		expect((await typedOn(DAY)).ok).toBe(true);
	});
});
