import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { giveContract } from "~/contracts/contracts.server";
import { ContractFields } from "~/contracts/forms";
import { organisationScope, uuidv7 } from "~/db";
import { payrollRunPath } from "~/payroll/paths";
import {
	dayOver24,
	dayOverLimit,
	expensesWaiting,
	exportedSentence,
	FORMAT_LABELS,
	leaveWaiting,
	notEnded,
	weekNotApproved,
} from "~/payroll/payroll";
import { contractPath } from "~/shell/destinations";
import { captureEmail, type Mailbox } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { createOrganisation, seedMembership, value } from "../organisations/harness";
import { open, openData, type Person, pageBody, person, submit, textOf } from "./harness";
import { seedLeave } from "./leave-seed";
import { seedEntry, seedPeriod, seedProject } from "./periods-seed";
import { type Roles, seedRoles } from "./roles-seed";

// Reports › Payroll (TS-098f, decision 90; research/contracts-model.md
// sections 4, 6 and 9): who opens it and exports, what stops a month's export,
// one case for each refusal, and each export kept as a run that lists what
// changed since the run before it.

const PAYROLL = "/app/acme/reports/payroll";
const NOVEMBER = `${PAYROLL}?month=2026-11`;
/** Wednesday 2 December 2026, 09:00 in London: November has ended. */
const AFTER = Date.parse("2026-12-02T09:00:00Z");
/** Every week with a day of November, Mondays. */
const WEEKS = ["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"];
const WEEKDAYS = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"];

let mailbox: Mailbox;
let roles: Roles;
let acme: Roles["acme"];
let ada: Person;
let katherine: Person;
let linus: Person;
let hedy: Person;
/** A contractor of Acme. */
let mona: Person;
/** The owner of Globex, nobody in Acme. */
let bola: Person;
let site: string;

beforeEach(async () => {
	await freshDatabase();
	mailbox = captureEmail();
	roles = await seedRoles(mailbox);
	acme = roles.acme;
	({ owner: ada, finance: katherine, member: linus, manager: hedy } = roles.people);
	mona = await person(mailbox, "mona@example.com");
	await seedMembership(acme.id, mona.user.id, "member");
	await env.DB.prepare("update memberships set is_contractor = 1 where user_id = ?")
		.bind(mona.user.id)
		.run();
	bola = await person(mailbox, "bola@example.com");
	await createOrganisation(bola.cookie, "Globex");
	for (const [who, name] of [
		[linus, "Linus Torvalds"],
		[hedy, "Hedy Lamarr"],
	] as const) {
		await env.DB.prepare("update users set name = ? where id = ?").bind(name, who.user.id).run();
	}
	// Every clock the server reads, as on the day after November.
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(AFTER);

	// Linus and Hedy are employed and paid by the hour; each worked 7h30 every weekday of the first week.
	site = await seedProject(acme.id, "Site");
	await give(linus, { worksNumber: "W-100" });
	await give(hedy, { worksNumber: "W-200" });
	for (const who of [linus, hedy]) {
		for (const day of WEEKDAYS) {
			await seedEntry(acme.id, who.user.id, site, `${day}T09:00:00Z`, `${day}T16:30:00Z`);
		}
		for (const week of WEEKS) await seedPeriod(acme.id, who.user.id, week, "approved");
	}
}, 60_000);

afterEach(() => {
	vi.useRealTimers();
});

/** Gives `who` an hourly contract from 5 January 2026, as Ada. */
async function give(who: Person, fields: Record<string, string> = {}) {
	const given = await giveContract(
		organisationScope(env.DB, acme.id),
		ada.user.id,
		who.user.id,
		"2026-01-05",
		ContractFields.parse({
			kind: "permanent",
			payBasis: "hourly",
			pay: "15.00",
			currency: "GBP",
			overtimePay: "unpaid",
			...fields,
		}),
		"2026-11-16",
	);
	expect(given.change).toBe("done");
}

/** Exports November in `format` as `who`. */
function exportNovember(who: Person, format: "generic" | "brightpay" = "generic") {
	return submit(PAYROLL, { intent: "export", month: "2026-11", format }, who, { byScript: true });
}

const runs = () => value<number>("select count(*) from payroll_runs");
const textAt = async (path: string, who: Person) => textOf(await pageBody(await open(path, who)));

describe("by role", () => {
	it.each([
		["owner", 200],
		["admin", 200],
		["finance", 200],
		["manager", 404],
		["member", 404],
		["contractor", 404],
		["stranger", 404],
	] as const)("answers the %s %i, and exports only where it opens", async (role, status) => {
		const who = role === "contractor" ? mona : role === "stranger" ? bola : roles.people[role];
		// A run Ada made, for the download.
		expect((await exportNovember(ada)).status).toBe(200);
		const runId = (await value<string>("select id from payroll_runs")) ?? "";

		expect((await open(NOVEMBER, who)).status).toBe(status);
		expect((await openData(NOVEMBER, who)).status).toBe(status);
		const exported = await exportNovember(who);
		await exported.arrayBuffer();
		expect(exported.status).toBe(status);
		expect(await runs()).toBe(status === 200 ? 2 : 1);

		// A run's file: theirs to download where the page is, the organisation's 404 otherwise.
		const download = await open(payrollRunPath("acme", runId), who);
		await download.arrayBuffer();
		expect(download.status).toBe(status);
		// A run the organisation does not have is not there for anybody.
		const nowhere = await open(payrollRunPath("acme", uuidv7()), ada);
		await nowhere.arrayBuffer();
		expect(nowhere.status).toBe(404);
	});

	it("is shown under Reports to owners, admins and Finance alone", async () => {
		for (const role of ["owner", "admin", "finance", "manager", "member"] as const) {
			const html = await pageBody(
				await open("/app/acme/reports?range=this-week", roles.people[role]),
			);
			expect(html.includes(`href="${PAYROLL}`), role).toBe(
				["owner", "admin", "finance"].includes(role),
			);
		}
	});
});

describe("refusals", () => {
	/** The month refused for `words`: shown on the page, the export answered 409 with them, and no run made. */
	async function refused(words: string, format: "generic" | "brightpay" = "generic") {
		const text = await textAt(NOVEMBER, katherine);
		expect(text).toContain(words);
		// The page offers no export it would refuse: no button, or no BrightPay in the sheet.
		if (format === "generic") {
			expect(text).toContain("November 2026 can be exported once nothing above stops it.");
		} else {
			expect(await (await openData(NOVEMBER, katherine)).text()).not.toContain(
				FORMAT_LABELS.brightpay,
			);
		}
		// A request made all the same, as a race would, is still refused.
		const response = await exportNovember(katherine, format);
		expect(response.status).toBe(409);
		expect(await response.text()).toContain(words);
		expect(await runs()).toBe(0);
	}

	it("exports November once nothing stops it", async () => {
		const response = await exportNovember(katherine);
		expect(response.status).toBe(200);
		expect(await response.text()).toContain("Exported November 2026 for 2 people.");
		expect(await runs()).toBe(1);
	});

	it("a month not yet ended in the organisation's zone", async () => {
		vi.setSystemTime(Date.parse("2026-11-30T23:30:00Z"));
		await refused(notEnded("2026-11").words);
	});

	it("a week neither approved nor locked", async () => {
		await env.DB.prepare(
			"update periods set status = 'submitted' where user_id = ? and starts_on = '2026-11-09'",
		)
			.bind(linus.user.id)
			.run();
		await refused(weekNotApproved(linus.user.id, "Linus Torvalds", "2026-11-09").words);
		// Locking the month through its end lets it go.
		await env.DB.prepare("update organisations set locked_through = '2026-11-30' where id = ?")
			.bind(acme.id)
			.run();
		expect((await exportNovember(katherine)).status).toBe(200);
	});

	it("leave waiting for a decision", async () => {
		await seedLeave(acme.id, linus.user.id, "annual", "2026-11-23", "2026-11-24", {
			status: "pending",
		});
		await refused(leaveWaiting(linus.user.id, "Linus Torvalds", "2026-11-23", "2026-11-24").words);
	});

	it("expenses waiting to be accepted for payroll", async () => {
		// Linus's contract asks Finance to accept his expenses for payroll (TS-098e).
		await env.DB.prepare(
			"update contract_versions set expense_check = 'finance' where contract_id in (select id from contracts where user_id = ?)",
		)
			.bind(linus.user.id)
			.run();
		await expenseOf(linus, "GBP", 1250);
		await refused(expensesWaiting(linus.user.id, "Linus Torvalds", 1, "£12.50").words);
	});

	it("a day over 24 hours", async () => {
		await seedEntry(acme.id, linus.user.id, site, "2026-11-10T00:00:00Z", "2026-11-10T20:00:00Z");
		await seedEntry(acme.id, linus.user.id, site, "2026-11-10T20:00:00Z", "2026-11-11T01:00:00Z");
		await refused(dayOver24(linus.user.id, "Linus Torvalds", "2026-11-10").words);
	});

	it("a day over its limit", async () => {
		await seedEntry(acme.id, linus.user.id, site, "2026-11-12T08:00:00Z", "2026-11-12T19:00:00Z");
		await refused(dayOverLimit(linus.user.id, "Linus Torvalds", "2026-11-12").words);
	});

	it("BrightPay: a person with no works number", async () => {
		await env.DB.prepare("update contracts set works_number = null where user_id = ?")
			.bind(hedy.user.id)
			.run();
		await refused(
			"Add Hedy Lamarr's works number to their contract to export for BrightPay.",
			"brightpay",
		);
		// The generic file has no need of it.
		expect((await exportNovember(katherine, "generic")).status).toBe(200);
	});

	it("BrightPay: expenses not in pounds", async () => {
		await expenseOf(hedy, "EUR", 900);
		await refused(
			"Hedy Lamarr's expenses in EUR can't go to BrightPay, which pays back in pounds. Export the generic CSV instead.",
			"brightpay",
		);
		expect((await exportNovember(katherine, "generic")).status).toBe(200);
	});
});

/** A reimbursable expense of `who`'s on 4 November. */
async function expenseOf(who: Person, currency: string, amountMinor: number) {
	const category = uuidv7();
	await env.DB.batch([
		env.DB.prepare(
			"insert into expense_categories (id, organisation_id, name, name_key, created_at, updated_at) values (?, ?, ?, ?, 0, 0)",
		).bind(category, acme.id, `Travel ${category}`, `travel-${category}`),
		env.DB.prepare(
			"insert into expenses (id, organisation_id, user_id, project_id, category_id, spent_on, amount_minor, currency, reimbursable, created_at, updated_at) values (?, ?, ?, ?, ?, '2026-11-04', ?, ?, 1, 0, 0)",
		).bind(uuidv7(), acme.id, who.user.id, site, category, amountMinor, currency),
	]);
}

describe("runs and changes", () => {
	it("keeps each export as a run, and the next lists what changed and who is no longer in it", async () => {
		const first = await exportNovember(katherine);
		expect(first.status).toBe(200);
		const firstId = (await value<string>("select id from payroll_runs")) ?? "";
		expect(
			await value<string>("select action from activity_records where subject_id = ?", firstId),
		).toBe("payroll.exported");
		let text = await textAt(NOVEMBER, katherine);
		expect(text).toContain(`${FORMAT_LABELS.generic}, 2 people`);
		expect(text).toContain("by katherine");
		expect(text).not.toContain("Changed since the export");

		// The first run's file, a ZIP of summary.csv and detail.csv.
		const zip = await open(payrollRunPath("acme", firstId), katherine);
		expect(zip.status).toBe(200);
		expect(zip.headers.get("Content-Type")).toBe("application/zip");
		expect(zip.headers.get("Content-Disposition")).toMatch(/payroll-2026-11.*\.zip"$/);
		const firstBytes = new Uint8Array(await zip.arrayBuffer());

		// Linus's Friday is taken out, and Hedy's contract turns out to have ended in October.
		await env.DB.prepare("delete from time_entries where user_id = ? and spent_on = '2026-11-06'")
			.bind(linus.user.id)
			.run();
		await env.DB.prepare("update contracts set ends_on = '2026-10-31' where user_id = ?")
			.bind(hedy.user.id)
			.run();
		text = await textAt(NOVEMBER, katherine);
		expect(text).toMatch(/Changed since the export of .+? at \d\d:\d\d: Regular hours/);
		expect(text).toContain("Hedy Lamarr");

		// An hour on, Ada exports it again, for BrightPay.
		vi.setSystemTime(AFTER + 3_600_000);
		const second = await exportNovember(ada, "brightpay");
		expect(second.status).toBe(200);
		expect(await second.text()).toContain("Exported November 2026 for 1 person.");
		const latest = await env.DB.prepare(
			"select id, replaces_run_id, left_out from payroll_runs order by created_at desc, id desc limit 1",
		).first<{ id: string; replaces_run_id: string; left_out: string }>();
		expect(latest?.replaces_run_id).toBe(firstId);
		expect(JSON.parse(latest?.left_out ?? "[]")).toEqual(["Hedy Lamarr"]);
		const changes = await value<string>(
			"select changes from payroll_run_people where run_id = ? and user_id = ?",
			latest?.id,
			linus.user.id,
		);
		expect(JSON.parse(changes ?? "[]")).toContain("Regular hours");

		text = await textAt(NOVEMBER, katherine);
		expect(text).toContain(`${FORMAT_LABELS.brightpay}, 1 person`);
		expect(text).toContain("Replaces the export before it. Not in it since: Hedy Lamarr.");

		// BrightPay's file: its own column names, Linus's four days as normal hours.
		const csv = await open(payrollRunPath("acme", latest?.id ?? ""), ada);
		expect(csv.status).toBe(200);
		expect(csv.headers.get("Content-Type")).toBe("text/csv; charset=utf-8; header=present");
		const body = await csv.text();
		expect(body).toContain("Employee first name,Employee surname,Employee works number");
		expect(body).toContain("\r\nLinus,Torvalds,W-100,30.000000,");

		// The first run downloads as it did: made again from the figures it kept.
		const again = await open(payrollRunPath("acme", firstId), katherine);
		expect(new Uint8Array(await again.arrayBuffer())).toEqual(firstBytes);
	});

	it("downloads a run byte for byte the same after a rename, a new zone, and with two people of one name", async () => {
		// Hedy is renamed Linus Torvalds too: two people of one name, ordered by their ids.
		await env.DB.prepare("update users set name = 'Linus Torvalds' where id = ?")
			.bind(hedy.user.id)
			.run();
		expect((await exportNovember(katherine)).status).toBe(200);
		vi.setSystemTime(AFTER + 60_000);
		expect((await exportNovember(katherine, "brightpay")).status).toBe(200);
		const ids = await env.DB.prepare(
			"select id, format from payroll_runs order by created_at",
		).all<{ id: string; format: string }>();
		const download = async (runId: string) => {
			const response = await open(payrollRunPath("acme", runId), katherine);
			expect(response.status).toBe(200);
			return {
				name: response.headers.get("Content-Disposition"),
				bytes: new Uint8Array(await response.arrayBuffer()),
			};
		};
		const before = await Promise.all(ids.results.map((r) => download(r.id)));
		const [first, second] = [linus.user.id, hedy.user.id].sort();
		const lines = new TextDecoder().decode(before[1]?.bytes).split("\r\n");
		expect(lines[1]).toContain(first === linus.user.id ? "W-100" : "W-200");
		expect(lines[2]).toContain(second === linus.user.id ? "W-100" : "W-200");

		// The organisation is renamed and moves zone; the next downloads are the same, byte for byte.
		await env.DB.prepare(
			"update organisations set name = 'Acme Holdings', time_zone = 'Pacific/Kiritimati' where id = ?",
		)
			.bind(acme.id)
			.run();
		vi.setSystemTime(AFTER + 86_400_000);
		const after = await Promise.all(ids.results.map((r) => download(r.id)));
		expect(after).toEqual(before);
	});

	it("writes BrightPay's file without a byte order mark, as BrightPay's own template is", async () => {
		expect((await exportNovember(katherine, "brightpay")).status).toBe(200);
		const runId = (await value<string>("select id from payroll_runs")) ?? "";
		const response = await open(payrollRunPath("acme", runId), ada);
		const bytes = new Uint8Array(await response.arrayBuffer());
		expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes)).toMatch(
			/^Employee first name,/,
		);
	});
});

describe("reopening is allowed and warned", () => {
	/** What Ada is told after November's export, made at AFTER. */
	async function warning() {
		const zone =
			(await value<string>("select time_zone from organisations where id = ?", acme.id)) ?? "";
		return exportedSentence([{ month: "2026-11", at: AFTER }], zone) ?? "";
	}

	it("on Approvals: reopening a week a run holds says which run, and that the next export lists the change", async () => {
		expect((await exportNovember(katherine)).status).toBe(200);
		const periodId =
			(await value<string>(
				"select id from periods where user_id = ? and starts_on = '2026-11-09'",
				linus.user.id,
			)) ?? "";
		const reopened = await submit(
			"/app/acme/approvals",
			{ intent: "reopen", periodId, comment: "Wrong project on Tuesday" },
			ada,
			{ byScript: true },
		);
		expect(reopened.status).toBe(200);
		const said = await reopened.text();
		expect(said).toContain("Timesheet reopened. It is back with them to change.");
		expect(said).toContain(await warning());
		expect(await warning()).toMatch(
			/^November 2026's payroll was exported on .+\. Export it again to send the change: the next export lists what changed\.$/,
		);
		expect(await value<string>("select status from periods where id = ?", periodId)).not.toBe(
			"approved",
		);
		// The export is refused until the week is approved again.
		expect((await exportNovember(katherine)).status).toBe(409);
	});

	it("on Approvals: a week no run holds is reopened without a warning", async () => {
		const periodId =
			(await value<string>(
				"select id from periods where user_id = ? and starts_on = '2026-11-09'",
				linus.user.id,
			)) ?? "";
		const reopened = await submit(
			"/app/acme/approvals",
			{ intent: "reopen", periodId, comment: "Wrong project on Tuesday" },
			ada,
			{ byScript: true },
		);
		expect(reopened.status).toBe(200);
		expect(await reopened.text()).not.toContain("payroll was exported");
	});

	it("on a contract: changing it from a day a run holds warns; from a later day it doesn't", async () => {
		expect((await exportNovember(katherine)).status).toBe(200);
		const contractId =
			(await value<string>("select id from contracts where user_id = ?", hedy.user.id)) ?? "";
		const change = (from: string) =>
			submit(
				contractPath("acme", hedy.user.id),
				{
					intent: "change",
					contractId,
					from,
					kind: "permanent",
					payBasis: "hourly",
					pay: "16.00",
					currency: "GBP",
					overtimePay: "unpaid",
					worksNumber: "W-200",
				},
				ada,
				{ byScript: true },
			);
		const within = await change("2026-11-16");
		expect(within.status).toBe(200);
		const said = await within.text();
		expect(said).toContain("The contract is changed, from");
		expect(said).toContain(await warning());
		// The next preview names what moved for Hedy.
		expect(await textAt(NOVEMBER, katherine)).toMatch(
			/Changed since the export of .+? at \d\d:\d\d: Pay/,
		);

		const later = await change("2026-12-07");
		expect(later.status).toBe(200);
		expect(await later.text()).not.toContain("payroll was exported");
	});

	it("on a contract: ending it on the last day of an exported month warns about that month's run", async () => {
		expect((await exportNovember(katherine)).status).toBe(200);
		const contractId =
			(await value<string>("select id from contracts where user_id = ?", hedy.user.id)) ?? "";
		const ended = await submit(
			contractPath("acme", hedy.user.id),
			{ intent: "end", contractId, lastDay: "2026-11-30", reason: "resigned" },
			ada,
			{ byScript: true },
		);
		expect(ended.status).toBe(200);
		const said = await ended.text();
		expect(said).toContain("The contract ends on");
		expect(said).toContain(await warning());
	});
});
