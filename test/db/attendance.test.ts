import { applyD1Migrations, type D1Migration, reset } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { row, value } from "../organisations/harness";

// Migration 0056_clocking (TS-143a, attendance.md sections 2.1 and 2.2):
// `attendance_records` and `attendance_breaks`, `time_entries.attendance_id`
// and `times_from`, `organisations.clocking` and `clocking_from`, and
// `teams.clocks_from`. It only adds, so the release before it runs on the new
// schema; every organisation that was there does not clock, and every entry
// that was there is in no attendance record and has times of `unknown`
// origin. The rules the database holds by itself are below.

const MIGRATIONS = (env as Cloudflare.Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS;
const index = MIGRATIONS.findIndex((migration) => migration.name === "0056_clocking.sql");

/** Why a write was refused, or "" when it was not. */
async function refusal(sql: string, ...values: unknown[]): Promise<string> {
	try {
		await env.DB.prepare(sql)
			.bind(...values)
			.run();
		return "";
	} catch (error) {
		let message = "";
		for (let at: unknown = error; at instanceof Error; at = at.cause) message += ` ${at.message}`;
		return message;
	}
}

const BEFORE = [
	"insert into organisations (id, name, slug, created_at, updated_at) values ('o', 'Acme', 'acme', 0, 0)",
	"insert into organisations (id, name, slug, created_at, updated_at) values ('o2', 'Globex', 'globex', 0, 0)",
	"insert into users (id, name, email, email_verified, created_at, updated_at) values ('u', 'Ada', 'ada@example.com', 1, 0, 0)",
	"insert into users (id, name, email, email_verified, created_at, updated_at) values ('u2', 'Bea', 'bea@example.com', 1, 0, 0)",
	"insert into projects (id, organisation_id, name, name_key, created_at, updated_at) values ('p', 'o', 'P', 'p', 0, 0)",
	"insert into teams (id, organisation_id, name, name_key, created_at, updated_at) values ('t', 'o', 'Gate', 'gate', 0, 0)",
	"insert into time_entries (id, organisation_id, user_id, project_id, started_at, ended_at, spent_on, created_at, updated_at) values ('e', 'o', 'u', 'p', 1000, 61000, '2026-10-01', 0, 0)",
];

/** A database at this migration, holding what the release before it wrote. */
async function migrated() {
	await reset();
	await applyD1Migrations(env.DB, MIGRATIONS.slice(0, index));
	await env.DB.batch(BEFORE.map((sql) => env.DB.prepare(sql)));
	await applyD1Migrations(env.DB, MIGRATIONS.slice(0, index + 1));
}

const RECORD =
	"insert into attendance_records (id, organisation_id, user_id, spent_on, in_at, out_at, in_captured_at, out_captured_at, in_via, out_via, created_at, updated_at) values (?, ?, ?, '2026-11-11', ?, ?, ?, ?, ?, ?, 0, 0)";
const open = (id: string, organisation = "o", user = "u", inAt = 1000) =>
	refusal(RECORD, id, organisation, user, inAt, null, inAt, null, "web", null);

describe("migration 0056_clocking", () => {
	it("is the migration after 0055, and only adds: nothing is dropped, renamed, rebuilt or rewritten", () => {
		expect(MIGRATIONS[index - 1]?.name).toBe("0055_sites.sql");
		const statements = (MIGRATIONS[index]?.queries ?? [])
			.map((query) => query.replace(/--.*$/gm, "").trim().replace(/\s+/g, " "))
			.filter((statement) => statement !== "");
		const kinds = statements.map((statement) => statement.split(" ").slice(0, 2).join(" "));
		expect(new Set(kinds)).toEqual(
			new Set(["CREATE TABLE", "CREATE UNIQUE", "CREATE INDEX", "ALTER TABLE", "CREATE TRIGGER"]),
		);
		expect(
			statements
				.filter((s) => s.startsWith("ALTER TABLE"))
				.map((s) => s.split(" ").slice(0, 5).join(" ")),
		).toEqual([
			"ALTER TABLE `organisations` ADD `clocking`",
			"ALTER TABLE `organisations` ADD `clocking_from`",
			"ALTER TABLE `teams` ADD `clocks_from`",
			"ALTER TABLE `time_entries` ADD `times_from`",
			"ALTER TABLE `time_entries` ADD `attendance_id`",
		]);
		for (const statement of statements) {
			expect(statement).not.toMatch(/\b(DROP|RENAME|DELETE FROM|UPDATE `|INSERT INTO)\b/i);
		}
	});

	it("on a database that holds organisations, teams and entries, turns clocking on for nobody and touches no entry", async () => {
		await migrated();
		expect(await row("select clocking, clocking_from from organisations where id = 'o'")).toEqual({
			clocking: "off",
			clocking_from: null,
		});
		expect(await value("select clocks_from from teams where id = 't'")).toBeNull();
		expect(
			await row("select attendance_id, times_from, ended_at from time_entries where id = 'e'"),
		).toEqual({ attendance_id: null, times_from: "unknown", ended_at: 61000 });
		expect(await value("select count(*) from attendance_records")).toBe(0);

		// The release before this one names none of the columns, and still writes the three tables.
		expect(
			await refusal(
				"insert into organisations (id, name, slug, created_at, updated_at) values ('o3', 'Initech', 'initech', 0, 0)",
			),
		).toBe("");
		expect(
			await refusal(
				"insert into time_entries (id, organisation_id, user_id, project_id, started_at, ended_at, spent_on, created_at, updated_at) values ('e2', 'o', 'u', 'p', 2000, 62000, '2026-10-02', 0, 0)",
			),
		).toBe("");
		expect(await value("select clocking from organisations where id = 'o3'")).toBe("off");
		expect(await value("select times_from from time_entries where id = 'e2'")).toBe("unknown");
	});
});

describe("the rules the database holds", () => {
	it("clocking is off, teams or everyone, and everyone has its day", async () => {
		await migrated();
		expect(
			await refusal("update organisations set clocking = 'sometimes' where id = 'o'"),
		).toContain("organisations_clocking_known");
		expect(
			await refusal("update organisations set clocking = 'everyone' where id = 'o'"),
		).toContain("organisations_clocking_everyone_has_day");
		expect(
			await refusal(
				"update organisations set clocking = 'everyone', clocking_from = '2026-11-01' where id = 'o'",
			),
		).toBe("");
		expect(await refusal("update organisations set clocking = 'teams' where id = 'o2'")).toBe("");
	});

	it("an entry's times come from one of the five", async () => {
		await migrated();
		expect(
			await refusal("update time_entries set times_from = 'guessed' where id = 'e'"),
		).toContain("time_entries_times_from_known");
		for (const from of ["timer", "set", "typed", "import", "unknown"]) {
			expect(await refusal("update time_entries set times_from = ? where id = 'e'", from)).toBe("");
		}
	});

	it("a person is clocked in once at most in an organisation, and again once clocked out", async () => {
		await migrated();
		expect(await open("r1")).toBe("");
		expect(await open("r2", "o", "u", 2000)).toContain("UNIQUE");
		// Another person, and the same person in another organisation, are apart.
		expect(await open("r3", "o", "u2")).toBe("");
		expect(await open("r4", "o2", "u")).toBe("");
		expect(
			await refusal(
				"update attendance_records set out_at = 5000, out_captured_at = 5000, out_via = 'web' where id = 'r1'",
			),
		).toBe("");
		expect(await open("r5", "o", "u", 6000)).toBe("");
	});

	it.each([
		["attendance_records_out_after_in", [1000, 1000, 1000, 1000, "web", "web"]],
		["attendance_records_out_after_in", [1000, 999, 1000, 999, "web", "web"]],
		["attendance_records_a_day_at_most", [1000, 86_401_001, 1000, 86_401_001, "web", "web"]],
		["attendance_records_out_whole", [1000, 5000, 1000, 5000, "web", null]],
		["attendance_records_out_whole", [1000, null, 1000, null, "web", "web"]],
		["attendance_records_in_via_known", [1000, null, 1000, null, "watch", null]],
		["attendance_records_out_via_known", [1000, 5000, 1000, 5000, "web", "watch"]],
	] as const)(
		"%s refuses %o",
		async (check, [inAt, outAt, inCaptured, outCaptured, inVia, outVia]) => {
			await migrated();
			expect(
				await refusal(RECORD, "r", "o", "u", inAt, outAt, inCaptured, outCaptured, inVia, outVia),
			).toContain(check);
			expect(await value("select count(*) from attendance_records")).toBe(0);
		},
	);

	it("takes a record of exactly a day, each way of capture, and each location result; refuses any other", async () => {
		await migrated();
		expect(
			await refusal(RECORD, "r", "o", "u", 1000, 86_401_000, 1000, 86_401_000, "phone", "system"),
		).toBe("");
		for (const via of ["web", "phone", "kiosk", "manager", "system"]) {
			expect(await refusal("update attendance_records set in_via = ? where id = 'r'", via)).toBe(
				"",
			);
		}
		expect(
			await row("select in_location, out_location, closed_by_system from attendance_records"),
		).toEqual({
			in_location: "not-asked",
			out_location: "not-asked",
			closed_by_system: 0,
		});
		for (const result of ["inside", "outside", "rough", "refused", "unavailable", "not-asked"]) {
			expect(
				await refusal("update attendance_records set in_location = ? where id = 'r'", result),
			).toBe("");
		}
		expect(
			await refusal("update attendance_records set in_location = 'near' where id = 'r'"),
		).toContain("attendance_records_in_location_known");
		expect(
			await refusal("update attendance_records set out_location = 'near' where id = 'r'"),
		).toContain("attendance_records_out_location_known");
	});

	it("a record's site is a site of its own organisation", async () => {
		await migrated();
		await env.DB.prepare(
			"insert into sites (id, organisation_id, name, name_key, created_at, updated_at) values ('s2', 'o2', 'Yard', 'yard', 0, 0)",
		).run();
		expect(await open("r1")).toBe("");
		expect(await refusal("update attendance_records set site_id = 's2' where id = 'r1'")).toContain(
			"FOREIGN KEY",
		);
		expect(
			await refusal("update attendance_records set site_id = 'nowhere' where id = 'r1'"),
		).toContain("FOREIGN KEY");
	});

	it("a break is taken one at a time, ends after it starts, and belongs to a record of its organisation", async () => {
		await migrated();
		await open("r1");
		const BREAK =
			"insert into attendance_breaks (id, organisation_id, attendance_id, started_at, ended_at, via, created_at) values (?, ?, ?, ?, ?, 'web', 0)";
		expect(await refusal(BREAK, "b1", "o", "r1", 2000, null)).toBe("");
		expect(await refusal(BREAK, "b2", "o", "r1", 3000, null)).toContain("UNIQUE");
		expect(await refusal("update attendance_breaks set ended_at = 2000 where id = 'b1'")).toContain(
			"attendance_breaks_ends_after_start",
		);
		expect(await refusal("update attendance_breaks set ended_at = 2500 where id = 'b1'")).toBe("");
		expect(await refusal(BREAK, "b3", "o", "r1", 3000, null)).toBe("");
		expect(await refusal(BREAK, "b4", "o2", "r1", 9000, 9500)).toContain("FOREIGN KEY");
		expect(
			await refusal(
				"insert into attendance_breaks (id, organisation_id, attendance_id, started_at, ended_at, via, created_at) values ('b5', 'o', 'r1', 9000, 9500, 'watch', 0)",
			),
		).toContain("attendance_breaks_via_known");
	});

	it("an entry's attendance record is its own person's, in its own organisation", async () => {
		await migrated();
		await open("mine");
		await open("hers", "o", "u2");
		await open("theirs", "o2", "u");
		const message = "an entry's attendance record is its own person's";
		expect(await refusal("update time_entries set attendance_id = 'mine' where id = 'e'")).toBe("");
		expect(
			await refusal("update time_entries set attendance_id = 'hers' where id = 'e'"),
		).toContain(message);
		expect(
			await refusal("update time_entries set attendance_id = 'theirs' where id = 'e'"),
		).toContain(message);
		expect(
			await refusal("update time_entries set attendance_id = 'none' where id = 'e'"),
		).toContain(message);
		expect(
			await refusal(
				"insert into time_entries (id, organisation_id, user_id, project_id, started_at, ended_at, spent_on, attendance_id, created_at, updated_at) values ('e3', 'o', 'u', 'p', 2000, 62000, '2026-10-02', 'hers', 0, 0)",
			),
		).toContain(message);
		expect(await value("select attendance_id from time_entries where id = 'e'")).toBe("mine");
	});
});
