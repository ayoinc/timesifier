import { applyD1Migrations, type D1Migration, reset } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { organisationScope } from "~/db";
import { type SumsOptions, sumsOf } from "~/reports/sums.server";

import { seedOrganisation } from "../organisations/harness";

import { freshDatabase } from "./database";

// Migration 0028_scale_indexes (TS-113, D7, decision 58): a wider index on the
// day carries the start and the id, and two indexes are added, for everyone's
// entries by start and everyone's expenses by day. It only adds, so it ships
// with the code; the shorter day index stays until TS-113b takes it away. It
// applies on a fresh database and on one already migrated to 0027 with rows in
// it, and the queries it is for use the indexes it makes, the shorter one
// beside them.

const MIGRATIONS = (env as Cloudflare.Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS;
const INDEXES = "0028_scale_indexes.sql";
const ADDED = [
	"time_entries_organisation_id_spent_on_started_at_id_idx",
	"time_entries_organisation_id_started_at_id_idx",
	"expenses_organisation_id_spent_on_id_idx",
];

async function indexNames(): Promise<string[]> {
	const { results } = await env.DB.prepare(
		"select name from sqlite_master where type = 'index' and tbl_name in ('time_entries', 'expenses')",
	).all<{ name: string }>();
	return results.map((row) => row.name);
}

async function plan(query: string, ...values: unknown[]): Promise<string> {
	const { results } = await env.DB.prepare(`EXPLAIN QUERY PLAN ${query}`)
		.bind(...values)
		.all<{ detail: string }>();
	return results.map((row) => row.detail).join("\n");
}

describe("migration 0028", () => {
	it("applies on a fresh database", async () => {
		await freshDatabase();
		const names = await indexNames();
		for (const name of ADDED) expect(names).toContain(name);
		expect(names).toContain("time_entries_organisation_id_spent_on_idx");
	});

	it("applies on a database migrated to 0027 that holds entries and expenses, and keeps them", async () => {
		await reset();
		const at = MIGRATIONS.findIndex((m) => m.name === INDEXES);
		expect(MIGRATIONS[at - 1]?.name).toBe("0027_rules_dated.sql");
		await applyD1Migrations(env.DB, MIGRATIONS.slice(0, at));
		expect(await indexNames()).toContain("time_entries_organisation_id_spent_on_idx");

		await env.DB.batch([
			env.DB.prepare(
				"insert into organisations (id, name, slug, created_at, updated_at) values ('o', 'O', 'o', 0, 0)",
			),
			env.DB.prepare(
				"insert into users (id, name, email, email_verified, created_at, updated_at) values ('u', 'U', 'u@example.com', 1, 0, 0)",
			),
			env.DB.prepare(
				"insert into projects (id, organisation_id, name, name_key, created_at, updated_at) values ('p', 'o', 'P', 'p', 0, 0)",
			),
			env.DB.prepare(
				"insert into expense_categories (id, organisation_id, name, name_key, created_at, updated_at) values ('c', 'o', 'C', 'c', 0, 0)",
			),
			env.DB.prepare(
				"insert into time_entries (id, organisation_id, user_id, project_id, started_at, ended_at, spent_on, created_at, updated_at) values ('e', 'o', 'u', 'p', 1000, 61000, '2026-10-01', 0, 0)",
			),
			env.DB.prepare(
				"insert into expenses (id, organisation_id, user_id, project_id, category_id, spent_on, amount_minor, currency, created_at, updated_at) values ('x', 'o', 'u', 'p', 'c', '2026-10-01', 100, 'GBP', 0, 0)",
			),
		]);

		await applyD1Migrations(env.DB, MIGRATIONS.slice(0, at + 1));
		const names = await indexNames();
		for (const name of ADDED) expect(names).toContain(name);
		expect(names).toContain("time_entries_organisation_id_spent_on_idx");
		const counts = await env.DB.prepare(
			"select (select count(*) from time_entries) entries, (select count(*) from expenses) expenses",
		).first();
		expect(counts).toEqual({ entries: 1, expenses: 1 });
	});

	it("serves a report's range, its pages, the API's pages and everyone's expenses", async () => {
		await freshDatabase();
		expect(
			await plan(
				"select * from time_entries where organisation_id = ? and (spent_on, started_at, id) > (?, ?, ?) and spent_on <= ? order by spent_on, started_at, id limit 2000",
				"o",
				"2026-10-01",
				0,
				"",
				"2026-10-31",
			),
		).toContain("time_entries_organisation_id_spent_on_started_at_id_idx");
		expect(
			await plan(
				"select * from time_entries where organisation_id = ? and (started_at, id) > (?, ?) order by started_at, id limit 500",
				"o",
				0,
				"",
			),
		).toContain("time_entries_organisation_id_started_at_id_idx");
		expect(
			await plan(
				"select * from expenses where organisation_id = ? and spent_on >= ? and spent_on <= ?",
				"o",
				"2026-10-01",
				"2026-10-31",
			),
		).toContain("expenses_organisation_id_spent_on_id_idx");
	});
});

// Reports by site (TS-140, attendance.md section 3.16). `time_entries.site_id`
// has no index of its own: a report by site is the report's range, read by the
// day index as any report is, grouped or narrowed by the site of the rows it
// already reads. The plans are those of the statements the report itself
// sends, on the scale seed's shape: one organisation's entries by day.
describe("by site", () => {
	const DAY_INDEX = "time_entries_organisation_id_spent_on_started_at_id_idx";

	/** The statements `sumsOf` sends that add up time, as D1 is asked to prepare them. */
	async function sumStatements(options: SumsOptions, site?: string) {
		const organisation = await seedOrganisation("Acme", "acme");
		const scope = organisationScope(env.DB, organisation.id);
		const prepare = vi.spyOn(env.DB, "prepare");
		try {
			await sumsOf(
				{
					scope,
					days: { first: "2026-12-01", last: "2026-12-31" },
					people: { everyone: true },
					now: Date.parse("2027-01-04T12:00:00Z"),
					sites: [],
					site,
				},
				options,
			);
			return prepare.mock.calls
				.map(([sql]) => String(sql))
				.filter((sql) => /sum\(/.test(sql) && /from "time_entries"/.test(sql));
		} finally {
			prepare.mockRestore();
		}
	}

	/** The plan of `statement` with every value bound to a text, which the planner does not read. */
	const planOf = (statement: string) =>
		plan(statement, ...Array.from(statement.match(/\?/g) ?? [], () => "x"));

	it("grouped by site, and by person, site and month, reads the range by the day index and never the whole table", async () => {
		await freshDatabase();
		const [statement] = await sumStatements({ bySite: true, bySiteMonth: true });
		if (!statement) throw new Error("No statement adds up time.");
		expect(statement).toContain('"site_id"');
		const found = await planOf(statement);
		expect(found).toContain(DAY_INDEX);
		expect(found).not.toMatch(/SCAN time_entries(?! USING)/);
	});

	it("narrowed to one site, reads the range by the day index too", async () => {
		await freshDatabase();
		const [statement] = await sumStatements({}, "s-leeds");
		if (!statement) throw new Error("No statement adds up time.");
		expect(statement).toMatch(/"site_id" = \?/);
		const found = await planOf(statement);
		expect(found).toContain(DAY_INDEX);
		expect(found).not.toMatch(/SCAN time_entries(?! USING)/);
	});

	it("with no site asked for, the statement names no site: it is the one it was before sites", async () => {
		await freshDatabase();
		const [statement] = await sumStatements({});
		expect(statement).not.toContain("site_id");
	});
});
