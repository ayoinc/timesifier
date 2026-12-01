import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { organisationScope, uuidv7 } from "~/db";
import { payrollMonth } from "~/payroll/payroll.server";
import { freshDatabase } from "../db/database";
import { seedOrganisation } from "../organisations/harness";

// A month's payroll at company size (TS-098f, decision 90): the month is read
// for everyone at once, so the statements it sends do not grow with the
// number of people. Measured for 3 people and for 300, each with a permanent
// contract and a day of time in November 2026, at a fixed instant after it.

const NOW = Date.parse("2026-12-03T09:00:00Z");
const MONTH = "2026-11";

/** An organisation of `count` people with a contract and a day of November each. */
async function organisationOf(count: number, slug: string) {
	const organisation = await seedOrganisation(`Org ${slug}`, slug);
	const project = uuidv7();
	const statements = [
		env.DB.prepare(
			"insert into projects (id, organisation_id, name, name_key, created_at, updated_at) values (?, ?, 'Website', ?, 0, 0)",
		).bind(project, organisation.id, `website-${slug}`),
	];
	for (let n = 0; n < count; n++) {
		const user = uuidv7();
		const contract = uuidv7();
		const start = Date.parse("2026-11-10T09:00:00Z");
		statements.push(
			env.DB.prepare(
				"insert into users (id, name, email, email_verified, created_at, updated_at) values (?, ?, ?, 1, 0, 0)",
			).bind(user, `Person ${n}`, `p${n}-${slug}@example.com`),
			env.DB.prepare(
				"insert into memberships (id, organisation_id, user_id, role, created_at, updated_at) values (?, ?, ?, 'member', 0, 0)",
			).bind(uuidv7(), organisation.id, user),
			env.DB.prepare(
				"insert into contracts (id, organisation_id, user_id, kind, starts_on, works_number, created_at, updated_at) values (?, ?, ?, 'permanent', '2026-01-01', ?, 0, 0)",
			).bind(contract, organisation.id, user, `W${n}`),
			env.DB.prepare(
				"insert into contract_versions (id, organisation_id, contract_id, effective_from, pay_basis, pay_minor, currency, created_at, updated_at) values (?, ?, ?, '2026-01-01', 'hourly', 1500, 'GBP', 0, 0)",
			).bind(uuidv7(), organisation.id, contract),
			env.DB.prepare(
				"insert into time_entries (id, organisation_id, user_id, project_id, started_at, spent_on, ended_at, created_at, updated_at) values (?, ?, ?, ?, ?, '2026-11-10', ?, 0, 0)",
			).bind(uuidv7(), organisation.id, user, project, start, start + 7.5 * 3_600_000),
		);
	}
	for (let at = 0; at < statements.length; at += 200) {
		await env.DB.batch(statements.slice(at, at + 200));
	}
	return organisation;
}

/** How many statements reading the month sends, and how many people it held. */
async function measured(count: number, slug: string) {
	const organisation = await organisationOf(count, slug);
	const scope = organisationScope(env.DB, organisation.id);
	const prepare = vi.spyOn(env.DB, "prepare");
	try {
		const month = await payrollMonth(
			scope,
			{ id: organisation.id, timeZone: "UTC", weekStartsOn: 1 },
			MONTH,
			NOW,
		);
		return { statements: prepare.mock.calls.length, people: month.people.length };
	} finally {
		prepare.mockRestore();
	}
}

describe("a month's payroll at company size", () => {
	beforeEach(async () => {
		await freshDatabase();
	});

	it("sends the same statements for 300 people as for 3", async () => {
		const few = await measured(3, "few");
		const many = await measured(300, "many");
		expect(few.people).toBe(3);
		expect(many.people).toBe(300);
		expect(many.statements).toBeLessThanOrEqual(few.statements + 2);
		expect(many.statements).toBeLessThan(60);
	}, 60_000);
});
