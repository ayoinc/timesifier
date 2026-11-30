import { setTimeout as delay } from "node:timers/promises";

import type { Locator, Page, Route } from "@playwright/test";

import { organisationPath } from "../app/shell/destinations";
import { newPerson, ownAddress, signIn, TIME_WITH_TURNS } from "./auth";
import { SIGNED_OUT } from "./auth-state";
import { EMPTY_INPUT, OVER_SEVERAL_ELEMENTS, problems, UNDER_AN_OVERLAY } from "./axe";
import { expect, openShell, test } from "./fixtures";
import { createOrganisation, expectRefusal } from "./organisation";
import { afternoonZone, createProject, workEveryDay } from "./timesheet";

// A sheet closes when its save is answered, not when the page has been read
// again after it. The Track time sheet once stayed open, Save disabled, while
// the page's reload took longer than the save (CI run 45970756886): an entry
// that was saved looked stuck. Here the reload is held back four seconds, and
// the sheet must be gone, with its snackbar, long before it lands; the entry
// joins the page when it does. A refusal keeps the sheet open, says why, and
// gives Save back. Each test is a new person with an organisation of their own,
// and uses the keyboard only.

const COMPACT = { width: 390, height: 844 };
const MEDIUM = { width: 1280, height: 800 };
/** How long the page's reload after the save is held back. */
const RELOAD_HELD_MS = 4_000;
/** How soon after the save's answer the sheet must have gone. */
const CLOSES_WITHIN_MS = 1_500;

// Hours are tracked on a past weekday, which has had room for them (W08).
test.use({ storageState: SIGNED_OUT, timezoneId: afternoonZone() });
test.describe.configure({ timeout: TIME_WITH_TURNS });

test.beforeEach(async ({ context, baseURL }) => {
	await ownAddress(context, baseURL);
});

/** A new person's organisation with a project, Site, that works every day of the week. */
async function trackingOrganisation(page: Page) {
	await signIn(page, newPerson().email);
	const organisation = await createOrganisation(page);
	await createProject(page, organisation.slug, "Site");
	await workEveryDay(page, organisation.slug);
	return organisation;
}

/** The latest weekday before today, as the address writes it: no weekend's overtime (TS-095). */
function pastWeekday(page: Page): Promise<string> {
	return page.evaluate(() => {
		const at = new Date();
		do at.setDate(at.getDate() - 1);
		while (at.getDay() === 0 || at.getDay() === 6);
		const pad = (n: number) => String(n).padStart(2, "0");
		return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
	});
}

/** Presses Tab until `target` has the focus, as a person with a keyboard would. */
async function tabTo(page: Page, target: Locator, most = 80) {
	for (let presses = 0; presses < most; presses++) {
		if (await target.evaluate((element) => element === document.activeElement)) return;
		await page.keyboard.press("Tab");
	}
	await expect(target).toBeFocused();
}

/**
 * Holds every read of a page's data (`.data`, GET) back by `RELOAD_HELD_MS`
 * from when `hold.start()` is called: the page's reload after a save. The save
 * itself, a POST, goes at once. `held` counts the reads held back.
 */
async function holdReloads(page: Page) {
	let holding = false;
	const state = { held: 0 };
	await page.route(
		(url) => url.pathname.endsWith(".data"),
		async (route: Route) => {
			if (!holding || route.request().method() !== "GET") return route.fallback();
			state.held++;
			await delay(RELOAD_HELD_MS);
			await route.fallback().catch(() => {});
		},
	);
	return {
		start: () => {
			holding = true;
		},
		get held() {
			return state.held;
		},
	};
}

/** The answer to the Track time save: a POST of the page's data. */
const saveAnswer = (page: Page) =>
	page.waitForResponse(
		(response) =>
			response.request().method() === "POST" && new URL(response.url()).pathname.endsWith(".data"),
	);

const main = (page: Page) => page.getByRole("main");
const trackSheet = (page: Page) => page.getByRole("dialog", { name: "Track time" });
const emptyDayTrackTime = (page: Page) =>
	main(page).getByRole("button", { name: /^Track time on / });
const entryRows = (page: Page) =>
	main(page).getByRole("list", { name: "Entries" }).getByRole("listitem");
const snackbar = (page: Page) => page.locator("[data-snackbar]");

/** Opens Track time from the empty day's own action, and types the description and hours. */
async function fillTrackTime(page: Page, what: string, hours: string) {
	await tabTo(page, emptyDayTrackTime(page));
	await page.keyboard.press("Enter");
	const sheet = trackSheet(page);
	await expect(sheet.getByRole("combobox", { name: "Project" })).toBeFocused();
	await expect(sheet.getByRole("combobox", { name: "Project" })).toHaveValue("Site");
	await tabTo(page, sheet.getByRole("textbox", { name: "Description" }));
	await page.keyboard.type(what);
	await tabTo(page, sheet.getByRole("textbox", { name: "Hours" }));
	await page.keyboard.type(hours);
	await expect(sheet.getByRole("button", { name: "Save entry" })).toBeEnabled();
}

for (const viewport of [COMPACT, MEDIUM]) {
	for (const scheme of ["light", "dark"] as const) {
		test.describe(`at ${viewport.width}px in the ${scheme} scheme`, () => {
			test.use({ viewport, chosenScheme: scheme });

			test("Track time closes and says Entry saved. when the save answers, while the page is still being read again", async ({
				page,
			}) => {
				const { slug } = await trackingOrganisation(page);
				const day = await pastWeekday(page);
				await openShell(page, `${organisationPath(slug)}?day=${day}`);
				await expect(entryRows(page)).toHaveCount(0);
				const hold = await holdReloads(page);

				await fillTrackTime(page, "Drawings", "2");
				const sheet = trackSheet(page);
				const answered = saveAnswer(page);
				hold.start();
				await page.keyboard.press("Enter");
				expect((await answered).status()).toBe(200);
				const answeredAt = Date.now();

				// Closed, and said, well before the reload lands.
				await expect(sheet).toBeHidden({ timeout: CLOSES_WITHIN_MS });
				const hiddenAfter = Date.now() - answeredAt;
				test.info().annotations.push({
					type: "sheet hidden after the save's answer",
					description: `${hiddenAfter} ms`,
				});
				await expect(snackbar(page)).toContainText("Entry saved.", {
					timeout: CLOSES_WITHIN_MS - hiddenAfter,
				});
				// The reload is still held back: the page has not changed yet.
				expect(hold.held).toBeGreaterThan(0);
				await expect(entryRows(page)).toHaveCount(0);

				// Then the reload lands, and the entry with it.
				await expect(entryRows(page)).toHaveCount(1, { timeout: RELOAD_HELD_MS + 5_000 });
				await expect(entryRows(page).first()).toContainText("Drawings");
				await expect(entryRows(page).first()).toContainText("2:00");
				// The empty day's Track time went with the reload; the focus is the page's heading.
				await expect(page.getByRole("heading", { level: 1, name: "Timesheet" })).toBeFocused();
				await page.unrouteAll({ behavior: "ignoreErrors" });

				expect(await problems(page, [EMPTY_INPUT]), "the saved entry, with its snackbar").toEqual(
					[],
				);
			});

			test("a refused save keeps Track time open, says why, and gives Save back", async ({
				page,
				refusals,
			}) => {
				const { slug } = await trackingOrganisation(page);
				const day = await pastWeekday(page);
				await openShell(page, `${organisationPath(slug)}?day=${day}`);
				const hold = await holdReloads(page);

				// More than a day has: the server refuses it, 400, which Chromium logs.
				expectRefusal(refusals, `${organisationPath(slug)}.data`, 400);
				await fillTrackTime(page, "Drawings", "25");
				const sheet = trackSheet(page);
				const save = sheet.getByRole("button", { name: "Save entry" });
				const refused = saveAnswer(page);
				hold.start();
				await page.keyboard.press("Enter");
				expect((await refused).ok()).toBe(false);

				await expect(sheet.getByRole("alert")).toHaveText(
					"Type hours as 1.5 or 1:30, at most 24.",
					{
						timeout: CLOSES_WITHIN_MS,
					},
				);
				await expect(sheet).toBeVisible();
				await expect(save).toBeEnabled();
				await expect(save).not.toHaveAttribute("aria-disabled", "true");
				await expect(snackbar(page)).toHaveCount(0);
				expect(
					await problems(page, [UNDER_AN_OVERLAY, OVER_SEVERAL_ELEMENTS]),
					"the refusal in the sheet",
				).toEqual([]);

				// The hours put right, the same sheet saves, and closes on that answer.
				await tabTo(page, sheet.getByRole("textbox", { name: "Hours" }));
				await page.keyboard.press("ControlOrMeta+A");
				await page.keyboard.type("2");
				const answered = saveAnswer(page);
				await page.keyboard.press("Enter");
				expect((await answered).status()).toBe(200);
				await expect(sheet).toBeHidden({ timeout: CLOSES_WITHIN_MS });
				await expect(snackbar(page)).toContainText("Entry saved.");
				await expect(entryRows(page)).toHaveCount(1, { timeout: RELOAD_HELD_MS + 5_000 });
			});
		});
	}
}
