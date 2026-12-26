import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";

import { organisationPath } from "../app/shell/destinations";
import { newPerson, ownAddress, signIn, TIME_WITH_TURNS } from "./auth";
import { SIGNED_OUT } from "./auth-state";
import {
	contrast,
	DIGIT_CHANGING,
	EMPTY_INPUT,
	OVER_SEVERAL_ELEMENTS,
	problems,
	UNDER_AN_OVERLAY,
} from "./axe";
import { expect, openShell, takenOver, test } from "./fixtures";
import { movement, watchForMovement } from "./motion";
import { createOrganisation } from "./organisation";
import { createProject, mondayOf, pastWeekday, workEveryDay, zoneIsTheBrowsers } from "./timesheet";

// The Calendar view of Timesheet in a browser (TS-062): the week on an hour
// axis and the month of days, their totals against the Day and Week views',
// the zoom by its control and by - and +, Previous, Today and Next, a block
// that opens its entry and a slot that tracks time from its start, the
// keyboard alone, and axe at 390px and 1280px in both schemes.
// A drag on it to log time (TS-161): down or up a day of the week, across to
// other days, across the days of the month, by keyboard and by a finger at
// rest, with what is selected read out, and still with reduced motion.
// The month's totals by project and the year view (TS-039): the zoom out to
// the year and back, the steps by year, a month's row, the keyboard alone,
// and axe on both.
// Each test is a new person with an organisation of their own.
// With TS161_SHOTS set to a folder, a held selection is photographed there;
// with TS039_SHOTS, the month with its sheet and the year.

/**
 * How long a finger rests at the end of a swipe so that it throws nothing, in
 * milliseconds: Chromium takes one still for 40ms to have stopped.
 */
const STILL_MS = 100;

const COMPACT = { width: 390, height: 844 };
const MEDIUM = { width: 1280, height: 800 };

const SHOTS = process.env.TS161_SHOTS;
const YEAR_SHOTS = process.env.TS039_SHOTS;

test.use({ storageState: SIGNED_OUT });
test.describe.configure({ timeout: TIME_WITH_TURNS });

test.beforeEach(async ({ context, baseURL }) => {
	await ownAddress(context, baseURL);
});

/**
 * Signs a new person in, with an organisation and a project, Site, and two
 * hours tracked from 09:00 on the latest weekday before today: on a day that
 * has passed, so the time never runs past now whatever the hour of the run
 * (TS-091, W08), and a working day, so the time is regular time whatever day
 * the run is on (TS-095). `day` is that day, which the week and month are opened at.
 */
async function personWithTime(page: Page) {
	await signIn(page, newPerson().email);
	const organisation = await createOrganisation(page);
	await createProject(page, organisation.slug, "Site");
	await zoneIsTheBrowsers(page, organisation.slug);
	const day = await pastWeekday(page);
	await openShell(page, `${organisationPath(organisation.slug)}?day=${day}`);
	await page.getByRole("button", { name: "Track time", exact: true }).click();
	const sheet = trackSheet(page);
	await sheet.getByRole("textbox", { name: "Hours" }).fill("2");
	await sheet.getByRole("button", { name: "Save entry" }).click();
	await expect(sheet).toBeHidden();
	return { ...organisation, day };
}

const trackSheet = (page: Page) => page.getByRole("dialog", { name: "Track time" });
const editSheet = (page: Page) => page.getByRole("dialog", { name: "Edit entry" });
const views = (page: Page) => page.getByRole("group", { name: "Timesheet views" });
const weekGrid = (page: Page) => page.getByRole("table", { name: /^Week calendar, / });
const monthGrid = (page: Page) => page.getByRole("table", { name: /^Month calendar, / });
const zoom = (page: Page) => page.getByRole("group", { name: "Zoom" });
/**
 * The zoom control showing exactly `level`. Exactly, because "Week" is the
 * start of "Week in detail": the address changes before the calendar is drawn
 * again, and a press on the control in between is a press on the old one.
 */
const showing = (page: Page, level: "Week in detail" | "Week" | "Month" | "Year") =>
	zoom(page).getByText(`Showing ${level}`, { exact: true });
/**
 * The total in the calendar's header row. The month and the year have a sheet
 * whose total line reads the same words (TS-039): the header's is the one
 * written as one line, "Month total 2:00".
 */
const headerTotal = (page: Page, of: "Month" | "Year") =>
	page.getByText(new RegExp(`^${of} total \\d+:\\d{2}$`));
/** The year view's months, and the projects of a "By project" sheet. */
const monthRows = (page: Page) => page.getByRole("list", { name: /^Months of \d{4}$/ });
const projectRows = (page: Page) => page.getByRole("list", { name: /^Projects in / });
/** The month `day` is in, as the year view names it: "November". */
const monthName = (day: string) =>
	new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" }).format(
		new Date(`${day}T00:00:00Z`),
	);
/** Today's head in the week calendar, or today in the month: the link marked as today's date. */
const todayLink = (grid: Locator) => grid.locator('a[aria-current="date"]');
/** The head of `day` in the week calendar, or `day` in the month: the link that opens its Day view. */
const dayLink = (grid: Locator, day: string) => grid.locator(`a[href$="?day=${day}"]`);
const focused = (page: Page) => page.locator(":focus");
/** Waits for the focus to be in `container`, or on it: a sheet takes Escape once it is. */
async function focusIn(container: Locator) {
	await expect
		.poll(() => container.evaluate((element) => element.contains(document.activeElement)))
		.toBe(true);
}

/** The day `days` after `day`, both as `2026-11-11`. */
function addDays(day: string, days: number): string {
	const at = new Date(`${day}T00:00:00Z`);
	at.setUTCDate(at.getUTCDate() + days);
	return at.toISOString().slice(0, 10);
}

/**
 * The Monday of the week before the one `day` is in: its Monday to Friday are
 * working days that have all passed, whatever day the test runs on, so each
 * takes time, as a day of this week may not yet.
 */
const weekBefore = (day: string) => addDays(mondayOf(day), -7);
/** The free slot of the week calendar on the day written `words`, from `from`. */
const slot = (grid: Locator, words: string, from: string) =>
	grid.getByRole("button", { name: `New entry, ${words}, from ${from}` });
/** The outlined blocks of what is selected, one for each day. */
const selected = (grid: Locator) => grid.locator("[data-selected]");
/** What the calendar says of the selection to assistive technology. */
const selectionSaid = (page: Page) => page.locator("[data-selection-said]");

/** The middle of `target`, in the window. */
async function middle(target: Locator) {
	const box = await target.boundingBox();
	if (!box) throw new Error("Nothing is drawn to point at.");
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Presses the mouse on `from`, brought into view, and moves it to `to`, without letting go. */
async function dragTo(page: Page, from: Locator, to: Locator) {
	await from.scrollIntoViewIfNeeded();
	const start = await middle(from);
	const end = await middle(to);
	await page.mouse.move(start.x, start.y);
	await page.mouse.down();
	await page.mouse.move(end.x, end.y, { steps: 8 });
}

/**
 * A finger on the page at a point of the window, or lifted from it. It is
 * Chromium's own, through its debugging protocol: Playwright has a tap and no more.
 */
async function fingerOn(page: Page) {
	const client = await page.context().newCDPSession(page);
	return (type: "touchStart" | "touchMove" | "touchEnd", at?: { x: number; y: number }) =>
		client.send("Input.dispatchTouchEvent", {
			type,
			touchPoints: at ? [{ x: Math.round(at.x), y: Math.round(at.y) }] : [],
		});
}

/** The middle of `target`, which must be what a finger put there lands on: nothing lies over it. */
async function uncovered(target: Locator) {
	const at = await middle(target);
	const reached = await target.evaluate(
		(element, { x, y }) => element.contains(document.elementFromPoint(x, y)),
		at,
	);
	expect(reached, "The finger's point is on the target, and under nothing else").toBe(true);
	return at;
}

/** Opens the week calendar of the week of `date` and waits for it to stand at its working hours. */
async function openWeek(page: Page, slug: string, date: string) {
	await openShell(page, `${organisationPath(slug)}?view=calendar&date=${date}`);
	const grid = weekGrid(page);
	await expect.poll(() => grid.locator("..").evaluate((box) => box.scrollTop)).toBeGreaterThan(0);
	return grid;
}

/** A day's date as the calendar writes it for assistive technology: `Wednesday 11 November`. */
async function dayInWords(link: Locator) {
	const text = (await link.locator(".sr-only").first().textContent()) ?? "";
	return text
		.trim()
		.replace(/^Today, /, "")
		.replace(/,$/, "");
}

/** Presses Tab until `target` has the focus. */
async function tabTo(page: Page, target: Locator, most = 80) {
	for (let step = 0; step < most; step++) {
		if (await target.evaluate((element) => element === document.activeElement)) return;
		await page.keyboard.press("Tab");
	}
	throw new Error("Tab never reached the control.");
}

test("the week calendar shows each entry as a block with the Week view's totals; a block opens Edit entry, and a slot tracks time from its start", {
	tag: "@clock",
}, async ({ page }) => {
	const { slug, day } = await personWithTime(page);
	await views(page).getByRole("link", { name: "Calendar" }).click();
	await expect(page).toHaveURL(new RegExp(`${organisationPath(slug)}\\?view=calendar$`));
	// The week of the day with time, which on a Monday is the week before this one.
	await openShell(page, `${organisationPath(slug)}?view=calendar&date=${day}`);

	const grid = weekGrid(page);
	await expect(grid.getByRole("columnheader", { name: "Week total 2:00" })).toBeVisible();
	await expect(dayLink(grid, day)).toContainText("2:00");
	const yesterday = await dayInWords(dayLink(grid, day));

	// The block, from 09:00 to 11:00, opens its entry; the edit moves its end.
	await grid.getByRole("button", { name: "Site, 09:00–11:00, 2:00, edit" }).click();
	await expect(editSheet(page).getByLabel("Start")).toHaveValue("09:00");
	await editSheet(page).getByLabel("End").fill("11:30");
	await editSheet(page).getByRole("button", { name: "Save" }).click();
	await expect(editSheet(page)).toBeHidden();
	await expect(page.getByRole("main").getByRole("status")).toHaveText("Entry saved.");
	await expect(grid.getByRole("columnheader", { name: "Week total 2:30" })).toBeVisible();

	// The slot at 14:00 opens Track time from 14:00.
	await grid.getByRole("button", { name: `New entry, ${yesterday}, from 14:00` }).click();
	const sheet = trackSheet(page);
	await expect(sheet.getByLabel("Start")).toHaveValue("14:00");
	await expect(sheet.getByRole("button", { name: "Save entry" })).toBeVisible();
	await sheet.getByRole("textbox", { name: "Hours" }).fill("1");
	await sheet.getByRole("button", { name: "Save entry" }).click();
	await expect(sheet).toBeHidden();
	await expect(grid.getByRole("button", { name: "Site, 14:00–15:00, 1:00, edit" })).toBeVisible();
	await expect(dayLink(grid, day)).toContainText("3:30");

	// The Week view of that week adds up the same. It is opened at the day's week,
	// which on a Monday is the week before: the views' Week link opens this one.
	await openShell(page, `${organisationPath(slug)}?view=week&start=${mondayOf(day)}`);
	await expect(page.getByRole("table").getByText("3:30").last()).toBeVisible();
});

test("zooms from the week in detail out to the week and the month, and in to the Day view, by its control and by - and +, the address keeping it", {
	tag: "@clock",
}, async ({ page }) => {
	const { slug } = await personWithTime(page);
	const base = `${organisationPath(slug)}\\?view=calendar`;
	await openShell(page, `${organisationPath(slug)}?view=calendar`);
	await expect(zoom(page)).toContainText("Week in detail");

	// - and + are keys of the whole document. With the focus on the page they are
	// taken however soon after it opens they are pressed (`takenOver`).
	await page.getByRole("heading", { level: 1, name: "Timesheet" }).focus();
	await page.keyboard.press("-");
	await expect(page).toHaveURL(new RegExp(`${base}&date=\\d{4}-\\d{2}-\\d{2}&zoom=compact$`));
	await expect(showing(page, "Week")).toBeVisible();
	await expect(weekGrid(page)).toBeVisible();

	await zoom(page).getByRole("button", { name: "Zoom out" }).click();
	await expect(page).toHaveURL(new RegExp(`${base}&scale=month&date=\\d{4}-\\d{2}-\\d{2}$`));
	await expect(monthGrid(page)).toBeVisible();
	// The month is read back from the address alone. Its keys work once the
	// page is hydrated: the server's page shows the month before that.
	await page.reload();
	await takenOver(page);
	await expect(monthGrid(page)).toBeVisible();

	await page.getByRole("heading", { level: 1, name: "Timesheet" }).focus();
	await page.keyboard.press("+");
	await expect(page).toHaveURL(/zoom=compact$/);
	await expect(showing(page, "Week")).toBeVisible();
	await zoom(page).getByRole("button", { name: "Zoom in" }).click();
	await expect(page).toHaveURL(new RegExp(`${base}&date=\\d{4}-\\d{2}-\\d{2}$`));
	await expect(zoom(page)).toContainText("Week in detail");
	await zoom(page).getByRole("button", { name: "Zoom in" }).click();
	await expect(page).toHaveURL(new RegExp(`${organisationPath(slug)}\\?day=\\d{4}-\\d{2}-\\d{2}$`));
	await expect(page.getByRole("button", { name: "Track time", exact: true })).toBeVisible();
});

test("the week opens at the working hours; compact, the whole day is in view", {
	tag: "@clock",
}, async ({ page }) => {
	const { slug, day } = await personWithTime(page);
	await openShell(page, `${organisationPath(slug)}?view=calendar&date=${day}`);
	const scroller = weekGrid(page).locator("..");
	// The calendar scrolls to the working hours once React has reached the page.
	await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
	await expect(weekGrid(page).getByRole("button", { name: /^Site, 09:00–11:00/ })).toBeInViewport();

	await zoom(page).getByRole("button", { name: "Zoom out" }).click();
	await expect(page).toHaveURL(/zoom=compact$/);
	await expect(showing(page, "Week")).toBeVisible();
	const fits = await scroller.evaluate((element) => element.scrollHeight <= element.clientHeight);
	expect(fits).toBe(true);
});

test("the month shows each day's total, today marked and the month's total; Previous, Next and Today step by month; a day opens the Day view and a week the week calendar", {
	tag: "@clock",
}, async ({ page }) => {
	const { slug, day } = await personWithTime(page);
	await openShell(page, `${organisationPath(slug)}?view=calendar&scale=month&date=${day}`);
	const grid = monthGrid(page);
	await expect(dayLink(grid, day)).toContainText("2:00");
	await expect(headerTotal(page, "Month")).toContainText("2:00");
	await expect(grid.getByRole("link", { name: /^Week of .*, 2:00$/ })).toHaveCount(1);

	const months = page.getByRole("group", { name: "Months" });
	await months.getByRole("link", { name: "Next month" }).click();
	await expect(page).toHaveURL(/scale=month&date=\d{4}-\d{2}-01$/);
	await expect(headerTotal(page, "Month")).toContainText("0:00");
	// Each step waits for its page: a press made while the last step's view
	// transition plays lands on the transition's picture and is lost.
	for (const _ of [1, 2]) {
		const before = page.url();
		await months.getByRole("link", { name: "Previous month" }).click();
		await expect(page).not.toHaveURL(before);
	}
	await months.getByRole("link", { name: "Back to this month" }).click();
	await expect(page).toHaveURL(
		new RegExp(`${organisationPath(slug)}\\?view=calendar&scale=month$`),
	);
	await expect(todayLink(grid)).toBeVisible();

	// The month of the day with time, opened on its first.
	await openShell(page, `${organisationPath(slug)}?view=calendar&scale=month&date=${day}`);
	await grid.getByRole("link", { name: /^Week of .*, 2:00$/ }).click();
	await expect(page).toHaveURL(/view=calendar&date=\d{4}-\d{2}-\d{2}$/);
	await expect(weekGrid(page)).toBeVisible();
	await page.goBack();
	await dayLink(monthGrid(page), day).click();
	await expect(page).toHaveURL(new RegExp(`\\?day=${day}$`));
});

test("zooms out from the month to the year and back by its control and by - and +; Previous, Next and Today step by year; a month's row opens that month", {
	tag: "@clock",
}, async ({ page }) => {
	const { slug, day } = await personWithTime(page);
	const year = Number(day.slice(0, 4));
	const base = `${organisationPath(slug)}\\?view=calendar`;
	const yearAt = (date: string) => new RegExp(`${base}&scale=year&date=${date}$`);
	const monthAt = (date: string) => new RegExp(`${base}&scale=month&date=${date}$`);
	const heading = page.getByRole("heading", { level: 1, name: "Timesheet" });
	const yearTitle = (of: number) => page.getByRole("heading", { level: 2, name: `${of}` });
	const out = zoom(page).getByRole("button", { name: "Zoom out" });
	const zoomIn = zoom(page).getByRole("button", { name: "Zoom in" });

	await openShell(page, `${organisationPath(slug)}?view=calendar&scale=month&date=${day}`);
	await expect(monthGrid(page)).toBeVisible();
	// The month's sheet: the one project, and the month's own total again.
	await expect(projectRows(page).getByRole("listitem")).toHaveText(["Site2:00"]);
	await expect(page.getByText("1 project", { exact: true })).toBeVisible();

	// Out by the control: the year that holds the month's day, which the address keeps.
	await out.click();
	await expect(page).toHaveURL(yearAt(day));
	await expect(showing(page, "Year")).toBeVisible();
	await expect(yearTitle(year)).toBeVisible();
	await expect(headerTotal(page, "Year")).toContainText("2:00");
	await expect(monthRows(page).getByRole("listitem")).toHaveCount(12);
	const row = monthRows(page).getByRole("link", { name: `${monthName(day)} ${year}, 2:00` });
	await expect(row).toBeVisible();
	await expect(projectRows(page).getByRole("listitem")).toHaveText(["Site2:00"]);
	// Nothing is farther out than the year.
	await expect(out).toBeDisabled();

	// In by the control, to the month that holds the day; then out and in by the keys.
	await zoomIn.click();
	await expect(page).toHaveURL(monthAt(day));
	await expect(monthGrid(page)).toBeVisible();
	await heading.focus();
	await page.keyboard.press("-");
	await expect(page).toHaveURL(yearAt(day));
	await expect(showing(page, "Year")).toBeVisible();
	await heading.focus();
	await page.keyboard.press("+");
	await expect(page).toHaveURL(monthAt(day));
	await expect(showing(page, "Month")).toBeVisible();
	await heading.focus();
	await page.keyboard.press("-");
	await expect(showing(page, "Year")).toBeVisible();

	// Next and Previous step one year, onto its 1 January.
	const years = page.getByRole("group", { name: "Years" });
	await years.getByRole("link", { name: "Next year" }).click();
	await expect(page).toHaveURL(yearAt(`${year + 1}-01-01`));
	await expect(yearTitle(year + 1)).toBeVisible();
	await expect(headerTotal(page, "Year")).toContainText("0:00");
	// Each step waits for its page: a press made while the last step's view
	// transition plays lands on the transition's picture and is lost.
	for (const to of [year, year - 1]) {
		await years.getByRole("link", { name: "Previous year" }).click();
		await expect(page).toHaveURL(yearAt(`${to}-01-01`));
		await expect(yearTitle(to)).toBeVisible();
	}
	// In from a year stepped to is its January.
	await zoomIn.click();
	await expect(page).toHaveURL(monthAt(`${year - 1}-01-01`));
	await expect(monthGrid(page)).toHaveAccessibleName(`Month calendar, January ${year - 1}`);
	await page.goBack();
	await expect(yearTitle(year - 1)).toBeVisible();
	// A year that does not hold today marks no month; Today leaves the day out and marks this one.
	await expect(monthRows(page).locator('a[aria-current="date"]')).toHaveCount(0);
	await years.getByRole("link", { name: "Back to this year" }).click();
	await expect(page).toHaveURL(new RegExp(`${base}&scale=year$`));
	const current = monthRows(page).locator('a[aria-current="date"]');
	await expect(current).toHaveCount(1);
	await expect(
		monthRows(page)
			.getByRole("listitem")
			.filter({ has: page.locator('a[aria-current="date"]') }),
	).toContainText("This month");

	// A month's row opens that month's calendar on its first day.
	await openShell(page, `${organisationPath(slug)}?view=calendar&scale=year&date=${day}`);
	await row.click();
	await expect(page).toHaveURL(monthAt(`${day.slice(0, 7)}-01`));
	await expect(dayLink(monthGrid(page), day)).toContainText("2:00");
	await expect(headerTotal(page, "Month")).toContainText("2:00");
});

test("with the keyboard alone: out to the year, to a month and into it", {
	tag: "@clock",
}, async ({ page }) => {
	const { slug, day } = await personWithTime(page);
	const year = day.slice(0, 4);
	await openShell(page, `${organisationPath(slug)}?view=calendar&scale=month&date=${day}`);
	await expect(monthGrid(page)).toBeVisible();

	await tabTo(page, zoom(page).getByRole("button", { name: "Zoom out" }));
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(new RegExp(`&scale=year&date=${day}$`));
	await expect(showing(page, "Year")).toBeVisible();

	// Tab moves through the months, January first, each named with its year and its total.
	const rows = monthRows(page).getByRole("link");
	await expect(rows).toHaveCount(12);
	await tabTo(page, rows.first());
	const month = Number(day.slice(5, 7));
	for (let at = 1; at <= month; at++) {
		const name = monthName(`${year}-${String(at).padStart(2, "0")}-01`);
		await expect(focused(page)).toHaveAccessibleName(new RegExp(`^${name} ${year}, \\d+:\\d{2}$`));
		if (at < month) await page.keyboard.press("Tab");
	}
	await expect(focused(page)).toHaveAccessibleName(`${monthName(day)} ${year}, 2:00`);
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(new RegExp(`&scale=month&date=${day.slice(0, 7)}-01$`));
	await expect(dayLink(monthGrid(page), day)).toContainText("2:00");
});

test("the week steps by week, and Today returns", { tag: "@clock" }, async ({ page }) => {
	const { slug, day } = await personWithTime(page);
	// From the week of the day with time, so the week before it has none, whatever day the run is on.
	await openShell(page, `${organisationPath(slug)}?view=calendar&date=${day}&zoom=compact`);
	const weeks = page.getByRole("group", { name: "Weeks" });
	await weeks.getByRole("link", { name: "Previous week" }).click();
	await expect(page).toHaveURL(/view=calendar&date=\d{4}-\d{2}-\d{2}&zoom=compact$/);
	await expect(todayLink(weekGrid(page))).toHaveCount(0);
	await expect(weekGrid(page).getByRole("columnheader", { name: "Week total 0:00" })).toBeVisible();
	await weeks.getByRole("link", { name: "Back to this week" }).click();
	await expect(page).toHaveURL(/view=calendar&zoom=compact$/);
	await expect(todayLink(weekGrid(page))).toBeVisible();
});

test("with the keyboard alone: arrows move between days, Enter opens a day, a slot and an entry", {
	tag: "@clock",
}, async ({ page }) => {
	const { slug, day } = await personWithTime(page);
	await openShell(page, `${organisationPath(slug)}?view=calendar&scale=month`);

	// The month takes one stop of Tab, on today.
	const grid = monthGrid(page);
	await tabTo(page, todayLink(grid));
	const todayName = await focused(page).getAttribute("aria-current");
	expect(todayName).toBe("date");
	await page.keyboard.press("End");
	await expect(focused(page)).toHaveAccessibleName(/^Week of /);
	await page.keyboard.press("Home");
	await page.keyboard.press("ArrowRight");
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("ArrowLeft");
	await page.keyboard.press("ArrowUp");
	const first = await focused(page).getAttribute("href");
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(new RegExp(`${first?.replace("?", "\\?")}$`));

	// The week: from the head of the day with time, along the heads and down into the day.
	await openShell(page, `${organisationPath(slug)}?view=calendar&date=${day}`);
	const week = weekGrid(page);
	// The week takes one stop of Tab, on today's head or its first day's; the
	// arrows lead along the heads to the day's.
	await tabTo(page, week.locator('a[tabindex="0"]').first());
	for (let step = 0; step < 7; step++) {
		const at = (await focused(page).getAttribute("href"))?.split("?day=")[1] ?? "";
		if (at === day) break;
		await page.keyboard.press(at < day ? "ArrowRight" : "ArrowLeft");
	}
	await expect(dayLink(week, day)).toBeFocused();
	await page.keyboard.press("ArrowDown");
	await expect(focused(page)).toHaveAccessibleName(/^New entry, .*, from 08:00$|^Site, 09:00/);
	for (let step = 0; step < 6; step++) {
		const id = await focused(page).getAttribute("data-focus-id");
		if (id?.startsWith("slot:")) await page.keyboard.press("ArrowDown");
	}
	await expect(focused(page)).toHaveAccessibleName(/^Site, 09:00–11:00/);
	await page.keyboard.press("Enter");
	await focusIn(editSheet(page));
	await page.keyboard.press("Escape");
	await expect(editSheet(page)).toBeHidden();
	await expect(focused(page)).toHaveAccessibleName(/^Site, 09:00–11:00/);

	await page.keyboard.press("ArrowDown");
	await expect(focused(page)).toHaveAccessibleName(/^New entry, .*, from 11:00$/);
	await page.keyboard.press("Enter");
	await expect(trackSheet(page).getByLabel("Start")).toHaveValue("11:00");
	await focusIn(trackSheet(page));
	await page.keyboard.press("Escape");
	await expect(trackSheet(page)).toBeHidden();

	// Home leads back to the first day's head, which says what is left of a working day (TS-095).
	await page.keyboard.press("Home");
	await expect(focused(page)).toHaveAccessibleName(/, \d+:\d{2} tracked\b/);
	await page.keyboard.press("ArrowRight");
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(/\?day=\d{4}-\d{2}-\d{2}$/);
});

test("a press on a free slot dragged down or up selects whole slots of the day, stops before an entry, and opens Track time with the start and the hours; Escape drops it, and a click is still a click", {
	tag: "@clock",
}, async ({ page }) => {
	const { slug, day } = await personWithTime(page);
	const grid = await openWeek(page, slug, day);
	const words = await dayInWords(dayLink(grid, day));

	// Up from 12:00 towards 08:00: the entry from 09:00 to 11:00 is in the way.
	await dragTo(page, slot(grid, words, "12:00"), slot(grid, words, "08:00"));
	await expect(selected(grid)).toHaveCount(1);
	await expect(selected(grid)).toContainText("11:00 to 12:30");
	await expect(selected(grid)).toContainText("1:30");
	await expect(selectionSaid(page)).toHaveText(`Selected ${words}, 11:00 to 12:30, 1:30`);
	// Escape drops it, and letting go then opens nothing.
	await page.keyboard.press("Escape");
	await expect(selected(grid)).toHaveCount(0);
	await expect(selectionSaid(page)).toHaveText("");
	await page.mouse.up();
	await expect(trackSheet(page)).toBeHidden();

	// Down from 11:30 to 13:30: five slots of half an hour.
	await dragTo(page, slot(grid, words, "11:30"), slot(grid, words, "13:30"));
	await expect(selected(grid)).toContainText("11:30 to 14:00");
	await expect(selectionSaid(page)).toHaveText(`Selected ${words}, 11:30 to 14:00, 2:30`);
	await page.mouse.up();
	const sheet = trackSheet(page);
	await expect(sheet.getByLabel("Start")).toHaveValue("11:30");
	await expect(sheet.getByRole("textbox", { name: "Hours" })).toHaveValue("2:30");
	await expect(selected(grid)).toHaveCount(0);
	await sheet.getByRole("button", { name: "Save entry" }).click();
	await expect(sheet).toBeHidden();
	await expect(grid.getByRole("button", { name: "Site, 11:30–14:00, 2:30, edit" })).toBeVisible();
	await expect(dayLink(grid, day)).toContainText("4:30");

	// A press let go where it was made is the click it always was: a start, and no hours.
	await slot(grid, words, "14:30").click();
	await expect(sheet.getByLabel("Start")).toHaveValue("14:30");
	await expect(sheet.getByRole("textbox", { name: "Hours" })).toHaveValue("");
});

test("dragged across to other days, the same span is selected on each that has it free, and Track time opens once, names the days and saves an entry on each", {
	tag: "@clock",
}, async ({ page }) => {
	const { slug, day } = await personWithTime(page);
	const monday = weekBefore(day);
	const grid = await openWeek(page, slug, monday);
	const [mondayWords, tuesdayWords, wednesdayWords] = await Promise.all(
		[0, 1, 2].map((ahead) => dayInWords(dayLink(grid, addDays(monday, ahead)))),
	);
	if (!mondayWords || !tuesdayWords || !wednesdayWords) throw new Error("The week has no days.");

	// Tuesday has an hour from 11:00, so it cannot take 10:00 to 12:00.
	await slot(grid, tuesdayWords, "11:00").click();
	const sheet = trackSheet(page);
	await sheet.getByRole("textbox", { name: "Hours" }).fill("1");
	await sheet.getByRole("button", { name: "Save entry" }).click();
	await expect(sheet).toBeHidden();
	await expect(grid.getByRole("button", { name: "Site, 11:00–12:00, 1:00, edit" })).toBeVisible();

	await dragTo(page, slot(grid, mondayWords, "10:00"), slot(grid, wednesdayWords, "11:30"));
	await expect(selected(grid)).toHaveCount(2);
	for (const block of await selected(grid).all()) {
		await expect(block).toContainText("10:00 to 12:00");
	}
	await expect(selectionSaid(page)).toHaveText(
		`Selected 2 days, ${mondayWords} to ${wednesdayWords}, 10:00 to 12:00, 2:00 each`,
	);
	await page.mouse.up();
	await expect(page.getByRole("dialog")).toHaveCount(1);
	await expect(sheet).toContainText(`2 days: ${mondayWords} and ${wednesdayWords}.`);
	await expect(sheet.getByLabel("Start")).toHaveValue("10:00");
	await expect(sheet.getByRole("textbox", { name: "Hours" })).toHaveValue("2:00");
	await sheet.getByRole("button", { name: "Save 2 entries" }).click();
	await expect(sheet).toBeHidden();
	await expect(grid.getByRole("button", { name: "Site, 10:00–12:00, 2:00, edit" })).toHaveCount(2);
	await expect(dayLink(grid, monday)).toContainText("2:00");
	await expect(dayLink(grid, addDays(monday, 2))).toContainText("2:00");
	await expect(grid.getByRole("columnheader", { name: "Week total 5:00" })).toBeVisible();
});

test("on the month, a drag across days selects them and opens Track time for those days, which asks for the hours; a click still opens the day", {
	tag: "@clock",
}, async ({ page }) => {
	const { slug, day } = await personWithTime(page);
	const monday = weekBefore(day);
	const wednesday = addDays(monday, 2);
	await openShell(page, `${organisationPath(slug)}?view=calendar&scale=month&date=${monday}`);
	const grid = monthGrid(page);

	await dragTo(page, dayLink(grid, monday), dayLink(grid, wednesday));
	await expect(selected(grid)).toHaveCount(3);
	await expect(selectionSaid(page)).toHaveText(/^Selected 3 days, Monday .* to Wednesday /);
	await page.mouse.up();
	await expect(page).toHaveURL(/scale=month/);
	const sheet = trackSheet(page);
	await expect(sheet).toContainText(/3 days: Monday .*, Tuesday .* and Wednesday .*\./);
	await expect(sheet.getByLabel("Start")).toHaveCount(0);
	const hours = sheet.getByRole("textbox", { name: "Hours" });
	await expect(hours).toHaveValue("");
	await expect(hours).toHaveAttribute("required", "");
	await hours.fill("1");
	await sheet.getByRole("button", { name: "Save 3 entries" }).click();
	await expect(sheet).toBeHidden();
	for (const ahead of [0, 1, 2]) {
		await expect(dayLink(grid, addDays(monday, ahead))).toContainText("1:00");
	}

	// A press let go on the day it was made on opens that day.
	await dayLink(grid, monday).click();
	await expect(page).toHaveURL(new RegExp(`\\?day=${monday}$`));
});

test("by keyboard, a slot the arrows reach is brought out from under the heads of the days and the hours beside them", {
	tag: "@clock",
}, async ({ page }) => {
	const { slug, day } = await personWithTime(page);
	const monday = weekBefore(day);
	for (const viewport of [COMPACT, MEDIUM]) {
		await page.setViewportSize(viewport);
		const grid = await openWeek(page, slug, monday);
		const words = await dayInWords(dayLink(grid, addDays(monday, 4)));
		/**
		 * How far what has the focus reaches under the heads above it and the
		 * hours to its left, in pixels. A head is itself among the heads.
		 */
		const covered = () =>
			focused(page).evaluate((item) => {
				const box = item.getBoundingClientRect();
				const table = item.closest("table");
				const head = table?.querySelector("thead th:last-child")?.getBoundingClientRect();
				const hours = table?.querySelector("tbody th")?.getBoundingClientRect();
				if (!head || !hours) throw new Error("The calendar has no heads or no hours.");
				return {
					above: item.closest("thead") ? 0 : Math.max(0, Math.round(head.bottom - box.top)),
					left: Math.max(0, Math.round(hours.right - box.left)),
				};
			});

		// Up from the working hours the calendar opens at, to the hours above them.
		await slot(grid, words, "09:00").focus();
		for (const from of ["08:30", "08:00", "07:30", "07:00", "06:30", "06:00"]) {
			await page.keyboard.press("ArrowUp");
			await expect(slot(grid, words, from)).toBeFocused();
			expect(await covered(), `${from} at ${viewport.width}px`).toEqual({ above: 0, left: 0 });
		}
		// Back along the days from Friday, which at 390px is in view only with
		// Monday scrolled out of it, to Monday, which the hours stand beside.
		for (let back = 1; back <= 4; back++) {
			await page.keyboard.press("ArrowLeft");
			expect(await covered(), `${back} days back at ${viewport.width}px`).toEqual({
				above: 0,
				left: 0,
			});
		}
		await expect(slot(grid, await dayInWords(dayLink(grid, monday)), "06:00")).toBeFocused();
		// And along the heads, from the last day's to the first's.
		await page.keyboard.press("End");
		await expect(dayLink(grid, addDays(monday, 6))).toBeFocused();
		for (let back = 1; back <= 6; back++) {
			await page.keyboard.press("ArrowLeft");
			expect(await covered(), `${back} heads back at ${viewport.width}px`).toEqual({
				above: 0,
				left: 0,
			});
		}
		await expect(dayLink(grid, monday)).toBeFocused();
	}
});

test("by keyboard, Shift with an arrow extends the selection a slot or a day, Enter opens Track time, and Escape drops it with the focus where it started", {
	tag: "@clock",
}, async ({ page }) => {
	const { slug, day } = await personWithTime(page);
	const monday = weekBefore(day);
	const grid = await openWeek(page, slug, monday);
	const mondayWords = await dayInWords(dayLink(grid, monday));
	const tuesdayWords = await dayInWords(dayLink(grid, addDays(monday, 1)));
	const from = slot(grid, mondayWords, "09:00");

	await from.focus();
	await page.keyboard.press("Shift+ArrowDown");
	await expect(selectionSaid(page)).toHaveText(`Selected ${mondayWords}, 09:00 to 10:00, 1:00`);
	await page.keyboard.press("Shift+ArrowDown");
	await expect(selected(grid)).toContainText("09:00 to 10:30");
	await page.keyboard.press("Shift+ArrowUp");
	await expect(selected(grid)).toContainText("09:00 to 10:00");
	await page.keyboard.press("Shift+ArrowRight");
	await expect(selected(grid)).toHaveCount(2);
	await expect(selectionSaid(page)).toHaveText(
		`Selected 2 days, ${mondayWords} to ${tuesdayWords}, 09:00 to 10:00, 1:00 each`,
	);
	await expect(from).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(selected(grid)).toHaveCount(0);
	await expect(from).toBeFocused();

	// Up from the slot, and Enter: the hour before it and its own half hour.
	await page.keyboard.press("Shift+ArrowUp");
	await page.keyboard.press("Shift+ArrowUp");
	await expect(selected(grid)).toContainText("08:00 to 09:30");
	await page.keyboard.press("Enter");
	const sheet = trackSheet(page);
	await expect(sheet.getByLabel("Start")).toHaveValue("08:00");
	await expect(sheet.getByRole("textbox", { name: "Hours" })).toHaveValue("1:30");
	await focusIn(sheet);
	await page.keyboard.press("Escape");
	await expect(sheet).toBeHidden();
	// Enter with nothing selected opens the slot as before: a start, and no hours.
	await expect(from).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(sheet.getByLabel("Start")).toHaveValue("09:00");
	await expect(sheet.getByRole("textbox", { name: "Hours" })).toHaveValue("");
	await focusIn(sheet);
	await page.keyboard.press("Escape");
	await expect(sheet).toBeHidden();

	// The month: a day further with each press, Escape, then Enter.
	await openShell(page, `${organisationPath(slug)}?view=calendar&scale=month&date=${monday}`);
	const month = monthGrid(page);
	const first = dayLink(month, monday);
	await first.focus();
	await page.keyboard.press("Shift+ArrowRight");
	await page.keyboard.press("Shift+ArrowRight");
	await expect(selected(month)).toHaveCount(3);
	await expect(selectionSaid(page)).toHaveText(/^Selected 3 days, Monday .* to Wednesday /);
	await page.keyboard.press("Escape");
	await expect(selected(month)).toHaveCount(0);
	await expect(first).toBeFocused();
	await expect(page).toHaveURL(/scale=month/);
	await page.keyboard.press("Shift+ArrowRight");
	await expect(selected(month)).toHaveCount(2);
	await page.keyboard.press("Enter");
	await expect(sheet).toContainText(/2 days: Monday .* and Tuesday .*\./);
	await expect(page).toHaveURL(/scale=month/);
});

test.describe("by touch at 390px", () => {
	test.use({ viewport: COMPACT, hasTouch: true });

	test("a finger that moves at once scrolls the calendar as before; one held 300ms selects, and the calendar stays put under it; a tap is still a tap", {
		tag: "@clock",
	}, async ({ page, browserName }) => {
		test.skip(browserName !== "chromium", "The touch is sent through Chromium's protocol.");
		const { slug, day } = await personWithTime(page);
		const monday = weekBefore(day);
		const grid = await openWeek(page, slug, monday);
		const scroller = grid.locator("..");
		const words = await dayInWords(dayLink(grid, monday));
		const finger = await fingerOn(page);
		const scrolled = () => scroller.evaluate((box) => box.scrollTop);

		// One finger, moving as soon as it lands: the hours scroll, and nothing is selected.
		const noon = slot(grid, words, "12:00");
		await noon.scrollIntoViewIfNeeded();
		const swipe = await middle(noon);
		const before = await scrolled();
		// The scroll the finger starts has ended when the browser says so, after
		// the finger has lifted.
		const swiped = await scroller.evaluateHandle((box) => ({
			ended: new Promise<void>((resolve) => {
				box.addEventListener(
					"touchend",
					() => box.addEventListener("scrollend", () => resolve(), { once: true }),
					{ once: true },
				);
			}),
		}));
		await finger("touchStart", swipe);
		for (const up of [30, 60, 90, 120]) await finger("touchMove", { x: swipe.x, y: swipe.y - up });
		// The finger stops before it lifts, which throws nothing. Lifted while it
		// moves, the browser throws the hours on at a speed it reads off the times
		// of the touches, which a busy machine spaces unevenly: any distance, or
		// back the way they came. Far enough leaves noon above what shows, and
		// brought back into view from there it stops under the heads of the days,
		// where a finger rests on a head.
		await page.waitForTimeout(STILL_MS);
		await finger("touchMove", { x: swipe.x, y: swipe.y - 120 });
		await finger("touchEnd");
		await expect.poll(scrolled).toBeGreaterThan(before + 50);
		await expect(selected(grid)).toHaveCount(0);
		await expect(trackSheet(page)).toBeHidden();
		// The hours come to rest: a finger put down while they still move goes on
		// scrolling them, as in any list.
		await swiped.evaluate(({ ended }) => ended);

		// A finger at rest: after 300ms the slot under it is selected, and moving it extends the selection.
		const rest = await uncovered(noon);
		const held = await scrolled();
		await finger("touchStart", rest);
		await expect(selected(grid)).toContainText("12:00 to 12:30");
		// Two slots of half an hour down: 48px each in the week in detail.
		await finger("touchMove", { x: rest.x, y: rest.y + 48 });
		await finger("touchMove", { x: rest.x, y: rest.y + 96 });
		await expect(selected(grid)).toContainText("12:00 to 13:30");
		await expect(selectionSaid(page)).toHaveText(`Selected ${words}, 12:00 to 13:30, 1:30`);
		expect(await scrolled()).toBe(held);
		await finger("touchEnd");
		const sheet = trackSheet(page);
		await expect(sheet.getByLabel("Start")).toHaveValue("12:00");
		await expect(sheet.getByRole("textbox", { name: "Hours" })).toHaveValue("1:30");
		await focusIn(sheet);
		await page.keyboard.press("Escape");
		await expect(sheet).toBeHidden();

		// A tap opens the slot as before: a start, and no hours.
		await noon.tap();
		await expect(sheet.getByLabel("Start")).toHaveValue("12:00");
		await expect(sheet.getByRole("textbox", { name: "Hours" })).toHaveValue("");
	});

	test("a tap straight after a finger's selection has ended is a tap, not that selection's release", {
		tag: "@clock",
	}, async ({ page, browserName }) => {
		test.skip(browserName !== "chromium", "The touch is sent through Chromium's protocol.");
		const { slug, day } = await personWithTime(page);
		const monday = weekBefore(day);
		const grid = await openWeek(page, slug, monday);
		const words = await dayInWords(dayLink(grid, monday));
		const finger = await fingerOn(page);
		const noon = slot(grid, words, "12:00");
		await noon.scrollIntoViewIfNeeded();
		const rest = await uncovered(noon);

		// A selection moved a slot on, so its release is no tap and brings no click,
		// and dropped by Escape, so no sheet opens over the calendar when it ends.
		await finger("touchStart", rest);
		await expect(selected(grid)).toContainText("12:00 to 12:30");
		await finger("touchMove", { x: rest.x, y: rest.y + 48 });
		await expect(selected(grid)).toContainText("12:00 to 13:00");
		await page.keyboard.press("Escape");
		await expect(selected(grid)).toHaveCount(0);
		await finger("touchEnd");

		// At once, the finger comes down and up where it rested: the slot opens.
		await finger("touchStart", rest);
		await finger("touchEnd");
		const sheet = trackSheet(page);
		await expect(sheet.getByLabel("Start")).toHaveValue("12:00");
		await expect(sheet.getByRole("textbox", { name: "Hours" })).toHaveValue("");
	});
});

/** A selection of three days held by keyboard on the week of `monday`, then on its month: what axe scans and the screenshots show. */
async function holdOnWeek(page: Page, slug: string, monday: string) {
	const grid = await openWeek(page, slug, monday);
	await slot(grid, await dayInWords(dayLink(grid, monday)), "09:00").focus();
	for (const key of [
		"Shift+ArrowDown",
		"Shift+ArrowDown",
		"Shift+ArrowRight",
		"Shift+ArrowRight",
	]) {
		await page.keyboard.press(key);
	}
	await expect(selected(grid)).toHaveCount(3);
	await expect(selected(grid).first()).toContainText("09:00 to 10:30");
}
async function holdOnMonth(page: Page, slug: string, monday: string) {
	await openShell(page, `${organisationPath(slug)}?view=calendar&scale=month&date=${monday}`);
	const grid = monthGrid(page);
	await dayLink(grid, monday).focus();
	await page.keyboard.press("Shift+ArrowRight");
	await page.keyboard.press("Shift+ArrowRight");
	await expect(selected(grid)).toHaveCount(3);
}

/** The edges of what `target` draws, in the window. */
async function edges(target: Locator) {
	const box = await target.boundingBox();
	if (!box) throw new Error("Nothing is drawn to measure.");
	return { left: box.x, top: box.y, right: box.x + box.width, bottom: box.y + box.height };
}

for (const viewport of [COMPACT, MEDIUM]) {
	test.describe(`at ${viewport.width}px`, () => {
		test.use({ viewport, chosenScheme: "light" });

		test("the label of what is selected is two whole lines, the times and the length, in the block or beside one too short for it", async ({
			page,
		}) => {
			const { slug, day } = await personWithTime(page);
			const monday = weekBefore(day);
			/** Selects the one slot from `from` on Monday by keyboard, and measures its label. */
			const oneSlot = async (grid: Locator, from: string) => {
				await slot(grid, await dayInWords(dayLink(grid, monday)), from).focus();
				await page.keyboard.press("Shift+ArrowDown");
				await page.keyboard.press("Shift+ArrowUp");
				const block = selected(grid);
				await expect(block).toHaveCount(1);
				const label = block.locator("[data-selection-label]");
				await label.evaluate((chip) => chip.scrollIntoView({ block: "center" }));
				// Two lines show, neither wrapped nor cut: each is one line high and as wide as its text.
				const lines = label.locator("span").filter({ visible: true });
				await expect(lines).toHaveCount(2);
				for (const line of await lines.all()) {
					const fits = await line.evaluate((text) => {
						const whole = document.createRange();
						whole.selectNodeContents(text);
						return {
							oneLine: new Set([...whole.getClientRects()].map((box) => box.top)).size === 1,
							cut: text.scrollWidth > text.clientWidth || text.scrollHeight > text.clientHeight,
						};
					});
					expect(fits, (await line.textContent()) ?? "").toEqual({ oneLine: true, cut: false });
				}
				// The label is whole within its day's column, which nothing clips it to.
				const chip = await edges(label);
				const column = await edges(grid.locator(`[data-day-hours="${monday}"]`));
				expect(chip.left).toBeGreaterThanOrEqual(column.left);
				expect(chip.right).toBeLessThanOrEqual(column.right);
				expect(chip.top).toBeGreaterThanOrEqual(column.top);
				expect(chip.bottom).toBeLessThanOrEqual(column.bottom);
				return { chip, block: await edges(block), lines: await lines.allInnerTexts() };
			};

			// The compact week: an hour is 24px, too short for two lines.
			await openShell(page, `${organisationPath(slug)}?view=calendar&zoom=compact&date=${monday}`);
			const compact = weekGrid(page);
			const above = await oneSlot(compact, "09:00");
			expect(above.lines).toEqual([
				viewport === COMPACT ? "09:00–10:00" : "09:00 to 10:00",
				"1:00",
			]);
			expect(above.chip.bottom, "the label stands above its block").toBeLessThanOrEqual(
				above.block.top,
			);
			if (SHOTS) {
				mkdirSync(SHOTS, { recursive: true });
				await page.screenshot({
					path: join(SHOTS, `week-one-slot-${viewport.width}-light.png`),
				});
			}
			await page.keyboard.press("Escape");
			// At the top of the day there is no room above: it stands below.
			const below = await oneSlot(compact, "00:00");
			expect(below.chip.top, "the label stands below its block").toBeGreaterThanOrEqual(
				below.block.bottom,
			);

			// The week in detail: one slot of half an hour holds the label.
			const detailed = await openWeek(page, slug, monday);
			const inside = await oneSlot(detailed, "09:00");
			expect(inside.lines[1]).toBe("0:30");
			expect(inside.chip.top).toBeGreaterThanOrEqual(inside.block.top);
			expect(inside.chip.bottom).toBeLessThanOrEqual(inside.block.bottom);
		});
	});
}

for (const viewport of [COMPACT, MEDIUM]) {
	for (const scheme of ["light", "dark"] as const) {
		test.describe(`at ${viewport.width}px in the ${scheme} scheme`, () => {
			test.use({ viewport, chosenScheme: scheme });

			test("axe finds nothing with a selection held on the week and on the month", async ({
				page,
			}) => {
				const { slug, day } = await personWithTime(page);
				const monday = weekBefore(day);
				const shot = async (name: string) => {
					if (!SHOTS) return;
					mkdirSync(SHOTS, { recursive: true });
					await page.screenshot({
						path: join(SHOTS, `${name}-${viewport.width}-${scheme}.png`),
					});
				};

				await holdOnWeek(page, slug, monday);
				// The block's span lies over the slots under it, where axe measures no
				// contrast: it is measured here, against the paper it stands on.
				expect(
					await problems(page, [
						EMPTY_INPUT,
						PARTLY_SCROLLED_AWAY,
						DIGIT_CHANGING,
						OVER_SEVERAL_ELEMENTS,
					]),
					"week",
				).toEqual([]);
				await expect(selected(weekGrid(page))).toHaveCount(3);
				const lines = selected(weekGrid(page)).locator("[data-selection-label] span");
				for (const said of await lines.filter({ visible: true }).all()) {
					expect(await contrast(said), "the span of what is selected").toBeGreaterThanOrEqual(4.5);
				}
				if (SHOTS) {
					// Into the middle of the window, clear of the navigation at its foot.
					await selected(weekGrid(page))
						.first()
						.evaluate((block) => block.scrollIntoView({ block: "center" }));
				}
				await shot("week-selection");

				await holdOnMonth(page, slug, monday);
				expect(await problems(page), "month").toEqual([]);
				await expect(selected(monthGrid(page))).toHaveCount(3);
				await shot("month-selection");
			});

			test("axe finds nothing on the week in detail and compact, with an entry and Track time open, and the month; nothing overflows the window", async ({
				page,
			}) => {
				const { slug } = await personWithTime(page);
				// Track time opens on a slot of today, which a day off does not offer.
				await workEveryDay(page, slug);
				const overflows = () =>
					page.evaluate(
						() => document.documentElement.scrollWidth > document.documentElement.clientWidth,
					);

				for (const query of ["view=calendar", "view=calendar&zoom=compact"]) {
					await openShell(page, `${organisationPath(slug)}?${query}`);
					await expect(weekGrid(page)).toBeVisible();
					expect(await overflows(), query).toBe(false);
					expect(await calendarProblems(page), query).toEqual([]);
				}

				await todayLink(weekGrid(page)).focus();
				await page.keyboard.press("ArrowDown");
				await page.keyboard.press("Enter");
				await expect(page.getByRole("dialog")).toBeVisible();
				expect(
					await problems(page, [UNDER_AN_OVERLAY, OVER_SEVERAL_ELEMENTS, EMPTY_INPUT]),
					"with a sheet open",
				).toEqual([]);
				await focusIn(page.getByRole("dialog"));
				await page.keyboard.press("Escape");

				await openShell(page, `${organisationPath(slug)}?view=calendar&scale=month`);
				await expect(monthGrid(page)).toBeVisible();
				expect(await overflows(), "month").toBe(false);
				expect(await problems(page)).toEqual([]);
			});

			test("axe finds nothing on the month by project and on the year; nothing overflows the window", async ({
				page,
			}) => {
				const { slug, day } = await personWithTime(page);
				const overflows = () =>
					page.evaluate(
						() => document.documentElement.scrollWidth > document.documentElement.clientWidth,
					);
				const shot = async (name: string) => {
					if (!YEAR_SHOTS) return;
					mkdirSync(YEAR_SHOTS, { recursive: true });
					await page.screenshot({
						path: join(YEAR_SHOTS, `${name}-${viewport.width}-${scheme}.png`),
						fullPage: true,
					});
				};

				// The month of the day with time, so its sheet has a row; then a month with none.
				await openShell(page, `${organisationPath(slug)}?view=calendar&scale=month&date=${day}`);
				await expect(projectRows(page).getByRole("listitem")).toHaveCount(1);
				expect(await overflows(), "month").toBe(false);
				expect(await problems(page), "month").toEqual([]);
				await shot("month-by-project");

				await openShell(
					page,
					`${organisationPath(slug)}?view=calendar&scale=month&date=2030-03-01`,
				);
				await expect(page.getByText("No projects", { exact: true })).toBeVisible();
				expect(await overflows(), "empty month").toBe(false);
				expect(await problems(page), "empty month").toEqual([]);
				await shot("month-empty");

				await openShell(page, `${organisationPath(slug)}?view=calendar&scale=year&date=${day}`);
				await expect(monthRows(page).getByRole("listitem")).toHaveCount(12);
				await expect(projectRows(page).getByRole("listitem")).toHaveCount(1);
				expect(await overflows(), "year").toBe(false);
				expect(await problems(page), "year").toEqual([]);
				await shot("year");

				await openShell(page, `${organisationPath(slug)}?view=calendar&scale=year&date=2030-03-01`);
				await expect(page.getByText("No projects", { exact: true })).toBeVisible();
				expect(await overflows(), "empty year").toBe(false);
				expect(await problems(page), "empty year").toEqual([]);
				await shot("year-empty");
			});
		});
	}
}

test.describe("with reduced motion requested", () => {
	test.use({ reducedMotion: "reduce" });

	test("the selection appears and goes without movement, on the week and on the month", {
		tag: "@clock",
	}, async ({ page }) => {
		const { slug, day } = await personWithTime(page);
		const monday = weekBefore(day);
		await watchForMovement(page);
		await holdOnWeek(page, slug, monday);
		await page.keyboard.press("Escape");
		await expect(selected(weekGrid(page))).toHaveCount(0);
		expect(await movement(page), "week").toEqual([]);
		await holdOnMonth(page, slug, monday);
		await page.keyboard.press("Escape");
		await expect(selected(monthGrid(page))).toHaveCount(0);
		expect(await movement(page), "month").toEqual([]);
	});
});

test.describe("with motion allowed", () => {
	test.use({ reducedMotion: "no-preference" });

	// The same selections and the same watcher: this is what shows the test above can fail.
	test("the watcher sees the week's selection grow in", {
		tag: "@clock",
	}, async ({ page }) => {
		const { slug, day } = await personWithTime(page);
		const monday = weekBefore(day);
		await watchForMovement(page);
		await holdOnWeek(page, slug, monday);
		expect(await movement(page)).toContainEqual(
			expect.stringMatching(/scale on <span> "09:00 to 10:30/),
		);
	});
});

/** What axe says of text that a scrolled container clips. */
const PARTLY_SCROLLED_AWAY = "elmPartiallyObscured";

/**
 * What is wrong with the week calendar. It scrolls, both ways at 390px, and
 * axe cannot measure what the scroll hides: it is scanned from each corner.
 */
async function calendarProblems(page: Page): Promise<string[]> {
	const scroller = weekGrid(page).locator("..");
	const found: string[] = [];
	for (const [left, top] of [
		[0, 0],
		[1, 1],
	] as const) {
		await scroller.evaluate(
			(element, [x, y]) => {
				element.scrollLeft = x * element.scrollWidth;
				element.scrollTop = y * element.scrollHeight;
			},
			[left, top],
		);
		found.push(...(await problems(page, [EMPTY_INPUT, PARTLY_SCROLLED_AWAY, DIGIT_CHANGING])));
	}
	return found;
}
