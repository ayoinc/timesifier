import { applyD1Migrations, type D1Migration, reset } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

// Migrations 0051_leave_requests_outlive_membership and
// 0052_work_requests_outlive_membership (TS-150, decision 86) make each table
// again so that `user_id` refers to the person's account rather than their
// membership, and leaving no longer deletes their requests. Each migration's
// statements run over a copy built up to the migration before it, with
// requests of every status in two organisations; then every row, column,
// index, CHECK and reference is compared with what was there, the membership's
// reference alone having become the account's. Then a member leaves and their
// requests stay.

const MIGRATIONS = (env as Cloudflare.Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS;
const STATUSES = ["pending", "approved", "refused", "withdrawn", "cancelled"];

const all = async (sql: string, ...binds: unknown[]) =>
	(
		await env.DB.prepare(sql)
			.bind(...binds)
			.all<Record<string, unknown>>()
	).results;

/** The message of the error a promise rejects with, or null when it resolves. */
async function refusal(promise: Promise<unknown>): Promise<string | null> {
	try {
		await promise;
		return null;
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
}

/** Two organisations made by SQL, each with Grace, Mona and Ada as members. */
async function seedPeople() {
	const statements: D1PreparedStatement[] = [];
	for (const org of ["acme", "kiwi"]) {
		statements.push(
			env.DB.prepare(
				"insert into organisations (id, name, slug, created_at, updated_at) values (?, ?, ?, 0, 0)",
			).bind(org, org, org),
		);
		for (const person of ["grace", "mona", "ada"]) {
			const userId = `${org}-${person}`;
			statements.push(
				env.DB.prepare(
					"insert into users (id, name, email, email_verified, created_at, updated_at) values (?, ?, ?, 1, 0, 0)",
				).bind(userId, userId, `${userId}@example.com`),
				env.DB.prepare(
					"insert into memberships (id, organisation_id, user_id, role, created_at, updated_at) values (?, ?, ?, ?, 0, 0)",
				).bind(`m-${userId}`, org, userId, person === "ada" ? "owner" : "member"),
			);
		}
	}
	await env.DB.batch(statements);
}

/** Every row, column, index, reference and CHECK of `table`. */
async function shape(table: string) {
	const [made] = await all(
		"select sql from sqlite_master where type = 'table' and name = ?",
		table,
	);
	const checks = [...String(made?.sql).matchAll(/CONSTRAINT "([^"]+)" CHECK\((.*)\)/g)].map(
		([, name, rule]) => [name, rule?.replaceAll(`"${table}".`, "")],
	);
	return {
		rows: await all(`select * from ${table} order by id`),
		columns: await all(`select * from pragma_table_info('${table}')`),
		indexes: await all(
			`select name, sql from sqlite_master where type = 'index' and tbl_name = ? and sql is not null order by name`,
			table,
		),
		references: await all(
			`select "table", "from", "to", on_update, on_delete from pragma_foreign_key_list('${table}') order by "table", "from"`,
		),
		checks,
	};
}

/** Each rebuild, with how its copy is filled. */
const REBUILDS = [
	{
		migration: "0051_leave_requests_outlive_membership.sql",
		table: "leave_requests",
		async seed() {
			const kinds = await all("select id, organisation_id from leave_kinds order by id");
			const writes: D1PreparedStatement[] = [];
			let n = 0;
			for (const kind of kinds) {
				const org = String(kind.organisation_id);
				for (const status of STATUSES) {
					for (const person of ["grace", "mona"]) {
						n += 1;
						const decided = status === "pending" ? null : `${org}-ada`;
						writes.push(
							env.DB.prepare(
								"insert into leave_requests (id, organisation_id, user_id, kind_id, starts_on, ends_on, starts_half, ends_half, status, note, decided_by, decided_at, comment, created_at, updated_at, notice_days, short_notice, notice_reason) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
							).bind(
								`r${String(n).padStart(3, "0")}`,
								org,
								`${org}-${person}`,
								kind.id,
								"2026-04-01",
								n % 2 === 0 ? "2026-04-03" : "2026-04-01",
								n % 3 === 0 ? 1 : 0,
								n % 4 === 0 ? 1 : 0,
								status,
								n % 3 === 0 ? null : `Note ${n}`,
								decided,
								decided ? 1_700_000_000_000 + n : null,
								decided ? `Comment ${n}` : null,
								1_600_000_000_000 + n,
								1_650_000_000_000 + n,
								n - 5,
								n % 5 === 0 ? 1 : 0,
								n % 5 === 0 ? `Reason ${n}` : null,
							),
						);
					}
				}
			}
			await env.DB.batch(writes);
			return n;
		},
	},
	{
		migration: "0052_work_requests_outlive_membership.sql",
		table: "work_requests",
		async seed() {
			const writes: D1PreparedStatement[] = [];
			let n = 0;
			for (const org of ["acme", "kiwi"]) {
				for (const kind of ["overtime", "weekend", "holiday"]) {
					for (const status of STATUSES) {
						for (const person of ["grace", "mona"]) {
							n += 1;
							const decided = status === "pending" ? null : `${org}-ada`;
							writes.push(
								env.DB.prepare(
									"insert into work_requests (id, organisation_id, user_id, kind, starts_on, ends_on, minutes_per_day, reason, status, decided_by, decided_at, comment, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
								).bind(
									`w${String(n).padStart(3, "0")}`,
									org,
									`${org}-${person}`,
									kind,
									"2026-04-04",
									n % 2 === 0 ? "2026-04-05" : "2026-04-04",
									30 * (n % 8) + 30,
									n % 3 === 0 ? null : `Reason ${n}`,
									status,
									decided,
									decided ? 1_700_000_000_000 + n : null,
									decided ? `Comment ${n}` : null,
									1_600_000_000_000 + n,
									1_650_000_000_000 + n,
								),
							);
						}
					}
				}
			}
			await env.DB.batch(writes);
			return n;
		},
	},
] as const;

describe.each(REBUILDS)("$migration", ({ migration, table, seed }) => {
	const at = () => MIGRATIONS.findIndex((m) => m.name === migration);

	beforeEach(async () => {
		await reset();
		expect(at()).toBeGreaterThan(0);
		await applyD1Migrations(env.DB, MIGRATIONS.slice(0, at()));
		await seedPeople();
	});

	it("runs over a copy holding requests, and loses nothing: only the membership's reference becomes the account's", async () => {
		const seeded = await seed();
		const before = await shape(table);
		expect(before.rows).toHaveLength(seeded);
		expect(before.references).toContainEqual({
			table: "memberships",
			from: "organisation_id",
			to: "organisation_id",
			on_update: "NO ACTION",
			on_delete: "CASCADE",
		});

		await applyD1Migrations(env.DB, MIGRATIONS.slice(0, at() + 1));
		const after = await shape(table);

		expect(after.rows).toEqual(before.rows);
		expect(after.columns).toEqual(before.columns);
		expect(after.indexes).toEqual(before.indexes);
		expect(after.checks).toEqual(before.checks);
		expect(after.references).toEqual(
			[
				...before.references.filter((r) => r.table !== "memberships"),
				{ table: "users", from: "user_id", to: "id", on_update: "NO ACTION", on_delete: "CASCADE" },
			].sort((a, b) => `${a.table}.${a.from}`.localeCompare(`${b.table}.${b.from}`)),
		);
		expect(
			await all(
				"select count(*) as n from sqlite_master where instr(name, '__new_') or instr(sql, '__new_')",
			),
		).toEqual([{ n: 0 }]);
		expect(await all("select * from pragma_foreign_key_check")).toEqual([]);
	});

	it("keeps a removed member's requests, refuses one for nobody, and still goes with its organisation", async () => {
		await seed();
		await applyD1Migrations(env.DB, MIGRATIONS.slice(0, at() + 1));
		const theirs = () =>
			all(`select count(*) as n from ${table} where user_id = 'acme-grace'`).then((r) => r[0]?.n);
		const before = await theirs();
		expect(before).toBeGreaterThan(0);

		// Grace is removed from Acme: her requests there stay.
		await env.DB.prepare("delete from memberships where id = 'm-acme-grace'").run();
		expect(await theirs()).toBe(before);
		// Her account is emptied, as a deletion does: they still stay.
		await env.DB.prepare(
			"update users set name = 'Deleted person', email = 'acme-grace@deleted.invalid' where id = 'acme-grace'",
		).run();
		expect(await theirs()).toBe(before);

		// A request for an account that does not exist is refused.
		const nobody =
			table === "leave_requests"
				? env.DB.prepare(
						"insert into leave_requests (id, organisation_id, user_id, kind_id, starts_on, ends_on, status, created_at, updated_at) select 'x', 'acme', 'nobody', id, '2026-12-07', '2026-12-07', 'pending', 0, 0 from leave_kinds where organisation_id = 'acme' and key = 'annual'",
					)
				: env.DB.prepare(
						"insert into work_requests (id, organisation_id, user_id, kind, starts_on, ends_on, minutes_per_day, status, created_at, updated_at) values ('x', 'acme', 'nobody', 'overtime', '2026-12-07', '2026-12-07', 60, 'pending', 0, 0)",
					);
		expect(await refusal(nobody.run())).toContain("FOREIGN KEY");

		// Acme's deletion takes every request of Acme's, and none of Kiwi's.
		const kiwi = await all(`select count(*) as n from ${table} where organisation_id = 'kiwi'`);
		await env.DB.prepare("delete from organisations where id = 'acme'").run();
		expect(await all(`select count(*) as n from ${table} where organisation_id = 'acme'`)).toEqual([
			{ n: 0 },
		]);
		expect(await all(`select count(*) as n from ${table} where organisation_id = 'kiwi'`)).toEqual(
			kiwi,
		);
	});
});
