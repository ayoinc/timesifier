import { applyD1Migrations, type D1Migration, reset } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { organisationScope } from "~/db";

import { row, seedMember, seedOrganisation, value } from "../organisations/harness";
import { seedEntry, seedProject } from "../pages/periods-seed";
import { freshDatabase } from "./database";

// Migration 0055_sites (TS-140, attendance.md section 2.2): `sites`,
// `project_sites` and `site_people`, `time_entries.site_id` and
// `organisations.sites`. It only adds, so the release before it runs on the
// new schema; every organisation that was there has sites off, and every
// entry that was there has no site. The rules the database holds by itself:
// a site's CHECKs, names and codes unique in the organisation, and every
// reference from one row to another staying inside one organisation.

const MIGRATIONS = (env as Cloudflare.Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS;
const index = MIGRATIONS.findIndex((migration) => migration.name === "0055_sites.sql");

/** Why a write was refused, or "" when it was not. */
async function refusal(write: Promise<unknown>): Promise<string> {
	try {
		await write;
		return "";
	} catch (error) {
		let message = "";
		for (let at: unknown = error; at instanceof Error; at = at.cause) message += ` ${at.message}`;
		return message;
	}
}

describe("migration 0055_sites", () => {
	it("is the migration after 0054, and only adds: nothing is dropped, renamed, rebuilt or rewritten", () => {
		expect(MIGRATIONS[index - 1]?.name).toBe("0054_payment_notice_sent.sql");
		const statements = (MIGRATIONS[index]?.queries ?? [])
			.map((query) => query.replace(/--.*$/gm, "").trim().replace(/\s+/g, " "))
			.filter((statement) => statement !== "");
		const kinds = statements.map((statement) => statement.split(" ").slice(0, 2).join(" "));
		expect(new Set(kinds)).toEqual(
			new Set(["CREATE TABLE", "CREATE UNIQUE", "CREATE INDEX", "ALTER TABLE", "CREATE TRIGGER"]),
		);
		expect(statements.filter((s) => s.startsWith("ALTER TABLE"))).toEqual([
			"ALTER TABLE `organisations` ADD `sites` integer DEFAULT false NOT NULL",
			"ALTER TABLE `time_entries` ADD `site_id` text",
		]);
		for (const statement of statements) {
			expect(statement).not.toMatch(/\b(DROP|RENAME|DELETE FROM|UPDATE `|INSERT INTO)\b/i);
		}
	});

	it("on a database that holds organisations and entries, turns sites on for nobody and gives no entry a site", async () => {
		await reset();
		await applyD1Migrations(env.DB, MIGRATIONS.slice(0, index));
		await env.DB.batch([
			env.DB.prepare(
				"insert into organisations (id, name, slug, created_at, updated_at) values ('o', 'Acme', 'acme', 0, 0)",
			),
			env.DB.prepare(
				"insert into users (id, name, email, email_verified, created_at, updated_at) values ('u', 'Ada', 'ada@example.com', 1, 0, 0)",
			),
			env.DB.prepare(
				"insert into projects (id, organisation_id, name, name_key, created_at, updated_at) values ('p', 'o', 'P', 'p', 0, 0)",
			),
			env.DB.prepare(
				"insert into time_entries (id, organisation_id, user_id, project_id, started_at, ended_at, spent_on, created_at, updated_at) values ('e', 'o', 'u', 'p', 1000, 61000, '2026-10-01', 0, 0)",
			),
		]);

		await applyD1Migrations(env.DB, MIGRATIONS.slice(0, index + 1));

		expect(await value("select sites from organisations where id = 'o'")).toBe(0);
		expect(await row("select site_id, ended_at from time_entries where id = 'e'")).toEqual({
			site_id: null,
			ended_at: 61000,
		});
		expect(await value("select count(*) from sites")).toBe(0);

		// The release before this one names neither column, and still writes both tables.
		await env.DB.batch([
			env.DB.prepare(
				"insert into organisations (id, name, slug, created_at, updated_at) values ('o2', 'Globex', 'globex', 0, 0)",
			),
			env.DB.prepare(
				"insert into time_entries (id, organisation_id, user_id, project_id, started_at, ended_at, spent_on, created_at, updated_at) values ('e2', 'o', 'u', 'p', 2000, 62000, '2026-10-02', 0, 0)",
			),
		]);
		expect(await value("select sites from organisations where id = 'o2'")).toBe(0);
		expect(await value("select site_id from time_entries where id = 'e2'")).toBeNull();
	});
});

describe("the tables", () => {
	/** Acme and Globex, each with a project, a member and a site. */
	async function seed() {
		await freshDatabase();
		const make = async (name: string, slug: string) => {
			const organisation = await seedOrganisation(name, slug);
			const scope = organisationScope(env.DB, organisation.id);
			const member = await seedMember(organisation.id, "member", `${slug}@example.com`);
			const project = await seedProject(organisation.id, `${name} fit-out`);
			const [site] = await scope.sites.insert({ name: `${name} yard`, nameKey: `${slug} yard` });
			if (!site) throw new Error("seed failed");
			return { id: organisation.id, scope, member, project, site: site.id };
		};
		return { acme: await make("Acme", "acme"), globex: await make("Globex", "globex") };
	}

	it("a new organisation has sites off, and a new site has no position and no fence", async () => {
		const { acme } = await seed();
		expect(await value("select sites from organisations where id = ?", acme.id)).toBe(0);
		expect(
			await row(
				"select time_zone, latitude_e7, longitude_e7, geofence_m, archived_at from sites where id = ?",
				acme.site,
			),
		).toEqual({
			time_zone: null,
			latitude_e7: null,
			longitude_e7: null,
			geofence_m: null,
			archived_at: null,
		});
	});

	it.each([
		["sites_address_length", { address: "a".repeat(301) }],
		["sites_latitude_in_range", { latitudeE7: 900_000_001, longitudeE7: 0 }],
		["sites_longitude_in_range", { latitudeE7: 0, longitudeE7: -1_800_000_001 }],
		["sites_position_whole", { latitudeE7: 538_000_000 }],
		["sites_position_whole", { longitudeE7: -15_000_000 }],
		["sites_geofence_in_range", { geofenceM: 100 }],
		["sites_geofence_in_range", { latitudeE7: 0, longitudeE7: 0, geofenceM: 49 }],
		["sites_geofence_in_range", { latitudeE7: 0, longitudeE7: 0, geofenceM: 2001 }],
	] as const)("%s refuses %o", async (check, fields) => {
		const { acme } = await seed();
		expect(
			await refusal(acme.scope.sites.insert({ name: "Leeds", nameKey: "leeds", ...fields })),
		).toContain(check);
		expect(await value("select count(*) from sites where name = 'Leeds'")).toBe(0);
	});

	it("takes a whole position with a fence of 50 to 2,000 metres, and an address of 300 characters", async () => {
		const { acme } = await seed();
		await acme.scope.sites.insert([
			{ name: "Leeds", nameKey: "leeds", latitudeE7: 538_000_000, longitudeE7: -15_490_000 },
			{ name: "York", nameKey: "york", latitudeE7: -900_000_000, longitudeE7: 1_800_000_000 },
			{ name: "Hull", nameKey: "hull", latitudeE7: 0, longitudeE7: 0, geofenceM: 50 },
			{ name: "Bath", nameKey: "bath", latitudeE7: 0, longitudeE7: 0, geofenceM: 2000 },
			{ name: "Ely", nameKey: "ely", address: "a".repeat(300) },
		]);
		expect(await value("select count(*) from sites where organisation_id = ?", acme.id)).toBe(6);
	});

	it("a name and a code are unique in the organisation, and another organisation has its own", async () => {
		const { acme, globex } = await seed();
		await acme.scope.sites.insert({ name: "Leeds", nameKey: "leeds", code: "LDS", codeKey: "lds" });

		expect(await refusal(acme.scope.sites.insert({ name: "LEEDS", nameKey: "leeds" }))).toContain(
			"UNIQUE constraint failed: sites.organisation_id, sites.name_key",
		);
		expect(
			await refusal(
				acme.scope.sites.insert({
					name: "Leeds 2",
					nameKey: "leeds 2",
					code: "lds",
					codeKey: "lds",
				}),
			),
		).toContain("UNIQUE constraint failed: sites.organisation_id, sites.code_key");
		// Sites without a code do not clash with one another.
		await acme.scope.sites.insert({ name: "York", nameKey: "york" });
		await globex.scope.sites.insert({
			name: "Leeds",
			nameKey: "leeds",
			code: "LDS",
			codeKey: "lds",
		});
		expect(await value("select count(*) from sites where name_key = 'leeds'")).toBe(2);
	});

	it("a project's site and a person's home site are of the row's own organisation", async () => {
		const { acme, globex } = await seed();

		expect(
			await refusal(
				acme.scope.projectSites.insert({ projectId: acme.project, siteId: globex.site }),
			),
		).toContain("FOREIGN KEY");
		expect(
			await refusal(
				acme.scope.projectSites.insert({ projectId: globex.project, siteId: acme.site }),
			),
		).toContain("FOREIGN KEY");
		expect(
			await refusal(
				acme.scope.sitePeople.insert({ siteId: globex.site, userId: acme.member.userId }),
			),
		).toContain("FOREIGN KEY");
		// A person who is not a member of the organisation has no home site in it.
		expect(
			await refusal(
				acme.scope.sitePeople.insert({ siteId: acme.site, userId: globex.member.userId }),
			),
		).toContain("FOREIGN KEY");

		await acme.scope.projectSites.insert({ projectId: acme.project, siteId: acme.site });
		await acme.scope.sitePeople.insert({ siteId: acme.site, userId: acme.member.userId });
		// Each pair once.
		expect(
			await refusal(acme.scope.projectSites.insert({ projectId: acme.project, siteId: acme.site })),
		).toContain("UNIQUE");
		expect(
			await refusal(
				acme.scope.sitePeople.insert({ siteId: acme.site, userId: acme.member.userId }),
			),
		).toContain("UNIQUE");
	});

	it("a membership that ends takes the person's home sites with it, and the site stays", async () => {
		const { acme } = await seed();
		await acme.scope.sitePeople.insert({ siteId: acme.site, userId: acme.member.userId });

		await env.DB.prepare("delete from memberships where id = ?").bind(acme.member.memberId).run();

		expect(await value("select count(*) from site_people")).toBe(0);
		expect(await value("select count(*) from sites where id = ?", acme.site)).toBe(1);
	});

	it("an entry's site is one of its own organisation's, on insert and on update", async () => {
		const { acme, globex } = await seed();
		const entry = await seedEntry(
			acme.id,
			acme.member.userId,
			acme.project,
			"2026-12-07T09:00:00Z",
			"2026-12-07T10:00:00Z",
		);
		const REFUSED = "an entry's site is one of its own organisation's";

		expect(
			await refusal(acme.scope.timeEntries.update({ siteId: globex.site }, (e) => eq(e.id, entry))),
		).toContain(REFUSED);
		expect(
			await refusal(
				acme.scope.timeEntries.insert({
					userId: acme.member.userId,
					projectId: acme.project,
					startedAt: new Date("2026-12-08T09:00:00Z"),
					endedAt: new Date("2026-12-08T10:00:00Z"),
					spentOn: "2026-12-08",
					siteId: "no-such-site",
				}),
			),
		).toContain(REFUSED);

		await acme.scope.timeEntries.update({ siteId: acme.site }, (e) => eq(e.id, entry));
		expect(await value("select site_id from time_entries where id = ?", entry)).toBe(acme.site);
		// Back to no site is always taken.
		await acme.scope.timeEntries.update({ siteId: null }, (e) => eq(e.id, entry));
		expect(await value("select site_id from time_entries where id = ?", entry)).toBeNull();
	});
});
