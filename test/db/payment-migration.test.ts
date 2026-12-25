import { applyD1Migrations, type D1Migration, reset } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { paymentData, platformData } from "~/db";
import { NOTICE_DAYS, noChargeBefore, planInForce } from "~/plans/plans";

import { row, value } from "../organisations/harness";

// Migration 0053_payment (TS-160, decision 93) on a database built up to the
// migration before it, holding organisations as they were. It is additive:
// seven nullable columns and one table. An organisation that was there is
// told of payment at the instant the migration runs, and is charged nothing
// for `NOTICE_DAYS` days from then; its plan, seats and trial are as they were.
// Migration 0054_payment_notice_sent (decision 94) follows it with one more
// nullable column: when its owners were told. This release reads both, so
// what it reads is read after both.

const MIGRATIONS = (env as Cloudflare.Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS;
const MIGRATION = "0053_payment.sql";
const DAY = 86_400_000;

const index = MIGRATIONS.findIndex((migration) => migration.name === MIGRATION);
/** Through 0054: the schema this release reads. */
const BOTH = index + 2;
const MADE = Date.UTC(2026, 5, 1, 9);

/** An organisation as the release before this one writes it: no column of payment is named. */
function organisationBefore(id: string, slug: string, plan: string, seats: number | null) {
	return env.DB.prepare(
		"insert into organisations (id, name, slug, plan, seats, trial_ends_at, created_at, updated_at) values (?1, ?2, ?3, ?4, ?5, null, ?6, ?6)",
	)
		.bind(id, slug, slug, plan, seats, MADE)
		.run();
}

beforeEach(async () => {
	await reset();
	expect(index).toBeGreaterThan(0);
	await applyD1Migrations(env.DB, MIGRATIONS.slice(0, index));
	await organisationBefore("o-acme", "acme", "free", 40);
	await organisationBefore("o-globex", "globex", "business", null);
});

describe("migration 0053_payment", () => {
	it("is the migration after 0052, and only adds: no table or column is dropped, renamed or made again", () => {
		expect(MIGRATIONS[index - 1]?.name).toBe("0052_work_requests_outlive_membership.sql");
		const statements = (MIGRATIONS[index]?.queries ?? []).map((query) =>
			query.replace(/--.*$/gm, "").trim().replace(/\s+/g, " "),
		);
		const kinds = statements.map((statement) => statement.split(" ").slice(0, 2).join(" "));
		expect(new Set(kinds)).toEqual(
			new Set(["CREATE TABLE", "ALTER TABLE", "CREATE UNIQUE", "UPDATE `organisations`"]),
		);
		for (const statement of statements) {
			expect(statement).not.toMatch(/\b(DROP|RENAME|DELETE|NOT NULL DEFAULT)\b/i);
			if (statement.startsWith("ALTER TABLE")) {
				// A nullable column with no default: a row the old release inserts needs none.
				expect(statement).toMatch(/^ALTER TABLE `organisations` ADD `\w+` (text|integer);?$/);
			}
		}
	});

	it("tells every organisation there is of payment as it runs, and leaves its plan as it was", async () => {
		const before = Date.now();
		await applyD1Migrations(env.DB, MIGRATIONS.slice(0, BOTH));
		const after = Date.now();

		for (const [id, plan, seats] of [
			["o-acme", "free", 40],
			["o-globex", "business", null],
		] as const) {
			const found = await paymentData.paymentOf(env.DB, id);
			expect(found).toMatchObject({
				plan,
				seats,
				trialEndsAt: null,
				stripeCustomerId: null,
				stripeSubscriptionId: null,
				subscriptionStatus: null,
				subscriptionInterval: null,
				subscriptionRenewsAt: null,
				subscriptionCancelAt: null,
				// Nobody has been told yet: the hourly duty tells the owners, and sets it.
				paymentNoticeSentAt: null,
			});
			const told = found?.paymentNoticeAt?.getTime() ?? 0;
			// SQLite's clock counts whole seconds.
			expect(told).toBeGreaterThanOrEqual(before - 1000);
			expect(told).toBeLessThanOrEqual(after);
			if (!found) throw new Error("No organisation.");
			// Nothing is charged for NOTICE_DAYS days from then, however old the organisation is.
			expect(noChargeBefore(found).getTime()).toBe(told + NOTICE_DAYS * DAY);
			expect(planInForce(found, new Date()).plan).toBe(plan);
		}
		expect(await value("select count(*) from stripe_events")).toBe(0);
	});

	it("0054 is the migration after it, and adds one nullable column and nothing else", () => {
		expect(MIGRATIONS[index + 1]?.name).toBe("0054_payment_notice_sent.sql");
		const statements = (MIGRATIONS[index + 1]?.queries ?? [])
			.map((query) => query.replace(/--.*$/gm, "").trim().replace(/\s+/g, " "))
			.filter((statement) => statement !== "");
		expect(statements).toEqual([
			"ALTER TABLE `organisations` ADD `payment_notice_sent_at` integer;",
		]);
	});

	it("the release before it still writes and reads an organisation on the new schema", async () => {
		await applyD1Migrations(env.DB, MIGRATIONS.slice(0, BOTH));

		// Its insert names none of the new columns, and its console's update of a plan none either.
		await organisationBefore("o-initech", "initech", "team", null);
		await env.DB.prepare(
			"update organisations set plan = 'team', seats = 30, trial_ends_at = ?, updated_at = ? where id = 'o-acme'",
		)
			.bind(Date.now() + DAY, Date.now())
			.run();

		expect(await row("select plan, seats from organisations where id = 'o-acme'")).toEqual({
			plan: "team",
			seats: 30,
		});
		// One made after payment opened has no notice: it is told when it is made.
		expect(
			await value("select payment_notice_at from organisations where id = 'o-initech'"),
		).toBeNull();
		expect(await platformData.organisationPlan(env.DB, "o-initech")).toMatchObject({
			plan: "team",
		});
	});

	it("no two organisations can hold one customer at Stripe", async () => {
		await applyD1Migrations(env.DB, MIGRATIONS.slice(0, BOTH));

		expect(await paymentData.keepCustomer(env.DB, "o-acme", "cus_one")).toBe("cus_one");
		// A second customer made for the same organisation is not kept.
		expect(await paymentData.keepCustomer(env.DB, "o-acme", "cus_two")).toBe("cus_one");
		await expect(paymentData.keepCustomer(env.DB, "o-globex", "cus_one")).rejects.toThrow();
		expect(
			await value("select stripe_customer_id from organisations where id = 'o-globex'"),
		).toBeNull();
	});
});
