import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { organisationScope } from "~/db";
import { entrySite } from "~/sites/entry-site";
import { dayOf } from "~/time/calendar";

import { captureEmail, type Mailbox } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { createOrganisation, value } from "../organisations/harness";
import { type Person, person, submit } from "../pages/harness";
import { seedEntry, seedProject } from "../pages/periods-seed";

// An entry's site (TS-140, attendance.md section 3.13), in order: its
// attendance record's site, the project's only site, then the picker's
// choice, asked only for a project with two or more sites. The rule is told
// apart from the database first, then followed through the Timesheet's own
// forms, which every person tracks time with.

describe("the order", () => {
	const of = (input: Partial<Parameters<typeof entrySite>[0]>) =>
		entrySite({ attendance: null, projectSites: [], chosen: undefined, ...input });

	it("the attendance record's site comes first, before the project's and the picker's", () => {
		expect(of({ attendance: "gate", projectSites: ["leeds"], chosen: "york" })).toEqual({
			ok: true,
			siteId: "gate",
		});
		expect(of({ attendance: "gate", projectSites: ["leeds", "york"], chosen: "york" })).toEqual({
			ok: true,
			siteId: "gate",
		});
	});

	it("then the project's only site, whatever was chosen", () => {
		expect(of({ projectSites: ["leeds"] })).toEqual({ ok: true, siteId: "leeds" });
		expect(of({ projectSites: ["leeds"], chosen: "york" })).toEqual({ ok: true, siteId: "leeds" });
		expect(of({ projectSites: ["leeds"], chosen: null })).toEqual({ ok: true, siteId: "leeds" });
	});

	it("then the picker's choice, for a project with two or more sites", () => {
		const projectSites = ["leeds", "york"];
		expect(of({ projectSites, chosen: "york" })).toEqual({ ok: true, siteId: "york" });
		expect(of({ projectSites, chosen: null })).toEqual({ ok: true, siteId: null });
		// No picker was shown, as through the API: no site, never a guess.
		expect(of({ projectSites })).toEqual({ ok: true, siteId: null });
	});

	it("refuses a site that is not one of the project's", () => {
		expect(of({ projectSites: ["leeds", "york"], chosen: "hull" })).toEqual({
			ok: false,
			reason: "no-site",
		});
	});

	it("a project with no site gives none, whatever was chosen", () => {
		expect(of({})).toEqual({ ok: true, siteId: null });
		expect(of({ chosen: "york" })).toEqual({ ok: true, siteId: null });
	});

	it("an entry that stays on its project keeps a site archived or unlinked since", () => {
		expect(of({ projectSites: ["leeds", "york"], kept: "hull" })).toEqual({
			ok: true,
			siteId: "hull",
		});
		expect(of({ projectSites: ["leeds", "york"], chosen: "hull", kept: "hull" })).toEqual({
			ok: true,
			siteId: "hull",
		});
		expect(of({ projectSites: [], kept: "hull" })).toEqual({ ok: true, siteId: "hull" });
	});
});

describe("through the Timesheet", () => {
	const TIMESHEET = "/app/acme?index";
	/** Monday 7 December 2026, in the past for the clock below. */
	const DAY = "2026-12-07";
	const NOW = Date.parse("2026-12-09T12:00:00Z");

	let mailbox: Mailbox;
	let ada: Person;
	let acme: { id: string };
	let project: string;
	let sites: Record<"leeds" | "york" | "hull", string>;

	beforeEach(async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(NOW);
		await freshDatabase();
		mailbox = captureEmail();
		ada = await person(mailbox, "ada@example.com");
		acme = await createOrganisation(ada.cookie, "Acme");
		await env.DB.prepare(
			"update organisations set sites = 1, project_tracking = 'anyone' where id = ?",
		)
			.bind(acme.id)
			.run();
		project = await seedProject(acme.id, "Fit-out");
		const scope = organisationScope(env.DB, acme.id);
		const made = await scope.sites.insert([
			{ name: "Leeds", nameKey: "leeds" },
			{ name: "York", nameKey: "york" },
			{ name: "Hull", nameKey: "hull" },
		]);
		const byName = new Map(made.map((site) => [site.name, site.id]));
		sites = {
			leeds: byName.get("Leeds") ?? "",
			york: byName.get("York") ?? "",
			hull: byName.get("Hull") ?? "",
		};
	}, 30_000);

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	const link = (...names: (keyof typeof sites)[]) =>
		organisationScope(env.DB, acme.id).projectSites.insert(
			names.map((name) => ({ projectId: project, siteId: sites[name] })),
		);

	async function track(fields: Record<string, string> = {}) {
		const response = await submit(
			TIMESHEET,
			{ intent: "track", projectId: project, day: DAY, hours: "2", ...fields },
			ada,
			{ byScript: true },
		);
		const said = await response.text();
		return { status: response.status, said };
	}

	const siteOfTheEntry = () =>
		value<string | null>(
			"select site_id from time_entries where user_id = ? order by created_at desc, id desc",
			ada.user.id,
		);
	it("a project with one site gives its entries that site, with no picker", async () => {
		await link("leeds");
		expect((await track()).status).toBe(200);
		expect(await siteOfTheEntry()).toBe(sites.leeds);
	});

	it("a project with one site ignores a site sent for it", async () => {
		await link("leeds");
		expect((await track({ siteId: sites.york })).status).toBe(200);
		expect(await siteOfTheEntry()).toBe(sites.leeds);
	});

	it("a project with two sites takes the picker's choice, or No site", async () => {
		await link("leeds", "york");
		expect((await track({ siteId: sites.york })).status).toBe(200);
		expect(await siteOfTheEntry()).toBe(sites.york);

		await env.DB.prepare("delete from time_entries").run();
		expect((await track({ siteId: "none" })).status).toBe(200);
		expect(await siteOfTheEntry()).toBeNull();
	});

	it("a site that is not the project's is refused with 400, and nothing is written", async () => {
		await link("leeds", "york");
		const answer = await track({ siteId: sites.hull });
		expect(answer.status).toBe(400);
		expect(answer.said).toContain("Choose one of this project's sites.");
		expect(await value("select count(*) from time_entries")).toBe(0);
	});

	it("an archived site is not one of the project's: the one left is the only site", async () => {
		await link("leeds", "york");
		await env.DB.prepare("update sites set archived_at = 1 where id = ?").bind(sites.york).run();
		expect((await track()).status).toBe(200);
		expect(await siteOfTheEntry()).toBe(sites.leeds);
	});

	it("a project with no site gives its entries none", async () => {
		expect((await track()).status).toBe(200);
		expect(await siteOfTheEntry()).toBeNull();
	});

	it("an entry changed with no site chosen keeps its site, and one moved by the picker takes the new one", async () => {
		await link("leeds", "york");
		const entry = await seedEntry(
			acme.id,
			ada.user.id,
			project,
			`${DAY}T09:00:00Z`,
			`${DAY}T11:00:00Z`,
		);
		await env.DB.prepare("update time_entries set site_id = ? where id = ?")
			.bind(sites.hull, entry)
			.run();
		const edit = {
			intent: "edit",
			entryId: entry,
			projectId: project,
			date: dayOf(Date.parse(`${DAY}T09:00:00Z`), "UTC"),
			start: "09:00",
			end: "10:30",
			description: "Shorter",
		};

		expect((await submit(TIMESHEET, edit, ada, { byScript: true })).status).toBe(200);
		expect(await value("select site_id from time_entries where id = ?", entry)).toBe(sites.hull);

		const moved = await submit(TIMESHEET, { ...edit, siteId: sites.york }, ada, { byScript: true });
		expect(moved.status).toBe(200);
		expect(await value("select site_id from time_entries where id = ?", entry)).toBe(sites.york);
	});

	it("with sites off, an entry is given no site and nothing reads one", async () => {
		await link("leeds");
		await env.DB.prepare("update organisations set sites = 0 where id = ?").bind(acme.id).run();
		const prepare = vi.spyOn(env.DB, "prepare");

		expect((await track({ siteId: sites.leeds })).status).toBe(200);

		const sql = prepare.mock.calls.map(([statement]) => String(statement));
		expect(
			sql.filter((s) => /(from|join|into|update) "(sites|project_sites|site_people)"/.test(s)),
		).toEqual([]);
		expect(await siteOfTheEntry()).toBeNull();
	});
});
