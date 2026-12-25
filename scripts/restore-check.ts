// Proves that one D1 database is a whole copy of another (TS-163,
// docs/operations.md, "Restoring the database"). It prints one line a check
// and exits 1 if any check fails:
//
//   tables       every table of the last snapshot in migrations/meta exists in the copy
//   rows         every table has the same number of rows in both
//   migrations   the applied migrations are the same list in both
//   foreign keys a foreign-key check of the copy finds nothing
//   organisation one named organisation has the same count of entries and the
//                same sum of their minutes in both
//
// It prints counts and the names of tables, never a row. The databases and the
// organisation come from its arguments or the environment, never from this
// repository:
//
//   node scripts/restore-check.ts --source <database> --copy <database> --organisation <slug or id>
//
//   --source        or RESTORE_SOURCE: the database that was copied
//   --copy          or RESTORE_COPY: the copy
//   --organisation  or RESTORE_ORGANISATION: the slug or the id of one organisation
//   --remote        read the databases at Cloudflare. Without it the script reads
//                   local databases only, which is how its test runs it.
//   --config        a Wrangler configuration. A local database must be named in
//                   it; with --remote, Wrangler looks up at Cloudflare a name
//                   or an id the file does not hold
//   --persist-to    where the local databases are kept (without --remote)
//   --save <file>   with --source alone: write what was read of the source to a
//                   file, counts and names only, and check nothing
//   --source-reading <file>  in place of --source: compare the copy with a file
//                   that --save wrote
//
// A source that is still written to moves on after it is copied, so the runbook
// saves the reading of production just before the export and compares the copy
// with that.
//
// It reads through `wrangler d1 execute <database> --json`, one process a
// question, and writes nothing to either database. Exit 2 means it could not
// read: wrong arguments, or Wrangler failed.

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const repository = fileURLToPath(new URL("..", import.meta.url));

/** What is read of one database: counts and names, no row. */
interface Reading {
	/** Each table with its number of rows. */
	tables: Record<string, number>;
	/** The applied migrations in the order they were applied; null if the database keeps no list. */
	migrations: string[] | null;
	/** How many organisations the given slug or id names: 1, or the name is wrong. */
	organisations: number;
	/** The organisation's time entries. */
	entries: number;
	/** The sum of the minutes of its entries that have ended. */
	minutes: number;
	/** Rows that point at a row which is not there. */
	foreignKeyViolations: number;
}

class Unreadable extends Error {}

function fail(message: string): never {
	throw new Unreadable(message);
}

const { values: options } = parseArgs({
	options: {
		source: { type: "string" },
		copy: { type: "string" },
		organisation: { type: "string" },
		remote: { type: "boolean", default: false },
		config: { type: "string" },
		"persist-to": { type: "string" },
		save: { type: "string" },
		"source-reading": { type: "string" },
	},
});

/** The rows each statement of `sql` returns from `database`. */
function ask(database: string, sql: string): Record<string, unknown>[][] {
	const args = ["d1", "execute", database, "--json", "--command", sql];
	args.push(options.remote ? "--remote" : "--local");
	if (options.config) args.push("--config", options.config);
	if (options["persist-to"] && !options.remote) args.push("--persist-to", options["persist-to"]);
	const result = spawnSync(join(repository, "node_modules/.bin/wrangler"), args, {
		cwd: repository,
		encoding: "utf8",
		maxBuffer: 64 * 1024 * 1024,
	});
	let answer: unknown;
	try {
		answer = JSON.parse(result.stdout);
	} catch {
		fail(`wrangler did not answer for ${database}: ${(result.stderr || result.stdout).trim()}`);
	}
	if (result.status !== 0 || !Array.isArray(answer)) {
		// Wrangler's own account of a failure, when it gives one as JSON.
		fail(`wrangler could not read ${database}: ${JSON.stringify(answer)} ${result.stderr.trim()}`);
	}
	return answer.map(
		(statement: { results?: Record<string, unknown>[] }) => statement.results ?? [],
	);
}

function read(database: string, organisation: string): Reading {
	// SQLite's own tables and D1's are not the application's.
	const [named = []] = ask(
		database,
		"SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY name",
	);
	const names = named.map((row) => String(row.name));
	const has = (table: string) => names.includes(table);
	const one = `'${organisation.replaceAll("'", "''")}'`;

	const statements = names.map(
		(name) => `SELECT COUNT(*) AS n FROM "${name.replaceAll('"', '""')}"`,
	);
	statements.push("PRAGMA foreign_key_check");
	if (has("d1_migrations")) statements.push("SELECT name FROM d1_migrations ORDER BY id");
	if (has("organisations")) {
		statements.push(`SELECT COUNT(*) AS n FROM organisations WHERE slug = ${one} OR id = ${one}`);
	}
	if (has("organisations") && has("time_entries")) {
		statements.push(
			`SELECT COUNT(*) AS entries, COALESCE(SUM((ended_at - started_at) / 60000), 0) AS minutes FROM time_entries WHERE organisation_id IN (SELECT id FROM organisations WHERE slug = ${one} OR id = ${one})`,
		);
	}
	const answers = ask(database, statements.join("; "));
	if (answers.length !== statements.length) {
		fail(`${database} answered ${answers.length} of ${statements.length} questions`);
	}

	const tables: Record<string, number> = {};
	for (const name of names) tables[name] = Number(answers.shift()?.[0]?.n);
	const foreignKeyViolations = answers.shift()?.length ?? 0;
	const migrations = has("d1_migrations")
		? (answers.shift() ?? []).map((row) => String(row.name))
		: null;
	const organisations = has("organisations") ? Number(answers.shift()?.[0]?.n) : 0;
	const sums = answers.shift()?.[0];
	return {
		tables,
		migrations,
		organisations,
		entries: Number(sums?.entries ?? 0),
		minutes: Number(sums?.minutes ?? 0),
		foreignKeyViolations,
	};
}

/** The tables of the last snapshot drizzle-kit wrote: what the schema is at this commit. */
function expectedTables(): string[] {
	const meta = join(repository, "migrations/meta");
	const journal = JSON.parse(readFileSync(join(meta, "_journal.json"), "utf8"));
	const last: string | undefined = journal.entries.at(-1)?.tag;
	if (!last) fail("migrations/meta/_journal.json names no migration");
	const snapshot = JSON.parse(
		readFileSync(join(meta, `${last.slice(0, 4)}_snapshot.json`), "utf8"),
	);
	return Object.keys(snapshot.tables).sort();
}

/** At most five names, then how many more. */
function some(names: string[]): string {
	const shown = names.slice(0, 5).join(", ");
	return names.length > 5 ? `${shown} and ${names.length - 5} more` : shown;
}

function compare(source: Reading, copy: Reading): boolean {
	let passed = true;
	const line = (ok: boolean, check: string, detail: string) => {
		passed &&= ok;
		process.stdout.write(`${ok ? "ok  " : "FAIL"} ${check}: ${detail}\n`);
	};

	const expected = expectedTables();
	const missing = expected.filter((table) => !(table in copy.tables));
	line(
		missing.length === 0,
		"tables",
		missing.length === 0
			? `all ${expected.length} of the last snapshot exist in the copy`
			: `${missing.length} of ${expected.length} missing from the copy: ${some(missing)}`,
	);

	const every = [...new Set([...Object.keys(source.tables), ...Object.keys(copy.tables)])].sort();
	const count = (rows: number | undefined) => (rows === undefined ? "no table" : String(rows));
	const unequal = every
		.filter((table) => source.tables[table] !== copy.tables[table])
		.map(
			(table) =>
				`${table} (source ${count(source.tables[table])}, copy ${count(copy.tables[table])})`,
		);
	const rows = Object.values(copy.tables).reduce((sum, n) => sum + n, 0);
	line(
		unequal.length === 0 && every.length > 0,
		"rows",
		unequal.length === 0
			? `${every.length} tables have equal counts, ${rows} rows in all`
			: `${unequal.length} of ${every.length} tables differ: ${some(unequal)}`,
	);

	const same =
		source.migrations !== null &&
		copy.migrations !== null &&
		source.migrations.length === copy.migrations.length &&
		source.migrations.every((name, index) => name === copy.migrations?.[index]);
	const applied = (list: string[] | null) => (list === null ? "no list" : String(list.length));
	line(
		same,
		"migrations",
		same
			? `the same ${applied(source.migrations)} applied in both`
			: `the lists differ (source ${applied(source.migrations)}, copy ${applied(copy.migrations)})`,
	);

	line(
		copy.foreignKeyViolations === 0,
		"foreign keys",
		copy.foreignKeyViolations === 0
			? "the check of the copy finds nothing"
			: `${copy.foreignKeyViolations} rows of the copy point at a row that is not there`,
	);

	const found = source.organisations === 1 && copy.organisations === 1;
	const equal = found && source.entries === copy.entries && source.minutes === copy.minutes;
	line(
		equal,
		"organisation",
		!found
			? `the name given is that of ${source.organisations} organisations in the source and ${copy.organisations} in the copy; it must be one in each`
			: equal
				? `${copy.entries} entries and ${copy.minutes} minutes in both`
				: `source ${source.entries} entries and ${source.minutes} minutes, copy ${copy.entries} entries and ${copy.minutes} minutes`,
	);

	return passed;
}

function main(): number {
	const sourceName = options.source ?? process.env.RESTORE_SOURCE;
	const copyName = options.copy ?? process.env.RESTORE_COPY;
	const organisation = options.organisation ?? process.env.RESTORE_ORGANISATION;
	const readingFile = options["source-reading"];
	if (!organisation) fail("name one organisation: --organisation or RESTORE_ORGANISATION");

	if (options.save) {
		if (!sourceName) fail("name the database to read: --source or RESTORE_SOURCE");
		const reading = read(sourceName, organisation);
		if (reading.organisations !== 1) {
			fail(`the name given is that of ${reading.organisations} organisations; it must be one`);
		}
		writeFileSync(options.save, `${JSON.stringify(reading, null, "\t")}\n`);
		const rows = Object.values(reading.tables).reduce((sum, n) => sum + n, 0);
		process.stdout.write(
			`read ${Object.keys(reading.tables).length} tables, ${rows} rows in all, ${reading.migrations?.length ?? 0} migrations\n`,
		);
		return 0;
	}

	if (!readingFile && !sourceName) {
		fail("name the database that was copied: --source, RESTORE_SOURCE or --source-reading");
	}
	if (!copyName) fail("name the copy: --copy or RESTORE_COPY");
	let source: Reading;
	if (readingFile) {
		source = JSON.parse(readFileSync(readingFile, "utf8"));
		if (typeof source?.tables !== "object" || source.tables === null) {
			fail(`${readingFile} is not a reading that --save wrote`);
		}
	} else {
		source = read(sourceName ?? "", organisation);
	}
	return compare(source, read(copyName, organisation)) ? 0 : 1;
}

try {
	process.exitCode = main();
} catch (error) {
	if (!(error instanceof Unreadable)) throw error;
	process.stderr.write(`restore-check: ${error.message}\n`);
	process.exitCode = 2;
}
