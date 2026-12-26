import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { organisationScope } from "~/db";

import { captureEmail } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { row, value } from "../organisations/harness";
import { open, type Person, pageBody, submit, textOf } from "./harness";
import { seedEntry, seedProject } from "./periods-seed";
import { type Roles, seedRoles } from "./roles-seed";

// Workspace settings › How you work, by role. "Do people work at sites?"
// (TS-140) is off for every organisation until an owner or admin says
// otherwise; turning it off hides sites and deletes none.

const SETTINGS = "/app/acme/settings";
const mainOf = (html: string) => html.match(/<main[\s\S]*<\/main>/)?.[0] ?? "";

let roles: Roles;

beforeEach(async () => {
	await freshDatabase();
	roles = await seedRoles(captureEmail());
}, 30_000);

afterEach(() => {
	vi.restoreAllMocks();
});

async function answer(sites: string, who: Person) {
	const response = await submit(SETTINGS, { intent: "sites", sites }, who, { byScript: true });
	return { status: response.status, said: await response.text() };
}

const stored = () => value("select sites from organisations where id = ?", roles.acme.id);

describe("sites", () => {
	it("is off for a new organisation, and How you work says so with no link to Sites", async () => {
		expect(await stored()).toBe(0);
		const main = mainOf(await pageBody(await open(SETTINGS, roles.people.owner)));
		expect(textOf(main)).toContain("Do people work at sites? No: nothing about sites is shown");
		expect(main).not.toContain('href="/app/acme/settings/sites"');
		expect(main).toMatch(/<button[^>]*aria-label="Change whether people work at sites"/);
	});

	it.each(["owner", "admin"] as const)("an %s turns it on, and off again", async (kind) => {
		const who = roles.people[kind];

		const on = await answer("yes", who);
		expect(on.status).toBe(200);
		expect(on.said).toContain("People work at sites now.");
		expect(await stored()).toBe(1);
		const main = mainOf(await pageBody(await open(SETTINGS, who)));
		expect(main).toContain('href="/app/acme/settings/sites"');
		expect(textOf(main)).toContain("Do people work at sites? Yes.");

		const off = await answer("no", who);
		expect(off.status).toBe(200);
		expect(off.said).toContain("Sites are off.");
		expect(await stored()).toBe(0);
	});

	it.each(["finance", "manager", "member"] as const)(
		"%s is not shown the question, and their answer is 404 and changes nothing",
		async (kind) => {
			const who = roles.people[kind];
			expect((await open(SETTINGS, who)).status).toBe(404);
			expect((await answer("yes", who)).status).toBe(404);
			expect(await stored()).toBe(0);
		},
	);

	it("an answer that is neither yes nor no is 400, and changes nothing", async () => {
		expect((await answer("maybe", roles.people.owner)).status).toBe(400);
		expect(await stored()).toBe(0);
	});

	it("turning it off deletes no site, link, home site or entry's site, and on again they are as they were", async () => {
		const { owner, member } = roles.people;
		await answer("yes", owner);
		const scope = organisationScope(env.DB, roles.acme.id);
		const [site] = await scope.sites.insert({ name: "Leeds", nameKey: "leeds" });
		if (!site) throw new Error("seed failed");
		const project = await seedProject(roles.acme.id, "Fit-out");
		await scope.projectSites.insert({ projectId: project, siteId: site.id });
		await scope.sitePeople.insert({ siteId: site.id, userId: member.user.id });
		const entry = await seedEntry(
			roles.acme.id,
			member.user.id,
			project,
			"2026-10-06T09:00:00Z",
			"2026-10-06T11:00:00Z",
		);
		await env.DB.prepare("update time_entries set site_id = ? where id = ?")
			.bind(site.id, entry)
			.run();
		const kept = () =>
			row(
				"select (select count(*) from sites) sites, (select count(*) from project_sites) links, (select count(*) from site_people) homes, (select site_id from time_entries where id = ?) entry_site",
				entry,
			);
		const before = await kept();
		expect(before).toEqual({ sites: 1, links: 1, homes: 1, entry_site: site.id });

		expect((await answer("no", owner)).status).toBe(200);
		expect(await kept()).toEqual(before);
		expect((await open("/app/acme/settings/sites", owner)).status).toBe(404);

		expect((await answer("yes", owner)).status).toBe(200);
		expect(await kept()).toEqual(before);
		expect(textOf(mainOf(await pageBody(await open("/app/acme/settings/sites", owner))))).toContain(
			"Leeds",
		);
	});

	it("each change is recorded in the activity log as the organisation's own", async () => {
		await answer("yes", roles.people.owner);
		const found = await row<Record<string, unknown>>(
			"select * from activity_records where subject_type = 'organisation' order by id desc",
		);
		expect(found?.action).toBe("organisation.settings_changed");
		expect(found?.actor_id).toBe(roles.people.owner.user.id);
		// What changed, before and after, as any setting's change is kept.
		const kept = Object.values(found ?? {}).filter((cell) => typeof cell === "string");
		expect(kept.some((cell) => /"sites":\s*true/.test(cell))).toBe(true);
		expect(kept.some((cell) => /"sites":\s*false/.test(cell))).toBe(true);
	});
});
