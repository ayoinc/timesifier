import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { uuidv7 } from "~/db";
import { addDays, dayOf, instantAt } from "~/time/calendar";
import { gridEntryStart } from "~/time/grid";
import { GETTING_STARTED_COOKIE } from "~/timesheet/getting-started.server";
import { captureEmail, type Mailbox } from "../auth/harness";
import { freshDatabase } from "../db/database";
import {
	createOrganisation,
	type Role,
	seedMember,
	seedMembership,
	seedTeam,
	value,
} from "../organisations/harness";
import { open, openData, type Person, pageBody, person, submit, textOf } from "./harness";
import { seedHoliday, seedLeave } from "./leave-seed";
import { entryDay } from "./periods-seed";
import { seedDefaultWeek } from "./schedule-seed";

// Timesheet, /app/<slug>: the timer (TS-012a), the Day and Week views
// (TS-013), entries by hand (TS-012b), the week's grid (TS-052), a week's
// submission and History (TS-046), the timer in the navigation (TS-051), and
// "Track time", the week's days above the day, the submission at the Day
// view's foot and getting started (TS-056).
// Every request goes through the Worker, as a browser makes it.

const PAGE = "/app/acme";
/** Where the page's forms post: the index route, not the organisation's layout at the same address. */
const ACTION = "/app/acme?index";
const LONDON = "Europe/London";
const HOUR = 3_600_000;
const MINUTE = 60_000;
/** A Wednesday, 10:00 in London. */
const T0 = Date.parse("2026-11-11T10:00:00Z");
/** Submit week, a button that can wait: its words in a span (docs/design-system.md, "While the page waits"). */
const SUBMIT_WEEK = /<button\b[^>]*>(?:<span[^>]*>){2}Submit week<\/span>/;

let mailbox: Mailbox;
let ada: Person;
let acme: { id: string };
let site: string;

beforeEach(async () => {
	await freshDatabase();
	mailbox = captureEmail();
	ada = await person(mailbox, "ada@example.com");
	acme = await createOrganisation(ada.cookie, "Acme");
	site = await seedProject(acme.id, "Site");
	await setZone(ada, LONDON);
}, 30_000);

afterEach(() => {
	vi.restoreAllMocks();
});

async function seedProject(organisationId: string, name: string, archived = false) {
	const id = uuidv7();
	await env.DB.prepare(
		"insert into projects (id, organisation_id, name, name_key, archived_at, created_at, updated_at) values (?, ?, ?, ?, ?, 0, 0)",
	)
		.bind(id, organisationId, name, name.toLowerCase(), archived ? 1 : null)
		.run();
	return id;
}

async function seedEntry(
	who: Person,
	startedAt: number,
	endedAt: number | null,
	{ project = site, description = null as string | null, organisationId = acme.id } = {},
) {
	const id = uuidv7();
	await env.DB.prepare(
		"insert into time_entries (id, organisation_id, user_id, project_id, description, started_at, spent_on, ended_at, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, 0, 0)",
	)
		.bind(
			id,
			organisationId,
			who.user.id,
			project,
			description,
			startedAt,
			await entryDay(organisationId, who.user.id, startedAt),
			endedAt,
		)
		.run();
	return id;
}

function setZone(who: Person, zone: string | null) {
	return env.DB.prepare("update users set time_zone = ? where id = ?")
		.bind(zone, who.user.id)
		.run();
}

/** A person who signs in and holds `role` in Acme. */
async function memberOfAcme(role: Role, email: string): Promise<Person> {
	const who = await person(mailbox, email);
	await seedMembership(acme.id, who.user.id, role);
	await setZone(who, LONDON);
	return who;
}

/** The server's clock, fixed at `at` for what follows. */
function clockAt(at: number) {
	vi.spyOn(Date, "now").mockReturnValue(at);
}

/** Posts one of the page's forms by script, and returns the status. */
async function post(fields: Record<string, string>, who: Person = ada) {
	return (await submit(ACTION, fields, who, { byScript: true })).status;
}

/** "Track time" on the day the server's clock is in, in London: with no hours, it starts the timer. */
function track(fields: Record<string, string> = {}) {
	return { intent: "track", day: dayOf(Date.now(), LONDON), ...fields };
}

const entries = () =>
	env.DB.prepare(
		"select id, user_id as userId, project_id as projectId, description, started_at as startedAt, ended_at as endedAt from time_entries order by started_at",
	).all<{
		id: string;
		userId: string;
		projectId: string;
		description: string | null;
		startedAt: number;
		endedAt: number | null;
	}>();

const countEntries = () => value("select count(*) from time_entries");

async function textAt(path: string, who: Person = ada) {
	const response = await open(path, who);
	expect(response.status, path).toBe(200);
	return textOf(await pageBody(response));
}

/** The main region of a page, as HTML. */
async function mainOf(path: string, who: Person = ada) {
	const html = await pageBody(await open(path, who));
	return /<main\b[\s\S]*<\/main>/.exec(html)?.[0] ?? "";
}

describe("the timer (TS-012a)", () => {
	it("starts one entry at the server's clock, whatever the request claims", async () => {
		clockAt(T0);
		expect(await post(track({ projectId: site, description: "Plans", startedAt: "0" }))).toBe(200);

		const { results } = await entries();
		expect(results).toHaveLength(1);
		expect(results[0]).toMatchObject({
			userId: ada.user.id,
			projectId: site,
			description: "Plans",
			startedAt: T0,
			endedAt: null,
		});
	});

	it("refuses no project, an archived one and another organisation's with 400, and stores nothing", async () => {
		const archived = await seedProject(acme.id, "Old", true);
		const grace = await person(mailbox, "grace@example.com");
		const initech = await createOrganisation(grace.cookie, "Initech");
		const theirs = await seedProject(initech.id, "Theirs");

		for (const projectId of ["", "no-such-project", archived, theirs]) {
			expect(await post(track({ projectId })), projectId).toBe(400);
		}
		expect(await post(track())).toBe(400);
		expect(await countEntries()).toBe(0);
	});

	it("stores a description of 500 characters and refuses one of 501 with 400", async () => {
		// A Wednesday: a new organisation's week has no weekend, which takes no time.
		clockAt(T0);
		expect(await post(track({ projectId: site, description: "x".repeat(501) }))).toBe(400);
		expect(await countEntries()).toBe(0);
		expect(await post(track({ projectId: site, description: "x".repeat(500) }))).toBe(200);
		expect((await entries()).results[0]?.description).toHaveLength(500);
	});

	it("stops the caller's running entry at the server's clock, and with nothing running changes nothing", async () => {
		clockAt(T0);
		expect(await post({ intent: "stop" })).toBe(200);
		expect(await countEntries()).toBe(0);

		await post(track({ projectId: site }));
		clockAt(T0 + 25 * MINUTE);
		expect(await post({ intent: "stop", entryId: "ignored" })).toBe(200);
		expect((await entries()).results[0]?.endedAt).toBe(T0 + 25 * MINUTE);
	});

	it("starting while one runs stops the first at the second's start", async () => {
		clockAt(T0);
		await post(track({ projectId: site }));
		clockAt(T0 + HOUR);
		await post(track({ projectId: site }));

		const { results } = await entries();
		expect(results.map((e) => [e.startedAt, e.endedAt])).toEqual([
			[T0, T0 + HOUR],
			[T0 + HOUR, null],
		]);
	});

	it("with no active project shows a heading and exactly one link, Create a project, to Projects", async () => {
		await env.DB.prepare("update projects set archived_at = 1").run();
		const main = await mainOf(PAGE);

		expect(textOf(main)).toContain("No project to track yet");
		expect(main).not.toContain(">Track time</button>");
		const timer =
			/<section aria-labelledby="timer-heading"[\s\S]*?<\/section>/.exec(main)?.[0] ?? "";
		const links = [...timer.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)];
		expect(links.map(([, href, label]) => [href, textOf(label ?? "")])).toEqual([
			["/app/acme/projects", "Create a project"],
		]);
	});

	it("with a project shows one button, Track time, and no form of its own", async () => {
		const main = await mainOf(PAGE);
		const timer =
			/<section aria-labelledby="timer-heading"[\s\S]*?<\/section>/.exec(main)?.[0] ?? "";

		expect(timer.match(/<button\b/g)).toHaveLength(1);
		expect(timer).toMatch(/>Track time<\/button>/);
		expect(timer).not.toContain("<form");
	});

	it("shows a start time in the person's zone, across the clock change", async () => {
		const first = await seedEntry(
			ada,
			Date.parse("2026-03-29T00:30:00Z"),
			Date.parse("2026-03-29T01:30:00Z"),
		);
		expect(first).toBeTruthy();
		const text = await textAt(`${PAGE}?day=2026-03-29`);

		// 00:30Z is 00:30 in London, and 01:30Z is 02:30 after the clocks go forward.
		expect(text).toContain("00:30–02:30");
		// It lasted an hour of real time, although the clock moved two.
		expect(text).toContain("1:00");
	});

	it("is started and stopped from another organisation's address by nobody: 404 for both intents", async () => {
		const grace = await person(mailbox, "grace@example.com");
		await createOrganisation(grace.cookie, "Initech");
		await seedEntry(ada, T0 - HOUR, null);

		expect(await post(track({ projectId: site }), grace)).toBe(404);
		expect(await post({ intent: "stop" }, grace)).toBe(404);
		expect((await entries()).results.map((e) => e.endedAt)).toEqual([null]);
	});

	it("lets a person run one timer in each of two organisations", async () => {
		const globex = await createOrganisation(ada.cookie, "Globex");
		const theirs = await seedProject(globex.id, "Theirs");
		clockAt(T0);
		await post(track({ projectId: site }));
		const response = await submit("/app/globex?index", track({ projectId: theirs }), ada, {
			byScript: true,
		});

		expect(response.status).toBe(200);
		expect(await value("select count(*) from time_entries where ended_at is null")).toBe(2);
	});
});

describe("the timer in the navigation (TS-051)", () => {
	it("shows the running project, the elapsed time and Stop on every page", async () => {
		clockAt(T0);
		await post(track({ projectId: site }));
		clockAt(T0 + 65 * MINUTE + 5_000);

		for (const path of [PAGE, "/app/acme/projects", "/app/acme/account", "/app/acme/reports"]) {
			const html = await pageBody(await open(path, ada));
			const nav = /<nav aria-label="Main"[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? "";
			const timer = textOf(nav.slice(0, nav.indexOf("<ul")));
			expect(timer, path).toContain("Site");
			expect(timer, path).toContain("1:05:05");
			expect(nav, path).toMatch(/<button[^>]*aria-label="Stop timer for Site"[^>]*>Stop<\/button>/);
			expect(nav, path).not.toContain("Track time");
		}
	});

	it("stops through the Timesheet's stop, from any page", async () => {
		clockAt(T0);
		await post(track({ projectId: site }));
		const html = await pageBody(await open("/app/acme/reports", ada));
		const form = /<form[^>]*action="([^"]*)"[^>]*>(?:(?!<\/form>)[\s\S])*Stop timer for Site/.exec(
			html,
		);
		expect(form?.[1]).toBe(ACTION);

		clockAt(T0 + MINUTE);
		expect(await post({ intent: "stop" })).toBe(200);
		expect(await value("select count(*) from time_entries where ended_at is null")).toBe(0);
	});
});

describe("the person's time zone (TS-012a)", () => {
	const ACCOUNT = "/app/acme/account";
	const zone = () => value<string>("select time_zone from users where id = ?", ada.user.id);
	const sendZone = async (intent: string, timeZone: string) =>
		(await submit(ACCOUNT, { intent, timeZone }, ada, { byScript: true })).status;

	it("is shown on My account and changed there; an unknown name answers 400 and stores nothing", async () => {
		expect(await textAt(ACCOUNT)).toContain(LONDON);
		expect(await sendZone("time-zone", "Pacific/Auckland")).toBe(200);
		expect(await zone()).toBe("Pacific/Auckland");
		expect(await sendZone("time-zone", "Mars/Olympus_Mons")).toBe(400);
		expect(await zone()).toBe("Pacific/Auckland");
	});

	it("is set from the browser's while the person has none, and never replaces one they chose", async () => {
		await setZone(ada, null);
		expect(await sendZone("time-zone-detected", "Mars/Olympus_Mons")).toBe(400);
		expect(await zone()).toBeNull();
		expect(await sendZone("time-zone-detected", "Asia/Tokyo")).toBe(200);
		expect(await zone()).toBe("Asia/Tokyo");
		expect(await sendZone("time-zone-detected", "UTC")).toBe(200);
		expect(await zone()).toBe("Asia/Tokyo");
	});

	it("is shown as the organisation's until the person has one, and the navigation asks the browser for it", async () => {
		await setZone(ada, null);
		expect(await textAt(ACCOUNT)).toContain("UTC, your organisation's, until you choose one");
		const data = await (await openData(PAGE, ada)).text();
		expect(data).toContain("hasTimeZone");
	});
});

describe("the Day view (TS-013)", () => {
	it("lists the caller's entries of the chosen day, earliest first, with project, description, times, duration and total", async () => {
		const ops = await seedProject(acme.id, "Ops", true);
		await seedEntry(
			ada,
			instantAt("2026-11-11", 13 * 60, LONDON),
			instantAt("2026-11-11", 14 * 60 + 30, LONDON),
			{
				description: "Review",
			},
		);
		await seedEntry(
			ada,
			instantAt("2026-11-11", 9 * 60, LONDON),
			instantAt("2026-11-11", 10 * 60, LONDON),
			{
				project: ops,
				description: "Standup",
			},
		);
		const text = textOf(await mainOf(`${PAGE}?day=2026-11-11`));

		expect(text.indexOf("Standup")).toBeLessThan(text.indexOf("Review"));
		expect(text).toContain("09:00–10:00");
		expect(text).toContain("Ops");
		expect(text).toContain("13:00–14:30");
		expect(text).toContain("1:30");
		expect(text).toMatch(/Day total 2:30/);
	});

	it("lists a running entry as Running, counted to the time of the request", async () => {
		clockAt(T0);
		await seedEntry(ada, T0 - 45 * MINUTE, null);
		const text = await textAt(`${PAGE}?day=2026-11-11`);

		expect(text).toContain("09:15–Running");
		expect(text).toMatch(/Day total 0:45/);
	});

	it("puts an entry from 23:30 to 00:30 under the first day only", async () => {
		const start = instantAt("2026-11-10", 23 * 60 + 30, LONDON);
		await seedEntry(ada, start, start + HOUR);

		expect(await textAt(`${PAGE}?day=2026-11-10`)).toMatch(/Day total 1:00/);
		expect(await textAt(`${PAGE}?day=2026-11-11`)).toContain(
			"Nothing yet on Wednesday 11 November.",
		);
	});

	it("with nothing tracked says so, with its one action, Track time, as a text button (taste HT-F)", async () => {
		// A working day: a day not worked takes no time where overtime is not allowed (TS-095).
		const main = await mainOf(`${PAGE}?day=2026-11-02`);
		expect(textOf(main)).toContain("Nothing yet on Monday 2 November. Track time.");
		// The page's filled Track time, and the empty day's own, a text button.
		expect(main.match(/>Track time<\/button>/g)).toHaveLength(2);
		expect(
			main.match(
				/class="[^"]*\btext-primary\b[^"]*"[^>]*>(<svg[\s\S]*?<\/svg>)?Track time<\/button>/g,
			),
		).toHaveLength(1);
		// Nothing to copy: the copy is there, disabled, saying why (sweep S2-13).
		expect(main).toMatch(
			/aria-disabled="true"[^>]*>Copy last working day&#x27;s entries<\/button>/,
		);
		expect(textOf(main)).toContain("No working day in the last three weeks has time to copy.");
	});

	it("answers a day that is not a date with 400", async () => {
		for (const query of [
			"day=2026-02-30",
			"day=today",
			"view=week&start=2026-11-11",
			"view=week&start=x",
		]) {
			expect((await open(`${PAGE}?${query}`, ada)).status, query).toBe(400);
		}
	});

	it("shows neither member the other's entries, nor counts them", async () => {
		const linus = await memberOfAcme("member", "linus@example.com");
		await seedEntry(
			ada,
			instantAt("2026-11-11", 9 * 60, LONDON),
			instantAt("2026-11-11", 10 * 60, LONDON),
			{
				description: "Ada's work",
			},
		);
		await seedEntry(
			linus,
			instantAt("2026-11-11", 9 * 60, LONDON),
			instantAt("2026-11-11", 12 * 60, LONDON),
			{
				description: "Linus's work",
			},
		);

		const forAda = await textAt(`${PAGE}?day=2026-11-11`);
		const forLinus = await textAt(`${PAGE}?day=2026-11-11`, linus);
		expect(forAda).not.toContain("Linus's work");
		expect(forAda).toMatch(/Day total 1:00/);
		expect(forLinus).not.toContain("Ada's work");
		expect(forLinus).toMatch(/Day total 3:00/);
		const week = await textAt(`${PAGE}?view=week&start=2026-11-09`);
		expect(week).toMatch(/Week total 1:00/);
	});
});

describe("the Week view (TS-013, TS-052)", () => {
	const WEEK = `${PAGE}?view=week&start=2026-11-09`;

	it("shows seven days from the week's start, a total per day, per project, an archived project by name, and the week's", async () => {
		const ops = await seedProject(acme.id, "Ops", true);
		await seedEntry(
			ada,
			instantAt("2026-11-09", 9 * 60, LONDON),
			instantAt("2026-11-09", 11 * 60, LONDON),
		);
		await seedEntry(
			ada,
			instantAt("2026-11-15", 9 * 60, LONDON),
			instantAt("2026-11-15", 10 * 60, LONDON),
			{
				project: ops,
			},
		);
		const main = await mainOf(WEEK);
		const text = textOf(main);

		expect(main.match(/<th scope="col"/g)).toHaveLength(9);
		expect(text).toContain("Mon 9");
		expect(text).toContain("Sun 15");
		expect(text).toContain("Ops (archived)");
		// Sunday is not a working day: its hour is over what it takes (TS-095).
		expect(text).toMatch(
			/Day total 2:00 0:00 0:00 0:00 0:00 0:00 1:00 , Over by 1:00 Week total 3:00/,
		);
	});

	it("follows the organisation's week start", async () => {
		await env.DB.prepare("update organisations set week_starts_on = 7").run();
		expect((await open(WEEK, ada)).status).toBe(400);
		expect(await textAt(`${PAGE}?view=week&start=2026-11-08`)).toContain("Sun 8");
	});

	it("a typed hour makes one entry from 09:00 local on an empty day, and the next from the day's last end", async () => {
		clockAt(T0);
		expect(await post({ intent: "cell", projectId: site, day: "2026-11-09", hours: "1.5" })).toBe(
			200,
		);
		const other = await seedProject(acme.id, "Other");
		expect(await post({ intent: "cell", projectId: other, day: "2026-11-09", hours: "1:00" })).toBe(
			200,
		);

		const nine = instantAt("2026-11-09", 9 * 60, LONDON);
		expect((await entries()).results.map((e) => [e.projectId, e.startedAt, e.endedAt])).toEqual([
			[site, nine, nine + 90 * MINUTE],
			[other, nine + 90 * MINUTE, nine + 150 * MINUTE],
		]);
		expect(await textAt(WEEK)).toMatch(/Week total 2:30/);
	});

	it("changes the one entry of a cell, and an emptied cell removes the project's time that day", async () => {
		await post({ intent: "cell", projectId: site, day: "2026-11-10", hours: "2" });
		await post({ intent: "cell", projectId: site, day: "2026-11-10", hours: "3" });
		const { results } = await entries();
		expect(results).toHaveLength(1);
		expect((results[0]?.endedAt ?? 0) - (results[0]?.startedAt ?? 0)).toBe(3 * HOUR);

		expect(await post({ intent: "cell", projectId: site, day: "2026-11-10", hours: "" })).toBe(200);
		expect(await countEntries()).toBe(0);
	});

	it("refuses hours that are not hours, without storing anything", async () => {
		expect(await post({ intent: "cell", projectId: site, day: "2026-11-10", hours: "lots" })).toBe(
			400,
		);
		expect(await post({ intent: "cell", projectId: site, day: "2026-11-10", hours: "25" })).toBe(
			400,
		);
		expect(await countEntries()).toBe(0);
	});

	it("leaves a cell of more than one entry, or of a running one, to the Day view", async () => {
		clockAt(T0);
		await seedEntry(
			ada,
			instantAt("2026-11-09", 9 * 60, LONDON),
			instantAt("2026-11-09", 10 * 60, LONDON),
		);
		await seedEntry(
			ada,
			instantAt("2026-11-09", 11 * 60, LONDON),
			instantAt("2026-11-09", 12 * 60, LONDON),
		);
		await seedEntry(ada, T0 - HOUR, null);

		expect(await post({ intent: "cell", projectId: site, day: "2026-11-09", hours: "1" })).toBe(
			409,
		);
		expect(await post({ intent: "cell", projectId: site, day: "2026-11-11", hours: "1" })).toBe(
			409,
		);
		expect(await countEntries()).toBe(3);
		const main = await mainOf(WEEK);
		expect(main).toMatch(/aria-label="Site, Monday 9 November: 2:00. Change it in the Day view"/);
		expect(main).toMatch(
			/aria-label="Site, Wednesday 11 November: 1:00, running. Change it in the Day view"/,
		);
		expect(main).toContain('href="/app/acme?day=2026-11-09"');
	});

	it("offers Copy last week's rows when the week before has time, and copies no hours", async () => {
		await seedEntry(
			ada,
			instantAt("2026-11-03", 9 * 60, LONDON),
			instantAt("2026-11-03", 12 * 60, LONDON),
		);
		const main = await mainOf(WEEK);

		expect(main).toContain("Copy last week&#x27;s rows");
		expect(await textAt(WEEK)).toMatch(/Week total 0:00/);
		// The rows it adds are the browser's until hours are typed; the grid sheet
		// gives them empty cells (test/timesheet/sheets.test.ts).
	});

	it("shows Not submitted and Submit week in its header", async () => {
		clockAt(T0);
		const text = await textAt(WEEK);
		expect(text).toContain("Status: Not submitted");
		expect(text).toContain("Submit week");
	});
});

describe("entries by hand (TS-012b)", () => {
	const fields = (entryId: string, more: Record<string, string> = {}) => ({
		intent: "edit",
		entryId,
		projectId: site,
		date: "2026-11-10",
		start: "09:00",
		end: "10:30",
		description: "Survey",
		...more,
	});
	const anEntry = () =>
		seedEntry(
			ada,
			instantAt("2026-11-10", 13 * 60, LONDON),
			instantAt("2026-11-10", 14 * 60, LONDON),
		);

	it("are changed and deleted by their person, read in their zone", async () => {
		const id = await anEntry();
		expect(await post(fields(id))).toBe(200);
		expect((await entries()).results[0]).toMatchObject({
			startedAt: Date.parse("2026-11-10T09:00:00Z"),
			endedAt: Date.parse("2026-11-10T10:30:00Z"),
			description: "Survey",
		});

		await setZone(ada, "Pacific/Auckland");
		expect(await post(fields(id, { start: "08:00", end: "09:00" }))).toBe(200);
		expect((await entries()).results[0]?.startedAt).toBe(Date.parse("2026-11-09T19:00:00Z"));

		expect(await post({ intent: "delete", entryId: id })).toBe(200);
		expect(await countEntries()).toBe(0);
	});

	it("are no longer added with a start and an end: the intent is refused with 400", async () => {
		expect(await post({ ...fields("x"), intent: "add" })).toBe(400);
		expect(await countEntries()).toBe(0);
	});

	it("reads an end at or before its start as the next day's (TR-14), and refuses a time the clocks skip", async () => {
		const id = await anEntry();
		// 23:00 and 24:00 of Tuesday's time: past its 7:30.
		expect(await post(fields(id, { start: "10:00", end: "09:00" }))).toBe(409);
		expect(await post(fields(id, { start: "10:00", end: "10:00" }))).toBe(409);
		expect(await post(fields(id, { date: "2026-03-29", start: "01:30", end: "03:00" }))).toBe(400);
		expect((await entries()).results[0]?.startedAt).toBe(instantAt("2026-11-10", 13 * 60, LONDON));
	});

	it.each(["owner", "admin", "member"] as const)(
		"cannot be changed or deleted by an %s whose they are not",
		async (role) => {
			const linus = await memberOfAcme("member", "linus@example.com");
			const id = await seedEntry(linus, T0 - 2 * HOUR, T0 - HOUR, { description: "Mine" });
			const who = role === "owner" ? ada : await memberOfAcme(role, `${role}@example.com`);

			expect(await post(fields(id), who)).toBe(404);
			expect(await post({ intent: "delete", entryId: id }, who)).toBe(404);
			expect((await entries()).results).toEqual([
				expect.objectContaining({ id, description: "Mine", startedAt: T0 - 2 * HOUR }),
			]);
		},
	);

	it("are refused on an archived project, and a running entry is left to the timer", async () => {
		const old = await seedProject(acme.id, "Old", true);
		const id = await anEntry();
		expect(await post(fields(id, { projectId: old }))).toBe(400);
		const running = await seedEntry(ada, T0, null);
		expect(await post({ intent: "delete", entryId: running })).toBe(409);
		expect(await countEntries()).toBe(2);
	});
});

describe("submitting a week (TS-046)", () => {
	const WEEK = `${PAGE}?view=week&start=2026-11-09`;
	const status = () => value<string>("select status from periods where user_id = ?", ada.user.id);
	const events = async () =>
		(
			await env.DB.prepare(
				"select action, actor_id as actor from period_events order by rowid",
			).all<{
				action: string;
				actor: string;
			}>()
		).results;

	beforeEach(async () => {
		clockAt(T0);
		// Someone else approves Ada's week, so it waits for them (D5).
		await seedMember(acme.id, "admin", "hedy@example.com");
	});

	it("locks its entries once submitted, until it is withdrawn; both steps are recorded", async () => {
		const id = await seedEntry(
			ada,
			instantAt("2026-11-10", 9 * 60, LONDON),
			instantAt("2026-11-10", 10 * 60, LONDON),
		);
		expect(await post({ intent: "submit", startsOn: "2026-11-09" })).toBe(200);
		expect(await status()).toBe("submitted");
		expect(await textAt(WEEK)).toContain("Status: Submitted");

		expect(await post({ intent: "delete", entryId: id })).toBe(409);
		expect(await post({ intent: "cell", projectId: site, day: "2026-11-10", hours: "3" })).toBe(
			409,
		);
		expect(await post(track({ projectId: site, day: "2026-11-12", hours: "1" }))).toBe(409);
		expect(await post(track({ projectId: site }))).toBe(409);
		expect(await post({ intent: "submit", startsOn: "2026-11-09" })).toBe(409);
		expect(await countEntries()).toBe(1);

		expect(await post({ intent: "withdraw", startsOn: "2026-11-09" })).toBe(200);
		expect(await status()).toBe("withdrawn");
		expect(await post({ intent: "delete", entryId: id })).toBe(200);
		expect(await events()).toEqual([
			{ action: "submitted", actor: ada.user.id },
			{ action: "withdrawn", actor: ada.user.id },
		]);
	});

	it("cannot be withdrawn once decided", async () => {
		await post({ intent: "submit", startsOn: "2026-11-09" });
		await env.DB.prepare("update periods set status = 'approved'").run();

		expect(await post({ intent: "withdraw", startsOn: "2026-11-09" })).toBe(409);
		expect(await textAt(WEEK)).toContain("Status: Approved");
		expect(await post({ intent: "cell", projectId: site, day: "2026-11-10", hours: "3" })).toBe(
			409,
		);
	});

	it("a returned week shows the reason, can be corrected and submitted again", async () => {
		await post({ intent: "submit", startsOn: "2026-11-09" });
		await env.DB.prepare("update periods set status = 'returned', comment = 'Add Friday'").run();

		const text = await textAt(WEEK);
		expect(text).toContain("Status: Returned");
		expect(text).toContain("Returned: Add Friday");
		expect(await post({ intent: "cell", projectId: site, day: "2026-11-10", hours: "4" })).toBe(
			200,
		);
		expect(await post({ intent: "submit", startsOn: "2026-11-09" })).toBe(200);
		expect(await status()).toBe("submitted");
	});

	it("refuses a week that has not begun, and one with a timer running in it", async () => {
		expect(await post({ intent: "submit", startsOn: "2026-11-16" })).toBe(409);
		await post(track({ projectId: site }));
		expect(await post({ intent: "submit", startsOn: "2026-11-09" })).toBe(409);
		expect(await value("select count(*) from periods")).toBe(0);
	});
});

describe("History (TS-046)", () => {
	it("lists each period with its status and total, newest first, each opening its week", async () => {
		clockAt(T0);
		await seedEntry(
			ada,
			instantAt("2026-10-27", 9 * 60, LONDON),
			instantAt("2026-10-27", 11 * 60, LONDON),
		);
		await env.DB.prepare(
			"insert into periods (id, organisation_id, user_id, starts_on, ends_on, status, submitted_at, comment, created_at, updated_at) values (?, ?, ?, '2026-10-26', '2026-11-01', 'approved', 0, null, 0, 0), (?, ?, ?, '2026-11-02', '2026-11-08', 'returned', 0, 'Add Friday', 0, 0)",
		)
			.bind(uuidv7(), acme.id, ada.user.id, uuidv7(), acme.id, ada.user.id)
			.run();
		const main = await mainOf(`${PAGE}?view=history`);
		const text = textOf(main);

		expect(text).toMatch(/9–15 November 2026 Not submitted 0:00/);
		expect(text).toMatch(/2–8 November 2026 Returned Reason: Add Friday 0:00/);
		expect(text).toMatch(/26 October – 1 November 2026 Approved 2:00/);
		expect(main).toContain('href="/app/acme?view=week&amp;start=2026-10-26"');
	});

	it("shows nobody else's periods", async () => {
		const linus = await memberOfAcme("member", "linus@example.com");
		await env.DB.prepare(
			"insert into periods (id, organisation_id, user_id, starts_on, ends_on, status, submitted_at, created_at, updated_at) values (?, ?, ?, '2026-11-02', '2026-11-08', 'approved', 0, 0, 0)",
		)
			.bind(uuidv7(), acme.id, linus.user.id)
			.run();
		clockAt(T0);
		expect(await textAt(`${PAGE}?view=history`)).not.toContain("Approved");
	});
});

describe("Track time (TS-056)", () => {
	it("is the Day view's one primary action: its one filled button, and no Add entry", async () => {
		clockAt(T0);
		await seedEntry(
			ada,
			instantAt("2026-11-10", 9 * 60, LONDON),
			instantAt("2026-11-10", 10 * 60, LONDON),
		);
		const main = await mainOf(`${PAGE}?day=2026-11-11`);
		const filled = [
			...main.matchAll(
				/<button\b[^>]*class="[^"]*\bover-primary\b[^"]*"[^>]*>([\s\S]*?)<\/button>/g,
			),
		].map(([, label]) => textOf(label ?? ""));

		expect(filled).toEqual(["Track time"]);
		expect(main).toMatch(SUBMIT_WEEK);
		expect(main).not.toContain("Add entry");
		expect(main).not.toContain(">Start timer</button>");
	});

	it("is in the navigation as a button that opens the sheet over the page (taste HT-C, W01)", async () => {
		clockAt(T0);
		const html = await pageBody(await open("/app/acme/projects", ada));
		const nav = /<nav aria-label="Main"[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? "";
		expect(nav).toMatch(/<button[^>]*>[\s\S]*?Track time/);
		expect(nav).not.toContain("#timer");
		expect(await mainOf(PAGE)).toMatch(
			/<section aria-labelledby="timer-heading"[\s\S]*?>Track time<\/button>/,
		);
	});

	it("with no hours starts the timer at the server's clock", async () => {
		clockAt(T0);
		expect(await post(track({ projectId: site, description: "Plans", hours: " " }))).toBe(200);
		expect((await entries()).results).toEqual([
			expect.objectContaining({
				projectId: site,
				description: "Plans",
				startedAt: T0,
				endedAt: null,
			}),
		]);
	});

	it.each(["1.5", "1,5", "1:30"])(
		"with hours %s saves one entry of 90 minutes on the day shown, where gridEntryStart places it",
		async (hours) => {
			clockAt(T0);
			const day = "2026-11-09";
			expect(await post(track({ projectId: site, day, hours, description: "Survey" }))).toBe(200);
			const first = gridEntryStart(day, LONDON, [], T0);
			expect((await entries()).results).toEqual([
				expect.objectContaining({
					userId: ada.user.id,
					projectId: site,
					description: "Survey",
					startedAt: first,
					endedAt: first + 90 * MINUTE,
				}),
			]);

			expect(await post(track({ projectId: site, day, hours: "1" }))).toBe(200);
			const second = gridEntryStart(
				day,
				LONDON,
				[{ startedAt: first, endedAt: first + 90 * MINUTE, spentOn: day }],
				T0,
			);
			expect(second).toBe(first + 90 * MINUTE);
			expect((await entries()).results.map((e) => [e.startedAt, e.endedAt])).toEqual([
				[first, first + 90 * MINUTE],
				[second, second + HOUR],
			]);
		},
	);

	it("asks for hours on a day other than today, and refuses hours that are not hours or none", async () => {
		clockAt(T0);
		for (const hours of ["", "0", "0:00", "lots", "25", "1.5.5"]) {
			expect(await post(track({ projectId: site, day: "2026-11-09", hours })), hours).toBe(400);
		}
		expect(await post(track({ projectId: site, hours: "0" }))).toBe(400);
		expect(await post(track({ projectId: site, day: "11 November", hours: "1" }))).toBe(400);
		expect(await countEntries()).toBe(0);
	});

	it("refuses an archived project and another organisation's, with hours and without", async () => {
		const archived = await seedProject(acme.id, "Old", true);
		const grace = await person(mailbox, "grace@example.com");
		const theirs = await seedProject(
			(await createOrganisation(grace.cookie, "Initech")).id,
			"Theirs",
		);
		clockAt(T0);

		for (const projectId of [archived, theirs]) {
			expect(await post(track({ projectId })), projectId).toBe(400);
			expect(await post(track({ projectId, day: "2026-11-09", hours: "1" })), projectId).toBe(400);
		}
		expect(await countEntries()).toBe(0);
	});

	it("is refused on a locked day, with hours and without, and a locked day does not offer it", async () => {
		clockAt(T0);
		await seedEntry(
			ada,
			instantAt("2026-11-09", 9 * 60, LONDON),
			instantAt("2026-11-09", 10 * 60, LONDON),
		);
		expect(await post({ intent: "submit", startsOn: "2026-11-09" })).toBe(200);

		expect(await post(track({ projectId: site, day: "2026-11-10", hours: "1" }))).toBe(409);
		expect(await post(track({ projectId: site }))).toBe(409);
		expect(await countEntries()).toBe(1);
		const main = await mainOf(`${PAGE}?day=2026-11-10`);
		expect(main).not.toContain(">Track time</button>");
		expect(textOf(main)).toContain("so nothing can be tracked or changed on it");

		// The week after is not locked. Hours are tracked on a day that has begun
		// (TS-091, W08), so the clock moves into it.
		clockAt(instantAt("2026-11-16", 18 * 60, LONDON));
		expect(await post(track({ projectId: site, day: "2026-11-16", hours: "1" }))).toBe(200);
	});
});

describe("the week's days above the day (TS-056)", () => {
	/** The links of the period's days on the Day view of `day`: each day, its total, and whether it is marked. */
	async function weekDays(day: string) {
		const main = await mainOf(`${PAGE}?day=${day}`);
		const group =
			/<legend[^>]*>Days of the week<\/legend>([\s\S]*?)<\/fieldset>/.exec(main)?.[1] ?? "";
		return {
			main,
			days: [...group.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map(
				([, attributes = "", inner = ""]) => ({
					day: /href="\/app\/acme\?day=([\d-]+)"/.exec(attributes)?.[1],
					// The day's total is its last duration: a day off, a holiday or leave is named after it (TS-061).
					total: textOf(inner)
						.match(/\d+:\d\d/g)
						?.at(-1),
					away:
						/<span class="sr-only">, <\/span><span aria-hidden="true">[^<]*<\/span><span class="sr-only">([^<]+)<\/span>/.exec(
							inner,
						)?.[1] ?? null,
					shown: /aria-current="date"/.test(attributes),
				}),
			),
		};
	}

	it("links each of the period's seven days with its total, marks the day shown, and adds them up as the Week view does", async () => {
		const linus = await memberOfAcme("member", "linus@example.com");
		clockAt(T0);
		const ops = await seedProject(acme.id, "Ops", true);
		await seedEntry(
			ada,
			instantAt("2026-11-09", 9 * 60, LONDON),
			instantAt("2026-11-09", 11 * 60, LONDON),
		);
		await seedEntry(
			ada,
			instantAt("2026-11-10", 23 * 60 + 30, LONDON),
			instantAt("2026-11-11", 30, LONDON),
		);
		await seedEntry(ada, T0 - 45 * MINUTE, null);
		await seedEntry(
			ada,
			instantAt("2026-11-15", 9 * 60, LONDON),
			instantAt("2026-11-15", 10 * 60, LONDON),
			{ project: ops },
		);
		// The day before the period, and another person's time, count for nothing here.
		await seedEntry(
			ada,
			instantAt("2026-11-08", 9 * 60, LONDON),
			instantAt("2026-11-08", 10 * 60, LONDON),
		);
		await seedEntry(linus, T0 - 3 * HOUR, T0 - HOUR);

		const { main, days } = await weekDays("2026-11-11");
		expect(days).toEqual(
			[0, 1, 2, 3, 4, 5, 6].map((step) => ({
				day: addDays("2026-11-09", step),
				total: ["2:00", "1:00", "0:45", "0:00", "0:00", "0:00", "1:00"][step],
				away: step < 5 ? null : "Not a working day",
				shown: step === 2,
			})),
		);
		expect(textOf(main)).toContain("Week total 4:45");

		// The Week view's totals, without what it says of a day over (TS-095).
		const week = (await textAt(`${PAGE}?view=week&start=2026-11-09`)).replaceAll(
			/ , Over by \d+:\d\d/g,
			"",
		);
		const [, dayTotals = "", weekTotal] =
			/Day total ((?:\d+:\d\d ){7})Week total (\d+:\d\d)/.exec(week) ?? [];
		expect(days.map((each) => each.total)).toEqual(dayTotals.trim().split(" "));
		expect(weekTotal).toBe("4:45");

		const sunday = await weekDays("2026-11-15");
		expect(sunday.days.filter((each) => each.shown).map((each) => each.day)).toEqual([
			"2026-11-15",
		]);
		expect(sunday.days.map((each) => each.total)).toEqual(days.map((each) => each.total));
	});

	it("follows the organisation's week start", async () => {
		await env.DB.prepare("update organisations set week_starts_on = 7").run();
		const { days } = await weekDays("2026-11-11");
		expect(days.map((each) => each.day)).toEqual(
			[0, 1, 2, 3, 4, 5, 6].map((step) => addDays("2026-11-08", step)),
		);
	});
});

describe("the Day view's foot (TS-056)", () => {
	const DAY = `${PAGE}?day=2026-11-10`;

	beforeEach(async () => {
		clockAt(T0);
		// Someone else approves Ada's week, so it waits for them (D5).
		await seedMember(acme.id, "admin", "hedy@example.com");
	});

	it("shows the period and its status, and Submit week, whose submission both views then show", async () => {
		await seedEntry(
			ada,
			instantAt("2026-11-10", 9 * 60, LONDON),
			instantAt("2026-11-10", 10 * 60, LONDON),
		);
		const before = await mainOf(DAY);
		expect(textOf(before)).toMatch(/9–15 November 2026 Status: Not submitted/);
		expect(before.match(new RegExp(SUBMIT_WEEK, "g"))).toHaveLength(1);

		// The Week view's own action, for the period the day is in.
		expect(await post({ intent: "submit", startsOn: "2026-11-09" })).toBe(200);
		const after = await mainOf(DAY);
		expect(textOf(after)).toMatch(/9–15 November 2026 Status: Submitted/);
		expect(after).toMatch(/<button\b[^>]*>(?:<span[^>]*>){2}Withdraw submission<\/span>/);
		expect(after).not.toMatch(SUBMIT_WEEK);
		expect(await textAt(`${PAGE}?view=week&start=2026-11-09`)).toContain("Status: Submitted");
	});

	it("says why a week was returned, and why a week cannot be submitted yet", async () => {
		await env.DB.prepare(
			"insert into periods (id, organisation_id, user_id, starts_on, ends_on, status, submitted_at, comment, created_at, updated_at) values (?, ?, ?, '2026-11-09', '2026-11-15', 'returned', 0, 'Add Friday', 0, 0)",
		)
			.bind(uuidv7(), acme.id, ada.user.id)
			.run();
		const returned = textOf(await mainOf(DAY));
		expect(returned).toContain("Status: Returned");
		expect(returned).toContain("Returned: Add Friday");
		expect(returned).toContain("Submit week");

		const toCome = await mainOf(`${PAGE}?day=2026-11-17`);
		expect(textOf(toCome)).toContain("This week can be submitted once it has begun.");
		expect(toCome).not.toMatch(SUBMIT_WEEK);

		await seedEntry(ada, T0 - HOUR, null);
		const running = await mainOf(DAY);
		expect(textOf(running)).toContain("Stop the timer before you submit the week.");
		expect(running).not.toMatch(SUBMIT_WEEK);
	});
});

describe("getting started (TS-056)", () => {
	const WEEK = `${PAGE}?view=week&start=2026-11-09`;

	/** The list as a person reads it on the Day view, or null when it is not there. */
	async function gettingStarted(who: Person = ada) {
		const main = await mainOf(PAGE, who);
		const section =
			/<section[^>]*aria-labelledby="getting-started-heading"[\s\S]*?<\/section>/.exec(main)?.[0];
		return section === undefined ? null : section;
	}

	/** The getting-started cookie a response sets, as `name=value`, or null. */
	function cookieSet(response: Response) {
		const set = response.headers
			.getSetCookie()
			.find((cookie) => cookie.startsWith(`${GETTING_STARTED_COOKIE}=`));
		return set ?? null;
	}

	const pairOf = (set: string | null) => set?.split(";")[0] ?? "";

	/** `who` in a browser that also holds the cookie `pair`. */
	const withCookie = (who: Person, pair: string): Person => ({
		...who,
		cookie: `${who.cookie}; ${pair}`,
	});

	it("counts its three steps, each a link until the database shows it done", async () => {
		await env.DB.prepare("update projects set archived_at = 1").run();
		const none = (await gettingStarted()) ?? "";
		expect(textOf(none)).toBe(
			"Getting started 0 of 3 Add a project Track an entry Open the week Put away",
		);
		const links = [...none.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)];
		expect(links.map(([, href, label]) => [href, textOf(label ?? "")])).toEqual([
			["/app/acme/projects", "Add a project"],
			["/app/acme?view=week", "Open the week"],
		]);
		// Tracking an entry is done here: its step opens the Track time sheet.
		expect(none).toMatch(/<button[^>]*>Track an entry<\/button>/);

		// Any active project ticks the first.
		await env.DB.prepare("update projects set archived_at = null").run();
		expect(textOf((await gettingStarted()) ?? "")).toContain("1 of 3 Add a project (done)");

		// Another person's entry ticks nothing of Ada's; her own ticks the second.
		const linus = await memberOfAcme("member", "linus@example.com");
		await seedEntry(linus, T0 - HOUR, T0);
		expect(textOf((await gettingStarted()) ?? "")).toContain("1 of 3");
		expect(textOf((await gettingStarted(linus)) ?? "")).toContain("2 of 3");
		await seedEntry(ada, T0 - HOUR, null);
		expect(textOf((await gettingStarted()) ?? "")).toContain(
			"2 of 3 Add a project (done) Track an entry (done) Open the week Put away",
		);
	});

	it("ticks Open the week once the person has opened the Week view, in their own name", async () => {
		const opened = await open(WEEK, ada);
		const set = cookieSet(opened);
		expect(set).toBe(
			`${GETTING_STARTED_COOKIE}=w:${ada.user.id}; Max-Age=31536000; Path=/; Secure; HttpOnly; SameSite=Lax`,
		);
		// A move to the Week view by script sets it too.
		expect(cookieSet(await openData(WEEK, ada))).toBe(set);

		const browser = withCookie(ada, pairOf(set));
		expect(textOf((await gettingStarted(browser)) ?? "")).toContain("Open the week (done)");
		// Opened again, the mark is already there.
		expect(cookieSet(await open(WEEK, browser))).toBeNull();
		// The Day view sets nothing.
		expect(cookieSet(await open(PAGE, ada))).toBeNull();

		// Linus, signed in on the same browser, has not opened the week.
		const linus = await memberOfAcme("member", "linus@example.com");
		expect(textOf((await gettingStarted(withCookie(linus, pairOf(set)))) ?? "")).not.toContain(
			"(done) Put away",
		);
		// A value that is not a mark ticks nothing.
		for (const value of [`w:${ada.user.id}x"`, `x:${ada.user.id}`, `w:${ada.user.id}<`, "w:"]) {
			const forged = withCookie(ada, `${GETTING_STARTED_COOKIE}=${value}`);
			expect(textOf((await gettingStarted(forged)) ?? ""), value).toContain(
				"Open the week Put away",
			);
		}
	});

	it("Put away hides it for that person alone, and keeps their other marks", async () => {
		const week = pairOf(cookieSet(await open(WEEK, ada)));
		const response = await submit(ACTION, { intent: "put-away" }, withCookie(ada, week), {
			byScript: true,
		});
		expect(response.status).toBe(200);
		const both = pairOf(cookieSet(response));
		expect(both).toBe(`${GETTING_STARTED_COOKIE}=a:${ada.user.id}.w:${ada.user.id}`);

		expect(await gettingStarted(withCookie(ada, both))).toBeNull();
		const linus = await memberOfAcme("member", "linus@example.com");
		expect(await gettingStarted(withCookie(linus, both))).not.toBeNull();
		// Ada's marks stay beside Linus's when he puts it away too.
		const his = await submit(ACTION, { intent: "put-away" }, withCookie(linus, both), {
			byScript: true,
		});
		expect(pairOf(cookieSet(his))).toBe(
			`${GETTING_STARTED_COOKIE}=a:${linus.user.id}.a:${ada.user.id}.w:${ada.user.id}`,
		);
	});

	it("is gone once all three steps are done", async () => {
		const week = pairOf(cookieSet(await open(WEEK, ada)));
		expect(await gettingStarted(withCookie(ada, week))).not.toBeNull();
		await seedEntry(ada, T0 - HOUR, T0);
		expect(await gettingStarted(withCookie(ada, week))).toBeNull();
	});
});

describe("the Calendar view (TS-062)", () => {
	const WEEK = `${PAGE}?view=calendar&date=2026-11-11`;
	const MONTH = `${PAGE}?view=calendar&scale=month&date=2026-11-11`;

	beforeEach(async () => {
		clockAt(T0);
		await seedEntry(
			ada,
			instantAt("2026-11-09", 9 * 60, LONDON),
			instantAt("2026-11-09", 11 * 60, LONDON),
			{ description: "Plans" },
		);
		// From 23:30 on the Tuesday to 00:30 on the Wednesday: an hour of the Tuesday's.
		await seedEntry(
			ada,
			instantAt("2026-11-10", 23 * 60 + 30, LONDON),
			instantAt("2026-11-11", 30, LONDON),
		);
	});

	it("shows the week's days with the Week view's totals, and each entry as a block", async () => {
		const text = await textAt(WEEK);
		expect(text).toMatch(/Week total 3:00/);
		expect(text).toMatch(/Mon 9 Monday 9 November, 2:00 tracked/);
		expect(text).toMatch(/Tue 10 Tuesday 10 November, 1:00 tracked/);
		expect(text).toMatch(/Today, Wednesday 11 November, 0:00 tracked/);
		expect(text).toContain("Plans, Site, 09:00–11:00, 2:00, edit");
		expect(text).toContain("continued from the day before");
		expect(await textAt(`${PAGE}?view=week&start=2026-11-09`)).toMatch(/Week total 3:00/);
	});

	it("shows the month's days, the weeks' totals and the month's", async () => {
		const text = await textAt(MONTH);
		expect(text).toContain("November 2026");
		expect(text).toMatch(/Month total 3:00/);
		expect(text).toContain("Monday 9 November, 2:00");
		expect(text).toContain("Week of 9 November, 3:00");
		expect(text).toContain("Week of 26 October, 0:00");
		// The day as leave sees it (TS-061), in the place each day keeps for it.
		expect(text).toContain("Saturday 14 November, 0:00, Not a working day");
	});

	it("offers a free slot as a new entry, and marks the days of a submitted week, which offer none", async () => {
		expect(await mainOf(WEEK)).toContain("New entry, Monday 9 November, from 12:00");
		expect(await post({ intent: "submit", startsOn: "2026-11-09" })).toBe(200);
		const main = await mainOf(WEEK);
		expect(textOf(main)).toContain("Submitted");
		expect(main).not.toContain("New entry, Monday 9 November");
		expect(await textAt(MONTH)).toContain("Monday 9 November, 2:00, submitted");
	});

	it("answers an address it cannot read with 400", async () => {
		for (const query of [
			"scale=year&zoom=compact",
			"zoom=year",
			"scale=decade",
			"scale=year&date=2026-02-30",
			"scale=year&person=x",
			"zoom=huge",
			"scale=month&zoom=compact",
		]) {
			expect((await open(`${PAGE}?view=calendar&${query}`, ada)).status, query).toBe(400);
		}
		// The year is read, with a day and without one (TS-039).
		for (const query of ["scale=year", "scale=year&date=2026-11-11"]) {
			expect((await open(`${PAGE}?view=calendar&${query}`, ada)).status, query).toBe(200);
		}
	});

	it("tracks time from a slot: the entry starts at the time chosen, in the person's zone", async () => {
		// A day that has passed: hours never run past now (TS-091, W08).
		expect(
			await post(track({ projectId: site, day: "2026-11-10", start: "14:30", hours: "1.5" })),
		).toBe(200);
		const start = instantAt("2026-11-10", 14 * 60 + 30, LONDON);
		const added = (await entries()).results.find((entry) => entry.startedAt === start);
		expect(added?.endedAt).toBe(instantAt("2026-11-10", 16 * 60, LONDON));
	});

	it("keeps the slot's start, and refuses hours that would cross midnight or end after now (TS-091, W08)", async () => {
		const before = await countEntries();
		expect(
			await post(track({ projectId: site, day: "2026-11-10", start: "23:00", hours: "2" })),
		).toBe(400);
		expect(
			await post(track({ projectId: site, day: "2026-11-12", start: "14:30", hours: "1" })),
		).toBe(400);
		expect(await countEntries()).toBe(before);
	});

	it("asks for the hours from a slot, and refuses a time the clocks skip, storing nothing", async () => {
		const before = await countEntries();
		expect(await post(track({ projectId: site, start: "14:30" }))).toBe(400);
		expect(
			await post(track({ projectId: site, day: "2026-03-29", start: "01:30", hours: "1" })),
		).toBe(400);
		expect(await post(track({ projectId: site, start: "25:00", hours: "1" }))).toBe(400);
		expect(await countEntries()).toBe(before);
	});
});

describe("the month by project and the year (TS-039)", () => {
	const MONTH = `${PAGE}?view=calendar&scale=month&date=2026-11-11`;
	const YEAR = `${PAGE}?view=calendar&scale=year&date=2026-11-11`;
	const AUCKLAND = "Pacific/Auckland";
	const MONTHS = [
		"January",
		"February",
		"March",
		"April",
		"May",
		"June",
		"July",
		"August",
		"September",
		"October",
		"November",
		"December",
	];

	// Each test signs its people in first and fixes the clock after: a sign-in
	// code is asked for and used on the clock as it runs.

	/** An entry of `who` on `day` from `from` for `minutes`, on London's clock. */
	const on = (who: Person, day: string, from: number, minutes: number, project = site) =>
		seedEntry(who, instantAt(day, from, LONDON), instantAt(day, from, LONDON) + minutes * MINUTE, {
			project,
		});

	/**
	 * Ada's 2026: Build 5:00, Site 2:00 and an archived project with a code
	 * 1:30 in November; Site 5:00 in October, an hour of it across midnight
	 * into November and four on a day the November calendar shows; Site 1:00
	 * in January.
	 */
	async function adasYear() {
		const build = await seedProject(acme.id, "Build");
		const old = await seedProject(acme.id, "Old", true);
		await env.DB.prepare("update projects set code = 'OLD-1' where id = ?").bind(old).run();
		await on(ada, "2026-11-09", 9 * 60, 120);
		await on(ada, "2026-11-10", 9 * 60, 300, build);
		await on(ada, "2026-11-03", 9 * 60, 90, old);
		await on(ada, "2026-10-31", 23 * 60 + 30, 60);
		await on(ada, "2026-10-30", 9 * 60, 240);
		await on(ada, "2026-01-05", 9 * 60, 60);
	}

	/** The months of the year view as it writes them, each with its total: `January 2026, 1:00`. */
	const monthsOf = (text: string, year: string) =>
		[...text.matchAll(new RegExp(`(\\w+) ${year}, (\\d+:\\d\\d)`, "g"))].map(
			([, month, total]) => `${month} ${total}`,
		);

	it("shows the month's totals by project under the month, most time first, an archived project named, and their total the month's", async () => {
		const kiri = await memberOfAcme("member", "kiri@example.com");
		await setZone(kiri, AUCKLAND);
		await adasYear();
		clockAt(T0);
		const text = await textAt(MONTH);
		expect(text).toMatch(/Month total 8:30/);
		expect(text).toContain(
			"By project 3 projects Build 5:00 Site 2:00 OLD-1 · Old 1:30 Month total 8:30",
		);
		// October's own: the hour across midnight is October's, and the days of November's first week are not.
		expect(await textAt(`${PAGE}?view=calendar&scale=month&date=2026-10-01`)).toContain(
			"By project 1 project Site 5:00 Month total 5:00",
		);

		// 22:00 on 30 November in London is 11:00 on 1 December in Auckland, where Kiri is.
		const late = Date.parse("2026-11-30T22:00:00Z");
		await seedEntry(kiri, late, late + HOUR);
		const november = await textAt(MONTH, kiri);
		expect(november).toContain("By project No projects");
		expect(november).toContain("Month total 0:00");
		expect(await textAt(`${PAGE}?view=calendar&scale=month&date=2026-12-01`, kiri)).toContain(
			"By project 1 project Site 1:00 Month total 1:00",
		);
	});

	it("shows a calendar year: twelve months each with its total, each project's total, and the year's", async () => {
		await adasYear();
		clockAt(T0);
		const main = await mainOf(YEAR);
		const text = textOf(main);
		expect(main).toMatch(/<h2[^>]*>2026<\/h2>/);
		expect(text).toMatch(/Year total 14:30/);
		expect(monthsOf(text, "2026")).toEqual(
			MONTHS.map(
				(month) =>
					`${month} ${{ January: "1:00", October: "5:00", November: "8:30" }[month] ?? "0:00"}`,
			),
		);
		expect(text).toContain("Months 2026 January 2026, 1:00 1:00 February 2026, 0:00 0:00");
		expect(text).toContain("December 2026, 0:00 0:00 Year total 14:30");
		expect(text).toContain(
			"By project 3 projects Site 8:00 Build 5:00 OLD-1 · Old 1:30 Year total 14:30",
		);
		// Each month's row leads to that month's calendar, on its first day.
		for (const [at] of MONTHS.entries()) {
			const month = `2026-${String(at + 1).padStart(2, "0")}-01`;
			expect(main).toContain(`href="/app/acme?view=calendar&amp;scale=month&amp;date=${month}"`);
		}
		// The year's November is the month view's.
		expect(await textAt(MONTH)).toMatch(/Month total 8:30/);
	});

	it("neither the month by project nor the year shows or counts another member's entries", async () => {
		await adasYear();
		const grace = await memberOfAcme("member", "grace@example.com");
		const hers = await seedProject(acme.id, "Lighthouse");
		await on(grace, "2026-11-09", 9 * 60, 420, hers);
		await on(grace, "2026-03-02", 9 * 60, 60);
		clockAt(T0);

		for (const path of [MONTH, YEAR]) {
			const adas = await textAt(path);
			expect(adas, path).not.toContain("Lighthouse");
			expect(adas, path).toContain("3 projects");
		}
		expect(await textAt(MONTH)).toMatch(/Month total 8:30/);
		const year = await textAt(YEAR);
		expect(year).toMatch(/Year total 14:30/);
		expect(year).toContain("March 2026, 0:00");

		expect(await textAt(MONTH, grace)).toContain(
			"By project 1 project Lighthouse 7:00 Month total 7:00",
		);
		const graces = await textAt(YEAR, grace);
		expect(graces).toContain("By project 2 projects Lighthouse 7:00 Site 1:00 Year total 8:00");
		expect(graces).not.toContain("Build");
	});

	it.each(["owner", "admin", "Finance", "a manager", "a member"] as const)(
		"the month by project and the year are %s's own",
		async (kind) => {
			const who =
				kind === "owner"
					? ada
					: await memberOfAcme(
							kind === "admin" ? "admin" : kind === "Finance" ? "finance" : "member",
							"who@example.com",
						);
			if (kind === "a manager") await seedTeam(acme.id, "Design", { managers: [who.user.id] });
			const colleague = await memberOfAcme("member", "colleague@example.com");
			const theirs = await seedProject(acme.id, "Lighthouse");
			await on(colleague, "2026-11-09", 9 * 60, 420, theirs);
			await on(who, "2026-11-10", 9 * 60, 120);
			clockAt(T0);

			for (const [path, total] of [
				[MONTH, "Month total 2:00"],
				[YEAR, "Year total 2:00"],
			] as const) {
				const response = await open(path, who);
				expect(response.status, path).toBe(200);
				const text = textOf(await pageBody(response));
				expect(text, path).toContain(`By project 1 project Site 2:00 ${total}`);
				expect(text, path).not.toContain("Lighthouse");
				expect(text, path).not.toContain("7:00");
				// Nobody is shown another person's month or year here, whatever their role.
				expect((await open(`${path}&person=${colleague.user.id}`, who)).status, path).toBe(400);
			}
			// Nothing in the year's own content changes anything.
			const main = await mainOf(YEAR, who);
			expect(main).toContain("Year total");
			expect(main).not.toContain("<form");
		},
	);

	it("opens on the year of the person's today, and marks this month in that year alone", async () => {
		const kiri = await memberOfAcme("member", "kiri@example.com");
		await setZone(kiri, AUCKLAND);
		// 11:30 UTC on 31 December: half past midnight on 1 January in Auckland.
		clockAt(Date.parse("2026-12-31T11:30:00Z"));
		const marked = (main: string) => main.match(/aria-current="date"/g)?.length ?? 0;

		const kiris = await mainOf(`${PAGE}?view=calendar&scale=year`, kiri);
		expect(kiris).toMatch(/<h2[^>]*>2027<\/h2>/);
		expect(textOf(kiris)).toContain("January 2027, 0:00 This month");
		expect(textOf(kiris).match(/This month/g)).toHaveLength(1);
		expect(marked(kiris)).toBe(1);

		const adas = await mainOf(`${PAGE}?view=calendar&scale=year`, ada);
		expect(adas).toMatch(/<h2[^>]*>2026<\/h2>/);
		expect(textOf(adas)).toContain("December 2026, 0:00 This month");
		expect(textOf(adas).match(/This month/g)).toHaveLength(1);
		expect(marked(adas)).toBe(1);

		// A year that does not hold today marks no month: 2027 for Ada, 2026 for Kiri.
		for (const [who, date] of [
			[ada, "2027-01-01"],
			[kiri, "2026-12-31"],
			[ada, "2025-06-01"],
		] as const) {
			const other = await mainOf(`${PAGE}?view=calendar&scale=year&date=${date}`, who);
			expect(monthsOf(textOf(other), date.slice(0, 4)), date).toHaveLength(12);
			expect(textOf(other), date).not.toContain("This month");
			expect(marked(other), date).toBe(0);
		}
	});

	it("says what a month and a year with no time will list", async () => {
		clockAt(T0);
		// The same sentence for a month past, present and to come.
		for (const [date, name] of [
			["2026-11-11", "November 2026"],
			["2026-03-01", "March 2026"],
			["2030-03-01", "March 2030"],
		] as const) {
			expect(await textAt(`${PAGE}?view=calendar&scale=month&date=${date}`), date).toContain(
				`By project No projects The projects you track time to in ${name} are listed here, each with its total. Month total 0:00`,
			);
		}
		for (const year of ["2026", "2030"]) {
			const text = await textAt(`${PAGE}?view=calendar&scale=year&date=${year}-06-01`);
			expect(text, year).toContain(
				`By project No projects The projects you track time to in ${year} are listed here, each with its total. Year total 0:00`,
			);
			expect(monthsOf(text, year), year).toEqual(MONTHS.map((month) => `${month} 0:00`));
			expect(text, year).toMatch(/Year total 0:00/);
		}

		// A month with a running entry is not empty: it is counted up to the time of the request.
		await seedEntry(ada, T0 - 30 * MINUTE, null);
		expect(await textAt(MONTH)).toContain("By project 1 project Site 0:30 Month total 0:30");
		expect(await textAt(YEAR)).toContain("By project 1 project Site 0:30 Year total 0:30");
	});

	it("answers a year of 5,000 entries with totals alone", async () => {
		// One entry of half an hour every 105 minutes from 1 January, in UTC, each with a description.
		const first = Date.parse("2026-01-01T00:00:00Z");
		const step = 105 * MINUTE;
		await setZone(ada, "UTC");
		clockAt(T0);
		await env.DB.prepare(
			`with recursive n(i) as (select 0 union all select i + 1 from n where i < 4999)
			insert into time_entries (id, organisation_id, user_id, project_id, description, started_at, spent_on, ended_at, created_at, updated_at)
			select printf('bulk-%05d', i), ?1, ?2, ?3, 'Secret ' || i, ?4 + i * ?5,
				strftime('%Y-%m-%d', (?4 + i * ?5) / 1000, 'unixepoch'), ?4 + i * ?5 + ?6, 0, 0 from n`,
		)
			.bind(acme.id, ada.user.id, site, first, step, 30 * MINUTE)
			.run();
		expect(await countEntries()).toBe(5000);
		const byMonth = Array.from({ length: 12 }, () => 0);
		for (let i = 0; i < 5000; i++) {
			const month = new Date(first + i * step).getUTCMonth();
			byMonth[month] = (byMonth[month] ?? 0) + 30;
		}
		const written = (minutes: number) =>
			`${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;

		const page = await open(YEAR, ada);
		expect(page.status).toBe(200);
		const html = await pageBody(page);
		const text = textOf(html);
		expect(text).toMatch(/Year total 2500:00/);
		expect(monthsOf(text, "2026")).toEqual(
			MONTHS.map((month, at) => `${month} ${written(byMonth[at] ?? 0)}`),
		);
		expect(text).toContain("By project 1 project Site 2500:00 Year total 2500:00");

		const answer = await openData(YEAR, ada);
		expect(answer.status).toBe(200);
		for (const sent of [html, await answer.text()]) {
			expect(sent).not.toContain("Secret");
			expect(sent).not.toContain("bulk-");
		}
	}, 60_000);
});

describe("an error while starting", () => {
	it("logs the error's name, the path and where it was thrown, never the description", async () => {
		const lines: string[] = [];
		for (const level of ["debug", "log", "info", "warn", "error"] as const) {
			vi.spyOn(console, level).mockImplementation((...parts: unknown[]) => {
				lines.push(parts.map(String).join(" "));
			});
		}
		await env.DB.exec("drop table period_events");
		await env.DB.exec("drop table periods");

		const status = await post(track({ projectId: site, description: "Secret plans" }));

		expect(status).toBe(500);
		expect(lines.join("\n")).not.toContain("Secret plans");
		// One entry: its first line, then frames of the stack and nothing else (TS-164).
		const errors = lines.filter((line) => line.startsWith("error: "));
		expect(errors).toHaveLength(1);
		const [first, ...stack] = (errors[0] ?? "").split("\n");
		expect(first).toBe("error: Error at /app/:organisation.data (request none)");
		for (const frame of stack) expect(frame).toMatch(/^\s+at \S/);
		expect(lines.join("\n")).not.toContain("Failed query");
	});
});

describe("days not worked (TS-061)", () => {
	it("names a public holiday and a day the week does not work, with the time expected on each", async () => {
		clockAt(T0);
		await seedHoliday(acme.id, "2026-12-25", "Christmas Day");

		// Track time's warning on such a day is drawn only once its sheet opens, which no page test does.
		expect(await textAt(`${PAGE}?day=2026-12-25`)).toContain("Christmas Day. 0:00 expected.");
		expect(await textAt(`${PAGE}?day=2026-12-26`)).toContain("Not a working day. 0:00 expected.");
		const eve = await textAt(`${PAGE}?day=2026-12-24`);
		expect(eve).toContain("7:30 expected.");
		// The days above name Christmas Day; the line of Christmas Eve itself names nothing.
		expect(eve).not.toContain("Christmas Day. ");
	});

	it("names approved leave on its days, half a day expecting half the time, and leave not approved nowhere", async () => {
		clockAt(T0);
		await seedLeave(acme.id, ada.user.id, "annual", "2026-11-12", "2026-11-12");
		await seedLeave(acme.id, ada.user.id, "annual", "2026-11-13", "2026-11-13", {
			startsHalf: true,
		});
		await seedLeave(acme.id, ada.user.id, "study", "2026-11-10", "2026-11-10", {
			status: "pending",
		});

		expect(await textAt(`${PAGE}?day=2026-11-12`)).toContain("Annual leave. 0:00 expected.");
		expect(await textAt(`${PAGE}?day=2026-11-13`)).toContain(
			"Annual leave (half day). 09:00–17:30, 3:45 expected.",
		);
		const pending = await textAt(`${PAGE}?day=2026-11-10`);
		expect(pending).toContain("7:30 expected.");
		expect(pending).not.toContain("Study leave");
		// The week's total says what the week expects.
		expect(pending).toContain("Week total 0:00 of 26:15 expected");

		// The days above the day mark them, by name to a screen reader.
		const strip = await mainOf(`${PAGE}?day=2026-11-11`);
		expect(strip).toContain('<span class="sr-only">Annual leave</span>');
		expect(strip).toContain('<span class="sr-only">Annual leave (half day)</span>');
		expect(strip).toContain('<span class="sr-only">Not a working day</span>');
		expect(strip).not.toContain('<span class="sr-only">Study leave</span>');

		// The Week view marks each day and adds a row of the time expected.
		const week = await textAt(`${PAGE}?view=week&start=2026-11-09`);
		expect(week).toMatch(
			/Annual leave .*Annual leave \(half day\) .*Not a working day .*Not a working day/,
		);
		expect(week).toContain("Expected 7:30 7:30 7:30 0:00 3:45 0:00 0:00 Week expected 26:15");
	});

	it("a schedule that works Sundays expects 7:30 on the day the clocks go back", async () => {
		clockAt(Date.parse("2026-10-25T12:00:00Z"));
		await seedDefaultWeek(acme.id, [450, 450, 450, 450, 450, 450, 450]);
		expect(await textAt(`${PAGE}?day=2026-10-25`)).toContain("7:30 expected.");
		expect(await textAt(`${PAGE}?view=week&start=2026-10-19`)).toContain(
			"Expected 7:30 7:30 7:30 7:30 7:30 7:30 7:30 Week expected 52:30",
		);
	});
});
