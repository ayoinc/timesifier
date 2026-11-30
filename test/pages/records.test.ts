import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { RECORDS_SEGMENT } from "~/compliance/paths";
import { captureEmail, type Mailbox } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { value } from "../organisations/harness";
import { open, pageBody, submit, textOf } from "./harness";
import { KINDS, type Roles, seedRoles } from "./roles-seed";

// Workspace settings › Records kept (TS-150, decision 86): how long each kind
// of record is kept, and holds on one person's records, which owners and
// admins place with a reason and lift; anybody else gets the organisation's
// 404. A hold is recorded as the organisation's own record, so the manager of
// the person held never reads its reason.

let mailbox: Mailbox;
let roles: Roles;

beforeEach(async () => {
	await freshDatabase();
	mailbox = captureEmail();
	roles = await seedRoles(mailbox);
}, 60_000);

const path = () => `/app/${roles.acme.slug}/${RECORDS_SEGMENT}`;

const holds = () =>
	value<number>(
		"select count(*) from record_holds where organisation_id = ? and lifted_at is null",
		roles.acme.id,
	);

describe("Records kept", () => {
	it("is opened by owners and admins; anybody else gets the organisation's 404", async () => {
		const expected = { owner: 200, admin: 200, finance: 404, manager: 404, member: 404 } as const;
		for (const kind of KINDS) {
			expect((await open(path(), roles.people[kind])).status, kind).toBe(expected[kind]);
		}
		const text = textOf(await pageBody(await open(path(), roles.people.owner)));
		expect(text).toContain(
			"Until 5 April, 7 years after the end of the tax year they relate to: a contract by the day it ended, a request by its last day, a change to a leave balance by its leave year.",
		);
		expect(text).toContain(
			"Until 5 April, 3 years after the end of the tax year of its last day, as HMRC asks of absence records.",
		);
	});

	it("holds a member's records with a reason, lists the hold, and lifts it; each is recorded as the organisation's own", async () => {
		const linus = roles.people.member;
		const placed = await submit(
			path(),
			{ intent: "place", userId: linus.user.id, reason: "Tribunal claim 1234567/2026" },
			roles.people.admin,
			{ byScript: true },
		);
		expect(placed.status).toBe(200);
		expect(await holds()).toBe(1);

		// A second hold on the same person is refused, and nothing is added.
		const again = await submit(
			path(),
			{ intent: "place", userId: linus.user.id, reason: "Another claim" },
			roles.people.owner,
			{ byScript: true },
		);
		expect(again.status).toBe(409);
		expect(await value<number>("select count(*) from record_holds")).toBe(1);

		const text = textOf(await pageBody(await open(path(), roles.people.owner)));
		expect(text).toContain("linus@example.com: held");
		expect(text).toContain("Tribunal claim 1234567/2026 Placed by grace@example.com on");

		// Recorded with no owner, so the manager of Design does not read it in the log.
		const record = await env.DB.prepare(
			"select owner_id, summary from activity_records where action = 'record_hold.placed'",
		).first<{ owner_id: string | null; summary: string }>();
		expect(record?.owner_id).toBeNull();
		expect(JSON.parse(record?.summary ?? "{}")).toEqual({
			after: { userId: linus.user.id, reason: "Tribunal claim 1234567/2026" },
		});

		const holdId = (await value<string>("select id from record_holds")) ?? "";
		const lifted = await submit(path(), { intent: "lift", holdId }, roles.people.owner, {
			byScript: true,
		});
		expect(lifted.status).toBe(200);
		expect(await holds()).toBe(0);
		expect(
			await value<number>(
				"select count(*) from activity_records where action = 'record_hold.lifted' and owner_id is null",
			),
		).toBe(1);
		// Lifting it again is refused.
		const twice = await submit(path(), { intent: "lift", holdId }, roles.people.owner, {
			byScript: true,
		});
		expect(twice.status).toBe(409);
	});

	it("refuses a hold on somebody the organisation keeps no records of", async () => {
		const stranger = await env.DB.prepare(
			"insert into users (id, name, email, email_verified, created_at, updated_at) values ('stranger', 'Stranger', 'stranger@example.com', 1, 0, 0) returning id",
		).first<{ id: string }>();
		const response = await submit(
			path(),
			{ intent: "place", userId: stranger?.id ?? "", reason: "A claim" },
			roles.people.owner,
			{ byScript: true },
		);
		expect(response.status).toBe(404);
		expect(await holds()).toBe(0);
	});
});
