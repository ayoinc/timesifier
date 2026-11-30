import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import type { Contract, ContractVersion } from "~/contracts/contracts";
import { changeContract, giveContract } from "~/contracts/contracts.server";
import type { ContractFields } from "~/contracts/forms";
import {
	averageWeekMinutes,
	heldTo48Hours,
	referenceDays,
	workingTimeFlag,
} from "~/contracts/working-time";
import { overWorkingTimeOf } from "~/contracts/working-time.server";
import { organisationScope } from "~/db";
import type { Access } from "~/organisations/access";
import { addDays, type Day } from "~/time/calendar";
import { captureEmail } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { createOrganisation, seedMember, seedTeam } from "../organisations/harness";
import { person } from "../pages/harness";
import { seedLeave } from "../pages/leave-seed";
import { markOvertime, seedEntry, seedProject } from "../pages/periods-seed";

// The 48-hour week (TS-098c, research/contracts-model.md section 3): who is
// held to it, the average over the 17 whole weeks before the current one,
// and the flag Team and Approvals show. test/pages/team.test.ts and
// test/pages/approvals.test.ts hold the pages, by role.

/** 17 weeks of 48 hours, in seconds: the most a person may track without a flag. */
const LIMIT = 17 * 48 * 3600;
const SENTENCE = (name: string, average: string) =>
	`${name} has averaged ${average} a week over 17 weeks, and has not opted out of the 48-hour week.`;

describe("the rules", () => {
	it("takes the 17 whole weeks before the current one", () => {
		expect(referenceDays("2026-11-09")).toEqual({ startsOn: "2026-07-13", endsOn: "2026-11-08" });
	});

	it("flags an average over 48:00 a week, and not one of exactly 48:00", () => {
		expect(workingTimeFlag("Bea", LIMIT)).toBeNull();
		// 16 minutes more over 17 weeks is under a minute a week: still 48:00.
		expect(averageWeekMinutes(LIMIT + 16 * 60)).toBe(48 * 60);
		expect(workingTimeFlag("Bea", LIMIT + 16 * 60)).toBeNull();
		expect(workingTimeFlag("Bea", LIMIT + 17 * 60)).toBe(SENTENCE("Bea", "48:01"));
		expect(workingTimeFlag("Bea", 17 * (49 * 3600 + 10 * 60))).toBe(SENTENCE("Bea", "49:10"));
	});

	const version = (effectiveFrom: Day, optedOutOf48On: Day | null): ContractVersion => ({
		id: `v-${effectiveFrom}`,
		effectiveFrom,
		jobTitle: null,
		scheduleId: null,
		payBasis: "yearly",
		payMinor: 3_200_000,
		currency: "GBP",
		overtimePay: "unpaid",
		overtimeMultiplierBp: null,
		restDayMultiplierBp: null,
		leaveDays: null,
		carryOverDays: 0,
		carryOverExpiresAfterDays: null,
		toilExpiresAfterDays: null,
		toilCapMinutes: null,
		optedOutOf48On,
	});
	const contract = (
		kind: Contract["kind"],
		versions: ContractVersion[],
		endsOn: Day | null = null,
	): Contract => ({
		id: "c",
		userId: "u",
		kind,
		startsOn: versions[0]?.effectiveFrom ?? "2026-01-05",
		endsOn,
		endReason: null,
		worksNumber: null,
		priorDaysAtAllowance: false,
		versions,
	});
	const TODAY = "2026-11-11";

	it("holds a worker with no opt-out on the version in force today", () => {
		expect(
			heldTo48Hours([contract("permanent", [version("2026-01-05", null)])], false, TODAY),
		).toBe(true);
		// Opted out on the version in force: not held.
		expect(
			heldTo48Hours([contract("permanent", [version("2026-01-05", "2026-01-05")])], false, TODAY),
		).toBe(false);
		// An opt-out from a later day is not in force yet.
		const later = [version("2026-01-05", null), version("2026-12-01", "2026-11-20")];
		expect(heldTo48Hours([contract("fixed_term", later)], false, TODAY)).toBe(true);
		// An opt-out withdrawn by a later version no longer holds.
		const withdrawn = [version("2026-01-05", "2026-01-05"), version("2026-11-02", null)];
		expect(heldTo48Hours([contract("permanent", withdrawn)], false, TODAY)).toBe(true);
	});

	it("never holds a contractor, by contract or, with none covering today, by the mark on the membership", () => {
		expect(
			heldTo48Hours([contract("contractor", [version("2026-01-05", null)])], false, TODAY),
		).toBe(false);
		expect(heldTo48Hours([], true, TODAY)).toBe(false);
		// No contract and no mark: a worker who has recorded no opt-out.
		expect(heldTo48Hours([], false, TODAY)).toBe(true);
		// A contract that ended before today leaves the mark to say.
		const ended = contract("permanent", [version("2026-01-05", null)], "2026-06-30");
		expect(heldTo48Hours([ended], true, TODAY)).toBe(false);
		// An employee's contract covering today says they are not a contractor, whatever the mark.
		expect(heldTo48Hours([contract("permanent", [version("2026-01-05", null)])], true, TODAY)).toBe(
			true,
		);
	});
});

describe("who is flagged", () => {
	/** The current week starts on Monday 9 November 2026; the reference weeks are 13 July to 8 November. */
	const CURRENT = "2026-11-09";
	const TODAY = "2026-11-11";
	const NOW = Date.parse("2026-11-11T12:00:00Z");
	const FIRST = "2026-07-13";

	let acme: { id: string };
	let ownerId: string;
	let project: string;
	const scope = () => organisationScope(env.DB, acme.id);
	const owner = (): Access => ({ userId: ownerId, role: "owner", managed: new Set() });

	beforeEach(async () => {
		await freshDatabase();
		const ada = await person(captureEmail(), "ada@example.com");
		ownerId = ada.user.id;
		acme = await createOrganisation(ada.cookie, "Acme");
		project = await seedProject(acme.id, "Website");
	}, 30_000);

	const member = async (email: string) => (await seedMember(acme.id, "member", email)).userId;

	/** One entry a week of `minutes` on each Monday of the reference weeks but those in `skip`, the first `overtime` of them overtime. */
	async function track(userId: string, minutes: number, { skip = [] as Day[], overtime = 0 } = {}) {
		for (let week = 0; week < 17; week += 1) {
			const monday = addDays(FIRST, 7 * week);
			if (skip.includes(monday)) continue;
			const from = Date.parse(`${monday}T06:00:00Z`);
			const id = await seedEntry(acme.id, userId, project, from, from + minutes * 60_000);
			if (week < overtime) await markOvertime(id);
		}
	}

	const flagged = async (people: string[], access = owner()) =>
		overWorkingTimeOf(
			scope(),
			access,
			people.map((id) => ({ id })),
			CURRENT,
			TODAY,
			NOW,
		);

	const fields = (more: Partial<ContractFields> = {}): ContractFields => ({
		kind: "permanent",
		payBasis: "yearly",
		pay: "32000",
		currency: "GBP",
		overtimePay: "unpaid",
		...more,
	});
	const give = async (userId: string, more: Partial<ContractFields> = {}) => {
		const given = await giveContract(scope(), ownerId, userId, "2026-01-05", fields(more), TODAY);
		if (given.change !== "done") throw new Error(`Not given: ${given.change}`);
		return given.id;
	};

	it("adds up regular and overtime over the 17 weeks, and flags an average over 48:00 alone", async () => {
		const exactly = await member("exactly@example.com");
		const over = await member("over@example.com");
		await track(exactly, 48 * 60, { overtime: 8 });
		await track(over, 48 * 60 + 1, { overtime: 8 });
		// The week before the reference weeks and the current week are not counted.
		for (const day of [addDays(FIRST, -1), CURRENT]) {
			const from = Date.parse(`${day}T06:00:00Z`);
			await seedEntry(acme.id, exactly, project, from, from + 10 * 3600_000);
		}
		const result = await flagged([exactly, over]);
		expect([...result.keys()]).toEqual([over]);
		expect(workingTimeFlag("Bea", result.get(over) ?? 0)).toBe(SENTENCE("Bea", "48:01"));
	});

	it("does not count leave as working time", async () => {
		const bea = await member("bea@example.com");
		// 48:01 every week but one, which was annual leave: averaged over 17, under 48:00.
		await track(bea, 48 * 60 + 1, { skip: ["2026-08-03"] });
		await seedLeave(acme.id, bea, "annual", "2026-08-03", "2026-08-07");
		expect((await flagged([bea])).size).toBe(0);
	});

	it("clears the flag for an opt-out on the version in force today, and not for one from a later day", async () => {
		const optedOut = await member("opted@example.com");
		const later = await member("later@example.com");
		const none = await member("none@example.com");
		for (const id of [optedOut, later, none]) await track(id, 50 * 60);
		await give(optedOut, { optedOutOf48On: "2026-01-05" });
		const contract = await give(later);
		const changed = await changeContract(
			scope(),
			ownerId,
			contract,
			"2026-12-01",
			fields({ optedOutOf48On: "2026-11-20" }),
			TODAY,
		);
		expect(changed.change).toBe("done");
		await give(none);
		expect([...(await flagged([optedOut, later, none])).keys()].sort()).toEqual(
			[later, none].sort(),
		);
	});

	it("never flags a contractor, by contract or by the mark on the membership", async () => {
		const byContract = await member("contract@example.com");
		const byMark = await member("mark@example.com");
		const noContract = await member("nocontract@example.com");
		for (const id of [byContract, byMark, noContract]) await track(id, 60 * 60);
		await give(byContract, { kind: "contractor", payBasis: "daily", pay: "400" });
		await env.DB.prepare("update memberships set is_contractor = 1 where user_id = ?")
			.bind(byMark)
			.run();
		expect([...(await flagged([byContract, byMark, noContract])).keys()]).toEqual([noContract]);
	});

	it("reads only those whose contract the viewer may see", async () => {
		const mona = await member("mona@example.com");
		const grace = await member("grace@example.com");
		const linus = await member("linus@example.com");
		await seedTeam(acme.id, "Design", { members: [grace], managers: [mona] });
		for (const id of [grace, linus]) await track(id, 50 * 60);
		const manager: Access = { userId: mona, role: "member", managed: new Set([grace]) };
		expect([...(await flagged([grace, linus], manager)).keys()]).toEqual([grace]);
		const plain: Access = { userId: linus, role: "member", managed: new Set() };
		expect([...(await flagged([grace, linus], plain)).keys()]).toEqual([linus]);
		const finance: Access = { userId: mona, role: "finance", managed: new Set() };
		expect((await flagged([grace, linus], finance)).size).toBe(2);
	});
});
