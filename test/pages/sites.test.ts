import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { organisationScope } from "~/db";

import { captureEmail, type Mailbox } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { createOrganisation, row, seedMembership, seedTeam, value } from "../organisations/harness";
import { open, type Person, pageBody, person, submit, textOf } from "./harness";
import { seedEntry, seedPeriod, seedProject } from "./periods-seed";
import { KINDS, type Roles, seedRoles } from "./roles-seed";

// Workspace settings › Sites, /app/<slug>/settings/sites (TS-140): the places
// an organisation's people work at. Owners and admins write sites, their
// projects and anybody's home sites; a manager sets the home sites of the
// people in their teams and nothing else; nobody else is shown the page.
// While the organisation works at no site the page is not there for anyone,
// no page shows a Site column, filter, picker or settings entry, and
// Timesheet, Reports and Approvals read nothing of sites.

const SITES = "/app/acme/settings/sites";
const SETTINGS = "/app/acme/settings";
const REPORTS = "/app/acme/reports";
const mainOf = (html: string) => html.match(/<main[\s\S]*<\/main>/)?.[0] ?? "";

let mailbox: Mailbox;
let roles: Roles;

beforeEach(async () => {
	await freshDatabase();
	mailbox = captureEmail();
	roles = await seedRoles(mailbox);
}, 30_000);

afterEach(() => {
	vi.restoreAllMocks();
});

const turnOn = () =>
	env.DB.prepare("update organisations set sites = 1 where id = ?").bind(roles.acme.id).run();

async function send(fields: Record<string, string>, who: Person, path = SITES) {
	const response = await submit(path, fields, who, { byScript: true });
	return { status: response.status, said: await response.text() };
}

const siteId = (name: string) =>
	value<string>("select id from sites where name = ?", name) as Promise<string>;

async function add(name: string, more: Record<string, string> = {}) {
	const answer = await send({ intent: "create", name, ...more }, roles.people.owner);
	expect(answer.status, answer.said).toBe(200);
	return siteId(name);
}

describe("who may", () => {
	beforeEach(turnOn);

	it.each(["owner", "admin"] as const)(
		"an %s adds, changes, archives and restores a site, links its projects and names its people",
		async (kind) => {
			const who = roles.people[kind];
			expect((await open(SITES, who)).status).toBe(200);
			const project = await seedProject(roles.acme.id, "Fit-out");

			expect(
				(await send({ intent: "create", name: "Leeds", code: "LDS", postcode: "LS1 4AP" }, who))
					.status,
			).toBe(200);
			const id = await siteId("Leeds");
			expect(
				(
					await send(
						{ intent: "change", siteId: id, name: "Leeds depot", timeZone: "Europe/London" },
						who,
					)
				).status,
			).toBe(200);
			expect(
				await row("select name, code, postcode, time_zone from sites where id = ?", id),
			).toEqual({ name: "Leeds depot", code: null, postcode: null, time_zone: "Europe/London" });

			expect(
				(await send({ intent: "projects", siteId: id, projectIds: project }, who)).status,
			).toBe(200);
			expect(await value("select project_id from project_sites where site_id = ?", id)).toBe(
				project,
			);
			expect(
				(await send({ intent: "people", siteId: id, userIds: roles.people.finance.user.id }, who))
					.status,
			).toBe(200);
			expect(await value("select user_id from site_people where site_id = ?", id)).toBe(
				roles.people.finance.user.id,
			);

			expect((await send({ intent: "archive", siteId: id }, who)).status).toBe(200);
			expect(await value("select archived_at from sites where id = ?", id)).not.toBeNull();
			expect((await send({ intent: "restore", siteId: id }, who)).status).toBe(200);
			expect(await value("select archived_at from sites where id = ?", id)).toBeNull();
		},
	);

	it("a manager opens the page and sets the home sites of their own people, and nobody else's", async () => {
		const { manager, member, finance, owner } = roles.people;
		const id = await add("Leeds");
		// Finance's home site, set by the owner: a manager's ticks leave it as it is.
		await send({ intent: "people", siteId: id, userIds: finance.user.id }, owner);

		expect((await open(SITES, manager)).status).toBe(200);
		expect(
			(await send({ intent: "people", siteId: id, userIds: member.user.id }, manager)).status,
		).toBe(200);
		const homes = async () =>
			(
				await env.DB.prepare("select user_id from site_people where site_id = ? order by user_id")
					.bind(id)
					.all<{ user_id: string }>()
			).results.map((r) => r.user_id);
		expect(await homes()).toEqual([finance.user.id, member.user.id].sort());

		// Somebody outside their teams is refused, and nothing changes.
		const refused = await send({ intent: "people", siteId: id, userIds: finance.user.id }, manager);
		expect(refused.status).toBe(403);
		expect(refused.said).toContain("You set the home sites of the people in your teams only.");
		expect(await homes()).toEqual([finance.user.id, member.user.id].sort());

		// Unticking their own person takes that person off, and leaves Finance.
		expect((await send({ intent: "people", siteId: id }, manager)).status).toBe(200);
		expect(await homes()).toEqual([finance.user.id]);
	});

	it("a manager writes no site and no project's site: each form is 403 and nothing changes", async () => {
		const { manager } = roles.people;
		const id = await add("Leeds");
		const project = await seedProject(roles.acme.id, "Fit-out");

		for (const fields of [
			{ intent: "create", name: "York" },
			{ intent: "change", siteId: id, name: "Mine" },
			{ intent: "archive", siteId: id },
			{ intent: "projects", siteId: id, projectIds: project },
		] as Record<string, string>[]) {
			expect((await send(fields, manager)).status, fields.intent).toBe(403);
		}
		expect(await row("select name, archived_at from sites")).toEqual({
			name: "Leeds",
			archived_at: null,
		});
		expect(await value("select count(*) from project_sites")).toBe(0);
		// The page offers a manager nothing that adds or changes a site.
		const main = mainOf(await pageBody(await open(SITES, manager)));
		expect(main).not.toContain("Add site");
		expect(textOf(main)).toContain("Change people");
	});

	it.each(["finance", "member"] as const)(
		"%s gets 404 for the page and every form, and nothing changes",
		async (kind) => {
			const who = roles.people[kind];
			const id = await add("Leeds");

			expect((await open(SITES, who)).status).toBe(404);
			for (const fields of [
				{ intent: "create", name: "York" },
				{ intent: "change", siteId: id, name: "Mine" },
				{ intent: "archive", siteId: id },
				{ intent: "people", siteId: id, userIds: who.user.id },
			] as Record<string, string>[]) {
				expect((await send(fields, who)).status, fields.intent).toBe(404);
			}
			expect(await value("select count(*) from sites")).toBe(1);
			expect(await value("select count(*) from site_people")).toBe(0);
		},
	);

	it("nobody deletes a site: any other intent is 400", async () => {
		const id = await add("Leeds");
		expect((await send({ intent: "delete", siteId: id }, roles.people.owner)).status).toBe(400);
		expect(await value("select count(*) from sites")).toBe(1);
	});

	it("a site, a project or a person of another organisation is refused, and is not touched", async () => {
		const { owner } = roles.people;
		const grace = await person(mailbox, "stranger@example.com");
		const initech = await createOrganisation(grace.cookie, "Initech");
		await env.DB.prepare("update organisations set sites = 1 where id = ?").bind(initech.id).run();
		await send({ intent: "create", name: "Theirs" }, grace, "/app/initech/settings/sites");
		const theirs = await siteId("Theirs");
		const theirProject = await seedProject(initech.id, "Their project");
		const mine = await add("Leeds");

		expect((await send({ intent: "change", siteId: theirs, name: "Mine" }, owner)).status).toBe(
			404,
		);
		expect((await send({ intent: "archive", siteId: theirs }, owner)).status).toBe(404);
		expect((await send({ intent: "people", siteId: theirs }, owner)).status).toBe(404);
		expect(
			(await send({ intent: "projects", siteId: mine, projectIds: theirProject }, owner)).status,
		).toBe(400);
		expect(
			(await send({ intent: "people", siteId: mine, userIds: grace.user.id }, owner)).status,
		).toBe(400);
		expect(await row("select name, archived_at from sites where id = ?", theirs)).toEqual({
			name: "Theirs",
			archived_at: null,
		});
		expect(await value("select count(*) from project_sites")).toBe(0);
		expect(await value("select count(*) from site_people")).toBe(0);
		// The same name is accepted here.
		await add("Theirs");
	});
});

describe("a site's fields", () => {
	beforeEach(turnOn);

	it.each([
		["an empty name", { name: "" }, "Enter a name of up to 120 characters."],
		[
			"a name of 121 characters",
			{ name: "s".repeat(121) },
			"Enter a name of up to 120 characters.",
		],
		["a code with a space", { name: "Leeds", code: "L S" }, "Enter a code of up to 24"],
		[
			"an address of 301 characters",
			{ name: "Leeds", address: "a".repeat(301) },
			"Enter an address",
		],
		[
			"a postcode of 17 characters",
			{ name: "Leeds", postcode: "p".repeat(17) },
			"Enter a postcode",
		],
		["a zone that is none", { name: "Leeds", timeZone: "Mars/Olympus" }, "Choose a time zone"],
	])("refuses %s with 400 and stores nothing", async (_, fields, problem) => {
		const answer = await send({ intent: "create", ...fields }, roles.people.owner);
		expect(answer.status).toBe(400);
		expect(answer.said).toContain(problem);
		expect(await value("select count(*) from sites")).toBe(0);
	});

	it("a name and a code are unique ignoring case, archived sites included", async () => {
		const { owner } = roles.people;
		const leeds = await add("Leeds", { code: "LDS" });
		await send({ intent: "archive", siteId: leeds }, owner);

		const name = await send({ intent: "create", name: "LEEDS" }, owner);
		expect(name.status).toBe(400);
		expect(name.said).toContain("A site with this name already exists.");
		const code = await send({ intent: "create", name: "York", code: "lds" }, owner);
		expect(code.status).toBe(400);
		expect(code.said).toContain("A site with this code already exists.");
		// Its own name in other letters is no clash.
		expect(
			(await send({ intent: "change", siteId: leeds, name: "LEEDS", code: "lds" }, owner)).status,
		).toBe(200);
	});

	it("the organisation's zone is stored as none, so a site follows it", async () => {
		const id = await add("Leeds", { timeZone: "organisation" });
		expect(await value("select time_zone from sites where id = ?", id)).toBeNull();
	});

	it("each change is in the activity log, and a person's home site is recorded as theirs", async () => {
		const { owner, member } = roles.people;
		const id = await add("Leeds");
		await send({ intent: "people", siteId: id, userIds: member.user.id }, owner);
		await send({ intent: "archive", siteId: id }, owner);

		const found = await env.DB.prepare(
			"select action, owner_id from activity_records where subject_type = 'site' order by id",
		).all<{ action: string; owner_id: string | null }>();
		expect(found.results).toEqual([
			{ action: "site.created", owner_id: null },
			{ action: "site.member_added", owner_id: member.user.id },
			{ action: "site.archived", owner_id: null },
		]);
	});
});

describe("the page", () => {
	beforeEach(turnOn);

	it("with no sites says so, with one button", async () => {
		const main = mainOf(await pageBody(await open(SITES, roles.people.owner)));
		expect(main).toContain(">No sites yet</h2>");
		const buttons = [...main.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)];
		expect(buttons.map(([, label]) => textOf(label ?? ""))).toEqual(["Add site"]);
	});

	it("shows each site with its address, projects and people, and an archived site under Archived", async () => {
		const { owner, member } = roles.people;
		const id = await add("Leeds", { code: "LDS", address: "1 Wharf Street", postcode: "LS1 4AP" });
		const project = await seedProject(roles.acme.id, "Fit-out");
		await send({ intent: "projects", siteId: id, projectIds: project }, owner);
		await send({ intent: "people", siteId: id, userIds: member.user.id }, owner);

		let text = textOf(mainOf(await pageBody(await open(SITES, owner))));
		expect(text).toContain("LDS · Leeds");
		expect(text).toContain("1 Wharf Street, LS1 4AP");
		expect(text).toContain("Fit-out");
		expect(text).toContain("Home site of linus@example.com");

		await send({ intent: "archive", siteId: id }, owner);
		text = textOf(mainOf(await pageBody(await open(SITES, owner))));
		expect(text).not.toContain("1 Wharf Street");
		text = textOf(mainOf(await pageBody(await open(`${SITES}?show=archived`, owner))));
		expect(text).toContain("1 Wharf Street");
	});

	it("is filtered by a site's name or code, and never shows another organisation's", async () => {
		const { owner } = roles.people;
		await add("Leeds", { code: "LDS" });
		await add("York");
		const grace = await person(mailbox, "stranger@example.com");
		const initech = await createOrganisation(grace.cookie, "Initech");
		await organisationScope(env.DB, initech.id).sites.insert({
			name: "Leeds Initech",
			nameKey: "leeds initech",
		});

		const byCode = textOf(mainOf(await pageBody(await open(`${SITES}?q=lds`, owner))));
		expect(byCode).toContain("Leeds");
		expect(byCode).not.toContain("York");
		const byName = textOf(mainOf(await pageBody(await open(`${SITES}?q=LEE`, owner))));
		expect(byName).toContain("Leeds");
		expect(byName).not.toContain("Leeds Initech");
		expect(textOf(mainOf(await pageBody(await open(`${SITES}?q=hull`, owner))))).toContain(
			"No active site has “hull” in its name or code.",
		);
	});

	it("shows money to nobody: the link to a site's cost is for those who see rates", async () => {
		await add("Leeds");
		const linkOf = async (who: Person) =>
			mainOf(await pageBody(await open(SITES, who))).includes("Labour cost by site");
		expect(await linkOf(roles.people.owner)).toBe(true);
		expect(await linkOf(roles.people.admin)).toBe(true);
		expect(await linkOf(roles.people.manager)).toBe(false);
	});
});

describe("off costs nothing", () => {
	/** A project with a site, an entry at it, and a week of the member's submitted: all there, and sites off. */
	async function work() {
		const { owner, member } = roles.people;
		await turnOn();
		const site = await add("Leeds");
		const other = await add("York");
		const project = await seedProject(roles.acme.id, "Fit-out");
		await send({ intent: "projects", siteId: site, projectIds: project }, owner);
		await organisationScope(env.DB, roles.acme.id).projectSites.insert({
			projectId: project,
			siteId: other,
		});
		const entry = await seedEntry(
			roles.acme.id,
			member.user.id,
			project,
			"2026-10-06T09:00:00Z",
			"2026-10-06T11:00:00Z",
			"Plastering",
		);
		await env.DB.prepare("update time_entries set site_id = ? where id = ?")
			.bind(site, entry)
			.run();
		await seedPeriod(roles.acme.id, member.user.id, "2026-10-05");
		return { site, project, entry };
	}

	const turnOff = () =>
		env.DB.prepare("update organisations set sites = 0 where id = ?").bind(roles.acme.id).run();

	/** The statements D1 is asked to prepare for the page at `path`, and its HTML. */
	async function statementsOf(path: string, who: Person) {
		const prepare = vi.spyOn(env.DB, "prepare");
		try {
			const response = await open(path, who);
			const html = await pageBody(response);
			return {
				status: response.status,
				html,
				sql: prepare.mock.calls.map(([sql]) => String(sql)),
			};
		} finally {
			prepare.mockRestore();
		}
	}

	const readsSites = (sql: string[]) =>
		sql.filter((s) => /(from|join|into|update) "(sites|project_sites|site_people)"/.test(s));

	const PAGES = [
		["Timesheet", "/app/acme?day=2026-10-06", "member"],
		["Reports", `${REPORTS}?range=custom&from=2026-10-05&to=2026-10-11`, "owner"],
		["Reports export", `${REPORTS}/export?range=custom&from=2026-10-05&to=2026-10-11`, "owner"],
		["Approvals", "/app/acme/approvals", "owner"],
	] as const;

	it.each(PAGES)(
		"%s reads no site while sites are off, though the organisation holds some",
		async (name, path, kind) => {
			const who = roles.people[kind];
			await work();
			await turnOff();
			const off = await statementsOf(path, who);
			expect(off.status).toBe(200);
			expect(readsSites(off.sql)).toEqual([]);

			// Timesheet and Reports read them once sites are on, so the pin above is of
			// the switch. Approvals reads none either way.
			await turnOn();
			const on = await statementsOf(path, who);
			expect(readsSites(on.sql).length > 0).toBe(name !== "Approvals");
		},
		60_000,
	);

	it.each(["Timesheet", "Reports", "Approvals"] as const)(
		"%s asks exactly as many statements with sites off as an organisation that never had one",
		async (name) => {
			const [, path, kind] = PAGES.find(([page]) => page === name) ?? PAGES[0];
			const who = roles.people[kind];
			await work();
			// The same rows, with sites on and then off: only the switch differs.
			await turnOff();
			const off = await statementsOf(path, who);
			// An organisation that never had a site, holding the same work.
			await env.DB.batch([
				env.DB.prepare("update time_entries set site_id = null"),
				env.DB.prepare("delete from project_sites"),
				env.DB.prepare("delete from sites"),
			]);
			const never = await statementsOf(path, who);
			expect(off.sql).toEqual(never.sql);
		},
		60_000,
	);

	it("no page shows a Site column, filter, picker or settings entry", async () => {
		const { owner, member } = roles.people;
		const { site } = await work();
		await turnOff();

		const reports = await open(`${REPORTS}?range=custom&from=2026-10-05&to=2026-10-11`, owner);
		const html = await pageBody(reports);
		expect(html).not.toMatch(/name="site"/);
		expect(textOf(html)).not.toMatch(/\bSite\b|Leeds|No site/);
		// Asked for by site, it answers by project, as it does for a client with Clients off.
		const bySite = textOf(
			await pageBody(
				await open(`${REPORTS}?range=custom&from=2026-10-05&to=2026-10-11&group=site`, owner),
			),
		);
		expect(bySite).toContain("By project");
		expect(bySite).not.toMatch(/Labour cost|Leeds/);
		// A filter by site filters nothing: the time is all there.
		const filtered = textOf(
			await pageBody(
				await open(`${REPORTS}?range=custom&from=2026-10-05&to=2026-10-11&site=none`, owner),
			),
		);
		expect(filtered).toMatch(/Total 2:00/);

		const csv = await (
			await open(`${REPORTS}/export?range=custom&from=2026-10-05&to=2026-10-11`, owner)
		).text();
		expect(csv.split("\r\n")[0]).not.toContain("site");

		const day = await pageBody(await open("/app/acme?day=2026-10-06", member));
		expect(day).not.toMatch(/name="siteId"/);
		expect(textOf(day)).not.toMatch(/\bSite\b|Leeds/);

		expect((await open(SITES, owner)).status).toBe(404);
		expect((await send({ intent: "create", name: "Hull" }, owner)).status).toBe(404);
		const settings = mainOf(await pageBody(await open(SETTINGS, owner)));
		expect(settings).not.toContain(`href="${SITES}"`);
		expect(textOf(settings)).toContain("Do people work at sites? No");

		// Nothing was deleted, and the entry keeps its site.
		expect(await value("select count(*) from sites")).toBe(2);
		expect(await value("select site_id from time_entries where site_id is not null")).toBe(site);
	});

	it("turned on again, the sites and each entry's site are as they were", async () => {
		const { owner } = roles.people;
		await work();
		await turnOff();
		await turnOn();

		expect(textOf(mainOf(await pageBody(await open(SITES, owner))))).toContain("Leeds");
		const report = textOf(
			await pageBody(
				await open(`${REPORTS}?range=custom&from=2026-10-05&to=2026-10-11&group=site`, owner),
			),
		);
		expect(report).toContain("By site");
		expect(report).toMatch(/Leeds\s+2:00/);
	});

	it("the Sites page is 404 to every role while sites are off", async () => {
		for (const kind of KINDS) {
			expect((await open(SITES, roles.people[kind])).status, kind).toBe(404);
		}
		// A person made a manager after the roles were seeded is answered the same.
		const extra = await person(mailbox, "mary@example.com");
		await seedMembership(roles.acme.id, extra.user.id, "member");
		await seedTeam(roles.acme.id, "Build", { managers: [extra.user.id] });
		expect((await open(SITES, extra)).status).toBe(404);
	});
});
