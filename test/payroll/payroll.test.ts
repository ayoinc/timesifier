import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { giveContract } from "~/contracts/contracts.server";
import { ContractFields } from "~/contracts/forms";
import { organisationScope } from "~/db";
import { exportedSentence } from "~/payroll/payroll";
import { payrollMonth } from "~/payroll/payroll.server";
import { freshDatabase } from "../db/database";
import { seedMember, seedOrganisation } from "../organisations/harness";
import { seedLeave } from "../pages/leave-seed";
import { markOvertime, seedEntry, seedPeriod, seedProject } from "../pages/periods-seed";
import { seedAssignment, seedSchedule } from "../pages/schedule-seed";

// A month by hand (TS-098f, research/contracts-model.md section 4 and §9):
// November 2026 at Acme, in UTC, worked out on paper and checked against
// what `payrollMonth` reads from the stored days.

/** Wednesday 2 December 2026, 09:00: November has ended. */
const NOW = Date.parse("2026-12-02T09:00:00Z");
const MONTH = "2026-11";
/** Every week touching November, each approved for everyone. */
const WEEKS = ["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"];

beforeEach(async () => {
	await freshDatabase();
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(Date.parse("2026-11-16T12:00:00Z"));
});

afterEach(() => {
	vi.useRealTimers();
});

async function named(organisationId: string, email: string, name: string) {
	const { userId } = await seedMember(organisationId, "member", email);
	await env.DB.prepare("update users set name = ? where id = ?").bind(name, userId).run();
	return userId;
}

describe("a month by hand", () => {
	it("gives each person the row worked out on paper", async () => {
		const acme = await seedOrganisation();
		const scope = organisationScope(env.DB, acme.id);
		const { userId: ada } = await seedMember(acme.id, "owner", "ada@example.com");
		const site = await seedProject(acme.id, "Site");
		// Overtime is allowed, so a day with it holds no more than its limit (D8).
		await env.DB.prepare("update organisations set overtime_policy = 'allowed' where id = ?")
			.bind(acme.id)
			.run();
		const give = async (userId: string, startsOn: string, fields: Record<string, string>) => {
			const given = await giveContract(
				scope,
				ada,
				userId,
				startsOn,
				ContractFields.parse({ kind: "permanent", currency: "GBP", leaveDays: "25", ...fields }),
				"2026-11-16",
			);
			if (given.change !== "done") throw new Error(`not given: ${given.change}`);
		};
		const work = async (
			userId: string,
			day: string,
			from: string,
			to: string,
			overtime = false,
		) => {
			const id = await seedEntry(acme.id, userId, site, `${day}T${from}:00Z`, `${day}T${to}:00Z`);
			if (overtime) await markOvertime(id);
		};

		const bea = await named(acme.id, "bea@example.com", "Bea Hartley");
		await give(bea, "2026-01-05", {
			payBasis: "hourly",
			pay: "15.00",
			overtimePay: "paid",
			overtimeMultiplier: "15000",
			restDayMultiplier: "20000",
			worksNumber: "W-001",
		});
		await work(bea, "2026-11-02", "09:00", "16:30");
		await work(bea, "2026-11-03", "09:00", "16:30");
		await work(bea, "2026-11-03", "16:30", "18:30", true);
		await work(bea, "2026-11-04", "09:00", "12:45");
		await seedLeave(acme.id, bea, "annual", "2026-11-04", "2026-11-04", { startsHalf: true });
		await work(bea, "2026-11-07", "10:00", "13:00", true);
		await seedLeave(acme.id, bea, "sick", "2026-11-12", "2026-11-13");
		await seedLeave(acme.id, bea, "unpaid", "2026-11-16", "2026-11-16");

		const toby = await named(acme.id, "toby@example.com", "Toby Lee");
		await give(toby, "2026-01-05", {
			payBasis: "yearly",
			pay: "32000",
			overtimePay: "toil",
			overtimeMultiplier: "15000",
			worksNumber: "W-002",
		});
		await work(toby, "2026-11-09", "09:00", "16:30");
		await work(toby, "2026-11-09", "16:30", "19:30", true);
		await seedLeave(acme.id, toby, "toil", "2026-11-20", "2026-11-20", { startsHalf: true });

		const cleo = await named(acme.id, "cleo@example.com", "Cleo Starr");
		await give(cleo, "2026-11-16", {
			payBasis: "yearly",
			pay: "30000",
			overtimePay: "unpaid",
			worksNumber: "W-003",
		});
		await work(cleo, "2026-11-16", "09:00", "16:30");
		await work(cleo, "2026-11-16", "16:30", "17:30", true);

		const dan = await named(acme.id, "dan@example.com", "Dan Lever");
		await give(dan, "2026-03-02", {
			kind: "fixed_term",
			endsOn: "2026-11-20",
			payBasis: "hourly",
			pay: "14.00",
			overtimePay: "unpaid",
			worksNumber: "W-004",
		});
		await seedLeave(acme.id, dan, "annual", "2026-07-06", "2026-07-10");
		await work(dan, "2026-11-20", "09:00", "16:30");

		const eve = await named(acme.id, "eve@example.com", "Eve Nocontract");
		await work(eve, "2026-11-10", "09:00", "13:00");

		for (const userId of [bea, toby, cleo, dan, eve]) {
			for (const week of WEEKS) await seedPeriod(acme.id, userId, week, "approved");
		}

		const month = await payrollMonth(
			scope,
			{ id: acme.id, timeZone: "UTC", weekStartsOn: 1 },
			MONTH,
			NOW,
		);
		expect(month.refusals).toEqual([]);
		const row = (userId: string) => {
			const found = month.people.find((p) => p.person.userId === userId);
			if (!found) throw new Error("not in the month");
			return found;
		};

		// November 2026 has 21 weekdays; the default schedule is 7h30 (450 minutes) a day.
		// Bea: 21 days less her half day, two sick days and a day unpaid, 17.5 x 450 = 7,875 expected.
		// Worked 7h30 + 7h30 + 3h45 = 1,125 minutes; 2h on a weekday at 1.5x; 3h on Saturday at 2x.
		// 25 days a year from 5 January is 24.73, rounded up to 25 days, less the half day: 24.5 x 450.
		expect(row(bea).person).toMatchObject({
			name: "Bea Hartley",
			firstName: "Bea",
			surname: "Hartley",
			worksNumber: "W-001",
			contract: { kind: "permanent", startsOn: "2026-01-05", started: false, left: false },
			pay: { basis: "hourly", amountMinor: 1500, currency: "GBP" },
			hours: {
				expected: 7875,
				regular: 1125,
				overtimeUnpaid: 0,
				overtimePaid: [
					{ multiplierBp: 15000, minutes: 120 },
					{ multiplierBp: 20000, minutes: 180 },
				],
				overtimeToil: 0,
			},
			toil: null,
			leave: [
				{ kind: "annual", pay: "paid", halfDays: 1, minutes: 225, days: ["2026-11-04"] },
				{
					kind: "sick",
					pay: "statutory",
					halfDays: 4,
					minutes: 900,
					days: ["2026-11-12", "2026-11-13"],
				},
				{ kind: "unpaid", pay: "unpaid", halfDays: 2, minutes: 450, days: ["2026-11-16"] },
			],
			holidays: [],
			annualLeftMinutes: 11025,
			leavingLeftMinutes: null,
			flags: [],
		});
		expect(
			row(bea).detail.map((l) => [l.day, l.kind, l.of, l.minutes, l.pay, l.projectCode]),
		).toEqual([
			["2026-11-02", "regular", null, 450, null, null],
			["2026-11-03", "regular", null, 450, null, null],
			["2026-11-03", "overtime_paid", "15000", 120, null, null],
			["2026-11-04", "regular", null, 225, null, null],
			["2026-11-04", "leave", "annual", 225, "paid", null],
			["2026-11-07", "overtime_paid", "20000", 180, null, null],
			["2026-11-12", "leave", "sick", 450, "statutory", null],
			["2026-11-13", "leave", "sick", 450, "statutory", null],
			["2026-11-16", "leave", "unpaid", 450, "unpaid", null],
		]);

		// Toby banks overtime: 3h at 1.5x earns 4h30 (270); half a day off (225) leaves 45 minutes.
		expect(row(toby).person).toMatchObject({
			hours: {
				expected: 9225,
				regular: 450,
				overtimeUnpaid: 0,
				overtimePaid: [],
				overtimeToil: 180,
			},
			toil: { earned: 270, taken: 225, expired: 0, balance: 45 },
			leave: [{ kind: "toil", pay: "paid", halfDays: 1, minutes: 225, days: ["2026-11-20"] }],
			annualLeftMinutes: 11250,
		});

		// Cleo starts on Monday 16 November: 11 weekdays expected; her unpaid hour is listed, not paid.
		// 25 days x 46/365 of the year is 3.15, rounded up to 3.5 days.
		expect(row(cleo).person).toMatchObject({
			contract: { startsOn: "2026-11-16", started: true, left: false },
			pay: { basis: "yearly", amountMinor: 3_000_000 },
			hours: {
				expected: 4950,
				regular: 450,
				overtimeUnpaid: 60,
				overtimePaid: [],
				overtimeToil: 0,
			},
			annualLeftMinutes: 1575,
			leavingLeftMinutes: null,
		});

		// Dan leaves on Friday 20 November: 15 weekdays expected. 25 days x 264/365 is 18.08,
		// rounded up to 18.5, less the 5 days he took in July: 13.5 days left, owed as he leaves.
		expect(row(dan).person).toMatchObject({
			contract: { kind: "fixed_term", endsOn: "2026-11-20", started: false, left: true },
			hours: { expected: 6750, regular: 450, overtimeUnpaid: 0, overtimePaid: [], overtimeToil: 0 },
			annualLeftMinutes: 6075,
			leavingLeftMinutes: 6075,
		});

		// Eve has no contract: listed apart, with her hours, and not exported.
		expect(month.people.map((p) => p.person.name)).toEqual([
			"Bea Hartley",
			"Cleo Starr",
			"Dan Lever",
			"Toby Lee",
		]);
		expect(month.noContract).toEqual([
			{ userId: eve, name: "Eve Nocontract", regularMinutes: 240, overtimeMinutes: 0 },
		]);
	});

	/**
	 * Bea on a 7h15 day (435 minutes, 08:30 to 16:15 less 30 minutes), Monday to
	 * Friday, with approved half days of annual leave on `halfDays`: her row.
	 */
	async function onOddMinutes(halfDays: readonly string[]) {
		const acme = await seedOrganisation();
		const scope = organisationScope(env.DB, acme.id);
		const { userId: ada } = await seedMember(acme.id, "owner", "ada@example.com");
		const bea = await named(acme.id, "bea@example.com", "Bea Hartley");
		const day = { start: 510, finish: 975, breakMinutes: 30 };
		const schedule = await seedSchedule(acme.id, "Short day", [
			day,
			day,
			day,
			day,
			day,
			null,
			null,
		]);
		await seedAssignment(acme.id, { kind: "person", id: bea }, schedule);
		const given = await giveContract(
			scope,
			ada,
			bea,
			"2026-01-05",
			ContractFields.parse({
				kind: "permanent",
				currency: "GBP",
				leaveDays: "25",
				payBasis: "hourly",
				pay: "15.00",
				overtimePay: "unpaid",
				worksNumber: "W-001",
			}),
			"2026-11-16",
		);
		if (given.change !== "done") throw new Error(`not given: ${given.change}`);
		for (const half of halfDays) {
			await seedLeave(acme.id, bea, "annual", half, half, { startsHalf: true });
		}
		for (const week of WEEKS) await seedPeriod(acme.id, bea, week, "approved");
		const month = await payrollMonth(
			scope,
			{ id: acme.id, timeZone: "UTC", weekStartsOn: 1 },
			MONTH,
			NOW,
		);
		const [row] = month.people;
		if (!row) throw new Error("Bea is not in the month");
		return row;
	}

	// 25 days a year from 5 January round up to 25 days, 50 half days; a half day of a
	// 435-minute day is 217.5 minutes, so the year gives 50 x 217.5 = 10,875 minutes.

	it("on a 7h15 day, one half day: exact sums, each figure rounded once at the end", async () => {
		const { person, detail } = await onOddMinutes(["2026-11-04"]);
		// 20 whole days and a half: 20 x 435 + 217.5 = 8,917.5, rounded half up once to 8,918.
		expect(person.hours.expected).toBe(8918);
		expect(person.leave).toMatchObject([{ kind: "annual", halfDays: 1, minutes: 218 }]);
		// 10,875 - 217.5 = 10,657.5, rounded once to 10,658.
		expect(person.annualLeftMinutes).toBe(10658);
		expect(detail.filter((l) => l.kind === "leave")).toMatchObject([
			{ day: "2026-11-04", of: "annual", minutes: 218 },
		]);
	});

	it("on a 7h15 day, two half days: 435 minutes of leave exactly, not two rounded halves", async () => {
		const { person } = await onOddMinutes(["2026-11-04", "2026-11-11"]);
		// 19 x 435 + 2 x 217.5 = 8,700.
		expect(person.hours.expected).toBe(8700);
		expect(person.leave).toMatchObject([{ kind: "annual", halfDays: 2, minutes: 435 }]);
		// 10,875 - 435 = 10,440: the file's leave and leave left agree.
		expect(person.annualLeftMinutes).toBe(10440);
	});
});

describe("the warning of a change to days a run holds", () => {
	it("names each month's run by when it was made, and says the next export lists the change", () => {
		expect(exportedSentence([], "Europe/London")).toBeNull();
		expect(
			exportedSentence(
				[{ month: "2026-11", at: Date.parse("2026-12-01T10:02:00Z") }],
				"Europe/London",
			),
		).toBe(
			"November 2026's payroll was exported on Tuesday 1 December at 10:02. Export it again to send the change: the next export lists what changed.",
		);
		expect(
			exportedSentence(
				[
					{ month: "2026-11", at: Date.parse("2026-12-01T10:02:00Z") },
					{ month: "2026-10", at: Date.parse("2026-11-02T09:00:00Z") },
				],
				"Europe/London",
			),
		).toBe(
			"October 2026's payroll was exported on Monday 2 November at 09:00, and November 2026's on Tuesday 1 December at 10:02. Export them again to send the change: the next exports list what changed.",
		);
	});
});
