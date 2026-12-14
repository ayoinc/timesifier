import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { type AveragePerson, averageBreaches, averageOn } from "~/compliance/average";
import { AVERAGE_48 } from "~/compliance/average.server";
import { judgeOrganisation } from "~/compliance/findings.server";
import type { CheckOf } from "~/compliance/judge";
import { endOptOut } from "~/contracts/contracts.server";
import { organisationScope } from "~/db";
import { addDays, type Day, daysFrom, isoWeekday } from "~/time/calendar";

import { freshDatabase } from "../db/database";
import { seedMember, seedOrganisation, value } from "../organisations/harness";
import { seedLeave } from "../pages/leave-seed";
import { seedProject } from "../pages/periods-seed";
import { seedAssignment, seedSchedule } from "../pages/schedule-seed";

// The 48-hour average to regulation 4 (TS-153, compliance §3.2, decision 89):
// (A + B) ÷ C, with excluded days, B estimated until worked, a new starter's
// weeks, and the reference periods, rolling by day or fixed. The worked
// examples are compliance §3.2's.

/** Sunday 6 September 2026: the last day of Bea's 17 weeks, from Monday 11 May. */
const END = "2026-09-06";
const START = addDays(END, -(17 * 7 - 1));
/** Her two weeks of annual leave: weekdays of 25 May to 5 June. */
const LEAVE = daysFrom("2026-05-25", "2026-06-05").filter((d) => isoWeekday(d) <= 5);
const weekday = (day: Day) => isoWeekday(day) <= 5;

/** A person of the average for these tests, held every day, over 17 rolling weeks unless said. */
function personOf(over: Partial<AveragePerson> & Pick<AveragePerson, "minutes">): AveragePerson {
	return {
		startsOn: "2025-01-01",
		excluded: new Set(),
		optedOutOn: () => false,
		heldOn: () => true,
		periodOn: () => ({ weeks: 17, from: null }),
		...over,
	};
}

/** Five ten-hour days a week from `first` to `last`, but on `off`. */
function tenHourDays(first: Day, last: Day, off: readonly Day[] = []): Map<Day, number> {
	return new Map(
		daysFrom(first, last)
			.filter((d) => weekday(d) && !off.includes(d))
			.map((d) => [d, 600]),
	);
}

/** TS-098c's reading: the 17 weeks' minutes divided by 17, leave and all. */
function seventeenthOf(minutes: ReadonlyMap<Day, number>, day: Day): number {
	let total = 0;
	for (const each of daysFrom(addDays(day, -(17 * 7 - 1)), day)) total += minutes.get(each) ?? 0;
	return Math.floor(total / 17);
}

describe("the average, (A + B) ÷ C", () => {
	it("Bea: 50:00 with two weeks' leave, where dividing by 17 gave 44:07", () => {
		// Ten-hour weekdays, the two weeks of leave off, and ten working days after the 17 weeks.
		const minutes = tenHourDays(START, "2026-09-18", LEAVE);
		const bea = personOf({ minutes, excluded: new Set(LEAVE) });

		const average = averageOn(bea, END, "2026-09-18");

		expect(average).toEqual({
			averageMinutes: 3000,
			weeks: 17,
			provisional: false,
			aMinutes: 45_000,
			bMinutes: 6000,
			excludedDays: 10,
			windowStartsOn: START,
			windowEndsOn: END,
		});
		expect(seventeenthOf(minutes, END)).toBe(2647);
	});

	it("provisional: four days into B, the six to come at A's average per day worked", () => {
		const bea = personOf({
			minutes: tenHourDays(START, "2026-09-10", LEAVE),
			excluded: new Set(LEAVE),
		});
		expect(averageOn(bea, END, "2026-09-10")).toMatchObject({
			averageMinutes: 3000,
			provisional: true,
			aMinutes: 45_000,
			// 2,400 worked and 6 × 600 estimated (45,000 ÷ 75 days worked).
			bMinutes: 6000,
		});
	});

	it("new starter: Cal, six weeks in at 55:00, where dividing by 17 gave 19:24", () => {
		const startsOn = addDays(END, -41);
		const minutes = new Map(
			daysFrom(startsOn, END)
				.filter(weekday)
				.map((d) => [d, 660]),
		);
		const cal = personOf({ startsOn, minutes });
		expect(averageOn(cal, END, END)).toMatchObject({
			averageMinutes: 3300,
			weeks: 6,
			provisional: false,
			windowStartsOn: startsOn,
		});
		expect(seventeenthOf(minutes, END)).toBe(1164);
	});

	it("rolls by day: each day's window is the 17 weeks that end on it", () => {
		const bea = personOf({ minutes: tenHourDays(START, END) });
		expect(averageOn(bea, END, END)?.windowStartsOn).toBe(START);
		expect(averageOn(bea, addDays(END, -1), END)?.windowStartsOn).toBe(addDays(START, -1));
	});

	it("a new starter's C is a week at least: 8:00 weekdays from 2 November is no finding, 60 hours in the first week is", () => {
		const startsOn = "2026-11-02";
		const eights = new Map(
			daysFrom(startsOn, "2026-11-30")
				.filter(weekday)
				.map((d) => [d, 480]),
		);
		expect(
			averageBreaches(personOf({ startsOn, minutes: eights }), startsOn, "2026-11-30"),
		).toEqual([]);

		// 12:00 a weekday: 48:00 by Thursday is not over; Friday's 60:00 over one week is.
		const twelves = new Map(
			daysFrom(startsOn, "2026-11-06")
				.filter(weekday)
				.map((d) => [d, 720]),
		);
		expect(
			averageBreaches(personOf({ startsOn, minutes: twelves }), startsOn, "2026-11-30"),
		).toMatchObject([{ openedOn: "2026-11-06", closedOn: "2026-11-10" }]);
	});

	it("reference periods: 26 weeks, and fixed periods from a day", () => {
		const minutes = tenHourDays("2025-06-01", END);
		const special = personOf({ minutes, periodOn: () => ({ weeks: 26, from: null }) });
		expect(averageOn(special, END, END)).toMatchObject({
			weeks: 26,
			windowStartsOn: addDays(END, -(26 * 7 - 1)),
		});

		// Successive 17-week periods from 11 May: every day of one is judged on that whole period.
		const fixed = personOf({ minutes, periodOn: () => ({ weeks: 17, from: START }) });
		const midway = averageOn(fixed, "2026-07-01", END);
		expect(midway).toMatchObject({ windowStartsOn: START, windowEndsOn: END, provisional: false });
		expect(averageOn(fixed, addDays(END, 1), addDays(END, 3))).toMatchObject({
			windowStartsOn: addDays(END, 1),
			provisional: true,
		});
	});

	it("an opt-out by day: days under it are excluded, and a window ending on one is not judged", () => {
		const optedFrom = "2026-08-03";
		const minutes = new Map(
			daysFrom("2026-01-05", END)
				.filter(weekday)
				.map((d) => [d, 720]),
		);
		const dan = personOf({
			minutes,
			excluded: new Set(daysFrom(optedFrom, END)),
			optedOutOn: (day) => day >= optedFrom,
		});
		expect(averageOn(dan, END, END)).toBeNull();
		// Before the opt-out, 60:00 a week is over: one episode, closed the day the opt-out began.
		expect(averageBreaches(dan, "2026-07-27", END)).toMatchObject([
			{ openedOn: "2026-07-27", closedOn: optedFrom },
		]);
	});

	it("is under the limit at 48:00 exactly", () => {
		const minutes = new Map(
			daysFrom(START, END)
				.filter(weekday)
				.map((d) => [d, 576]),
		);
		expect(averageOn(personOf({ minutes }), END, END)?.averageMinutes).toBe(2880);
		expect(averageBreaches(personOf({ minutes }), END, END)).toEqual([]);
	});
});

describe("the daily pass with the average", () => {
	const CHECKS = [AVERAGE_48] as unknown as readonly CheckOf<never>[];
	const NOW = new Date("2026-09-08T03:17:00Z");
	let acme: { id: string };
	let site: string;

	beforeEach(async () => {
		await freshDatabase();
		acme = await seedOrganisation("Acme", "acme");
		site = await seedProject(acme.id, "Site");
	}, 60_000);

	/** `minutes` each day of `on` (weekdays unless said) from `first` to `last` for `userId`, one entry a day. */
	async function work(
		userId: string,
		first: Day,
		last: Day,
		minutes: number,
		on: (day: Day) => boolean = weekday,
	) {
		const scope = organisationScope(env.DB, acme.id);
		for (const day of daysFrom(first, last).filter(on)) {
			const startedAt = new Date(`${day}T08:00:00Z`);
			await scope.timeEntries.insert({
				userId,
				projectId: site,
				startedAt,
				endedAt: new Date(startedAt.getTime() + minutes * 60_000),
				spentOn: day,
				timesFrom: "timer",
			});
		}
	}

	/** A permanent contract from `startsOn`, its versions from their days. */
	async function contract(userId: string, startsOn: Day, versions: Record<string, unknown>[]) {
		const scope = organisationScope(env.DB, acme.id);
		const [row] = await scope.contracts.insert({ userId, kind: "permanent", startsOn });
		if (!row) throw new Error("seed failed");
		for (const version of versions) {
			await scope.contractVersions.insert({
				contractId: row.id,
				effectiveFrom: startsOn,
				payBasis: "yearly",
				payMinor: 3_000_000,
				currency: "GBP",
				...version,
			} as never);
		}
	}

	it("opens one finding an episode, and a second run makes no duplicate", async () => {
		const eve = await seedMember(acme.id, "member", "eve@example.com");
		await contract(eve.userId, "2026-01-05", [{}]);
		await work(eve.userId, "2026-01-05", "2026-09-07", 720);
		const scope = organisationScope(env.DB, acme.id);

		await judgeOrganisation(scope, "2026-09-07", NOW, CHECKS);
		await judgeOrganisation(scope, "2026-09-07", NOW, CHECKS);

		const rows = await scope.complianceFindings.select();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ check: "average_48", closedOn: null, status: "open" });
		expect(rows[0]?.figures).toMatchObject({ averageMinutes: 3600, weeks: 17, provisional: false });
	});

	it("an opt-out from a later version covers only its own days", async () => {
		const dan = await seedMember(acme.id, "member", "dan@example.com");
		await contract(dan.userId, "2026-01-05", [
			{},
			{ effectiveFrom: "2026-08-03", optedOutOf48On: "2026-08-03", optOutNotice: "1m" },
		]);
		await work(dan.userId, "2026-01-05", "2026-09-07", 720);
		const scope = organisationScope(env.DB, acme.id);

		await judgeOrganisation(scope, "2026-09-07", NOW, CHECKS);

		// Over before the opt-out; the episode closes on its first day, and the days after open none.
		const rows = await scope.complianceFindings.select();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ closedOn: "2026-08-03" });
		expect(rows[0]?.openedOn < "2026-08-03").toBe(true);
	});

	it("a special case is averaged over 26 weeks, and an organisation's fixed periods from their day", async () => {
		const sam = await seedMember(acme.id, "member", "sam@example.com");
		await contract(sam.userId, "2025-12-01", [{ wtExemption: "special_case" }]);
		await work(sam.userId, "2025-12-01", "2026-09-07", 720);
		const scope = organisationScope(env.DB, acme.id);
		await judgeOrganisation(scope, "2026-09-07", NOW, CHECKS);
		expect((await scope.complianceFindings.select())[0]?.figures).toMatchObject({ weeks: 26 });

		// Fixed periods of 17 weeks from 11 May, under an agreement.
		await scope.timesheetRuleVersions.insert({
			effectiveFrom: "2026-01-01",
			overtimePolicy: "allowed",
			nonWorkingDays: "overtime",
			wtReferenceWeeks: 17,
			wtReferenceFrom: START,
			wtAgreement: "The 2026 workforce agreement",
		});
		const ivy = await seedMember(acme.id, "member", "ivy@example.com");
		await contract(ivy.userId, "2026-01-05", [{}]);
		await work(ivy.userId, "2026-01-05", END, 720);
		// Judged to the last day of the period from 11 May: its finding is of that whole period.
		await judgeOrganisation(scope, END, NOW, CHECKS);
		const own = (await scope.complianceFindings.select()).find((f) => f.userId === ivy.userId);
		expect(own).toMatchObject({ windowStartsOn: START, windowEndsOn: END });
	});

	it("does not hold a contractor, nor somebody who decides their own hours", async () => {
		const carl = await seedMember(acme.id, "member", "carl@example.com");
		await env.DB.prepare("update memberships set is_contractor = 1 where user_id = ?")
			.bind(carl.userId)
			.run();
		const una = await seedMember(acme.id, "member", "una@example.com");
		await contract(una.userId, "2026-01-05", [{ wtExemption: "unmeasured" }]);
		await work(carl.userId, "2026-05-04", "2026-09-07", 720);
		await work(una.userId, "2026-05-04", "2026-09-07", 720);
		await judgeOrganisation(organisationScope(env.DB, acme.id), "2026-09-07", NOW, CHECKS);
		expect(await value("select count(*) from compliance_findings")).toBe(0);
	});

	it("leave is excluded on the person's own working days: Sat to Wed at 9:48, on leave 3 to 14 October, is 49:00", async () => {
		const fay = await seedMember(acme.id, "member", "fay@example.com");
		// Monday to Wednesday, then Saturday and Sunday: 49:00 a week.
		const rota = await seedSchedule(acme.id, "Sat to Wed", [588, 588, 588, 0, 0, 588, 588]);
		await seedAssignment(acme.id, { kind: "person", id: fay.userId }, rota);
		const leave = daysFrom("2026-10-03", "2026-10-14");
		const satToWed = (d: Day) => ![4, 5].includes(isoWeekday(d)) && !leave.includes(d);
		await work(fay.userId, "2026-05-02", "2026-10-14", 588, satToWed);
		await seedLeave(acme.id, fay.userId, "annual", "2026-10-03", "2026-10-14");
		const scope = organisationScope(env.DB, acme.id);

		await judgeOrganisation(scope, "2026-10-14", new Date("2026-10-15T03:17:00Z"), CHECKS);

		// Ten of her days excluded, not the eight weekdays: (75 + 10) × 588 ÷ 17 = 2,940, over.
		const rows = await scope.complianceFindings.select();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ closedOn: null, windowEndsOn: "2026-10-14" });
		expect(rows[0]?.figures).toMatchObject({
			averageMinutes: 2940,
			aMinutes: 75 * 588,
			bMinutes: 10 * 588,
			excludedDays: 10,
		});
	});

	it("an opt-out withdrawn holds on no later version: a pay rise from 1 January keeps the limit", async () => {
		const eve = await seedMember(acme.id, "member", "eve@example.com");
		const optedOut = { optedOutOf48On: "2026-03-02", optOutNotice: "7d" };
		await contract(eve.userId, "2026-03-02", [
			optedOut,
			{ ...optedOut, effectiveFrom: "2027-01-01", payMinor: 3_300_000 },
		]);
		await work(eve.userId, "2026-09-01", "2027-01-31", 720);
		const scope = organisationScope(env.DB, acme.id);

		// Seven days' notice given on 1 December ends it on 8 December.
		expect(await endOptOut(scope, eve.userId, eve.userId, "2026-12-01", "2026-12-01")).toEqual({
			ended: "done",
			on: "2026-12-08",
		});
		await judgeOrganisation(scope, "2027-01-31", new Date("2027-02-01T03:17:00Z"), CHECKS);

		// Over from 8 December, and still over through January: no opt-out returns on 1 January.
		const rows = await scope.complianceFindings.select();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ openedOn: "2026-12-08", closedOn: null });
	});
});
