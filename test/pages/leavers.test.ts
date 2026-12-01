import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { waitingFor } from "~/db/waiting";
import { reportViewPath } from "~/reports/views";
import { membersPath } from "~/shell/destinations";
import { captureEmail, type Mailbox } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { value } from "../organisations/harness";
import { open, pageBody, submit, textOf } from "./harness";
import { seedLeave } from "./leave-seed";
import { KINDS, type Roles, seedRoles } from "./roles-seed";

// A member's leave and requests for work stay when they are removed (TS-150,
// decision 86, migrations 0051 and 0052): holiday, absence and pay records an
// employer keeps. Owners and admins still read a leaver's leave in Reports ›
// Leave, named "(left)"; nobody else does.

/** Wednesday 18 November 2026, noon in London. */
const T0 = Date.parse("2026-11-18T12:00:00Z");

let mailbox: Mailbox;
let roles: Roles;

beforeEach(async () => {
	await freshDatabase();
	mailbox = captureEmail();
	roles = await seedRoles(mailbox);
	vi.spyOn(Date, "now").mockReturnValue(T0);
}, 60_000);

afterEach(() => {
	vi.restoreAllMocks();
});

describe("a removed member's records", () => {
	it("stay, and the owner and admin read the leaver's leave in Reports; nobody else does", async () => {
		const { acme, people } = roles;
		const linus = people.member;
		await seedLeave(acme.id, linus.user.id, "annual", "2026-11-02", "2026-11-04");
		await seedLeave(acme.id, linus.user.id, "sick", "2026-11-09", "2026-11-09");
		await env.DB.prepare(
			"insert into work_requests (id, organisation_id, user_id, kind, starts_on, ends_on, minutes_per_day, status, created_at, updated_at) values ('w1', ?, ?, 'overtime', '2026-11-10', '2026-11-10', 60, 'approved', 0, 0)",
		)
			.bind(acme.id, linus.user.id)
			.run();
		const memberId = await value<string>(
			"select id from memberships where organisation_id = ? and user_id = ?",
			acme.id,
			linus.user.id,
		);

		// The owner removes Linus on the Members page.
		const removed = await submit(
			membersPath(acme.slug),
			{ intent: "remove", memberId: memberId ?? "" },
			people.owner,
			{ byScript: true },
		);
		expect(removed.status).toBe(200);
		expect(
			await value<number>(
				"select count(*) from memberships where organisation_id = ? and user_id = ?",
				acme.id,
				linus.user.id,
			),
		).toBe(0);

		// His requests stay.
		const theirs = (table: string) =>
			value<number>(`select count(*) from ${table} where user_id = ?`, linus.user.id);
		expect(await theirs("leave_requests")).toBe(2);
		expect(await theirs("work_requests")).toBe(1);

		// Owners and admins read his leave for the year, after the members.
		const report = reportViewPath(acme.slug, "leave", "?year=2026");
		const shown = { owner: true, admin: true, finance: false, manager: false } as const;
		for (const kind of KINDS.filter((k) => k !== "member")) {
			const response = await open(report, people[kind]);
			expect(response.status, kind).toBe(200);
			const text = textOf(await pageBody(response));
			expect(text.includes("linus@example.com (left)"), kind).toBe(shown[kind]);
			if (shown[kind]) {
				// Annual leave Monday to Wednesday, and a day's sick leave.
				expect(text, kind).toContain("3 days taken");
				expect(text, kind).toContain("1 day taken");
				// What he had not taken when he left, which payment in lieu is worked from, not days left to take.
				expect(text, kind).toMatch(/22 days untaken when they left on \w+ \d+ \w+ \d{4}/);
				expect(text, kind).not.toContain("22 days left");
			}
		}
	});

	it("a pending request for work stays a row, but no longer waits on the manager's Approvals or count", async () => {
		const { acme, people } = roles;
		const linus = people.member;
		await env.DB.prepare(
			"insert into work_requests (id, organisation_id, user_id, kind, starts_on, ends_on, minutes_per_day, status, created_at, updated_at) values ('w2', ?, ?, 'overtime', '2026-11-25', '2026-11-25', 60, 'pending', 0, 0)",
		)
			.bind(acme.id, linus.user.id)
			.run();
		const approvals = `/app/${acme.slug}/approvals`;
		const asked = 'aria-label="Approve linus@example.com&#x27;s overtime"';
		const waiting = () => waitingFor(env.DB, acme.id, people.manager.user.id, false);
		expect(await pageBody(await open(approvals, people.manager))).toContain(asked);
		expect(await waiting()).toBe(1);

		const memberId = await value<string>(
			"select id from memberships where organisation_id = ? and user_id = ?",
			acme.id,
			linus.user.id,
		);
		const removed = await submit(
			membersPath(acme.slug),
			{ intent: "remove", memberId: memberId ?? "" },
			people.owner,
			{ byScript: true },
		);
		expect(removed.status).toBe(200);

		expect(await value<string>("select status from work_requests where id = 'w2'")).toBe("pending");
		expect(await pageBody(await open(approvals, people.manager))).not.toContain(asked);
		expect(await waiting()).toBe(0);
	});
});
