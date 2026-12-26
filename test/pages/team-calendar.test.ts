import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import { uuidv7 } from "~/db";
import { instantAt } from "~/time/calendar";
import { captureEmail, type Mailbox } from "../auth/harness";
import { freshDatabase } from "../db/database";
import {
	createOrganisation,
	type Role,
	seedMembership,
	seedOrganisation,
	seedTeam,
} from "../organisations/harness";
import { open, openData, type Person, pageBody, person, textOf } from "./harness";
import { seedHoliday, seedLeave } from "./leave-seed";
import { seedEntry, seedProject } from "./periods-seed";

// Team › Calendar (TS-041): the people a viewer may see by day, over a week
// or a month, with their time and what the day is for them. Every request
// goes through the Worker, with the server's clock set, so each has one `now`.

const CALENDAR = "/app/acme/team/calendar";
const LONDON = "Europe/London";
const AUCKLAND = "Pacific/Auckland";
/** A Wednesday, 10:00 in London. */
const T0 = Date.parse("2026-11-11T10:00:00Z");
/** The week of T0, which starts on Monday 9 November. */
const WEEK = `${CALENDAR}?date=2026-11-09`;
const MARKS = "Hatched: on leave. Muted: a public holiday or not a working day.";

let mailbox: Mailbox;
let ada: Person;
let acme: { id: string };
let project: string;

beforeEach(async () => {
	await freshDatabase();
	mailbox = captureEmail();
	ada = await person(mailbox, "ada@example.com");
	acme = await createOrganisation(ada.cookie, "Acme");
	await name(ada, "Ada Lovelace");
	project = await seedProject(acme.id, "Website");
	clockAt(T0);
}, 30_000);

afterEach(() => {
	vi.restoreAllMocks();
});

let clock: MockInstance<typeof Date.now> | undefined;

/** The server's clock, fixed at `at` for what follows. */
function clockAt(at: number) {
	clock?.mockRestore();
	clock = vi.spyOn(Date, "now").mockReturnValue(at);
}

/** Gives a person the name they are listed by, and the zone their days are counted in. */
function name(who: Person, called: string, zone = LONDON) {
	return env.DB.prepare("update users set name = ?, time_zone = ? where id = ?")
		.bind(called, zone, who.user.id)
		.run();
}

/** A person who signs in, holds `role` in Acme and is called `called`. */
async function memberOfAcme(role: Role, called: string, zone = LONDON): Promise<Person> {
	// A code is asked for and used on the real clock: one sent "weeks ago" is refused.
	const at = Date.now();
	clock?.mockRestore();
	const who = await person(mailbox, `${called.split(" ")[0]?.toLowerCase()}@example.com`);
	clockAt(at);
	await seedMembership(acme.id, who.user.id, role);
	await name(who, called, zone);
	return who;
}

/** Hours of `who` on `day`, from 09:00 where they are. */
function seedHours(who: Person, day: string, hours: number, zone = LONDON) {
	const start = instantAt(day, 9 * 60, zone);
	return seedEntry(acme.id, who.user.id, project, start, start + hours * 3_600_000);
}

/** `count` members of Acme who have never signed in, called Person 01 and so on. */
async function seedPeople(count: number) {
	const now = Date.now();
	const statements = Array.from({ length: count }, (_, index) => {
		const userId = uuidv7();
		const called = `Person ${String(index + 1).padStart(2, "0")}`;
		return [
			env.DB.prepare(
				"insert into users (id, name, email, email_verified, time_zone, created_at, updated_at) values (?, ?, ?, 1, ?, ?, ?)",
			).bind(userId, called, `person${index + 1}@example.com`, LONDON, now, now),
			env.DB.prepare(
				"insert into memberships (id, organisation_id, user_id, role, created_at, updated_at) values (?, ?, ?, 'member', ?, ?)",
			).bind(uuidv7(), acme.id, userId, now, now),
		];
	});
	await env.DB.batch(statements.flat());
}

/** The calendar as a page shows it. */
interface Shown {
	status: number;
	html: string;
	/** The page's main region. */
	main: string;
	text: string;
	/** The names of the rows, in order. */
	people: string[];
	/** Each day cell by its accessible name, with its link's attributes. */
	cells: Map<string, string>;
	/** A person's total for the range: the last cell of their row. */
	totalOf: (person: string) => string | undefined;
	/** What the Team field offers, in order; none where it is not shown. */
	teams: string[];
	/** The heading of today's column, or null where the range has no today. */
	today: string | null;
}

async function show(path: string, who: Person): Promise<Shown> {
	const response = await open(path, who);
	const html = await pageBody(response);
	const main = /<main\b[\s\S]*<\/main>/.exec(html)?.[0] ?? "";
	const rows = [...main.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map((row) => row[1] ?? "");
	const named = (row: string) => /<th scope="row"[^>]*><span title="([^"]*)"/.exec(row)?.[1];
	const todayHead = /<th scope="col" aria-current="date"[^>]*>([\s\S]*?)<\/th>/.exec(main)?.[1];
	return {
		status: response.status,
		html,
		main,
		text: textOf(main),
		people: rows.flatMap((row) => named(row) ?? []),
		cells: new Map(
			[
				...main.matchAll(
					/<a\b([^>]*)>(?:(?!<\/a>)[\s\S])*<span class="sr-only">([^<]*)<\/span><\/a>/g,
				),
			]
				.filter((cell) => cell[1]?.includes("data-focus-id"))
				.map((cell) => [textOf(cell[2] ?? ""), cell[1] ?? ""]),
		),
		totalOf: (called) =>
			[
				...(rows.find((row) => named(row) === called) ?? "").matchAll(/<td\b[^>]*>([^<]*)<\/td>/g),
			].at(-1)?.[1],
		// The field's own empty first option, which names no choice, aside.
		teams: [...main.matchAll(/<option\b[^>]*>([^<]*)<\/option>/g)]
			.map((option) => textOf(option[1] ?? ""))
			.filter((label) => label !== ""),
		today: todayHead === undefined ? null : textOf(todayHead),
	};
}

/** The address a cell's link opens. */
function hrefOf(attributes: string | undefined): string {
	return (/href="([^"]*)"/.exec(attributes ?? "")?.[1] ?? "").replace(/&amp;/g, "&");
}

describe("who sees the team calendar (TS-041)", () => {
	const VIEWERS = [
		{ viewer: "an owner", role: "owner", manages: false, sees: "everyone" },
		{ viewer: "an admin", role: "admin", manages: false, sees: "everyone" },
		{ viewer: "Finance", role: "finance", manages: false, sees: "nothing" },
		{ viewer: "a Finance person who manages a team", role: "finance", manages: true, sees: "team" },
		{ viewer: "a manager", role: "member", manages: true, sees: "team" },
		{ viewer: "a member", role: "member", manages: false, sees: "nothing" },
	] as const;

	it.each(VIEWERS)("shows $viewer what the role table says", async ({ role, manages, sees }) => {
		const grace = await memberOfAcme("member", "Grace Hopper");
		const linus = await memberOfAcme("member", "Linus Torvalds");
		const who = role === "owner" ? ada : await memberOfAcme(role, "Vera Viewer");
		const design = await seedTeam(acme.id, "Design", {
			members: [grace.user.id],
			managers: manages ? [who.user.id] : [],
		});
		const sales = await seedTeam(acme.id, "Sales", { members: [linus.user.id] });
		await seedLeave(acme.id, grace.user.id, "sick", "2026-11-09", "2026-11-09");
		await seedHours(grace, "2026-11-10", 2);

		const shown = await show(WEEK, who);
		const data = await openData(WEEK, who);

		// Their own entries and approved leave on Timesheet's calendar are everyone's.
		expect((await open("/app/acme?view=calendar&date=2026-11-09", who)).status).toBe(200);

		if (sees === "nothing") {
			// Open Team › Calendar: 404, the page and its data, with a team or a bad query too.
			expect(shown.status).toBe(404);
			expect(data.status).toBe(404);
			expect(shown.html).not.toContain("Grace Hopper");
			expect(shown.html).not.toContain("Sick leave");
			expect(await data.text()).not.toContain("Grace Hopper");
			for (const query of [`team=${design}`, `team=${sales}`, "scale=year", "colour=red"]) {
				expect((await open(`${CALENDAR}?${query}`, who)).status, query).toBe(404);
				expect((await openData(`${CALENDAR}?${query}`, who)).status, query).toBe(404);
			}
			return;
		}

		expect(shown.status).toBe(200);
		expect(data.status).toBe(200);
		// Who is listed with `team` left out, and a person in no team the viewer manages.
		const everyone = ["Ada Lovelace", "Grace Hopper", "Linus Torvalds"];
		const viewer = role === "owner" ? [] : ["Vera Viewer"];
		expect(shown.people).toEqual(
			sees === "everyone" ? [...everyone, ...viewer] : ["Grace Hopper", "Vera Viewer"],
		);
		// Each listed person's time by day, and the kind of their leave.
		expect(shown.cells.has("Grace Hopper, Tuesday 10 November, 2:00")).toBe(true);
		expect(shown.cells.has("Grace Hopper, Monday 9 November, 0:00, Sick leave")).toBe(true);
		expect(shown.totalOf("Grace Hopper")).toBe("2:00");

		// A listed person's week opens from a cell, the viewer's own among them, to read.
		const own = role === "owner" ? "Ada Lovelace" : "Vera Viewer";
		for (const cell of [
			"Grace Hopper, Tuesday 10 November, 2:00",
			`${own}, Wednesday 11 November, 0:00`,
		]) {
			const href = hrefOf(shown.cells.get(cell));
			expect(href, cell).toMatch(/^\/app\/acme\/team\?week=2026-11-1[01]&person=/);
			const week = await open(href, who);
			expect(week.status, cell).toBe(200);
			expect(await pageBody(week), cell).not.toMatch(/name="intent"/);
		}
		expect(hrefOf(shown.cells.get("Grace Hopper, Tuesday 10 November, 2:00"))).toContain(
			`person=${grace.user.id}`,
		);

		// Nothing is changed from the page: it holds no form, and takes none.
		expect(shown.main).not.toMatch(/<form\b/);
		expect(shown.main).not.toMatch(/<button\b[^>]*type="submit"/);

		// Narrowing to a team: any team for an owner or admin, a team they manage for a manager.
		const narrowed = await show(`${WEEK}&team=${design}`, who);
		expect(narrowed.status).toBe(200);
		expect(narrowed.people).toEqual(
			sees === "team" ? ["Grace Hopper", "Vera Viewer"] : ["Grace Hopper"],
		);
		const other = await show(`${WEEK}&team=${sales}`, who);
		if (sees === "everyone") {
			expect(other.status).toBe(200);
			expect(other.people).toEqual(["Linus Torvalds"]);
		} else {
			expect(other.status).toBe(404);
			expect((await openData(`${WEEK}&team=${sales}`, who)).status).toBe(404);
			expect(other.html).not.toContain("Linus Torvalds");
		}
	});

	it("shows a manager of one team nobody of the other, with `team=` or without, and answers 404 for the other team's id", async () => {
		const mona = await memberOfAcme("member", "Mona Lisa");
		const grace = await memberOfAcme("member", "Grace Hopper");
		const linus = await memberOfAcme("member", "Linus Torvalds");
		const design = await seedTeam(acme.id, "Design", {
			members: [grace.user.id],
			managers: [mona.user.id],
		});
		const sales = await seedTeam(acme.id, "Sales", { members: [linus.user.id] });
		await seedHours(linus, "2026-11-10", 3);

		for (const path of [
			WEEK,
			`${WEEK}&team=${design}`,
			`${CALENDAR}?scale=month&date=2026-11-09`,
		]) {
			const shown = await show(path, mona);
			expect(shown.status, path).toBe(200);
			expect(shown.people, path).toEqual(["Grace Hopper", "Mona Lisa"]);
			expect(shown.html, path).not.toContain("Linus Torvalds");
			expect(shown.html, path).not.toContain("Ada Lovelace");
			expect(shown.html, path).not.toContain("3:00");
			expect(shown.html, path).not.toContain(linus.user.id);
		}
		expect((await open(`${WEEK}&team=${sales}`, mona)).status).toBe(404);
		expect((await openData(`${WEEK}&team=${sales}`, mona)).status).toBe(404);
	});

	it("lists a person once who is in two of the viewer's teams", async () => {
		const mona = await memberOfAcme("member", "Mona Lisa");
		const grace = await memberOfAcme("member", "Grace Hopper");
		await seedTeam(acme.id, "Design", { members: [grace.user.id], managers: [mona.user.id] });
		await seedTeam(acme.id, "Brand", { members: [grace.user.id], managers: [mona.user.id] });
		await seedHours(grace, "2026-11-10", 2);

		for (const who of [mona, ada]) {
			const shown = await show(WEEK, who);
			expect(shown.people.filter((each) => each === "Grace Hopper")).toHaveLength(1);
			expect(shown.totalOf("Grace Hopper")).toBe("2:00");
		}
	});

	it("a manager of one team gets 404 once it is taken from them; a manager of two loses that team's rows and its `team=`; a person taken out of a team is no longer in its rows", async () => {
		const mona = await memberOfAcme("member", "Mona Lisa");
		const maya = await memberOfAcme("member", "Maya Two");
		const grace = await memberOfAcme("member", "Grace Hopper");
		const linus = await memberOfAcme("member", "Linus Torvalds");
		const design = await seedTeam(acme.id, "Design", {
			members: [grace.user.id, linus.user.id],
			managers: [mona.user.id, maya.user.id],
		});
		const brand = await seedTeam(acme.id, "Brand", {
			members: [linus.user.id],
			managers: [maya.user.id],
		});
		const demote = (teamId: string, who: Person) =>
			env.DB.prepare("update team_members set is_manager = 0 where team_id = ? and user_id = ?")
				.bind(teamId, who.user.id)
				.run();

		expect((await show(WEEK, mona)).people).toContain("Grace Hopper");
		expect((await show(`${WEEK}&team=${brand}`, maya)).people).toEqual([
			"Linus Torvalds",
			"Maya Two",
		]);

		// A person taken out of a team is gone from its rows on the next request.
		await env.DB.prepare("delete from team_members where team_id = ? and user_id = ?")
			.bind(design, grace.user.id)
			.run();
		expect((await show(WEEK, mona)).people).toEqual(["Linus Torvalds", "Maya Two", "Mona Lisa"]);
		expect((await show(`${WEEK}&team=${design}`, ada)).people).not.toContain("Grace Hopper");

		// The manager of one team, once it is taken from them, is not shown Team at all.
		await demote(design, mona);
		expect((await open(WEEK, mona)).status).toBe(404);
		expect((await openData(WEEK, mona)).status).toBe(404);
		expect((await open(`${WEEK}&team=${design}`, mona)).status).toBe(404);

		// The manager of two keeps the one, and loses the other's rows and its `team=`.
		await env.DB.prepare("delete from team_members where team_id = ? and user_id = ?")
			.bind(design, linus.user.id)
			.run();
		expect((await show(WEEK, maya)).people).toEqual(["Linus Torvalds", "Maya Two", "Mona Lisa"]);
		await demote(brand, maya);
		const kept = await show(WEEK, maya);
		expect(kept.status).toBe(200);
		expect(kept.people).toEqual(["Maya Two", "Mona Lisa"]);
		expect(kept.html).not.toContain("Linus Torvalds");
		expect((await open(`${WEEK}&team=${brand}`, maya)).status).toBe(404);
		expect((await openData(`${WEEK}&team=${brand}`, maya)).status).toBe(404);
	});
});

describe("the team calendar's address", () => {
	it("answers an address it cannot read with 400, and a team it may not show with 404", async () => {
		for (const query of ["scale=year", "date=tomorrow", "date=2026-02-30", "team=", "colour=red"]) {
			expect((await open(`${CALENDAR}?${query}`, ada)).status, query).toBe(400);
			expect((await openData(`${CALENDAR}?${query}`, ada)).status, query).toBe(400);
		}

		// A move between pages asks for the data of this route alone, which is no field of the address.
		const moved = `${CALENDAR}.data?date=2026-11-16&_routes=routes%2Fapp%2Fteam.calendar`;
		expect((await open(moved, ada)).status).toBe(200);

		// Another organisation's team, and one that does not exist.
		const initech = await seedOrganisation("Initech", "initech");
		const theirs = await seedTeam(initech.id, "Design", {});
		for (const team of [theirs, "no-such-team"]) {
			expect((await open(`${CALENDAR}?team=${team}`, ada)).status, team).toBe(404);
			expect((await openData(`${CALENDAR}?team=${team}`, ada)).status, team).toBe(404);
		}

		// The layout's 404 comes before any 400.
		const bob = await memberOfAcme("member", "Bob Member");
		expect((await open(`${CALENDAR}?scale=year`, bob)).status).toBe(404);

		// A page that is no page is the first; one past the last, the last.
		await seedPeople(50);
		const first = await show(`${CALENDAR}?page=0`, ada);
		expect(first.status).toBe(200);
		expect(first.people).toHaveLength(50);
		expect(first.text).toContain("1–50 of 52");
		const last = await show(`${CALENDAR}?page=9`, ada);
		expect(last.status).toBe(200);
		expect(last.people).toHaveLength(2);
		expect(last.text).toContain("51–52 of 52");
	});

	it("lists 50 people a page, a page past the last the last", async () => {
		// With Ada, 51 people: two pages.
		await seedPeople(50);
		const first = await show(`${CALENDAR}?scale=month&date=2026-11-09`, ada);
		expect(first.people).toHaveLength(50);
		expect(first.people[0]).toBe("Ada Lovelace");
		expect(first.text).toContain("1–50 of 51");
		// The pager keeps the scale and the date, and is under the line about the marks.
		expect(first.main).toContain(`href="${CALENDAR}?scale=month&amp;date=2026-11-09&amp;page=2"`);
		expect(first.main).not.toMatch(/>Previous 50</);
		expect(first.text.indexOf("1–50 of 51")).toBeGreaterThan(first.text.indexOf(MARKS));

		for (const page of [2, 7]) {
			const last = await show(`${CALENDAR}?scale=month&date=2026-11-09&page=${page}`, ada);
			expect(last.people, `page ${page}`).toEqual(["Person 50"]);
			expect(last.text).toContain("51–51 of 51");
			expect(last.main).toContain(`href="${CALENDAR}?scale=month&amp;date=2026-11-09"`);
		}
		// Stepping to another range starts from the first page again.
		const second = await show(`${WEEK}&page=2`, ada);
		expect(second.main).toContain(`href="${CALENDAR}?date=2026-11-02"`);
		expect(second.main).toContain(`href="${CALENDAR}?date=2026-11-16"`);
	});

	it("offers a manager their teams and an owner every team", async () => {
		const mona = await memberOfAcme("member", "Mona Lisa");
		const maya = await memberOfAcme("member", "Maya Two");
		const grace = await memberOfAcme("member", "Grace Hopper");
		const design = await seedTeam(acme.id, "Design", {
			members: [grace.user.id],
			managers: [mona.user.id, maya.user.id],
		});

		// One team in all: nothing to choose between, for anyone.
		expect((await show(WEEK, ada)).teams).toEqual([]);
		expect((await show(WEEK, mona)).teams).toEqual([]);

		await seedTeam(acme.id, "Brand", { managers: [maya.user.id] });
		await seedTeam(acme.id, "Sales", {});
		// By name, "All teams" first: every team for an owner, theirs for a manager.
		expect((await show(WEEK, ada)).teams).toEqual(["All teams", "Brand", "Design", "Sales"]);
		expect((await show(WEEK, maya)).teams).toEqual(["All teams", "Brand", "Design"]);
		// A manager of one team has no field, though the organisation has three.
		expect((await show(WEEK, mona)).teams).toEqual([]);

		// The team chosen is the one the field shows, and each control keeps it.
		const narrowed = await show(`${WEEK}&team=${design}`, maya);
		expect(narrowed.main).toMatch(new RegExp(`<option[^>]*value="${design}"[^>]*selected`));
		expect(narrowed.main).toContain(`href="${CALENDAR}?date=2026-11-16&amp;team=${design}"`);
		expect(narrowed.main).toContain(
			`href="${CALENDAR}?scale=month&amp;date=2026-11-09&amp;team=${design}"`,
		);
		expect(narrowed.main).toContain(`href="${CALENDAR}?team=${design}"`);
	});

	it("says a team has nobody yet, with the way to Teams", async () => {
		const empty = await seedTeam(acme.id, "Sales", {});
		const shown = await show(`${WEEK}&team=${empty}`, ada);
		expect(shown.status).toBe(200);
		expect(shown.text).toMatch(/Nobody is in this team yet\. Add people on Teams ?\./);
		expect(shown.main).toMatch(/href="\/app\/acme\/team\?show=teams"[^>]*>Teams<\/a>/);
		expect(shown.people).toEqual([]);
		expect(shown.main).not.toMatch(/<table\b/);
		expect(shown.text).not.toContain(MARKS);
		// The header row stays.
		expect(shown.text).toContain("9–15 November 2026");
		expect(shown.main).toContain('aria-label="Previous week"');
		expect(shown.main).toMatch(/>Today<\/a>/);

		// A range in which nobody tracked time or is away still lists the people, with empty cells.
		const quiet = await show(`${CALENDAR}?date=2026-06-01`, ada);
		expect(quiet.people).toEqual(["Ada Lovelace"]);
		expect(quiet.totalOf("Ada Lovelace")).toBe("0:00");
		expect(quiet.cells.has("Ada Lovelace, Monday 1 June, 0:00")).toBe(true);
		expect(quiet.text).toContain(MARKS);
	});
});

describe("a day on the team calendar", () => {
	it("puts an Auckland colleague's Monday entry on Monday for a viewer in London, and marks the viewer's today either side of their midnight", async () => {
		const kiri = await memberOfAcme("admin", "Kiri Te", AUCKLAND);
		// 09:00 on Monday 9 November in Auckland, which is Sunday evening in London.
		await seedHours(kiri, "2026-11-09", 1, AUCKLAND);

		for (const who of [ada, kiri]) {
			const week = await show(WEEK, who);
			expect(week.cells.has("Kiri Te, Monday 9 November, 1:00")).toBe(true);
			expect(week.totalOf("Kiri Te")).toBe("1:00");
			const before = await show(`${CALENDAR}?date=2026-11-08`, who);
			expect(before.cells.has("Kiri Te, Sunday 8 November, 0:00, Not a working day")).toBe(true);
			expect(before.totalOf("Kiri Te")).toBe("0:00");
			const month = await show(`${CALENDAR}?scale=month&date=2026-11-20`, who);
			expect(month.cells.has("Kiri Te, Monday 9 November, 1:00")).toBe(true);
			expect(month.cells.has("Kiri Te, Sunday 8 November, 0:00, Not a working day")).toBe(true);
		}

		// Half an hour before midnight in London, and half an hour after.
		clockAt(Date.parse("2026-11-11T23:30:00Z"));
		expect((await show(CALENDAR, ada)).today).toBe("Wed 11");
		expect((await show(`${CALENDAR}?scale=month`, ada)).today).toContain("Wednesday 11 November");
		// The same instant is already Thursday for the viewer in Auckland.
		expect((await show(CALENDAR, kiri)).today).toBe("Thu 12");
		clockAt(Date.parse("2026-11-12T00:30:00Z"));
		expect((await show(CALENDAR, ada)).today).toBe("Thu 12");
		expect((await show(`${CALENDAR}?scale=month`, ada)).today).toContain("Thursday 12 November");

		// A range without today marks no column.
		expect((await show(`${CALENDAR}?date=2026-11-02`, ada)).today).toBeNull();
		expect((await show(`${CALENDAR}?scale=month&date=2026-10-01`, ada)).today).toBeNull();
	});

	it("marks approved leave, a half day, a public holiday and a day not worked, a holiday first, and nothing that is not approved", async () => {
		const grace = await memberOfAcme("member", "Grace Hopper");
		// Monday whole and Tuesday a half day, approved.
		await seedLeave(acme.id, grace.user.id, "annual", "2026-11-09", "2026-11-10", {
			endsHalf: true,
		});
		await seedHours(grace, "2026-11-10", 3.5);
		// Thursday: a public holiday, and approved leave over it.
		await seedHoliday(acme.id, "2026-11-12", "Founders Day");
		await seedLeave(acme.id, grace.user.id, "sick", "2026-11-12", "2026-11-12");
		// Nothing that is not approved, on the Wednesday and the Friday.
		await seedLeave(acme.id, grace.user.id, "annual", "2026-11-11", "2026-11-11", {
			status: "pending",
		});
		await seedLeave(acme.id, grace.user.id, "study", "2026-11-11", "2026-11-11", {
			status: "refused",
		});
		await seedLeave(acme.id, grace.user.id, "unpaid", "2026-11-13", "2026-11-13", {
			status: "withdrawn",
		});
		await seedLeave(acme.id, grace.user.id, "parental", "2026-11-13", "2026-11-13", {
			status: "cancelled",
		});

		for (const path of [WEEK, `${CALENDAR}?scale=month&date=2026-11-09`]) {
			const { cells, totalOf, text } = await show(path, ada);
			const marks = (cell: string) => {
				const attributes = cells.get(cell);
				expect(attributes, `${path}: ${cell}`).toBeDefined();
				return /data-mark="([^"]*)"/.exec(attributes ?? "")?.[1] ?? null;
			};
			expect(marks("Grace Hopper, Monday 9 November, 0:00, Annual leave")).toBe("leave");
			expect(marks("Grace Hopper, Tuesday 10 November, 3:30, Annual leave (half day)")).toBe(
				"half-leave",
			);
			expect(marks("Grace Hopper, Wednesday 11 November, 0:00")).toBeNull();
			// One thing a day: the holiday, and not the leave that falls on it.
			expect(marks("Grace Hopper, Thursday 12 November, 0:00, Founders Day")).toBe("quiet");
			expect(marks("Grace Hopper, Friday 13 November, 0:00")).toBeNull();
			expect(marks("Grace Hopper, Saturday 14 November, 0:00, Not a working day")).toBe("quiet");
			// The holiday is everyone's; nobody else is on leave.
			expect(marks("Ada Lovelace, Thursday 12 November, 0:00, Founders Day")).toBe("quiet");
			expect(marks("Ada Lovelace, Monday 9 November, 0:00")).toBeNull();
			for (const kind of ["Sick leave", "Study leave", "Unpaid leave", "Parental leave"]) {
				expect(text, kind).not.toContain(kind);
			}
			// Leave is never added to a total.
			expect(totalOf("Grace Hopper")).toBe("3:30");
			expect(text).toContain(MARKS);
		}
	});
});
