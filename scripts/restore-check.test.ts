import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";

// Every reading starts Wrangler twice, and a comparison makes two readings.
vi.setConfig({ testTimeout: 60_000 });

// Two local databases, each built from the committed migrations and given the
// same rows, as a database and its restored copy would be. Each test damages
// the copy in one way, in its file, and the copy is put back afterwards.

const repository = fileURLToPath(new URL("..", import.meta.url));
const directory = mkdtempSync(join(tmpdir(), "restore-check-"));
const config = join(directory, "wrangler.jsonc");
const state = join(directory, "state");
const files = join(state, "v3/d1/miniflare-D1DatabaseObject");
const reading = join(directory, "reading.json");

/** Two organisations, so a sum over every entry is not the sum of one. */
const ROWS = [
	"INSERT INTO organisations (id, name, slug, created_at, updated_at) VALUES ('org-1', 'Acme Works', 'acme', 0, 0), ('org-2', 'Other Works', 'other', 0, 0);",
	"INSERT INTO users (id, name, email, created_at, updated_at) VALUES ('user-1', 'Ada Example', 'ada@example.org', 0, 0);",
	"INSERT INTO projects (id, organisation_id, name, name_key, created_at, updated_at) VALUES ('project-1', 'org-1', 'One', 'one', 0, 0), ('project-2', 'org-2', 'Two', 'two', 0, 0);",
	// 90 minutes, 30 minutes and one still running for org-1; 10 minutes for org-2.
	"INSERT INTO time_entries (id, organisation_id, user_id, project_id, started_at, ended_at, spent_on, created_at, updated_at) VALUES ('entry-1', 'org-1', 'user-1', 'project-1', 0, 5400000, '1970-01-01', 0, 0), ('entry-2', 'org-1', 'user-1', 'project-1', 7200000, 9000000, '1970-01-01', 0, 0), ('entry-3', 'org-1', 'user-1', 'project-1', 10800000, NULL, '1970-01-01', 0, 0), ('entry-4', 'org-2', 'user-1', 'project-2', 0, 600000, '1970-01-01', 0, 0);",
].join("\n");

/** Nothing of this machine's Cloudflare account, and no question asked of a person. */
const env = { PATH: process.env.PATH, HOME: directory, CI: "true", WRANGLER_SEND_METRICS: "false" };

function wrangler(...args: string[]) {
	const result = spawnSync(
		join(repository, "node_modules/.bin/wrangler"),
		["d1", ...args, "--local", "--config", config, "--persist-to", state],
		{ cwd: repository, encoding: "utf8", env },
	);
	if (result.status !== 0) throw new Error(`wrangler d1 ${args.join(" ")}: ${result.stdout}`);
}

function restoreCheck(...args: string[]) {
	const result = spawnSync(
		process.execPath,
		["scripts/restore-check.ts", "--config", config, "--persist-to", state, ...args],
		{ cwd: repository, encoding: "utf8", env },
	);
	return { status: result.status, out: result.stdout, lines: result.stdout.trim().split("\n") };
}

/** The copy's file, and its bytes as built. */
let copyFile = "";
let asBuilt: Buffer;

/** Changes the copy in its file, where a foreign key can be broken as a bad restore would break it. */
function damage(sql: string) {
	const database = new DatabaseSync(copyFile);
	// The checkpoint folds the write-ahead log into the file, so the file is the whole database.
	database.exec(`PRAGMA foreign_keys = OFF; ${sql}; PRAGMA wal_checkpoint(TRUNCATE);`);
	database.close();
}

beforeAll(() => {
	const migrations = join(repository, "migrations");
	writeFileSync(
		config,
		JSON.stringify({
			name: "restore-check-test",
			compatibility_date: "2026-11-09",
			d1_databases: [
				{
					binding: "SOURCE",
					database_name: "source",
					database_id: "11111111-1111-4111-8111-111111111111",
					migrations_dir: migrations,
				},
				{
					binding: "COPY",
					database_name: "copy",
					database_id: "22222222-2222-4222-8222-222222222222",
					migrations_dir: migrations,
				},
			],
		}),
	);
	const seed = join(directory, "seed.sql");
	writeFileSync(seed, ROWS);

	wrangler("migrations", "apply", "source");
	wrangler("execute", "source", "--file", seed);
	// Wrangler keeps each local database in a file of its own, named by a hash.
	const before = readdirSync(files);
	wrangler("migrations", "apply", "copy");
	wrangler("execute", "copy", "--file", seed);
	const added = readdirSync(files).filter(
		(name) => name.endsWith(".sqlite") && !before.includes(name),
	);
	if (added.length !== 1) throw new Error(`expected one new database file, found ${added.length}`);
	copyFile = join(files, added[0] ?? "");
	damage("SELECT 1");
	asBuilt = readFileSync(copyFile);
}, 120_000);

afterEach(() => {
	writeFileSync(copyFile, asBuilt);
	rmSync(`${copyFile}-wal`, { force: true });
	rmSync(`${copyFile}-shm`, { force: true });
});

afterAll(() => {
	rmSync(directory, { recursive: true });
});

const between = ["--source", "source", "--copy", "copy", "--organisation", "acme"];

it("passes every check on a whole copy, and prints counts and no row", () => {
	const { status, out, lines } = restoreCheck(...between);

	expect(lines).toEqual([
		expect.stringMatching(/^ok {3}tables: all \d+ of the last snapshot exist in the copy$/),
		expect.stringMatching(/^ok {3}rows: \d+ tables have equal counts, \d+ rows in all$/),
		expect.stringMatching(/^ok {3}migrations: the same \d+ applied in both$/),
		"ok   foreign keys: the check of the copy finds nothing",
		"ok   organisation: 3 entries and 120 minutes in both",
	]);
	expect(status).toBe(0);
	expect(out).not.toMatch(/acme|Acme|Ada|example\.org|org-1|entry-/);
});

it("fails on a copy with a row removed, and names the table and the counts", () => {
	damage("DELETE FROM time_entries WHERE id = 'entry-2'");

	const { status, lines } = restoreCheck(...between);

	expect(status).toBe(1);
	expect(lines).toContainEqual(
		expect.stringMatching(/^FAIL rows: 1 of \d+ tables differ: time_entries \(source 4, copy 3\)$/),
	);
	expect(lines).toContain(
		"FAIL organisation: source 3 entries and 120 minutes, copy 2 entries and 90 minutes",
	);
	expect(lines.filter((line) => line.startsWith("ok "))).toHaveLength(3);
});

it("fails on a copy whose minutes differ though its rows are all there", () => {
	damage("UPDATE time_entries SET ended_at = ended_at - 60000 WHERE id = 'entry-1'");

	const { status, lines } = restoreCheck(...between);

	expect(status).toBe(1);
	expect(lines).toContain(
		"FAIL organisation: source 3 entries and 120 minutes, copy 3 entries and 119 minutes",
	);
	expect(lines.filter((line) => line.startsWith("FAIL"))).toHaveLength(1);
});

it("fails on a copy with a table of the last snapshot missing", () => {
	damage("DROP TABLE pins");

	const { status, lines } = restoreCheck(...between);

	expect(status).toBe(1);
	expect(lines).toContainEqual(
		expect.stringMatching(/^FAIL tables: 1 of \d+ missing from the copy: pins$/),
	);
	expect(lines).toContainEqual(expect.stringMatching(/pins \(source 0, copy no table\)$/));
});

it("fails on a copy whose applied migrations are another list", () => {
	damage("DELETE FROM d1_migrations WHERE id = (SELECT MAX(id) FROM d1_migrations)");

	const { status, lines } = restoreCheck(...between);

	expect(status).toBe(1);
	expect(lines).toContainEqual(
		expect.stringMatching(/^FAIL migrations: the lists differ \(source (\d+), copy \d+\)$/),
	);
});

it("fails on a copy in which a row points at a row that is not there", () => {
	damage("DELETE FROM users WHERE id = 'user-1'");

	const { status, lines } = restoreCheck(...between);

	expect(status).toBe(1);
	expect(lines).toContain("FAIL foreign keys: 4 rows of the copy point at a row that is not there");
});

it("fails when the organisation named is in neither database", () => {
	const { status, lines } = restoreCheck(
		"--source",
		"source",
		"--copy",
		"copy",
		"--organisation",
		"nobody",
	);

	expect(status).toBe(1);
	expect(lines.at(-1)).toMatch(/^FAIL organisation: the name given is that of 0 organisations/);
});

it("compares a copy with a reading of the source saved earlier, as the runbook does", () => {
	const saved = restoreCheck("--source", "source", "--organisation", "org-1", "--save", reading);
	expect(saved.status).toBe(0);
	expect(readFileSync(reading, "utf8")).not.toMatch(/acme|Acme|Ada|example\.org|org-1|entry-/);

	const whole = restoreCheck(
		"--source-reading",
		reading,
		"--copy",
		"copy",
		"--organisation",
		"acme",
	);
	expect(whole.status).toBe(0);
	expect(whole.lines).toHaveLength(5);

	damage("DELETE FROM time_entries WHERE id = 'entry-4'");
	const short = restoreCheck(
		"--source-reading",
		reading,
		"--copy",
		"copy",
		"--organisation",
		"acme",
	);
	expect(short.status).toBe(1);
	expect(short.lines).toContainEqual(expect.stringMatching(/time_entries \(source 4, copy 3\)$/));
});

it("reads the databases and the organisation from the environment, and answers 2 when one is missing", () => {
	const named = spawnSync(
		process.execPath,
		["scripts/restore-check.ts", "--config", config, "--persist-to", state],
		{
			cwd: repository,
			encoding: "utf8",
			env: { ...env, RESTORE_SOURCE: "source", RESTORE_COPY: "copy", RESTORE_ORGANISATION: "acme" },
		},
	);
	expect(named.status).toBe(0);

	const unnamed = restoreCheck("--source", "source", "--copy", "copy");
	expect(unnamed.status).toBe(2);
	expect(unnamed.out).toBe("");

	const unknown = restoreCheck(
		"--source",
		"source",
		"--copy",
		"elsewhere",
		"--organisation",
		"acme",
	);
	expect(unknown.status).toBe(2);
});
