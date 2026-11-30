import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { noticeEndsOn } from "~/contracts/contracts";
import { endOptOut, giveContract } from "~/contracts/contracts.server";
import { ContractFields } from "~/contracts/forms";
import { contractsOf } from "~/contracts/read.server";
import { organisationScope } from "~/db";

import { freshDatabase } from "../db/database";
import { seedMember, seedOrganisation, value } from "../organisations/harness";

// Opt-out agreements (TS-153, compliance §3.3): the notice an opt-out needs,
// ending one with notice as a version from the day the notice ends, and the
// database refusing an opt-out without its notice.

const TODAY = "2026-11-30";
let acme: { id: string };
let dan: { userId: string };
let ada: { userId: string };

beforeEach(async () => {
	await freshDatabase();
	acme = await seedOrganisation("Acme", "acme");
	ada = await seedMember(acme.id, "owner", "ada@example.com");
	dan = await seedMember(acme.id, "member", "dan@example.com");
}, 60_000);

/** Dan's contract from 2 March 2026, opted out that day with `notice`. */
async function dansContract(notice: string) {
	const given = await giveContract(
		organisationScope(env.DB, acme.id),
		ada.userId,
		dan.userId,
		"2026-03-02",
		ContractFields.parse({
			kind: "permanent",
			payBasis: "yearly",
			pay: "32000",
			currency: "GBP",
			overtimePay: "unpaid",
			optedOutOf48On: "2026-03-02",
			optOutNotice: notice,
		}),
		TODAY,
	);
	expect(given.change).toBe("done");
}

describe("the notice an opt-out needs", () => {
	it.each([
		["7d", "2026-11-30", "2026-12-07"],
		["1m", "2026-11-30", "2026-12-30"],
		["2m", "2026-12-31", "2027-02-28"],
		["3m", "2026-11-30", "2027-02-28"],
	] as const)("%s given on %s ends on %s", (notice, given, ends) => {
		expect(noticeEndsOn(given, notice)).toBe(ends);
	});
});

describe("ending an opt-out", () => {
	it("Dan: one month's notice given on 30 November 2026 ends it on 30 December", async () => {
		await dansContract("1m");
		const scope = organisationScope(env.DB, acme.id);

		const ending = await endOptOut(scope, dan.userId, dan.userId, TODAY, TODAY);

		expect(ending).toEqual({ ended: "done", on: "2026-12-30" });
		const [contract] = (await contractsOf(scope, [dan.userId])).get(dan.userId) ?? [];
		expect(
			contract?.versions.map((v) => ({
				from: v.effectiveFrom,
				optedOut: v.optedOutOf48On,
				notice: v.optOutNotice,
				givenOn: v.optOutNoticeGivenOn,
			})),
		).toEqual([
			// Until then, his days stay under the opt-out.
			{ from: "2026-03-02", optedOut: "2026-03-02", notice: "1m", givenOn: null },
			{ from: "2026-12-30", optedOut: null, notice: null, givenOn: TODAY },
		]);
		expect(
			await value(
				"select count(*) from activity_records where action = 'contract.changed' and owner_id = ?",
				dan.userId,
			),
		).toBe(1);
	});

	it("an opt-out given without a notice takes seven days", async () => {
		await dansContract("");
		const ending = await endOptOut(
			organisationScope(env.DB, acme.id),
			ada.userId,
			dan.userId,
			TODAY,
			TODAY,
		);
		expect(ending).toEqual({ ended: "done", on: "2026-12-07" });
	});

	it("is nothing to end where no opt-out holds", async () => {
		const ending = await endOptOut(
			organisationScope(env.DB, acme.id),
			ada.userId,
			dan.userId,
			TODAY,
			TODAY,
		);
		expect(ending).toEqual({ ended: "none" });
	});

	it("is refused by the database without its notice, and with notice given while opted out", async () => {
		await dansContract("1m");
		const update = (sql: string) => env.DB.prepare(sql).bind(dan.userId).run();
		await expect(
			update(
				"update contract_versions set opt_out_notice = null where contract_id in (select id from contracts where user_id = ?)",
			),
		).rejects.toThrow(/notice/);
		await expect(
			update(
				"update contract_versions set opt_out_notice_given_on = '2026-11-30' where contract_id in (select id from contracts where user_id = ?)",
			),
		).rejects.toThrow(/notice/);
		await expect(
			update(
				"update contract_versions set opt_out_notice = '6m' where contract_id in (select id from contracts where user_id = ?)",
			),
		).rejects.toThrow();
	});
});
