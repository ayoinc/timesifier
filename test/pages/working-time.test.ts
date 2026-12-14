import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { organisationScope } from "~/db";
import { membersPath } from "~/shell/destinations";
import type { TimesFrom } from "~/time/times-from";

import { captureEmail, type Mailbox } from "../auth/harness";
import { seedFinding } from "../compliance/findings-seed";
import { freshDatabase } from "../db/database";
import { createOrganisation, row, seedMembership, seedTeam, value } from "../organisations/harness";
import { open, openData, type Person, person, submit, textOf } from "./harness";
import { seedProject } from "./periods-seed";
import { KINDS, type Kind, type Roles, seedRoles } from "./roles-seed";

// Team › Working time (TS-152, compliance §3.1, §5 and §6, decision 88).
// Owners and admins see everyone's findings, a manager their teams' people's;
// Finance, a member, a contractor and a stranger get the organisation's 404,
// and a person reads their own on My account. Owners, admins and managers
// explain a finding with an exception and compensatory rest, or acknowledge it
// with a note; each is logged, and nobody decides their own while another
// owner or admin could.

const NAMES: Record<Kind, string> = {
	owner: "Ada Owner",
	admin: "Grace Admin",
	finance: "Katherine Finance",
	manager: "Hedy Manager",
	member: "Linus Member",
};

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
}, 60_000);

afterEach(() => {
	vi.restoreAllMocks();
});

async function post(fields: Record<string, string>, who: Person, at = page) {
	const response = await submit(at, fields, who, { byScript: true });
	return { status: response.status, text: await response.text() };
}

const statusOf = (findingId: string) =>
	row<{ status: string; exception: string | null; note: string | null; decided_by: string | null }>(
		"select status, exception, note, decided_by from compliance_findings where id = ?",
		findingId,
	);

describe("Team › Working time by role", () => {
	const sees: Record<Kind | "contractor" | "stranger", boolean> = {
		owner: true,
		admin: true,
		finance: false,
		manager: true,
		member: false,
		contractor: false,
		stranger: false,
	};

	for (const kind of [...KINDS, "contractor", "stranger"] as const) {
		it(`${kind}: ${sees[kind] ? "sees the findings it may" : "is answered 404"}`, async () => {
			await seedFinding(roles.acme.id, roles.people.member.user.id);
			await seedFinding(roles.acme.id, roles.people.admin.user.id, "2026-10-12");
			const who =
				kind === "contractor" ? contractor : kind === "stranger" ? stranger : roles.people[kind];
			const response = await open(page, who);
			if (!sees[kind]) {
				expect(response.status).toBe(404);
				expect((await openData(page, who)).status).toBe(404);
				return;
			}
			expect(response.status).toBe(200);
			const text = textOf(await response.text());
			// Linus is in Design, which Hedy manages; Grace is in no team.
			expect(text).toContain(
				"Linus Member has averaged 50:00 a week over 17 weeks, and has not opted out of the 48-hour week.",
			);
			const seesGrace = kind !== "manager";
			expect(text.includes("Grace Admin has averaged 50:00")).toBe(seesGrace);
			// A contractor is not checked, so is not listed.
			expect(text).not.toContain("carl@example.com");
		});
	}

	it("a person reads their own findings on My account, and nobody else's", async () => {
		await seedFinding(roles.acme.id, roles.people.member.user.id);
		await seedFinding(roles.acme.id, roles.people.finance.user.id, "2026-10-12");
		const account = `/app/${roles.acme.slug}/account`;
		const own = textOf(await (await open(account, roles.people.member)).text());
		expect(own).toContain(
			"You have averaged 50:00 a week over 17 weeks, and have not opted out of the 48-hour week.",
		);
		expect(own).toContain("Since Monday 5 October 2026");
		const finance = textOf(await (await open(account, roles.people.finance)).text());
		expect(finance).toContain("You have averaged 50:00");
		expect(finance).not.toContain("Linus");
		const owner = textOf(await (await open(account, roles.people.owner)).text());
		expect(owner).toContain("The working time checks found nothing in your hours this past year.");
	});

	it("lists a leaver for a week they left findings or hours in, by the name their account keeps", async () => {
		const { owner, manager } = roles.people;
		// Ann works nights, in a team Hedy manages; her finding opened on Monday 2 November.
		const ann = await person(mailbox, "ann@example.com");
		await seedMembership(roles.acme.id, ann.user.id, "member");
		await env.DB.prepare("update users set name = 'Ann Nights' where id = ?")
			.bind(ann.user.id)
			.run();
		await seedTeam(roles.acme.id, "Nights", {
			members: [ann.user.id],
			managers: [manager.user.id],
		});
		await seedFinding(roles.acme.id, ann.user.id, "2026-11-02");
		const site = await seedProject(roles.acme.id, "Site");
		const startedAt = new Date("2026-11-24T21:00:00Z");
		await organisationScope(env.DB, roles.acme.id).timeEntries.insert({
			userId: ann.user.id,
			projectId: site,
			startedAt,
			endedAt: new Date(startedAt.getTime() + 9 * 3_600_000),
			spentOn: "2026-11-24",
			timesFrom: "timer",
		});
		const week = `${page}?week=2026-11-23`;
		const before = textOf(await (await open(week, manager)).text());
		expect(before).toContain("Ann Nights has averaged 50:00");

		// Friday 27 November: the owner removes her.
		const membership = await value<string>(
			"select id from memberships where organisation_id = ? and user_id = ?",
			roles.acme.id,
			ann.user.id,
		);
		const removed = await submit(
			membersPath(roles.acme.slug),
			{ intent: "remove", memberId: membership ?? "" },
			owner,
			{ byScript: true },
		);
		expect(removed.status).toBe(200);
		expect(await value("select count(*) from memberships where user_id = ?", ann.user.id)).toBe(0);

		// The owner still reads her finding and her hours for the week of 23 November.
		const text = textOf(await (await open(week, owner)).text());
		expect(text).toContain(
			"Ann Nights has averaged 50:00 a week over 17 weeks, and has not opted out of the 48-hour week.",
		);
		expect(text).toMatch(/Ann Nights[^:]*9:00/);
		// A manager reads only the people of their teams, which she no longer is.
		const managers = textOf(await (await open(week, manager)).text());
		expect(managers).not.toContain("Ann Nights");
	});
});

describe("deciding a finding", () => {
	it("explain and acknowledge", async () => {
		const { owner, manager, member, finance } = roles.people;
		const linus = member.user.id;
		const first = await seedFinding(roles.acme.id, linus);
		const second = await seedFinding(roles.acme.id, linus, "2026-10-12");
		const third = await seedFinding(roles.acme.id, roles.people.admin.user.id, "2026-10-19");

		// An exception with compensatory rest.
		const explained = await post(
			{
				intent: "explain",
				findingId: first,
				exception: "shift_change",
				restHours: "11",
				restOn: "2026-10-07",
				note: "Rota changed for the launch",
			},
			owner,
		);
		expect(explained.status).toBe(200);
		expect(await row("select * from compliance_findings where id = ?", first)).toMatchObject({
			status: "compensated",
			exception: "shift_change",
			compensatory_minutes: 660,
			compensated_on: "2026-10-07",
			note: "Rota changed for the launch",
			decided_by: owner.user.id,
		});

		// An acknowledgement needs its note.
		expect((await post({ intent: "acknowledge", findingId: second }, manager)).status).toBe(400);
		expect((await statusOf(second))?.status).toBe("open");
		expect(
			(
				await post(
					{ intent: "acknowledge", findingId: second, note: "Hours cut from next week" },
					manager,
				)
			).status,
		).toBe(200);
		expect(await statusOf(second)).toEqual({
			status: "acknowledged",
			exception: null,
			note: "Hours cut from next week",
			decided_by: manager.user.id,
		});

		// An exception alone.
		expect(
			(await post({ intent: "explain", findingId: third, exception: "agreement" }, owner)).status,
		).toBe(200);
		expect((await statusOf(third))?.status).toBe("explained");

		// Rest needs its hours and its day.
		const fourth = await seedFinding(roles.acme.id, linus, "2026-10-26");
		expect(
			(
				await post(
					{ intent: "explain", findingId: fourth, exception: "emergency", restHours: "11" },
					owner,
				)
			).status,
		).toBe(400);
		expect((await statusOf(fourth))?.status).toBe("open");

		// Each is logged, the person's record, without the note.
		const records = await env.DB.prepare(
			"select action, actor_id, owner_id, summary from activity_records where subject_type = 'compliance_finding' order by created_at, id",
		).all<{ action: string; actor_id: string; owner_id: string; summary: string }>();
		expect(records.results.map((r) => [r.action, r.actor_id, r.owner_id])).toEqual([
			["compliance_finding.compensated", owner.user.id, linus],
			["compliance_finding.acknowledged", manager.user.id, linus],
			["compliance_finding.explained", owner.user.id, roles.people.admin.user.id],
		]);
		expect(JSON.parse(records.results[0]?.summary ?? "{}")).toEqual({
			before: { status: "open" },
			after: {
				status: "compensated",
				exception: "shift_change",
				compensatoryMinutes: 660,
				compensatedOn: "2026-10-07",
			},
		});
		expect(records.results.some((r) => r.summary.includes("Rota changed"))).toBe(false);

		// Decided once: a second decision changes nothing.
		expect(
			(await post({ intent: "acknowledge", findingId: first, note: "Again" }, owner)).status,
		).toBe(409);

		// The page says what was decided.
		const text = textOf(await (await open(page, owner)).text());
		expect(text).toContain(
			"A change of shift. Compensatory rest of 11:00 on Wednesday 7 October 2026",
		);
		expect(text).toContain("“Hours cut from next week”");

		// Finance and a member are not shown Team; a manager does not reach a finding outside their teams.
		const fifth = await seedFinding(roles.acme.id, roles.people.admin.user.id, "2026-11-02");
		for (const who of [finance, member]) {
			expect(
				(await post({ intent: "acknowledge", findingId: fifth, note: "No" }, who)).status,
			).toBe(404);
		}
		expect(
			(await post({ intent: "acknowledge", findingId: fifth, note: "No" }, manager)).status,
		).toBe(404);
		expect((await statusOf(fifth))?.status).toBe("open");

		// A finding of another organisation is not here.
		const initrode = await createOrganisation(stranger.cookie, "Initrode");
		const theirs = await seedFinding(initrode.id, stranger.user.id);
		expect(
			(await post({ intent: "acknowledge", findingId: theirs, note: "No" }, owner)).status,
		).toBe(404);
		expect((await statusOf(theirs))?.status).toBe("open");
	});

	it("not your own while another could", async () => {
		const { owner, admin, manager } = roles.people;
		const admins = await seedFinding(roles.acme.id, admin.user.id);
		const managers = await seedFinding(roles.acme.id, manager.user.id);

		// Grace may not decide her own while Ada could; Ada may.
		expect(
			(await post({ intent: "acknowledge", findingId: admins, note: "Mine" }, admin)).status,
		).toBe(403);
		expect((await statusOf(admins))?.status).toBe("open");
		// Grace sees her finding, without the button that decides it.
		const html = await (await open(page, admin)).text();
		expect(textOf(html)).toContain("Grace Admin has averaged 50:00");
		expect(html).not.toContain("Decide Grace Admin");
		expect(
			(await post({ intent: "acknowledge", findingId: admins, note: "Spoke to Grace" }, owner))
				.status,
		).toBe(200);

		// Hedy, who manages Design, may not decide her own: an owner or admin could.
		expect(
			(await post({ intent: "acknowledge", findingId: managers, note: "Mine" }, manager)).status,
		).toBe(403);
		expect((await statusOf(managers))?.status).toBe("open");

		// Alone in Initrode, Sam decides his own, and the record says so.
		const initrode = await createOrganisation(stranger.cookie, "Initrode");
		const own = await seedFinding(initrode.id, stranger.user.id);
		const at = `/app/${initrode.slug}/team/working-time`;
		expect(
			(
				await post(
					{ intent: "acknowledge", findingId: own, note: "I took Friday off" },
					stranger,
					at,
				)
			).status,
		).toBe(200);
		const summary = await value<string>(
			"select summary from activity_records where subject_id = ? and action = 'compliance_finding.acknowledged'",
			own,
		);
		expect(JSON.parse(summary ?? "{}").after).toEqual({ status: "acknowledged", alone: true });
		expect(textOf(await (await open(at, stranger)).text())).toContain(
			"Acknowledged, by the person themselves, as nobody else here could",
		);
	});
});

describe("days whose times were not recorded", () => {
	it("are counted for each person's week, and the page says why", async () => {
		const site = await seedProject(roles.acme.id, "Site");
		const scope = organisationScope(env.DB, roles.acme.id);
		const entry = async (day: string, timesFrom: TimesFrom) => {
			const startedAt = new Date(`${day}T09:00:00Z`);
			await scope.timeEntries.insert({
				userId: roles.people.member.user.id,
				projectId: site,
				startedAt,
				endedAt: new Date(startedAt.getTime() + 8 * 3_600_000),
				spentOn: day,
				timesFrom,
			});
		};
		await entry("2026-11-02", "typed");
		await entry("2026-11-03", "import");
		await entry("2026-11-04", "timer");

		const text = textOf(await (await open(`${page}?week=2026-11-02`, roles.people.owner)).text());
		expect(text).toContain("Linus Member");
		expect(text).toContain("Times not recorded on 2 days that week");
		expect(text).toContain("24:00");
		expect(text).toContain(
			"Rest, break and night checks need real start and end times, so days with typed hours are not judged by them.",
		);
		// It is not a finding.
		expect(await value("select count(*) from compliance_findings")).toBe(0);
	});
});
