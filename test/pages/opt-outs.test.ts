import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { noticeEndsOn } from "~/contracts/contracts";
import { giveContract } from "~/contracts/contracts.server";
import { ContractFields } from "~/contracts/forms";
import { organisationScope } from "~/db";
import { contractPath } from "~/shell/destinations";
import { formatDayWithYear } from "~/time/format";

import { captureEmail, type Mailbox } from "../auth/harness";
import { seedFinding } from "../compliance/findings-seed";
import { freshDatabase } from "../db/database";
import { seedMembership, value } from "../organisations/harness";
import { open, openData, type Person, person, submit, textOf } from "./harness";
import { seedPeriod } from "./periods-seed";
import { KINDS, type Kind, type Roles, seedRoles } from "./roles-seed";

// The 48-hour average's findings and the opt-out register by role (TS-153,
// compliance §3.2, §3.3 and §5). Owners and admins see everyone's on Working
// time, Team and Approvals, a manager their teams' people's; Finance, a
// member, a contractor and a stranger never; the person their own opt-out on
// My account, where they give notice to end it. Owners and admins record
// notice on the contract, Sunday objections and the reference period.

const NAMES: Record<Kind, string> = {
	owner: "Ada Owner",
	admin: "Grace Admin",
	finance: "Katherine Finance",
	manager: "Hedy Manager",
	member: "Linus Member",
};
const TODAY = new Date().toISOString().slice(0, 10);

let mailbox: Mailbox;
let roles: Roles;
let contractor: Person;
let stranger: Person;
let page: string;

beforeEach(async () => {
	await freshDatabase();
	mailbox = captureEmail();
	roles = await seedRoles(mailbox);
	for (const kind of KINDS) {
		await env.DB.prepare("update users set name = ? where id = ?")
			.bind(NAMES[kind], roles.people[kind].user.id)
			.run();
	}
	contractor = await person(mailbox, "carl@example.com");
	await seedMembership(roles.acme.id, contractor.user.id, "member");
	await env.DB.prepare("update memberships set is_contractor = 1 where user_id = ?")
		.bind(contractor.user.id)
		.run();
	stranger = await person(mailbox, "sam@example.com");
	page = `/app/${roles.acme.slug}/team/working-time`;
	// Linus (in Design, which Hedy manages) and Grace opted out on 2 March 2026.
	for (const kind of ["member", "admin"] as const) {
		const given = await giveContract(
			organisationScope(env.DB, roles.acme.id),
			roles.people.owner.user.id,
			roles.people[kind].user.id,
			"2026-03-02",
			ContractFields.parse({
				kind: "permanent",
				payBasis: "yearly",
				pay: "32000",
				currency: "GBP",
				overtimePay: "unpaid",
				optedOutOf48On: "2026-03-02",
				optOutNotice: "1m",
			}),
			TODAY,
		);
		expect(given.change).toBe("done");
	}
	// Linus averaged over 48 hours before he opted out, and the finding is still open.
	await seedFinding(roles.acme.id, roles.people.member.user.id, "2026-02-02", {
		averageMinutes: 3000,
		weeks: 17,
		provisional: true,
	});
}, 60_000);

afterEach(() => {
	vi.restoreAllMocks();
});

async function post(path: string, fields: Record<string, string>, who: Person) {
	const response = await submit(path, fields, who, { byScript: true });
	return { status: response.status, text: await response.text() };
}

const whoIs = (kind: Kind | "contractor" | "stranger") =>
	kind === "contractor" ? contractor : kind === "stranger" ? stranger : roles.people[kind];

describe("by role", () => {
	const sees: Record<Kind | "contractor" | "stranger", "everyone" | "team" | "none"> = {
		owner: "everyone",
		admin: "everyone",
		finance: "none",
		manager: "team",
		member: "none",
		contractor: "none",
		stranger: "none",
	};

	for (const kind of [...KINDS, "contractor", "stranger"] as const) {
		it(`${kind}: ${sees[kind]}`, async () => {
			const who = whoIs(kind);
			const response = await open(page, who);
			if (sees[kind] === "none") {
				expect(response.status).toBe(404);
				expect((await openData(page, who)).status).toBe(404);
				// Nor on Team, where the flag of the average stands.
				const team = textOf(await (await open(`/app/${roles.acme.slug}/team`, who)).text());
				expect(team).not.toContain("Over the 48-hour average");
				return;
			}
			const text = textOf(await response.text());
			expect(text).toContain(
				"Linus Member has averaged 50:00 a week over 17 weeks (provisional), and has not opted out of the 48-hour week.",
			);
			expect(text).toContain("Signed Monday 2 March 2026; ended by one month's written notice");
			expect(text.includes("Grace Admin")).toBe(sees[kind] === "everyone");
			expect(text).toContain("Each person's hours are averaged over any 17 weeks in a row");

			const team = textOf(await (await open(`/app/${roles.acme.slug}/team`, who)).text());
			expect(team).toContain("Over the 48-hour average: 50:00 a week over 17 weeks (provisional)");
		});
	}

	it("Approvals flags a waiting week of somebody over the average, to those who may see it", async () => {
		const { member, owner, manager, finance } = roles.people;
		await seedPeriod(roles.acme.id, member.user.id, "2026-10-05");
		const at = `/app/${roles.acme.slug}/approvals?week=2026-10-05&status=pending`;
		for (const who of [owner, manager]) {
			expect(textOf(await (await open(at, who)).text())).toContain(
				"Over the 48-hour average: 50:00 a week over 17 weeks (provisional)",
			);
		}
		expect(textOf(await (await open(at, finance)).text())).not.toContain("48-hour average");
	});

	it("the person reads their own opt-out on My account, and gives notice to end it", async () => {
		const { member } = roles.people;
		const account = `/app/${roles.acme.slug}/account`;
		const text = textOf(await (await open(account, member)).text());
		expect(text).toContain(
			"Opted out of the 48-hour week on Monday 2 March 2026, ended by one month's written notice.",
		);
		expect(text).toContain("End my opt-out");
		const ended = await post(account, { intent: "end-opt-out" }, member);
		expect(ended.status).toBe(200);
		expect(ended.text).toContain("Your notice is given.");
		expect(
			await value(
				"select count(*) from contract_versions v join contracts c on c.id = v.contract_id where c.user_id = ? and v.opt_out_notice_given_on = ?",
				member.user.id,
				TODAY,
			),
		).toBe(1);
	});

	it("notice that runs past the contract's end is recorded, and My account says when it ends", async () => {
		const { admin } = roles.people;
		// Grace's contract becomes a fixed term that ends in ten days: her month's notice outlasts it.
		await env.DB.prepare(
			"update contracts set kind = 'fixed_term', ends_on = date(?, '+10 days') where user_id = ?",
		)
			.bind(TODAY, admin.user.id)
			.run();
		const ended = await post(`/app/${roles.acme.slug}/account`, { intent: "end-opt-out" }, admin);
		expect(ended.status).toBe(200);
		expect(ended.text).toContain(
			`Your notice is given. Your opt-out ends on ${formatDayWithYear(noticeEndsOn(TODAY, "1m"))}; until then it stands.`,
		);
	});
});

describe("what owners and admins record", () => {
	it("notice to end an opt-out, on the contract: owners and admins, never a manager or Finance", async () => {
		const linus = roles.people.member.user.id;
		const at = contractPath(roles.acme.slug, linus);
		for (const kind of ["manager", "finance"] as const) {
			expect(
				(await post(at, { intent: "end-opt-out", givenOn: TODAY }, roles.people[kind])).status,
			).toBe(403);
		}
		const done = await post(at, { intent: "end-opt-out", givenOn: TODAY }, roles.people.admin);
		expect(done.status).toBe(200);
		expect(done.text).toContain("Notice is recorded. The opt-out ends on");
		// The register now says notice was given, and when it ends.
		const text = textOf(await (await open(page, roles.people.owner)).text());
		expect(text).toMatch(/Notice given .*: it ends on/);
	});

	it("a Sunday objection, and the reference period: owners and admins alone", async () => {
		const { owner, manager } = roles.people;
		const objection = {
			intent: "sunday-objection",
			userId: roles.people.member.user.id,
			noticeGivenOn: "2026-11-30",
		};
		expect((await post(page, objection, manager)).status).toBe(403);
		const recorded = await post(page, { ...objection, largeShop: "on" }, owner);
		expect(recorded.status).toBe(200);
		expect(recorded.text).toContain("It takes effect on Wednesday 30 December 2026.");
		expect(textOf(await (await open(page, manager)).text())).toContain(
			"Notice given Monday 30 November 2026; takes effect on Wednesday 30 December 2026",
		);

		const period = { intent: "reference-period", weeks: "26", effectiveFrom: "2026-01-01" };
		expect((await post(page, period, manager)).status).toBe(403);
		expect((await post(page, period, owner)).status).toBe(400);
		expect(
			(await post(page, { ...period, agreement: "The 2026 workforce agreement" }, owner)).status,
		).toBe(200);
		expect(textOf(await (await open(page, owner)).text())).toContain(
			"averaged over any 26 weeks in a row, under The 2026 workforce agreement",
		);
	});
});
