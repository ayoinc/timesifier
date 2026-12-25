import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { captureEmail, type Mailbox, ORIGIN } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { createOrganisation, value } from "../organisations/harness";
import { dataAddress, type Person, person } from "./harness";
import { seedHoliday, seedLeave } from "./leave-seed";
import { seedEntry, seedProject } from "./periods-seed";

// "Track time" for several days dragged across on the calendar (TS-161): the
// same hours on each day, from the same time where the week calendar chose
// one, as one entry a day or none at all. A day that refuses, whichever it
// is and whatever its reason, leaves no entry on any. Every request goes
// through the Worker, as the sheet's own form makes it.

/** Where the page's forms post: the index route, not the organisation's layout at the same address. */
const ACTION = "/app/acme?index";
const LONDON = "Europe/London";
/** A Wednesday, 10:00 in London: the server's clock for every test here. */
const T0 = Date.parse("2026-11-11T10:00:00Z");

// The week of T0, worked Monday to Friday, 7:30 a day.
const MONDAY = "2026-11-09";
const TUESDAY = "2026-11-10";
const WEDNESDAY = "2026-11-11";
const THURSDAY = "2026-11-12";
/** The Friday before: a working day already gone. */
const LAST_FRIDAY = "2026-11-06";

const NONE_SAVED = "No entry was saved on any day.";

let mailbox: Mailbox;
let acme: { id: string };
let site: string;
let me: Person;

beforeEach(async () => {
	await freshDatabase();
	mailbox = captureEmail();
	// Signing in reads the real clock, so the server's is fixed at T0 only after.
	me = await person(mailbox, "ada@example.com");
	acme = await createOrganisation(me.cookie, "Acme");
	await env.DB.prepare("update users set time_zone = ? where id = ?")
		.bind(LONDON, me.user.id)
		.run();
	site = await seedProject(acme.id, "Site");
	vi.spyOn(Date, "now").mockReturnValue(T0);
}, 30_000);

afterEach(() => {
	vi.restoreAllMocks();
});

/**
 * Posts the Track time sheet's form by script, with `days` as the sheet
 * sends them: one field for each, and the first as the form's day.
 */
async function track(days: readonly string[], fields: Record<string, string>) {
	const body = new URLSearchParams({
		intent: "track",
		projectId: site,
		day: days[0] ?? "",
		...fields,
	});
	for (const day of days) body.append("days", day);
	const response = await exports.default.fetch(
		new Request(`${ORIGIN}${dataAddress(ACTION)}`, {
			method: "POST",
			headers: {
				"Content-Type": "application/x-www-form-urlencoded",
				Origin: ORIGIN,
				Cookie: me.cookie,
				"CF-Connecting-IP": me.client,
			},
			body: body.toString(),
			redirect: "manual",
		}),
	);
	return { status: response.status, said: await response.text() };
}

/** The instant of `clock` on `day` in London, where November is GMT. */
const at = (day: string, clock: string) => Date.parse(`${day}T${clock}:00Z`);

/** My entries, oldest first: the day each is stored on, its start and its end. */
async function entries() {
	const { results } = await env.DB.prepare(
		"select spent_on, started_at, ended_at from time_entries where user_id = ? order by started_at",
	)
		.bind(me.user.id)
		.all<{ spent_on: string; started_at: number; ended_at: number }>();
	return results.map((row) => ({ day: row.spent_on, from: row.started_at, to: row.ended_at }));
}

const countEntries = () => value<number>("select count(*) from time_entries");
const countCreated = () =>
	value<number>("select count(*) from activity_records where action = 'time_entry.created'");

describe("Track time for several days", () => {
	it("saves one entry on each day, from the start chosen and of the hours typed", async () => {
		const saved = await track([LAST_FRIDAY, MONDAY, TUESDAY], { start: "09:00", hours: "2:30" });
		expect(saved.status).toBe(200);
		expect(saved.said).toContain("3 entries saved.");
		expect(await entries()).toEqual(
			[LAST_FRIDAY, MONDAY, TUESDAY].map((day) => ({
				day,
				from: at(day, "09:00"),
				to: at(day, "11:30"),
			})),
		);
		// Each is in the activity log, as an entry saved alone is.
		expect(await countCreated()).toBe(3);
	});

	it("with no start, as the month calendar asks, places each where hours typed into the week's grid go", async () => {
		// Monday already holds 09:00 to 10:00: its new entry follows it.
		await seedEntry(acme.id, me.user.id, site, at(MONDAY, "09:00"), at(MONDAY, "10:00"));
		const saved = await track([MONDAY, TUESDAY], { hours: "1.5" });
		expect(saved.status).toBe(200);
		expect(await entries()).toEqual([
			{ day: MONDAY, from: at(MONDAY, "09:00"), to: at(MONDAY, "10:00") },
			{ day: MONDAY, from: at(MONDAY, "10:00"), to: at(MONDAY, "11:30") },
			{ day: TUESDAY, from: at(TUESDAY, "09:00"), to: at(TUESDAY, "10:30") },
		]);
	});

	it("takes the days in any order and once each", async () => {
		const saved = await track([TUESDAY, MONDAY, TUESDAY], { start: "13:00", hours: "1" });
		expect(saved.status).toBe(200);
		expect((await entries()).map((entry) => entry.day)).toEqual([MONDAY, TUESDAY]);
	});

	describe("when a day refuses, leaves no entry on any", () => {
		it("a public holiday, the last of the days", async () => {
			await seedHoliday(acme.id, TUESDAY, "Company Day");
			const refused = await track([LAST_FRIDAY, MONDAY, TUESDAY], { start: "09:00", hours: "2" });
			expect(refused.status).toBe(409);
			expect(refused.said).toContain("Tuesday 10 November");
			expect(refused.said).toContain("Company Day is a public holiday");
			expect(refused.said).toContain(NONE_SAVED);
			expect(await countEntries()).toBe(0);
			expect(await countCreated()).toBe(0);
		});

		it("a day of whole-day leave, the first of the days", async () => {
			await seedLeave(acme.id, me.user.id, "annual", LAST_FRIDAY, LAST_FRIDAY);
			const refused = await track([LAST_FRIDAY, MONDAY, TUESDAY], { start: "09:00", hours: "2" });
			expect(refused.status).toBe(409);
			expect(refused.said).toContain("Friday 6 November");
			expect(await countEntries()).toBe(0);
		});

		it("a day with too little of its hours left, in the middle", async () => {
			// Monday holds 6:00 of its 7:30: two hours more do not fit.
			const held = await seedEntry(
				acme.id,
				me.user.id,
				site,
				at(MONDAY, "12:00"),
				at(MONDAY, "18:00"),
			);
			const refused = await track([LAST_FRIDAY, MONDAY, TUESDAY], { start: "09:00", hours: "2" });
			expect(refused.status).toBe(409);
			expect(refused.said).toContain("Monday 9 November");
			expect(refused.said).toContain(NONE_SAVED);
			// Only the entry that was there.
			expect(await value<string>("select group_concat(id) from time_entries")).toBe(held);
		});

		it("a day the hours have not ended on yet, and a day that has not begun", async () => {
			// 10:00 on Wednesday: 09:00 to 11:00 is not over.
			const today = await track([MONDAY, TUESDAY, WEDNESDAY], { start: "09:00", hours: "2" });
			expect(today.status).toBe(400);
			expect(today.said).toContain("Wednesday 11 November");
			const ahead = await track([TUESDAY, THURSDAY], { hours: "1" });
			expect(ahead.status).toBe(400);
			expect(ahead.said).toContain("Thursday 12 November");
			expect(await countEntries()).toBe(0);
		});

		it("a submitted week", async () => {
			const now = Date.now();
			await env.DB.prepare(
				"insert into periods (id, organisation_id, user_id, starts_on, ends_on, status, submitted_at, created_at, updated_at) values ('p1', ?, ?, '2026-11-02', '2026-11-08', 'submitted', ?, ?, ?)",
			)
				.bind(acme.id, me.user.id, now, now, now)
				.run();
			const refused = await track([LAST_FRIDAY, MONDAY], { start: "09:00", hours: "2" });
			expect(refused.status).toBe(409);
			expect(refused.said).toContain("Friday 6 November");
			expect(refused.said).toContain("That day is locked");
			expect(await countEntries()).toBe(0);
		});
	});

	it("asks for hours, starts no timer, and takes no overtime", async () => {
		const empty = await track([MONDAY, TUESDAY], {});
		expect(empty.status).toBe(400);
		expect(empty.said).toContain("Type the hours worked on each day.");
		const overtime = await track([MONDAY, TUESDAY], { hours: "1", overtime: "true" });
		expect(overtime.status).toBe(400);
		expect(overtime.said).toContain("Overtime is tracked a day at a time.");
		expect(await countEntries()).toBe(0);
	});

	it("with one day named, saves as Track time always has", async () => {
		const saved = await track([MONDAY], { start: "14:00", hours: "1" });
		expect(saved.status).toBe(200);
		expect(saved.said).toContain("Entry saved.");
		expect(await entries()).toEqual([
			{ day: MONDAY, from: at(MONDAY, "14:00"), to: at(MONDAY, "15:00") },
		]);
	});
});
