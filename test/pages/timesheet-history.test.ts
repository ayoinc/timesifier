import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { captureEmail, type Mailbox } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { row, seedMembership, value } from "../organisations/harness";
import { open, type Person, person, submit, textOf } from "./harness";
import { seedProject } from "./periods-seed";
import { KINDS, type Kind, type Roles, seedRoles } from "./roles-seed";

// The reason for a correction on the Timesheet (TS-151, compliance §3.11 and
// §5, decision 87). A week a member submitted and had returned is open again,
// and every change to or deletion of its entries asks why: without a reason
// the page refuses and nothing changes. The entry's history lists each change
// with its reason, to whoever reads that person's records, and Approvals shows
// what changed since the return.

const MONDAY = "2026-11-09";
const TUESDAY = "2026-11-10";
const REASON = "Two hours were on Brand, not Site.";

let mailbox: Mailbox;
let roles: Roles;
let contractor: Person;
let stranger: Person;
let site: string;
let sheet: string;
let approvals: string;

beforeEach(async () => {
	await freshDatabase();
	mailbox = captureEmail();
	roles = await seedRoles(mailbox);
	contractor = await person(mailbox, "carl@example.com");
	await seedMembership(roles.acme.id, contractor.user.id, "member");
	await env.DB.prepare("update memberships set is_contractor = 1 where user_id = ?")
		.bind(contractor.user.id)
		.run();
	stranger = await person(mailbox, "sam@example.com");
	await env.DB.prepare("update users set name = 'Linus Member' where id = ?")
		.bind(roles.people.member.user.id)
		.run();
	site = await seedProject(roles.acme.id, "Site");
	sheet = `/app/${roles.acme.slug}?index`;
	approvals = `/app/${roles.acme.slug}/approvals`;
}, 60_000);

afterEach(() => {
	vi.restoreAllMocks();
});

async function post(path: string, fields: Record<string, string>, who: Person) {
	const response = await submit(path, fields, who, { byScript: true });
	return { status: response.status, text: await response.text() };
}

/** The member's two hours on Tuesday, their week submitted and returned by the owner; the entry's id. */
async function returnedWeek(): Promise<string> {
	const { member, owner } = roles.people;
	expect(
		(await post(sheet, { intent: "track", projectId: site, day: TUESDAY, hours: "2" }, member))
			.status,
	).toBe(200);
	expect((await post(sheet, { intent: "submit", startsOn: MONDAY }, member)).status).toBe(200);
	const period = await value<string>("select id from periods where user_id = ?", member.user.id);
	expect(
		(
			await post(
				approvals,
				{ intent: "return", periodId: period as string, comment: "Check Tuesday" },
				owner,
			)
		).status,
	).toBe(200);
	return (await value<string>(
		"select id from time_entries where user_id = ?",
		member.user.id,
	)) as string;
}

const edit = (id: string, reason?: string) => ({
	intent: "edit",
	entryId: id,
	projectId: site,
	date: TUESDAY,
	start: "10:00",
	end: "11:00",
	...(reason === undefined ? {} : { reason }),
});

describe("a correction on the Timesheet", () => {
	it("reason after a return", async () => {
		const { member } = roles.people;
		const id = await returnedWeek();
		const entry = () =>
			row<{ started_at: number; ended_at: number }>(
				"select started_at, ended_at from time_entries where id = ?",
				id,
			);
		const before = await entry();
		const records = await value("select count(*) from activity_records where subject_id = ?", id);

		// Without a reason the edit, the cell and the deletion are refused, and nothing changes.
		expect((await post(sheet, edit(id), member)).status).toBe(400);
		expect((await post(sheet, edit(id, "   "), member)).status).toBe(400);
		expect(
			(await post(sheet, { intent: "cell", projectId: site, day: TUESDAY, hours: "1" }, member))
				.status,
		).toBe(400);
		expect((await post(sheet, { intent: "delete", entryId: id }, member)).status).toBe(400);
		expect(await entry()).toEqual(before);
		expect(await value("select count(*) from activity_records where subject_id = ?", id)).toBe(
			records,
		);

		// The page asks for the reason only where it is needed: in the returned week.
		const day = textOf(
			await (await open(`/app/${roles.acme.slug}?view=week&start=${MONDAY}`, member)).text(),
		);
		expect(day).toContain("This week was submitted before, so say why.");
		const lastWeek = textOf(
			await (await open(`/app/${roles.acme.slug}?view=week&start=2026-11-02`, member)).text(),
		);
		expect(lastWeek).not.toContain("This week was submitted before, so say why.");

		// With one, the edit is made and its record keeps why.
		expect((await post(sheet, edit(id, REASON), member)).status).toBe(200);
		expect(await row("select times_from, spent_on from time_entries where id = ?", id)).toEqual({
			times_from: "set",
			spent_on: TUESDAY,
		});
		expect(
			await value(
				"select reason from activity_records where subject_id = ? and action = 'time_entry.updated'",
				id,
			),
		).toBe(REASON);

		// Submitted again, Approvals shows what changed since the return, with why.
		expect((await post(sheet, { intent: "submit", startsOn: MONDAY }, member)).status).toBe(200);
		const page = textOf(
			await (await open(`${approvals}?week=${MONDAY}&status=pending`, roles.people.owner)).text(),
		);
		expect(page).toContain("Changed since it was returned:");
		expect(page).toContain(`Reason: ${REASON}`);
	});

	it("an entry moved out of a returned week is among that week's changes", async () => {
		const { member, owner } = roles.people;
		const lastMonday = "2026-11-02";
		const thursday = "2026-11-05";
		const moved = "It was Monday's work.";
		// A full day, 7:30, the most a day takes here as regular time.
		expect(
			(
				await post(
					sheet,
					{ intent: "track", projectId: site, day: thursday, hours: "7.5" },
					member,
				)
			).status,
		).toBe(200);
		expect((await post(sheet, { intent: "submit", startsOn: lastMonday }, member)).status).toBe(
			200,
		);
		const period = await value<string>("select id from periods where user_id = ?", member.user.id);
		expect(
			(
				await post(
					approvals,
					{ intent: "return", periodId: period as string, comment: "Check Thursday" },
					owner,
				)
			).status,
		).toBe(200);
		const id = (await value<string>(
			"select id from time_entries where user_id = ?",
			member.user.id,
		)) as string;

		// The 7:30 moves from Thursday 5 November to Monday 9 November, in the week after.
		expect(
			(
				await post(
					sheet,
					{ ...edit(id, moved), date: MONDAY, start: "09:00", end: "16:30" },
					member,
				)
			).status,
		).toBe(200);
		expect(await value("select spent_on from time_entries where id = ?", id)).toBe(MONDAY);

		// Submitted again, the week of 2 November shows that Thursday lost it, with why.
		expect((await post(sheet, { intent: "submit", startsOn: lastMonday }, member)).status).toBe(
			200,
		);
		const page = textOf(
			await (await open(`${approvals}?week=${lastMonday}&status=pending`, owner)).text(),
		);
		expect(page).not.toContain("Not changed since it was returned.");
		expect(page).toContain("Changed since it was returned:");
		expect(page).toContain(`Reason: ${moved}`);
	});

	it("a week never submitted asks for none", async () => {
		const { member } = roles.people;
		expect(
			(await post(sheet, { intent: "track", projectId: site, day: TUESDAY, hours: "2" }, member))
				.status,
		).toBe(200);
		const id = (await value<string>(
			"select id from time_entries where user_id = ?",
			member.user.id,
		)) as string;
		expect((await post(sheet, edit(id), member)).status).toBe(200);
		expect((await post(sheet, { intent: "delete", entryId: id }, member)).status).toBe(200);
	});
});

describe("the entry's history with its reasons, by role", () => {
	// Compliance §5, "Entry history with reasons": owners and admins see all,
	// Finance as the activity log, a manager their team's people, the person
	// their own; another member, a contractor and a stranger nothing.
	const sees: Record<Kind | "contractor" | "stranger", boolean> = {
		owner: true,
		admin: true,
		finance: true,
		manager: true,
		member: true,
		contractor: false,
		stranger: false,
	};

	for (const kind of [...KINDS, "contractor", "stranger"] as const) {
		it(`${kind}: ${sees[kind] ? "reads the reason" : "is answered 404"}`, async () => {
			const id = await returnedWeek();
			expect((await post(sheet, edit(id, REASON), roles.people.member)).status).toBe(200);
			const who =
				kind === "contractor" ? contractor : kind === "stranger" ? stranger : roles.people[kind];
			const response = await open(`/app/${roles.acme.slug}/history?entry=${id}`, who);
			if (!sees[kind]) {
				expect(response.status).toBe(404);
				return;
			}
			expect(response.status).toBe(200);
			const text = textOf(await response.text());
			expect(text).toContain("Changed a time entry");
			expect(text).toContain(`Reason: ${REASON}`);
		});
	}
});
