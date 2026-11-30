import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { giveContract } from "~/contracts/contracts.server";
import { ContractFields } from "~/contracts/forms";
import { organisationScope } from "~/db";
import {
	type ToilEarning,
	type ToilTaking,
	toilLedger,
	toilMinutes,
	toilRefusal,
	toilSentence,
} from "~/leave/toil";
import { recordToilExpiries, toilOf } from "~/leave/toil.server";
import { addDays, type Day } from "~/time/calendar";
import { captureEmail } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { type Person, submit } from "../pages/harness";
import { seedHoliday, seedLeave, seedToilKind } from "../pages/leave-seed";
import { markOvertime, seedEntry, seedPeriod, seedProject } from "../pages/periods-seed";
import { type Roles, seedRoles } from "../pages/roles-seed";

// Time off in lieu (TS-098c, decision 83; research/contracts-model.md
// section 3): the ledger without the database, then what a person's overtime
// earns from the database, by approval, the lock date, the multipliers and
// D2. Taking it through Time off, by role, is test/pages/toil.test.ts.

/** An earning of `minutes` overtime on `day` at plain time, lasting 90 days, capped at a week of 37:30. */
const earn = (day: Day, minutes: number, more: Partial<ToilEarning> = {}): ToilEarning => ({
	day,
	overtimeMinutes: minutes,
	multiplierBp: 10000,
	expiresAfterDays: 90,
	capMinutes: 2250,
	...more,
});

const take = (day: Day, minutes: number): ToilTaking => ({ day, minutes });

/** A seeded generator (mulberry32), so a failing case can be run again. */
function random(seed: number) {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
	};
}

describe("the ledger", () => {
	it("earns minutes × multiplier ÷ 10000, to the nearest minute", () => {
		expect(toilMinutes(120, 15000)).toBe(180);
		expect(toilMinutes(30, 13333)).toBe(40);
		expect(toilMinutes(45, 12500)).toBe(56);
	});

	it("expiry is oldest first", () => {
		// 2:00 earned on 5 January and 2:00 on 2 February; 1:00 taken on 2 March uses January's.
		const ledger = toilLedger(
			[earn("2026-01-05", 120), earn("2026-02-02", 120)],
			[take("2026-03-02", 60)],
			"2026-04-10",
		);
		// January's other hour expired on 5 April, 90 days after it was earned; February's is held.
		expect(ledger).toMatchObject({ earned: 240, taken: 60, expired: 60, balance: 120 });
		expect(ledger.expiries).toEqual([{ day: "2026-04-05", minutes: 60, earnedOn: "2026-01-05" }]);
		expect(ledger.lots).toEqual([
			{ earnedOn: "2026-02-02", expiresOn: "2026-05-03", minutes: 120, left: 120 },
		]);
		// The day before it expires, it is still held, and the line says when it goes.
		const before = toilLedger(
			[earn("2026-01-05", 120), earn("2026-02-02", 120)],
			[take("2026-03-02", 60)],
			"2026-04-04",
		);
		expect(before.balance).toBe(180);
		expect(toilSentence(before, (day) => day)).toBe(
			"Time off in lieu: 3:00. 1:00 of it expires on 2026-04-05.",
		);
		// Taken after the oldest has expired, the next oldest is used.
		const later = toilLedger(
			[earn("2026-01-05", 120), earn("2026-02-02", 120)],
			[take("2026-04-06", 90)],
			"2026-04-06",
		);
		expect(later).toMatchObject({ expired: 120, taken: 90, balance: 30 });
	});

	it("holds no more than the cap, and says how much the cap kept", () => {
		const ledger = toilLedger(
			[
				earn("2026-03-02", 300, { capMinutes: 450 }),
				earn("2026-03-03", 300, { capMinutes: 450 }),
				earn("2026-03-04", 60, { capMinutes: 450 }),
			],
			[],
			"2026-03-10",
		);
		expect(ledger.balance).toBe(450);
		expect(ledger.capped).toEqual([
			{ day: "2026-03-03", minutes: 150, capMinutes: 450 },
			{ day: "2026-03-04", minutes: 60, capMinutes: 450 },
		]);
		// Once some is taken, overtime earns again up to the cap.
		const after = toilLedger(
			[earn("2026-03-02", 450, { capMinutes: 450 }), earn("2026-03-05", 120, { capMinutes: 450 })],
			[take("2026-03-04", 90)],
			"2026-03-10",
		);
		expect(after).toMatchObject({ earned: 540, taken: 90, balance: 450 });
	});

	it("holds less than nothing when more was taken than earned, and later overtime makes it up", () => {
		const owed = toilLedger([earn("2026-03-02", 60)], [take("2026-03-03", 150)], "2026-03-04");
		expect(owed.balance).toBe(-90);
		expect(toilSentence(owed, (day) => day)).toContain("Time off in lieu: -1:30.");
		const madeUp = toilLedger(
			[earn("2026-03-02", 60), earn("2026-03-09", 120)],
			[take("2026-03-03", 150)],
			"2026-03-10",
		);
		expect(madeUp).toMatchObject({ earned: 180, taken: 150, expired: 0, balance: 30 });
		// What made up the debt is not held twice: only the 0:30 left of it can expire.
		const expiredLater = toilLedger(
			[earn("2026-03-02", 60), earn("2026-03-09", 120)],
			[take("2026-03-03", 150)],
			"2026-07-01",
		);
		expect(expiredLater).toMatchObject({ expired: 30, balance: 0 });
	});

	it("refuses a request for more than is held less what waits, in the sentence", () => {
		expect(toilRefusal(150, 0, 225)).toBe("You have 2:30 of time off in lieu. This asks for 3:45.");
		expect(toilRefusal(300, 120, 225)).toBe(
			"You have 5:00 of time off in lieu, and 2:00 of it is already asked for. This asks for 3:45.",
		);
		expect(toilRefusal(300, 0, 225)).toBeNull();
		expect(toilRefusal(-60, 0, 30, "Linus has")).toBe(
			"Linus has 0:00 of time off in lieu. This asks for 0:30.",
		);
	});

	it("keeps earned = taken + expired + balance, never holds a lot below nothing, and never holds past the cap (a property)", () => {
		const next = random(98_003);
		const days = (n: number) => addDays("2026-01-01", Math.floor(next() * n));
		for (let run = 0; run < 400; run++) {
			const cap = 60 + Math.floor(next() * 3000);
			const earnings = Array.from({ length: Math.floor(next() * 25) }, () =>
				earn(days(365), Math.floor(next() * 600), {
					multiplierBp: [10000, 12500, 13333, 15000, 20000, 30000, 40000][
						Math.floor(next() * 7)
					] as number,
					expiresAfterDays: 1 + Math.floor(next() * 200),
					capMinutes: cap,
				}),
			);
			const takings = Array.from({ length: Math.floor(next() * 12) }, () =>
				take(days(365), 1 + Math.floor(next() * 900)),
			);
			const today = days(500);
			const ledger = toilLedger(earnings, takings, today);
			const seen = JSON.stringify({ run, earnings, takings, today });
			expect(ledger.earned, seen).toBe(ledger.taken + ledger.expired + ledger.balance);
			expect(
				ledger.lots.every(
					(lot) => lot.left > 0 && lot.left <= lot.minutes && lot.expiresOn > today,
				),
				seen,
			).toBe(true);
			expect(
				ledger.lots.reduce((sum, lot) => sum + lot.left, 0),
				seen,
			).toBeLessThanOrEqual(cap);
			expect(
				ledger.expiries.reduce((sum, e) => sum + e.minutes, 0),
				seen,
			).toBe(ledger.expired);
			// Nothing after today counts.
			const counted = toilLedger(
				earnings.filter((e) => e.day <= today),
				takings.filter((t) => t.day <= today),
				today,
			);
			expect(counted, seen).toEqual(ledger);
		}
	});
});

describe("from the database", () => {
	/** Monday 16 November 2026, noon in London. */
	const T0 = Date.parse("2026-11-16T12:00:00Z");
	const TODAY = "2026-11-16";
	/** The week before: Monday 9 to Sunday 15 November. */
	const MONDAY = "2026-11-09";
	const TUESDAY = "2026-11-10";
	const SATURDAY = "2026-11-14";
	const APPROVALS = "/app/acme/approvals";

	let roles: Roles;
	let acme: Roles["acme"];
	let ada: Person;
	let linus: Person;
	let site: string;

	beforeEach(async () => {
		await freshDatabase();
		roles = await seedRoles(captureEmail());
		acme = roles.acme;
		ada = roles.people.owner;
		linus = roles.people.member;
		await env.DB.prepare("update users set time_zone = 'Europe/London' where id in (?, ?)")
			.bind(ada.user.id, linus.user.id)
			.run();
		// Overtime may be recorded, so a week holding it is approved without a day over (TR-01).
		await env.DB.prepare(
			"update organisations set overtime_policy = 'allowed', non_working_days = 'overtime' where id = ?",
		)
			.bind(acme.id)
			.run();
		await seedToilKind(acme.id);
		site = await seedProject(acme.id, "Site");
		vi.spyOn(Date, "now").mockReturnValue(T0);
	}, 60_000);

	afterEach(() => {
		vi.restoreAllMocks();
	});

	const scope = () => organisationScope(env.DB, acme.id);

	/** Gives Linus a contract from 5 January that banks overtime at `overtime`, and on days off at `restDay`. */
	async function banking(more: Record<string, string> = {}) {
		const given = await giveContract(
			scope(),
			ada.user.id,
			linus.user.id,
			"2026-01-05",
			ContractFields.parse({
				kind: "permanent",
				payBasis: "yearly",
				pay: "32000",
				currency: "GBP",
				overtimePay: "toil",
				overtimeMultiplier: "15000",
				...more,
			}),
			TODAY,
		);
		expect(given.change).toBe("done");
	}

	/** An entry of Linus on `day` from `from` to `to`, London being GMT in November, marked overtime. */
	async function overtime(day: Day, from: string, to: string) {
		await markOvertime(
			await seedEntry(acme.id, linus.user.id, site, `${day}T${from}:00Z`, `${day}T${to}:00Z`),
		);
	}

	const ledger = async () => (await toilOf(scope(), linus.user.id))?.ledger;

	const decide = async (fields: Record<string, string>) => {
		const response = await submit(APPROVALS, fields, ada, { byScript: true });
		return { status: response.status, said: await response.text() };
	};

	it("earned on approval", async () => {
		await banking();
		await seedEntry(acme.id, linus.user.id, site, `${TUESDAY}T09:00:00Z`, `${TUESDAY}T16:30:00Z`);
		await overtime(TUESDAY, "16:30", "18:30");
		// Tracked but not submitted, or submitted and waiting: nothing yet.
		expect(await ledger()).toMatchObject({ earned: 0, balance: 0 });
		const periodId = await seedPeriod(acme.id, linus.user.id, MONDAY, "submitted");
		expect(await ledger()).toMatchObject({ earned: 0, balance: 0 });

		// Approved: 2:00 at time and a half is 3:00, from the day it was worked.
		expect((await decide({ intent: "approve", periodId })).status).toBe(200);
		const earned = await ledger();
		expect(earned).toMatchObject({ earned: 180, balance: 180 });
		expect(earned?.lots).toEqual([
			{ earnedOn: TUESDAY, expiresOn: "2027-02-08", minutes: 180, left: 180 },
		]);
	});

	it("earned on a day on or before the lock date, approved or not", async () => {
		await banking();
		await overtime(TUESDAY, "17:00", "18:00");
		await env.DB.prepare("update organisations set locked_through = ? where id = ?")
			.bind(SATURDAY, acme.id)
			.run();
		expect(await ledger()).toMatchObject({ earned: 90, balance: 90 });
	});

	it("taken back on reopening", async () => {
		await banking();
		await overtime(TUESDAY, "17:00", "19:00");
		const periodId = await seedPeriod(acme.id, linus.user.id, MONDAY, "submitted");
		expect((await decide({ intent: "approve", periodId })).status).toBe(200);
		expect((await ledger())?.balance).toBe(180);

		// Linus takes it: 3:00 of a Friday's 7:30, approved.
		const toil = await scope().leaveKinds.select();
		const kindId = toil.find((k) => k.key === "toil")?.id ?? "";
		await env.DB.prepare(
			"insert into leave_requests (id, organisation_id, user_id, kind_id, starts_on, ends_on, starts_half, status, decided_at, created_at, updated_at) values ('r1', ?, ?, ?, '2026-12-04', '2026-12-04', 1, 'approved', ?, ?, ?)",
		)
			.bind(acme.id, linus.user.id, kindId, T0, T0, T0)
			.run();
		expect(await ledger()).toMatchObject({ earned: 180, taken: 225, balance: -45 });
		await env.DB.prepare("delete from leave_requests where id = 'r1'").run();

		// Reopened, the week earns nothing until it is approved again.
		expect((await decide({ intent: "reopen", periodId, comment: "Wrong project." })).status).toBe(
			200,
		);
		expect(await ledger()).toMatchObject({ earned: 0, taken: 0, balance: 0 });
	});

	it("rest day: a day not worked and a public holiday take the rest-day multiplier (D8)", async () => {
		await banking({ restDayMultiplier: "20000" });
		await seedHoliday(acme.id, "2026-11-11", "Company Day");
		await overtime(TUESDAY, "17:00", "18:00");
		await overtime("2026-11-11", "10:00", "11:00");
		await overtime(SATURDAY, "10:00", "12:00");
		await seedPeriod(acme.id, linus.user.id, MONDAY, "approved");
		// 1:00 at 1.5× on Tuesday, 1:00 and 2:00 at 2× on the holiday and Saturday.
		expect((await ledger())?.earned).toBe(90 + 120 + 240);

		// With no rest-day multiplier, days off take the overtime one.
		await env.DB.prepare("update contract_versions set rest_day_multiplier_bp = null").run();
		expect((await ledger())?.earned).toBe(90 + 90 + 180);
	});

	it("D2 on a half day: 8:00 worked with overtime allowed earns time off in lieu for the 0:30 past the day only; 4:00 earns none", async () => {
		await banking({ overtimeMultiplier: "10000" });
		await seedLeave(acme.id, linus.user.id, "annual", TUESDAY, TUESDAY, { startsHalf: true });
		await seedLeave(acme.id, linus.user.id, "annual", "2026-11-12", "2026-11-12", {
			startsHalf: true,
		});
		// Tracked through the Timesheet, as Linus would: the day takes regular time up to its full 7:30 (decision 50).
		vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-13T18:00:00Z"));
		const track = async (day: Day, hours: string, start: string, asOvertime = false) => {
			const response = await submit(
				"/app/acme?index",
				{
					intent: "track",
					projectId: site,
					day,
					hours,
					start,
					...(asOvertime ? { overtime: "on" } : {}),
				},
				linus,
				{ byScript: true },
			);
			expect(response.status, `${day} ${hours}`).toBe(200);
		};
		await track(TUESDAY, "3:45", "09:00");
		await track(TUESDAY, "3:45", "13:00");
		await track(TUESDAY, "0:30", "17:00", true);
		// Thursday: half a day off and 4:00 worked, every minute of it regular.
		await track("2026-11-12", "3:45", "09:00");
		await track("2026-11-12", "0:15", "13:00");
		const over = await env.DB.prepare(
			"select spent_on as day, sum(ended_at - started_at) / 60000 as minutes from time_entries where user_id = ? and overtime = 1 group by spent_on",
		)
			.bind(linus.user.id)
			.all<{ day: string; minutes: number }>();
		expect(over.results).toEqual([{ day: TUESDAY, minutes: 30 }]);

		vi.spyOn(Date, "now").mockReturnValue(T0);
		await seedPeriod(acme.id, linus.user.id, MONDAY, "approved");
		const earned = await ledger();
		expect(earned?.earned).toBe(30);
		expect(earned?.lots.map((lot) => lot.earnedOn)).toEqual([TUESDAY]);
	});

	it("is earned only under a contract that banks overtime, and at most a week of their hours by default", async () => {
		// Overtime paid, not banked: nothing.
		await banking({ overtimePay: "paid" });
		await overtime(TUESDAY, "17:00", "19:00");
		await seedPeriod(acme.id, linus.user.id, MONDAY, "approved");
		expect(await ledger()).toMatchObject({ earned: 0 });
		expect((await toilOf(scope(), linus.user.id))?.banks).toBe(false);

		// Banked at four times: 2:00 is 8:00; and 9:00 more on Saturday stops at the week's 37:30.
		await env.DB.prepare(
			"update contract_versions set overtime_pay = 'toil', overtime_multiplier_bp = 40000",
		).run();
		await overtime(SATURDAY, "08:00", "17:00");
		const capped = await ledger();
		expect(capped).toMatchObject({ earned: 2250, balance: 2250 });
		expect(capped?.capped).toEqual([{ day: SATURDAY, minutes: 2160 - 1770, capMinutes: 2250 }]);

		// The contract's own cap and expiry hold instead.
		await env.DB.prepare(
			"update contract_versions set toil_cap_minutes = 600, toil_expires_after_days = 7",
		).run();
		const own = await ledger();
		expect(own).toMatchObject({ earned: 600 });
		// Seven days from the 10th and the 14th: on the 16th both are held.
		expect(own?.expiries).toEqual([]);
		expect(own?.lots.map((lot) => [lot.earnedOn, lot.expiresOn])).toEqual([
			[TUESDAY, "2026-11-17"],
			[SATURDAY, "2026-11-21"],
		]);
	});

	it("the daily job records what expired unused, once, as the system", async () => {
		await banking({ toilExpiresAfterDays: "7" });
		await overtime(TUESDAY, "17:00", "19:00");
		await seedPeriod(acme.id, linus.user.id, MONDAY, "approved");
		// On the 16th nothing has expired yet; Tuesday's 3:00 goes on the 17th.
		expect(await recordToilExpiries(env.DB, new Date(T0))).toBe(0);
		const after = new Date("2026-11-18T03:17:00Z");
		expect(await recordToilExpiries(env.DB, after)).toBe(1);
		expect(await recordToilExpiries(env.DB, after)).toBe(0);
		const records = await env.DB.prepare(
			"select actor_id, source, subject_type, owner_id, summary from activity_records where action = 'toil.expired'",
		).all<Record<string, unknown>>();
		expect(records.results).toEqual([
			{
				actor_id: null,
				source: "system",
				subject_type: "toil",
				owner_id: linus.user.id,
				summary: JSON.stringify({
					after: { minutes: 180, earnedOn: TUESDAY, expiredOn: "2026-11-17" },
				}),
			},
		]);
		// The balance leaves it out whether or not it is recorded.
		expect((await toilOf(scope(), linus.user.id, { now: after.getTime() }))?.ledger).toMatchObject({
			earned: 180,
			expired: 180,
			balance: 0,
		});
	});

	it("is nothing while the organisation has no kind Time off in lieu", async () => {
		await banking();
		await env.DB.prepare("delete from leave_kinds where key = 'toil'").run();
		expect(await toilOf(scope(), linus.user.id)).toBeNull();
	});
});
