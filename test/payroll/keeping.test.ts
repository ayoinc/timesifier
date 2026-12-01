import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { organisationScope, uuidv7 } from "~/db";
import { deleteExpiredPayrollRuns } from "~/payroll/payroll.server";
import { freshDatabase } from "../db/database";
import { value } from "../organisations/harness";

// Keeping payroll runs (TS-098f, decision 90; research/contracts-model.md
// section 6, "Keeping"): a run is in the pay class, kept until the tax year its
// month ends in is seven years over, and deleted by the daily job then. A run
// holding anybody whose records are held is kept whole until the hold is lifted.

const ACME = "acme";

beforeEach(async () => {
	await freshDatabase();
	await env.DB.batch([
		env.DB.prepare(
			"insert into organisations (id, name, slug, created_at, updated_at) values (?, 'Acme', 'acme', 0, 0)",
		).bind(ACME),
		...["grace", "mona", "ada"].flatMap((person) => [
			env.DB.prepare(
				"insert into users (id, name, email, email_verified, created_at, updated_at) values (?, ?, ?, 1, 0, 0)",
			).bind(person, person, `${person}@example.com`),
			env.DB.prepare(
				"insert into memberships (id, organisation_id, user_id, role, created_at, updated_at) values (?, ?, ?, 'member', 0, 0)",
			).bind(`m-${person}`, ACME, person),
		]),
	]);
}, 30_000);

/** A run of `month` holding `people`, as an export writes it. */
async function runOf(month: string, people: readonly string[]): Promise<string> {
	const id = uuidv7();
	await env.DB.batch([
		env.DB.prepare(
			"insert into payroll_runs (id, organisation_id, month, format, people, replaces_run_id, left_out, created_by, created_by_name, organisation_name, exported_on, created_at, updated_at) values (?, ?, ?, 'generic', ?, null, '[]', 'ada', 'Ada', 'Acme', '2026-12-01', 0, 0)",
		).bind(id, ACME, month, people.length),
		...people.map((userId) =>
			env.DB.prepare(
				"insert into payroll_run_people (id, organisation_id, run_id, user_id, contract_id, name, works_number, expected_minutes, regular_minutes, overtime_minutes, leave_minutes, figures, detail, changes, created_at, updated_at) values (?, ?, ?, ?, null, ?, null, 0, 0, 0, 0, '{}', '[]', null, 0, 0)",
			).bind(uuidv7(), ACME, id, userId, userId),
		),
	]);
	return id;
}

const runs = () => value<number>("select count(*) from payroll_runs");
const runPeople = () => value<number>("select count(*) from payroll_run_people");
const at = (day: string) => new Date(`${day}T03:17:00Z`);

describe("keeping payroll runs", () => {
	it("deletes a run once the tax year its month ends in is seven years over", async () => {
		// March 2026 ends in the tax year to 5 April 2026; April 2026 in the one to 5 April 2027.
		await runOf("2026-03", ["grace", "mona"]);
		await runOf("2026-04", ["grace"]);

		expect(await deleteExpiredPayrollRuns(env.DB, at("2033-04-05"))).toBe(0);
		expect(await runs()).toBe(2);
		expect(await deleteExpiredPayrollRuns(env.DB, at("2033-04-06"))).toBe(1);
		expect(await runs()).toBe(1);
		// The run's people go with it.
		expect(await runPeople()).toBe(1);

		expect(await deleteExpiredPayrollRuns(env.DB, at("2034-04-05"))).toBe(0);
		expect(await deleteExpiredPayrollRuns(env.DB, at("2034-04-06"))).toBe(1);
		expect(await runs()).toBe(0);
		expect(await runPeople()).toBe(0);
	});

	it("keeps a run holding a held person whole, until the hold is lifted", async () => {
		const held = await runOf("2026-03", ["grace", "mona"]);
		await runOf("2026-03", ["mona"]);
		const scope = organisationScope(env.DB, ACME);
		const placedAt = new Date("2026-11-30T12:00:00Z");
		const [hold] = await scope.recordHolds.insert({
			userId: "grace",
			reason: "Tribunal claim",
			placedBy: "ada",
			placedAt,
		});
		if (!hold) throw new Error("no hold");

		// Mona's run alone goes; Grace's, with Mona in it, is kept whole.
		expect(await deleteExpiredPayrollRuns(env.DB, at("2040-04-06"))).toBe(1);
		expect(await value<string>("select id from payroll_runs")).toBe(held);
		expect(await runPeople()).toBe(2);

		await scope.recordHolds.update({ liftedBy: "ada", liftedAt: placedAt }, (h) =>
			eq(h.id, hold.id),
		);
		expect(await deleteExpiredPayrollRuns(env.DB, at("2040-04-06"))).toBe(1);
		expect(await runs()).toBe(0);
		expect(await runPeople()).toBe(0);
	});

	it("refuses any change to a run once written", async () => {
		const id = await runOf("2026-11", ["grace"]);
		await expect(
			env.DB.prepare("update payroll_runs set people = 5 where id = ?").bind(id).run(),
		).rejects.toThrow(/payroll runs are never changed/);
		await expect(
			env.DB.prepare("update payroll_run_people set regular_minutes = 5 where run_id = ?")
				.bind(id)
				.run(),
		).rejects.toThrow(/payroll runs are never changed/);
		// Nobody else becomes its maker, and its time of writing stays.
		await expect(
			env.DB.prepare("update payroll_runs set created_by = 'grace' where id = ?").bind(id).run(),
		).rejects.toThrow(/payroll runs are never changed/);
		await expect(
			env.DB.prepare("update payroll_runs set updated_at = 5 where id = ?").bind(id).run(),
		).rejects.toThrow(/payroll runs are never changed/);
		// Deleting the account that made it clears who made it, and nothing else.
		await env.DB.prepare("update payroll_runs set created_by = null where id = ?").bind(id).run();
		expect(await value<string>("select created_by_name from payroll_runs")).toBe("Ada");
	});
});
