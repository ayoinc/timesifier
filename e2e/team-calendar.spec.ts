import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { teamCalendarPath } from "../app/shell/destinations";
import { newPerson, ownAddress, signIn, TIME_WITH_TURNS } from "./auth";
import { SIGNED_OUT } from "./auth-state";
import { EMPTY_INPUT, problems } from "./axe";
import { expect, openShell, test } from "./fixtures";
import { createOrganisation } from "./organisation";

// Team › Calendar (TS-041): people by day over a week or a month, with their
// time and their leave. Each test signs in a new owner who makes an
// organisation of their own and gives it people, teams, time and leave
// straight in the database, in a week long past, so nothing read depends on
// the day the test runs; what is asked of today's column is asked of whichever
// column is marked. Every step is done with the keyboard.
//
// With TS041_SHOTS set to a folder, each scanned view is also photographed there.

test.use({ storageState: SIGNED_OUT });
test.describe.configure({ timeout: TIME_WITH_TURNS * 2 });

test.beforeEach(async ({ context, baseURL }) => {
	await ownAddress(context, baseURL);
});

/** A Monday long past, the same in every zone, and its week and month. */
const DATE = "2026-01-05";
const WEEK_RANGE = "5–11 January 2026";
const SHOTS = process.env.TS041_SHOTS;
const COMPACT = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 800 };

/**
 * Runs SQL against the database the test server uses. Two workers writing at
 * once find it locked, so a refused write is tried again.
 */
function sql(command: string): string {
	for (let attempt = 1; ; attempt++) {
		try {
			return execFileSync(
				"pnpm",
				["exec", "wrangler", "d1", "execute", "DB", "--local", "--json", "--command", command],
				{ encoding: "utf8", stdio: "pipe" },
			);
		} catch (error) {
			if (attempt === 5) throw error;
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500 * attempt);
		}
	}
}

/**
 * Gives the organisation `slug` three members and two teams, and the week of
 * `DATE`: Grace Hopper logs 7:30 on the Monday, the afternoon of which is
 * annual leave, and 7:30 on the Tuesday; Mona Lisa is on sick leave on the
 * Wednesday and logs 6:00 on the Thursday; Linus Torvalds logs 5:00 on the
 * Monday. Friday 9 January is a public holiday. Design holds Grace and Mona,
 * Brand holds Linus. Returns the teams' ids.
 */
function seedCalendar(slug: string) {
	const now = Date.now();
	const since = Date.UTC(2025, 0, 1);
	const organisation = `(select id from organisations where slug = '${slug}')`;
	const project = randomUUID();
	const entry = (user: string, day: string, hours: number) => {
		const start = Date.parse(`${day}T09:00:00Z`);
		return `insert into time_entries (id, organisation_id, user_id, project_id, started_at, spent_on, ended_at, created_at, updated_at) values ('${randomUUID()}', ${organisation}, '${user}', '${project}', ${start}, '${day}', ${start + hours * 3_600_000}, ${now}, ${now})`;
	};
	const member = (id: string, name: string) => [
		`insert into users (id, name, email, email_verified, created_at, updated_at) values ('${id}', '${name}', '${id}@example.com', 1, ${since}, ${since})`,
		`insert into memberships (id, organisation_id, user_id, role, created_at, updated_at) values ('${randomUUID()}', ${organisation}, '${id}', 'member', ${since}, ${since})`,
	];
	const leave = (user: string, kind: string, day: string, half: 0 | 1) =>
		`insert into leave_requests (id, organisation_id, user_id, kind_id, starts_on, ends_on, starts_half, ends_half, status, created_at, updated_at) values ('${randomUUID()}', ${organisation}, '${user}', (select id from leave_kinds where organisation_id = ${organisation} and key = '${kind}'), '${day}', '${day}', ${half}, 0, 'approved', ${now}, ${now})`;
	const team = (id: string, name: string, people: string[]) => [
		`insert into teams (id, organisation_id, name, name_key, created_at, updated_at) values ('${id}', ${organisation}, '${name}', '${name.toLowerCase()}', ${now}, ${now})`,
		...people.map(
			(user) =>
				`insert into team_members (id, organisation_id, team_id, user_id, is_manager, created_at, updated_at) values ('${randomUUID()}', ${organisation}, '${id}', '${user}', 0, ${now}, ${now})`,
		),
	];
	const [grace, mona, linus] = [randomUUID(), randomUUID(), randomUUID()];
	const [design, brand] = [randomUUID(), randomUUID()];
	sql(
		[
			`insert into projects (id, organisation_id, name, name_key, created_at, updated_at) values ('${project}', ${organisation}, 'Website', 'website', ${now}, ${now})`,
			...member(grace, "Grace Hopper"),
			...member(mona, "Mona Lisa"),
			...member(linus, "Linus Torvalds"),
			entry(grace, "2026-01-05", 7.5),
			entry(grace, "2026-01-06", 7.5),
			entry(mona, "2026-01-08", 6),
			entry(linus, "2026-01-05", 5),
			leave(grace, "annual", "2026-01-05", 1),
			leave(mona, "sick", "2026-01-07", 0),
			`insert into public_holidays (id, organisation_id, day, name, created_at, updated_at) values ('${randomUUID()}', ${organisation}, '2026-01-09', 'Founders Day', ${now}, ${now})`,
			...team(design, "Design", [grace, mona]),
			...team(brand, "Brand", [linus]),
		].join("; "),
	);
	return { design, brand };
}

/** A new owner with an organisation seeded as `seedCalendar` leaves it. */
async function arrange(page: Page) {
	const { email } = newPerson();
	await signIn(page, email);
	const { slug } = await createOrganisation(page);
	return { slug, ...seedCalendar(slug) };
}

/** Scans the page, and photographs it first when shots are asked for. */
async function check(page: Page, shot: string) {
	const found = await problems(page, [EMPTY_INPUT]);
	if (SHOTS) {
		mkdirSync(SHOTS, { recursive: true });
		await page.screenshot({ path: join(SHOTS, `${shot}.png`), fullPage: true });
	}
	expect(found, `problems in ${shot}`).toEqual([]);
}

/** The calendar's table, and what the tests ask of it. */
function calendarOf(page: Page) {
	const main = page.getByRole("main");
	const table = main.getByRole("table", { name: /^Team calendar/ });
	return {
		main,
		table,
		names: table.getByRole("columnheader", { name: "Person" }),
		cell: (name: string | RegExp) => table.getByRole("link", { name }),
		/** The row and the column of the cell that has the focus, or null where the focus is not on a cell. */
		focused: () =>
			page.evaluate(() => {
				const { row, col } = (document.activeElement as HTMLElement | null)?.dataset ?? {};
				return row === undefined || col === undefined ? null : [Number(row), Number(col)];
			}),
	};
}

/** How far the start of `cell` is past the end of the fixed names, in pixels: never negative when it is clear of them. */
async function clearance(names: Locator, cell: Locator): Promise<number> {
	const [fixed, box] = await Promise.all([names.boundingBox(), cell.boundingBox()]);
	if (!fixed || !box) throw new Error("the names or the cell is not drawn");
	return Math.round(box.x - (fixed.x + fixed.width));
}

/**
 * Opens the Select `button` from the keyboard and chooses `option` with the
 * arrows: `key` is the way to it from the choice the list opens on.
 */
async function choose(
	page: Page,
	button: Locator,
	option: string,
	key: "ArrowDown" | "ArrowUp" = "ArrowDown",
) {
	await button.focus();
	await page.keyboard.press("Enter");
	const listbox = page.getByRole("listbox");
	await expect(listbox).toBeVisible();
	const choice = listbox.getByRole("option", { name: option, exact: true });
	for (let presses = 0; presses < 5; presses++) {
		if (await choice.evaluate((element) => element === document.activeElement)) break;
		await page.keyboard.press(key);
	}
	await expect(choice).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(listbox).toBeHidden();
}

for (const viewport of [COMPACT, WIDE]) {
	for (const colorScheme of ["light", "dark"] as const) {
		test.describe(`in a window ${viewport.width}px wide, in the ${colorScheme} scheme`, () => {
			test.use({ viewport, chosenScheme: colorScheme });
			const at = `${viewport.width}-${colorScheme}`;

			test("axe finds nothing on the week and on the month; nothing overflows the window", async ({
				page,
			}) => {
				const { slug } = await arrange(page);
				const { main, table, cell } = calendarOf(page);
				const fits = () =>
					page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

				await openShell(page, teamCalendarPath(slug, { date: DATE }));
				await expect(main.getByRole("heading", { name: WEEK_RANGE })).toBeVisible();
				await expect(
					cell("Grace Hopper, Monday 5 January, 7:30, Annual leave (half day)"),
				).toBeVisible();
				await expect(table.getByRole("row").filter({ hasText: "Grace Hopper" })).toContainText(
					"15:00",
				);
				expect(await fits()).toBe(true);
				await check(page, `team-calendar-week-${at}`);

				await openShell(page, teamCalendarPath(slug, { scale: "month", date: DATE }));
				await expect(main.getByRole("heading", { name: "January 2026" })).toBeVisible();
				await expect(table.getByRole("columnheader", { name: "Monday 5 January" })).toBeVisible();
				await expect(cell("Mona Lisa, Wednesday 7 January, 0:00, Sick leave")).toBeAttached();
				expect(await fits()).toBe(true);
				await check(page, `team-calendar-month-${at}`);
			});
		});
	}
}

for (const viewport of [COMPACT, WIDE]) {
	test.describe(`in a window ${viewport.width}px wide`, () => {
		test.use({ viewport });

		test("with the keyboard alone: into the table, along a person's days to the last, to another person, and into their week, the focused cell always clear of the names", async ({
			page,
		}) => {
			const { slug } = await arrange(page);
			const { main, table, names, cell, focused } = calendarOf(page);
			const focusedCell = table.locator("a:focus");

			// A range without today: the table's one stop is the first person's first day.
			await openShell(page, teamCalendarPath(slug, { date: DATE }));
			await main.getByRole("link", { name: "Next week" }).focus();
			await page.keyboard.press("Tab");
			expect(await focused()).toEqual([0, 0]);
			// One stop of Tab: the next is past the table, and Shift+Tab comes back to it.
			await page.keyboard.press("Tab");
			expect(await focused()).toBeNull();
			await expect(table.locator(":focus")).toHaveCount(0);
			await page.keyboard.press("Shift+Tab");
			expect(await focused()).toEqual([0, 0]);

			// The arrows stop at the edges.
			await page.keyboard.press("ArrowLeft");
			await page.keyboard.press("ArrowUp");
			expect(await focused()).toEqual([0, 0]);
			// Along the person's days to the last, never under the names.
			for (let day = 1; day <= 6; day++) {
				await page.keyboard.press("ArrowRight");
				expect(await focused()).toEqual([0, day]);
				expect(await clearance(names, focusedCell)).toBeGreaterThanOrEqual(0);
			}
			await page.keyboard.press("ArrowRight");
			expect(await focused()).toEqual([0, 6]);
			// Home and End, and back along the days, which come out from under the names.
			await page.keyboard.press("Home");
			expect(await focused()).toEqual([0, 0]);
			expect(await clearance(names, focusedCell)).toBeGreaterThanOrEqual(0);
			await page.keyboard.press("End");
			expect(await focused()).toEqual([0, 6]);
			for (let day = 5; day >= 0; day--) {
				await page.keyboard.press("ArrowLeft");
				expect(await focused()).toEqual([0, day]);
				expect(await clearance(names, focusedCell)).toBeGreaterThanOrEqual(0);
			}

			// To another person: down the rows to Grace's Monday, and no further than the last row.
			const rows = await table.getByRole("rowheader").allInnerTexts();
			const grace = rows.indexOf("Grace Hopper");
			expect(grace).toBeGreaterThan(0);
			for (let row = 1; row < rows.length; row++) await page.keyboard.press("ArrowDown");
			await page.keyboard.press("ArrowDown");
			expect(await focused()).toEqual([rows.length - 1, 0]);
			for (let row = rows.length - 1; row > grace; row--) await page.keyboard.press("ArrowUp");
			expect(await focused()).toEqual([grace, 0]);
			await expect(
				cell("Grace Hopper, Monday 5 January, 7:30, Annual leave (half day)"),
			).toBeFocused();
			await page.keyboard.press("ArrowRight");
			await expect(cell("Grace Hopper, Tuesday 6 January, 7:30")).toBeFocused();

			// The table is still one stop, now on the cell the focus was last on.
			await page.keyboard.press("Tab");
			await page.keyboard.press("Shift+Tab");
			expect(await focused()).toEqual([grace, 1]);

			// Enter opens the person's week on Team, the week that holds the day.
			await page.keyboard.press("Enter");
			await expect(page).toHaveURL(/\/team\?week=2026-01-06&person=/);
			await expect(main).toContainText("Grace Hopper");
			await expect(main).toContainText(WEEK_RANGE);
		});

		test("says the kind of leave in the cell on the week at 1280px, and in its name alone at 390px and on the month", async ({
			page,
		}) => {
			const { slug } = await arrange(page);
			const { cell } = calendarOf(page);
			const half = "Grace Hopper, Monday 5 January, 7:30, Annual leave (half day)";
			const sick = "Mona Lisa, Wednesday 7 January, 0:00, Sick leave";
			const holiday = "Grace Hopper, Friday 9 January, 0:00, Founders Day";
			const words = (name: string) => cell(name).locator("[data-status]");
			const wide = viewport.width === WIDE.width;

			await openShell(page, teamCalendarPath(slug, { date: DATE }));
			for (const [name, text] of [
				[half, "Annual leave (half day)"],
				[sick, "Sick leave"],
				[holiday, "Founders Day"],
			] as const) {
				// The name says it at every width.
				await expect(cell(name)).toBeVisible();
				if (wide) await expect(words(name)).toHaveText(text);
				else await expect(words(name)).toBeHidden();
			}
			// The marks: a half day hatched, a whole day hatched, a holiday muted.
			await expect(cell(half)).toHaveAttribute("data-mark", "half-leave");
			await expect(cell(sick)).toHaveAttribute("data-mark", "leave");
			await expect(cell(holiday)).toHaveAttribute("data-mark", "quiet");
			await expect(cell("Grace Hopper, Tuesday 6 January, 7:30")).not.toHaveAttribute("data-mark");

			await openShell(page, teamCalendarPath(slug, { scale: "month", date: DATE }));
			for (const name of [half, sick, holiday]) {
				await expect(cell(name)).toBeAttached();
				await expect(words(name)).toHaveCount(0);
			}
			await expect(cell(half)).toHaveAttribute("data-mark", "half-leave");
		});
	});
}

test.describe("in a window 1280px wide", () => {
	test.use({ viewport: WIDE });

	test("steps by week and by month, switches the scale, and narrows to a team", async ({
		page,
	}) => {
		const { slug, design } = await arrange(page);
		const { main, table } = calendarOf(page);
		const at = teamCalendarPath(slug);
		const press = async (name: string) => {
			await main.getByRole("link", { name, exact: true }).focus();
			await page.keyboard.press("Enter");
		};
		const people = () => table.getByRole("rowheader").allInnerTexts();
		const range = (name: string) => expect(main.getByRole("heading", { name })).toBeVisible();

		await openShell(page, teamCalendarPath(slug, { date: DATE }));
		await range(WEEK_RANGE);
		expect(await people()).toHaveLength(4);

		// By week: the first day of the week after, and of the week before.
		await press("Next week");
		await expect(page).toHaveURL(`${at}?date=2026-01-12`);
		await range("12–18 January 2026");
		await press("Previous week");
		await expect(page).toHaveURL(`${at}?date=${DATE}`);
		await range(WEEK_RANGE);

		// Narrowed to a team, which every control then keeps.
		await choose(page, main.getByRole("button", { name: /Team/ }), "Design");
		await expect(page).toHaveURL(`${at}?date=${DATE}&team=${design}`);
		await expect(table.getByRole("rowheader")).toHaveText(["Grace Hopper", "Mona Lisa"]);
		await expect(main.getByRole("button", { name: /Team/ })).toContainText("Design");

		// The month keeps the day and the team; the scale shown is the current one.
		await press("Month");
		await expect(page).toHaveURL(`${at}?scale=month&date=${DATE}&team=${design}`);
		await range("January 2026");
		await expect(main.getByRole("link", { name: "Month", exact: true })).toHaveAttribute(
			"aria-current",
			"page",
		);
		await expect(table.getByRole("columnheader")).toHaveCount(31 + 2);
		await expect(table.getByRole("rowheader")).toHaveText(["Grace Hopper", "Mona Lisa"]);

		// By month: the 1st of the month after, and of the month before.
		await press("Next month");
		await expect(page).toHaveURL(`${at}?scale=month&date=2026-02-01&team=${design}`);
		await range("February 2026");
		await expect(table.getByRole("columnheader")).toHaveCount(28 + 2);
		await press("Previous month");
		await expect(page).toHaveURL(`${at}?scale=month&date=2026-01-01&team=${design}`);
		await press("Previous month");
		await expect(page).toHaveURL(`${at}?scale=month&date=2025-12-01&team=${design}`);
		await range("December 2025");

		// Today drops the date, and keeps the scale and the team.
		await press("Today");
		await expect(page).toHaveURL(`${at}?scale=month&team=${design}`);
		await expect(table.locator('th[aria-current="date"]')).toHaveCount(1);

		// Back to the week, and to everyone.
		await press("Week");
		await expect(page).toHaveURL(`${at}?team=${design}`);
		await expect(table.getByRole("columnheader")).toHaveCount(7 + 2);
		await choose(page, main.getByRole("button", { name: /Team/ }), "All teams", "ArrowUp");
		await expect(page).toHaveURL(at);
		await expect(table.getByRole("rowheader")).toHaveCount(4);
	});
});

test.describe("in a window 390px wide", () => {
	test.use({ viewport: COMPACT });

	test("at 390px the week and the month open at today and the names stay beside the days", async ({
		page,
	}) => {
		const { slug } = await arrange(page);
		const { table, names } = calendarOf(page);
		const todayHead = table.locator('th[aria-current="date"]');
		/** Where the frame is scrolled to, how far it can be, and where today's column would be first after the names. */
		const scroll = () =>
			table.evaluate((element) => {
				const box = element.parentElement as HTMLElement;
				const today = box.querySelector<HTMLElement>('th[aria-current="date"]');
				const person = box.querySelector<HTMLElement>("thead th");
				return {
					left: Math.round(box.scrollLeft),
					most: box.scrollWidth - box.clientWidth,
					wanted: (today?.offsetLeft ?? 0) - (person?.offsetWidth ?? 0),
				};
			});
		const namesAtStart = async () => {
			const [frame, fixed] = await Promise.all([
				table.locator("xpath=..").boundingBox(),
				names.boundingBox(),
			]);
			if (!frame || !fixed) throw new Error("the frame or the names are not drawn");
			// Inside the frame's 2px rule.
			return Math.round(fixed.x - frame.x);
		};

		for (const scale of ["week", "month"] as const) {
			await openShell(page, teamCalendarPath(slug, { scale }));
			await expect(todayHead).toHaveCount(1);
			// Today's column first after the names, as far as the scroll allows.
			const opened = await scroll();
			expect(opened.most, scale).toBeGreaterThan(0);
			expect(opened.left, scale).toBe(Math.max(0, Math.min(opened.wanted, opened.most)));
			expect(await clearance(names, todayHead), scale).toBeGreaterThanOrEqual(0);
			if (opened.wanted <= opened.most) expect(await clearance(names, todayHead)).toBe(0);
			await expect(todayHead).toBeInViewport();
			if (SHOTS) {
				mkdirSync(SHOTS, { recursive: true });
				await page.screenshot({ path: join(SHOTS, `team-calendar-today-${scale}-390-light.png`) });
			}
			expect(await namesAtStart(), scale).toBe(2);

			// The days scroll to their end and the names stay where they were.
			await table.evaluate((element) => {
				const box = element.parentElement as HTMLElement;
				box.scrollLeft = box.scrollWidth;
			});
			expect((await scroll()).left, scale).toBe(opened.most);
			await expect(names).toBeInViewport();
			expect(await namesAtStart(), scale).toBe(2);
			await expect(table.getByRole("columnheader", { name: "Total" })).toBeInViewport();
			await expect(table.getByRole("rowheader", { name: "Grace Hopper" })).toBeInViewport();
		}

		// A range without today opens at its first day.
		for (const scale of ["week", "month"] as const) {
			await openShell(page, teamCalendarPath(slug, { scale, date: DATE }));
			await expect(table).toBeVisible();
			await expect(todayHead).toHaveCount(0);
			expect((await scroll()).left, scale).toBe(0);
		}
	});
});
