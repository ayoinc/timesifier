import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { giveContract } from "~/contracts/contracts.server";
import { ContractFields } from "~/contracts/forms";
import { organisationScope } from "~/db";
import { toilOf } from "~/leave/toil.server";
import { captureEmail, type Mailbox } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { createOrganisation, seedMembership, value } from "../organisations/harness";
import { open, type Person, pageBody, person, submit, textOf } from "./harness";
import { kindOf, seedLeave, seedToilKind } from "./leave-seed";
import { markOvertime, seedEntry, seedPeriod, seedProject } from "./periods-seed";
import { type Roles, seedRoles } from "./roles-seed";

// Time off in lieu on Time off (TS-098c, research/contracts-model.md
// sections 3, 6 and 7): who sees a balance and may ask for it, by role, and
// taking it: no more than is held less what waits, with notice in working
// days (D4, decision 51) and decided as any kind is (D5 and D6, decisions 47
// and 48). The ledger itself is test/leave/toil.test.ts.

const TIME_OFF = "/app/acme/time-off";
/** Monday 16 November 2026, noon in London. */
const T0 = Date.parse("2026-11-16T12:00:00Z");
const TODAY = "2026-11-16";
/** The week before, Monday 9 November, which held Linus's overtime. */
const LAST_WEEK = "2026-11-09";

let mailbox: Mailbox;
let roles: Roles;
let acme: Roles["acme"];
let ada: Person;
let linus: Person;
let hedy: Person;
/** A contractor of Acme, under a contractor's contract. */
let mona: Person;
/** A member of Globex, nobody in Acme. */
let bola: Person;
let toilKind: string;

beforeEach(async () => {
	await freshDatabase();
	mailbox = captureEmail();
	roles = await seedRoles(mailbox);
	acme = roles.acme;
	({ owner: ada, member: linus, manager: hedy } = roles.people);
	mona = await person(mailbox, "mona@example.com");
	await seedMembership(acme.id, mona.user.id, "member");
	bola = await person(mailbox, "bola@example.com");
	await createOrganisation(bola.cookie, "Globex");
	for (const who of [ada, linus, hedy, mona]) {
		await env.DB.prepare("update users set time_zone = 'Europe/London' where id = ?")
			.bind(who.user.id)
			.run();
	}
	await env.DB.prepare("update organisations set overtime_policy = 'allowed' where id = ?")
		.bind(acme.id)
		.run();
	toilKind = await seedToilKind(acme.id);
	// Every clock the server reads, `new Date()` too, as a request is approved on its day.
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(T0);

	// Linus banks overtime at time and a half; last week's 6:00 of it was approved: 9:00 held.
	await give(linus, { overtimePay: "toil", overtimeMultiplier: "15000" });
	const site = await seedProject(acme.id, "Site");
	for (const day of ["2026-11-10", "2026-11-11"]) {
		await markOvertime(
			await seedEntry(acme.id, linus.user.id, site, `${day}T17:00:00Z`, `${day}T20:00:00Z`),
		);
	}
	await seedPeriod(acme.id, linus.user.id, LAST_WEEK, "approved");
}, 60_000);

afterEach(() => {
	vi.useRealTimers();
});

const scope = () => organisationScope(env.DB, acme.id);

async function give(who: Person, more: Record<string, string>, kind = "permanent") {
	return giveContract(
		scope(),
		ada.user.id,
		who.user.id,
		"2026-01-05",
		ContractFields.parse({
			kind,
			payBasis: "yearly",
			pay: "32000",
			currency: "GBP",
			overtimePay: "unpaid",
			...more,
		}),
		TODAY,
	);
}

async function ask(who: Person, fields: Record<string, string>, path = TIME_OFF) {
	const response = await submit(path, fields, who, { byScript: true });
	return { status: response.status, said: await response.text() };
}

/** Asks for time off in lieu as `who`, with a reason in case it is short notice unless `more` says otherwise. */
const askToil = (
	who: Person,
	startsOn: string,
	endsOn: string,
	more: Record<string, string> = {},
) =>
	ask(who, {
		intent: "request",
		kindId: toilKind,
		startsOn,
		endsOn,
		noticeReason: "Arranged with the team",
		...more,
	});

async function textAt(path: string, who: Person) {
	const response = await open(path, who);
	expect(response.status, path).toBe(200);
	return textOf(await pageBody(response));
}

const LINE =
	"Time off in lieu: 9:00. 4:30 of it expires on Monday 8 February 2027. Earned: 9:00. Taken: 0:00.";

describe("Time off, by role", () => {
	it("shows the person whose contract banks overtime their balance and each day it expires, and lets them ask for it", async () => {
		const text = await textAt(TIME_OFF, linus);
		expect(text).toContain(LINE);
		expect(text).toContain("9:00 held");
		expect(text).toContain("4:30 expires on Monday 8 February 2027");
		expect(text).toContain("4:30 expires on Tuesday 9 February 2027");
		expect(await pageBody(await open(TIME_OFF, linus))).toContain(toilKind);
	});

	it("shows nobody else's balance: owner, admin, Finance and manager see only their own, and have none", async () => {
		for (const who of [ada, roles.people.admin, roles.people.finance, hedy]) {
			const html = await pageBody(await open(TIME_OFF, who));
			expect(textOf(html), who.user.email).not.toContain("Time off in lieu");
			// None banks overtime, so the kind is not theirs to ask for.
			expect(html, who.user.email).not.toContain(toilKind);
		}
	});

	it("never lets a contractor bank overtime, nor ask for time off in lieu", async () => {
		const refused = await give(mona, { overtimePay: "toil" }, "contractor");
		expect(refused.change).toBe("contractor-toil");
		expect(
			await give(mona, { overtimePay: "paid", overtimeMultiplier: "15000" }, "contractor"),
		).toMatchObject({
			change: "done",
		});
		const html = await pageBody(await open(TIME_OFF, mona));
		expect(textOf(html)).not.toContain("Time off in lieu");
		expect(html).not.toContain(toilKind);
		const asked = await askToil(mona, "2026-12-14", "2026-12-14");
		expect(asked.status).toBe(400);
		expect(asked.said).toContain("You have 0:00 of time off in lieu. This asks for 7:30.");
	});

	it("keeps a stranger out: another organisation's member neither sees it nor may ask for it", async () => {
		expect((await open(TIME_OFF, bola)).status).toBe(404);
		const asked = await askToil(bola, "2026-12-14", "2026-12-14", {});
		expect(asked.status).toBe(404);
		const own = await ask(
			bola,
			{ intent: "request", kindId: toilKind, startsOn: "2026-12-14", endsOn: "2026-12-14" },
			"/app/globex/time-off",
		);
		expect(own.status).toBe(400);
		expect(own.said).toContain("Choose a kind of leave.");
		expect(await value("select count(*) from leave_requests where kind_id = ?", toilKind)).toBe(0);
	});
});

describe("taking it", () => {
	it("refuses more than is held less what waits, in the sentence", async () => {
		// Two whole days are 15:00: more than the 9:00 held.
		const tooMuch = await askToil(linus, "2026-12-14", "2026-12-15");
		expect(tooMuch.status).toBe(400);
		expect(tooMuch.said).toContain("You have 9:00 of time off in lieu. This asks for 15:00.");

		// A whole day waits; then half a day more is past what is left once it is counted.
		expect((await askToil(linus, "2026-12-14", "2026-12-14")).status).toBe(200);
		const more = await askToil(linus, "2026-12-15", "2026-12-15", { startsHalf: "on" });
		expect(more.status).toBe(400);
		expect(more.said).toContain(
			"You have 9:00 of time off in lieu, and 7:30 of it is already asked for. This asks for 3:45.",
		);
		const text = await textAt(TIME_OFF, linus);
		expect(text).toContain("Taken: 0:00; waiting: 7:30.");
	});

	it("follows the kind's notice in working days (D4)", async () => {
		// Asked on Monday for Wednesday: 2 working days, short of the kind's 14.
		const short = await askToil(linus, "2026-11-18", "2026-11-18", { noticeReason: "" });
		expect(short.status).toBe(400);
		expect(short.said).toContain("This is short notice (2 working days): say why in one line.");
		const withReason = await askToil(linus, "2026-11-18", "2026-11-18");
		expect(withReason.status).toBe(200);
		expect(
			await value(
				"select short_notice from leave_requests where user_id = ? and kind_id = ?",
				linus.user.id,
				toilKind,
			),
		).toBe(1);
	});

	it("is decided as any kind is (D5 and D6): never by the person, by their manager, and taken once approved", async () => {
		const asked = await askToil(linus, "2026-12-14", "2026-12-14");
		expect(asked.said).toContain("Requested. It waits for a manager's approval.");
		const id = await value<string>("select id from leave_requests where kind_id = ?", toilKind);
		// Linus's manager is told; nobody is told of their own.
		expect(
			await value(
				"select count(*) from notifications where kind = 'request-waiting' and user_id = ?",
				hedy.user.id,
			),
		).toBe(1);
		expect(
			await value(
				"select count(*) from notifications where kind = 'request-waiting' and user_id = ?",
				linus.user.id,
			),
		).toBe(0);
		expect((await ask(linus, { intent: "approve", requestId: id ?? "" })).status).toBe(403);

		expect((await ask(hedy, { intent: "approve", requestId: id ?? "" })).status).toBe(200);
		expect(await textAt(TIME_OFF, linus)).toContain(
			"Time off in lieu: 1:30. 1:30 of it expires on Tuesday 9 February 2027. Earned: 9:00. Taken: 7:30.",
		);
		const toil = await toilOf(scope(), linus.user.id);
		expect(toil?.ledger).toMatchObject({ earned: 540, taken: 450, expired: 0, balance: 90 });
	});

	it("is decided by an owner or admin while the manager is away all day (D6), and refused if what is held has gone", async () => {
		// Hedy is on leave all of today: the request goes to the owners and admins instead.
		await seedLeave(acme.id, hedy.user.id, "annual", TODAY, TODAY);
		await askToil(linus, "2026-12-14", "2026-12-14");
		const id = await value<string>("select id from leave_requests where kind_id = ?", toilKind);
		expect(
			await value(
				"select count(*) from notifications where kind = 'request-waiting' and user_id = ?",
				hedy.user.id,
			),
		).toBe(0);
		expect(
			await value(
				"select count(*) from notifications where kind = 'request-waiting' and user_id = ?",
				ada.user.id,
			),
		).toBe(1);

		// Last week is reopened, so the 9:00 it earned is taken back, and the request is no longer covered.
		await env.DB.prepare("update periods set status = 'returned' where user_id = ?")
			.bind(linus.user.id)
			.run();
		const refused = await ask(ada, { intent: "approve", requestId: id ?? "" });
		expect(refused.status).toBe(409);
		// He has no name, so he is named by his address.
		expect(refused.said).toContain(
			"linus@example.com has 0:00 of time off in lieu. This asks for 7:30.",
		);
		expect(await value("select status from leave_requests where id = ?", id)).toBe("pending");
	});
});

describe("the cap on Approvals", () => {
	it("flags a waiting week whose overtime the cap keeps from earning, to those who decide it", async () => {
		await env.DB.prepare("update contract_versions set toil_cap_minutes = 270").run();
		await env.DB.prepare("update periods set status = 'submitted' where user_id = ?")
			.bind(linus.user.id)
			.run();
		const flag =
			"time off in lieu is at its cap of 4:30. This week's 6:00 of overtime earns 4:30 of the 9:00 it would.";
		const page = `/app/acme/approvals?week=${LAST_WEEK}&status=pending`;
		for (const who of [ada, roles.people.admin, hedy]) {
			expect(await textAt(page, who), who.user.email).toContain(flag);
		}
		for (const who of [linus, mona, roles.people.finance, bola]) {
			const response = await open(page, who);
			expect(textOf(await pageBody(response)), who.user.email).not.toContain(flag);
		}
		// Once approved it earns what the cap allows, and the week is no longer waiting.
		expect((await toilOf(scope(), linus.user.id))?.ledger.balance).toBe(0);
		await env.DB.prepare("update periods set status = 'approved' where user_id = ?")
			.bind(linus.user.id)
			.run();
		expect((await toilOf(scope(), linus.user.id))?.ledger).toMatchObject({
			earned: 270,
			balance: 270,
		});
	});
});
