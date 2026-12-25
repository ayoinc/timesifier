import { applyD1Migrations, type D1Migration, reset } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vitest";
import { organisationScope, uuidv7 } from "~/db";
import { memberships, organisations, users } from "~/db/schema";
import { DEFAULT_KINDS, KIND_KEYS, type KindKey } from "~/leave/kinds";
import { freshDatabase } from "./database";

// The tables of leave (TS-061): every organisation starts with the seven kinds
// and a working week of Monday to Friday, 7.5 hours, however it is made; each
// row belongs to one organisation; a reference stays inside it; and the rules
// the database holds by itself hold.

let database: D1Database;

beforeEach(async () => {
	database = await freshDatabase();
});

/** The message of the error a promise rejects with, or null when it resolves. */
async function refusal(promise: Promise<unknown>): Promise<string | null> {
	try {
		await promise;
		return null;
	} catch (error) {
		// Drizzle wraps D1's error, which names the constraint, as its cause.
		if (error instanceof Error && error.cause instanceof Error) return error.cause.message;
		return String(error);
	}
}

/** Acme and Globex, with Ada in Acme and Bola in Globex. */
async function seed() {
	const db = drizzle(database);
	const [acme, globex] = await db
		.insert(organisations)
		.values([
			{ name: "Acme", slug: "acme" },
			{ name: "Globex", slug: "globex" },
		])
		.returning();
	const [ada, bola] = await db
		.insert(users)
		.values([
			{ name: "Ada", email: "ada@example.com" },
			{ name: "Bola", email: "bola@example.com" },
		])
		.returning();
	if (!acme || !globex || !ada || !bola) throw new Error("seed failed");
	await db.insert(memberships).values([
		{ organisationId: acme.id, userId: ada.id, role: "member" },
		{ organisationId: globex.id, userId: bola.id, role: "member" },
	]);
	const kindOf = async (organisationId: string, key: KindKey) => {
		const [kind] = await organisationScope(database, organisationId).leaveKinds.select((k) =>
			eq(k.key, key),
		);
		if (!kind) throw new Error(`no ${key} kind`);
		return kind;
	};
	return {
		acme,
		globex,
		ada,
		bola,
		acmeAnnual: await kindOf(acme.id, "annual"),
		globexAnnual: await kindOf(globex.id, "annual"),
	};
}

describe("a new organisation", () => {
	it("has the seven kinds of leave, time off in lieu among them, as the app's defaults say", async () => {
		const { acme } = await seed();
		const kinds = await organisationScope(database, acme.id).leaveKinds.select();
		expect(
			kinds
				.map(({ key, name, enabled, needsApproval, allowanceHalfDays }) => ({
					key,
					name,
					enabled,
					needsApproval,
					allowanceHalfDays,
				}))
				.sort((a, b) => KIND_KEYS.indexOf(a.key as KindKey) - KIND_KEYS.indexOf(b.key as KindKey)),
		).toEqual(KIND_KEYS.map((key) => ({ key, enabled: true, ...DEFAULT_KINDS[key] })));
		// Each id is a UUID version 7, and its own.
		for (const kind of kinds) {
			expect(kind.id).toMatch(
				/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
			);
		}
		expect(new Set(kinds.map((k) => k.id)).size).toBe(KIND_KEYS.length);
	});

	it("has a working week of Monday to Friday, 7.5 hours a day", async () => {
		const { acme, globex } = await seed();
		for (const organisationId of [acme.id, globex.id]) {
			const week = await organisationScope(database, organisationId).workingDays.select(undefined, {
				orderBy: (d) => [asc(d.weekday)],
			});
			expect(week.map((d) => [d.weekday, d.minutes])).toEqual([
				[1, 450],
				[2, 450],
				[3, 450],
				[4, 450],
				[5, 450],
				[6, 0],
				[7, 0],
			]);
		}
	});

	it("made by plain SQL gets them too, and loses them with the organisation", async () => {
		const id = uuidv7();
		await database
			.prepare(
				"insert into organisations (id, name, slug, created_at, updated_at) values (?, 'Initech', 'initech', 0, 0)",
			)
			.bind(id)
			.run();
		const count = async (table: string) =>
			(await database
				.prepare(`select count(*) as n from ${table} where organisation_id = ?`)
				.bind(id)
				.first<number>("n")) ?? 0;
		expect([await count("leave_kinds"), await count("working_days")]).toEqual([
			KIND_KEYS.length,
			7,
		]);
		await database.prepare("delete from organisations where id = ?").bind(id).run();
		expect([await count("leave_kinds"), await count("working_days")]).toEqual([0, 0]);
	});
});

describe("each table of leave", () => {
	it.each(["leaveKinds", "leaveRequests", "publicHolidays", "workingDays"] as const)(
		"%s: the scope of one organisation holds none of another's rows",
		async (name) => {
			const { acme, globex, ada, bola, acmeAnnual, globexAnnual } = await seed();
			for (const [organisationId, userId, kindId] of [
				[acme.id, ada.id, acmeAnnual.id],
				[globex.id, bola.id, globexAnnual.id],
			] as const) {
				const scope = organisationScope(database, organisationId);
				await scope.leaveRequests.insert({
					userId,
					kindId,
					startsOn: "2026-11-16",
					endsOn: "2026-11-20",
					status: "pending",
				});
				await scope.publicHolidays.insert({ day: "2026-12-25", name: "Christmas Day" });
			}

			const ofAcme = await organisationScope(database, acme.id)[name].select();
			const ofGlobex = await organisationScope(database, globex.id)[name].select();
			expect(ofAcme.length).toBeGreaterThan(0);
			expect(ofAcme.every((row) => row.organisationId === acme.id)).toBe(true);
			expect(ofGlobex.every((row) => row.organisationId === globex.id)).toBe(true);
			const ids = new Set(ofAcme.map((row) => row.id));
			expect(ofGlobex.some((row) => ids.has(row.id))).toBe(false);
		},
	);
});

describe("a request for leave", () => {
	it("cannot take a kind of another organisation", async () => {
		const { acme, ada, acmeAnnual, globexAnnual } = await seed();
		const scope = organisationScope(database, acme.id);
		const request = {
			userId: ada.id,
			startsOn: "2026-11-16",
			endsOn: "2026-11-20",
			status: "pending",
		};

		expect(
			await refusal(scope.leaveRequests.insert({ ...request, kindId: globexAnnual.id })),
		).toContain("FOREIGN KEY");
		const [made] = await scope.leaveRequests.insert({ ...request, kindId: acmeAnnual.id });
		expect(
			await refusal(
				scope.leaveRequests.update({ kindId: globexAnnual.id }, (r) => eq(r.id, made?.id ?? "")),
			),
		).toContain("FOREIGN KEY");
	});

	it("cannot be made for an account that does not exist", async () => {
		const { acme, acmeAnnual } = await seed();
		// It refers to the person's account, not their membership (TS-150): the
		// server makes requests only for members, and a leaver's stay.
		expect(
			await refusal(
				organisationScope(database, acme.id).leaveRequests.insert({
					userId: "nobody",
					kindId: acmeAnnual.id,
					startsOn: "2026-11-16",
					endsOn: "2026-11-20",
					status: "pending",
				}),
			),
		).toContain("FOREIGN KEY");
	});

	it.each([
		["a status that is not one", { status: "maybe" }, "leave_requests_status_known"],
		[
			"a last day before the first",
			{ endsOn: "2026-11-15" },
			"leave_requests_ends_on_or_after_start",
		],
		[
			"a second half on a request of one day",
			{ endsOn: "2026-11-16", endsHalf: true },
			"leave_requests_one_half_on_one_day",
		],
	])("is refused with %s", async (_, change, constraint) => {
		const { acme, ada, acmeAnnual } = await seed();
		expect(
			await refusal(
				organisationScope(database, acme.id).leaveRequests.insert({
					userId: ada.id,
					kindId: acmeAnnual.id,
					startsOn: "2026-11-16",
					endsOn: "2026-11-20",
					status: "pending",
					...change,
				}),
			),
		).toContain(constraint);
	});

	it("stays when its person leaves the organisation (TS-150), and goes when its kind goes", async () => {
		const { acme, ada, acmeAnnual } = await seed();
		const scope = organisationScope(database, acme.id);
		await scope.leaveRequests.insert({
			userId: ada.id,
			kindId: acmeAnnual.id,
			startsOn: "2026-11-16",
			endsOn: "2026-11-20",
			status: "approved",
		});
		await drizzle(database).delete(memberships).where(eq(memberships.userId, ada.id));
		expect(await scope.leaveRequests.select()).toHaveLength(1);
		await scope.leaveKinds.delete((k) => eq(k.id, acmeAnnual.id));
		expect(await scope.leaveRequests.select()).toEqual([]);
	});
});

describe("the rules the database holds", () => {
	it("has one kind of each key, and one public holiday a day, in an organisation", async () => {
		const { acme, globex } = await seed();
		const scope = organisationScope(database, acme.id);
		expect(
			await refusal(
				scope.leaveKinds.insert({ key: "annual", name: "Annual again", allowanceHalfDays: 10 }),
			),
		).toContain("UNIQUE");
		await scope.publicHolidays.insert({ day: "2026-12-25", name: "Christmas Day" });
		expect(
			await refusal(scope.publicHolidays.insert({ day: "2026-12-25", name: "Christmas" })),
		).toContain("UNIQUE");
		// Another organisation has its own.
		await organisationScope(database, globex.id).publicHolidays.insert({
			day: "2026-12-25",
			name: "Christmas Day",
		});
	});

	it.each([
		["a kind that is not one", { key: "bank" }, "leave_kinds_key_known"],
		["an allowance over two years", { allowanceHalfDays: 731 }, "leave_kinds_allowance_in_range"],
		["an allowance below nothing", { allowanceHalfDays: -1 }, "leave_kinds_allowance_in_range"],
	])("refuses %s", async (_, change, constraint) => {
		const { acme } = await seed();
		const id = uuidv7();
		const values = { key: "annual", allowanceHalfDays: 50, ...change };
		expect(
			await refusal(
				database
					.prepare(
						"insert into leave_kinds (id, organisation_id, key, name, allowance_half_days, created_at, updated_at) values (?, ?, ?, 'X', ?, 0, 0)",
					)
					.bind(id, acme.id, values.key, values.allowanceHalfDays)
					.run(),
			),
		).toContain(constraint);
	});

	it.each([
		[0, 450, "working_days_weekday_in_range"],
		[8, 450, "working_days_weekday_in_range"],
		[1, 1441, "working_days_minutes_in_range"],
		[1, -1, "working_days_minutes_in_range"],
	])("refuses a working day %i of %i minutes", async (weekday, minutes, constraint) => {
		const { acme } = await seed();
		expect(
			await refusal(
				database
					.prepare(
						"update working_days set weekday = ?, minutes = ? where organisation_id = ? and weekday = 1",
					)
					.bind(weekday, minutes, acme.id)
					.run(),
			),
		).toContain(constraint);
	});
});

// Migration 0045_leave_kind_toil (TS-098c, decision 83) makes `leave_kinds`
// again so its key may be `toil`, and with it the two tables that refer to it,
// so that dropping it deletes nothing through a reference. Its statements run
// over a copy built up to the migration before it, with requests of every
// status and adjustments in two organisations; then every row, column, index,
// reference and trigger is compared with what was there.
describe("0045_leave_kind_toil", () => {
	const MIGRATIONS = (env as Cloudflare.Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS;
	const REBUILD = "0045_leave_kind_toil.sql";
	const at = () => MIGRATIONS.findIndex((m) => m.name === REBUILD);
	const TABLES = ["leave_kinds", "leave_requests", "leave_adjustments"] as const;

	beforeEach(async () => {
		await reset();
		expect(at()).toBeGreaterThan(0);
		await applyD1Migrations(env.DB, MIGRATIONS.slice(0, at()));
	});

	const all = async (sql: string, ...binds: unknown[]) =>
		(
			await env.DB.prepare(sql)
				.bind(...binds)
				.all<Record<string, unknown>>()
		).results;

	/** Two organisations made by SQL, so their kinds come from the trigger, with requests and adjustments. */
	async function seedCopy() {
		const statements: D1PreparedStatement[] = [];
		const statuses = ["pending", "approved", "refused", "withdrawn", "cancelled"];
		for (const org of ["acme", "kiwi"]) {
			statements.push(
				env.DB.prepare(
					"insert into organisations (id, name, slug, created_at, updated_at) values (?, ?, ?, 0, 0)",
				).bind(org, org, org),
			);
			for (const person of ["grace", "mona"]) {
				const userId = `${org}-${person}`;
				statements.push(
					env.DB.prepare(
						"insert into users (id, name, email, email_verified, created_at, updated_at) values (?, ?, ?, 1, 0, 0)",
					).bind(userId, userId, `${userId}@example.com`),
					env.DB.prepare(
						"insert into memberships (id, organisation_id, user_id, role, created_at, updated_at) values (?, ?, ?, 'member', 0, 0)",
					).bind(`m-${userId}`, org, userId),
				);
			}
		}
		await env.DB.batch(statements);
		const kinds = await all("select id, organisation_id, key from leave_kinds order by id");
		const writes: D1PreparedStatement[] = [];
		let n = 0;
		for (const kind of kinds) {
			const org = String(kind.organisation_id);
			for (const status of statuses) {
				n += 1;
				const decided = status === "pending" ? null : `${org}-mona`;
				writes.push(
					env.DB.prepare(
						"insert into leave_requests (id, organisation_id, user_id, kind_id, starts_on, ends_on, starts_half, ends_half, status, note, decided_by, decided_at, comment, created_at, updated_at, notice_days, short_notice, notice_reason) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
					).bind(
						`r${n}`,
						org,
						`${org}-grace`,
						kind.id,
						"2026-12-07",
						n % 2 === 0 ? "2026-12-09" : "2026-12-07",
						n % 3 === 0 ? 1 : 0,
						n % 2 === 0 && n % 4 === 0 ? 1 : 0,
						status,
						n % 3 === 0 ? null : `Note ${n}`,
						decided,
						decided ? 1_700_000_000_000 + n : null,
						decided ? `Comment ${n}` : null,
						1_600_000_000_000 + n,
						1_650_000_000_000 + n,
						n - 3,
						n % 5 === 0 ? 1 : 0,
						n % 5 === 0 ? `Reason ${n}` : null,
					),
				);
			}
			n += 1;
			writes.push(
				env.DB.prepare(
					"insert into leave_adjustments (id, organisation_id, user_id, kind_id, leave_year, minutes, reason, created_by, created_at, updated_at) values (?, ?, ?, ?, 2026, ?, ?, ?, ?, ?)",
				).bind(
					`a${n}`,
					org,
					`${org}-grace`,
					kind.id,
					n % 2 === 0 ? 450 : -225,
					`Opening balance ${n}`,
					n % 3 === 0 ? null : `${org}-mona`,
					1_600_000_000_000 + n,
					1_650_000_000_000 + n,
				),
			);
		}
		await env.DB.batch(writes);
	}

	/** Every row, column, index, reference and trigger of the three tables. */
	async function shape() {
		const out: Record<string, unknown> = {};
		for (const table of TABLES) {
			out[`${table} rows`] = await all(`select * from ${table} order by id`);
			out[`${table} columns`] = await all(`select * from pragma_table_info('${table}')`);
			out[`${table} references`] = await all(
				`select "table", "from", "to", on_update, on_delete from pragma_foreign_key_list('${table}') order by "table", "from"`,
			);
			// Each CHECK, its table's name taken out, as the table's statement holds it.
			const [made] = await all(
				"select sql from sqlite_master where type = 'table' and name = ?",
				table,
			);
			out[`${table} checks`] = [
				...String(made?.sql).matchAll(/CONSTRAINT "(\w+)" CHECK\((.*)\),?$/gm),
			].map(([, name, rule]) => [name, rule?.replaceAll(/"(__new_)?\w+"\./g, "")]);
			out[`${table} indexes`] = await all(
				"select name, sql from sqlite_master where type = 'index' and tbl_name = ? order by name",
				table,
			);
		}
		out.triggers = await all(
			"select name, tbl_name from sqlite_master where type = 'trigger' order by name",
		);
		return out;
	}

	const PAY: Record<string, string> = {
		annual: "paid",
		sick: "statutory",
		study: "paid",
		parental: "statutory",
		unpaid: "unpaid",
		holiday: "paid",
	};

	it("the migration's statements run over a copy holding requests, and nothing is lost", async () => {
		await seedCopy();
		const before = await shape();
		expect((before["leave_requests rows"] as unknown[]).length).toBe(60);
		expect((before["leave_adjustments rows"] as unknown[]).length).toBe(12);

		await applyD1Migrations(env.DB, MIGRATIONS.slice(0, at() + 1));
		const after = await shape();

		// The kinds gain `pay`, by key; every other column of every row is as it was.
		const kinds = after["leave_kinds rows"] as Record<string, unknown>[];
		expect(kinds.map(({ key, pay }) => [key, pay])).toEqual(
			(before["leave_kinds rows"] as Record<string, unknown>[]).map(({ key }) => [
				key,
				PAY[String(key)],
			]),
		);
		expect(kinds.map(({ pay: _, ...rest }) => rest)).toEqual(before["leave_kinds rows"]);
		// Its columns are as they were, `notice_days` among the others now rather than last.
		const byName = (columns: unknown) =>
			(columns as Record<string, unknown>[])
				.map(({ cid: _, ...column }) => column)
				.sort((a, b) => String(a.name).localeCompare(String(b.name)));
		expect(byName(after["leave_kinds columns"]).filter((c) => c.name !== "pay")).toEqual(
			byName(before["leave_kinds columns"]),
		);
		// Its rules are as they were, with `toil` among the keys, and one for `pay`.
		expect(after["leave_kinds checks"]).toEqual([
			...(before["leave_kinds checks"] as string[][]).map(([name, rule]) => [
				name,
				name === "leave_kinds_key_known" ? rule?.replace("'unpaid', ", "'unpaid', 'toil', ") : rule,
			]),
			["leave_kinds_pay_known", `"pay" IN ('paid', 'unpaid', 'statutory')`],
		]);
		const changed = ["leave_kinds rows", "leave_kinds columns", "leave_kinds checks"];
		for (const key of Object.keys(before).filter((k) => !changed.includes(k))) {
			expect(after[key], key).toEqual(before[key]);
		}
		expect(
			await all(
				"select count(*) as n from sqlite_master where instr(name, '__new_') or instr(sql, '__new_')",
			),
		).toEqual([{ n: 0 }]);
		expect(await all("select * from pragma_foreign_key_check")).toEqual([]);
	});

	it("leaves the references working, takes `toil`, and gives a new organisation its kinds with their pay", async () => {
		await seedCopy();
		await applyD1Migrations(env.DB, MIGRATIONS.slice(0, at() + 1));

		// A kind of another organisation is still refused, and a kind's going takes its requests.
		const [kiwiAnnual] = await all(
			"select id from leave_kinds where organisation_id = 'kiwi' and key = 'annual'",
		);
		expect(
			await refusal(
				env.DB.prepare(
					"insert into leave_requests (id, organisation_id, user_id, kind_id, starts_on, ends_on, status, created_at, updated_at) values ('x', 'acme', 'acme-grace', ?, '2026-12-07', '2026-12-07', 'pending', 0, 0)",
				)
					.bind(kiwiAnnual?.id)
					.run(),
			),
		).toContain("FOREIGN KEY");
		await env.DB.prepare(
			"delete from leave_kinds where organisation_id = 'kiwi' and key = 'study'",
		).run();
		expect(
			await all(
				"select count(*) as n from leave_requests r left join leave_kinds k on k.id = r.kind_id where k.id is null",
			),
		).toEqual([{ n: 0 }]);
		expect(await all("select count(*) as n from leave_requests")).toEqual([{ n: 55 }]);
		expect(await all("select count(*) as n from leave_adjustments")).toEqual([{ n: 11 }]);

		// The key may be `toil`; one the application does not know is still refused.
		expect(
			await refusal(
				env.DB.prepare(
					"insert into leave_kinds (id, organisation_id, key, name, created_at, updated_at) values ('k1', 'acme', 'bank', 'Bank', 0, 0)",
				).run(),
			),
		).toContain("leave_kinds_key_known");
		expect(
			await refusal(
				env.DB.prepare(
					"insert into leave_kinds (id, organisation_id, key, name, pay, created_at, updated_at) values ('k2', 'acme', 'toil', 'Time off in lieu', 'owed', 0, 0)",
				).run(),
			),
		).toContain("leave_kinds_pay_known");
		await env.DB.prepare(
			"insert into leave_kinds (id, organisation_id, key, name, created_at, updated_at) values ('k3', 'acme', 'toil', 'Time off in lieu', 0, 0)",
		).run();

		// A new organisation's kinds come from the trigger made again, each paid by its key.
		await env.DB.prepare(
			"insert into organisations (id, name, slug, created_at, updated_at) values ('initech', 'Initech', 'initech', 0, 0)",
		).run();
		const made = await all(
			"select key, pay, notice_days from leave_kinds where organisation_id = 'initech' order by key",
		);
		expect(made.map(({ key, pay }) => [key, pay]).sort()).toEqual(Object.entries(PAY).sort());
		expect(
			await all("select count(*) as n from working_days where organisation_id = 'initech'"),
		).toEqual([{ n: 7 }]);
	});
});

// Migration 0048_toil_kind (TS-098c-3, decision 83): data only. Every
// organisation there was gets the kind Time off in lieu, once, and every one
// made after gets it from its own trigger; nothing else changes.
describe("0048_toil_kind", () => {
	const MIGRATIONS = (env as Cloudflare.Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS;
	const at = () => MIGRATIONS.findIndex((m) => m.name === "0048_toil_kind.sql");

	it("gives every organisation the kind once, and a new one too, and changes no other row", async () => {
		await reset();
		expect(at()).toBeGreaterThan(0);
		await applyD1Migrations(env.DB, MIGRATIONS.slice(0, at()));
		for (const org of ["acme", "kiwi"]) {
			await env.DB.prepare(
				"insert into organisations (id, name, slug, created_at, updated_at) values (?, ?, ?, 0, 0)",
			)
				.bind(org, org, org)
				.run();
		}
		const before = (await env.DB.prepare("select * from leave_kinds order by id").all()).results;
		expect(before.some((k) => k.key === "toil")).toBe(false);
		await applyD1Migrations(env.DB, MIGRATIONS.slice(0, at() + 1));

		const after = (await env.DB.prepare("select * from leave_kinds order by id").all()).results;
		expect(after.filter((k) => k.key !== "toil")).toEqual(before);
		const toil = after.filter((k) => k.key === "toil");
		expect(toil.map((k) => k.organisation_id).sort()).toEqual(["acme", "kiwi"]);
		for (const kind of toil) {
			expect(kind).toMatchObject({
				name: "Time off in lieu",
				enabled: 1,
				needs_approval: 1,
				allowance_half_days: null,
				notice_days: 14,
				pay: "paid",
			});
			expect(kind.id).toMatch(
				/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
			);
		}
		await env.DB.prepare(
			"insert into organisations (id, name, slug, created_at, updated_at) values ('initech', 'Initech', 'initech', 0, 0)",
		).run();
		expect(
			(
				await env.DB.prepare(
					"select key from leave_kinds where organisation_id = 'initech' order by key",
				).all()
			).results.map((k) => k.key),
		).toEqual([...KIND_KEYS].sort());
	});
});
