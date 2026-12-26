import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "@playwright/test";

import { clockPath, destinationPath } from "../app/shell/destinations";
import { newPerson, ownAddress, setName, signIn, TIME_WITH_TURNS } from "./auth";
import { SIGNED_OUT } from "./auth-state";
import { EMPTY_INPUT, OVER_SEVERAL_ELEMENTS, problems, UNDER_AN_OVERLAY } from "./axe";
import { expect, openShell, test } from "./fixtures";
import { createOrganisation } from "./organisation";
import { createProject } from "./timesheet";

// Clocking in and out, in a browser (TS-143a). A sole owner finds no sign of
// clocking, says in Workspace settings that everyone clocks in and out, is
// led to Clock by the timer's control, clocks in, takes a break, clocks out
// and reads the record; then turns clocking off and finds Track time again.
// Then each screen at 390px and 1280px in both schemes, with axe. The rules
// of the clock, who is shown it, and what an organisation that does not
// clock is spared, are tested through the Worker (test/attendance,
// test/time/clocker.test.ts, test/pages/clock.test.ts).
//
// With TS143A_SHOTS set to a folder, each screen the axe test scans is also
// photographed there.

test.use({ storageState: SIGNED_OUT });
test.describe.configure({ timeout: TIME_WITH_TURNS * 3 });

test.beforeEach(async ({ context, baseURL }) => {
	await ownAddress(context, baseURL);
});

const SHOTS = process.env.TS143A_SHOTS;
const QUESTION = "Do people clock in and out?";
const IN_A_SHEET = [UNDER_AN_OVERLAY, OVER_SEVERAL_ELEMENTS, EMPTY_INPUT];

const main = (page: Page) => page.getByRole("main");
const yourClock = (page: Page) => main(page).getByRole("region", { name: "Your clock" });
/** The way to Clock that the page shows: the rail's from 600px, the floating one under it. */
const wayToClock = (page: Page, slug: string) =>
	page.locator(`a[href="${clockPath(slug)}"]:visible`).first();

/** Signs a new sole owner in, named Ada Lovelace, with one project; their organisation's slug. */
async function owner(page: Page) {
	await signIn(page, newPerson().email);
	const { slug } = await createOrganisation(page);
	await setName(page, "Ada Lovelace");
	await createProject(page, slug, "Fit-out");
	return slug;
}

/** Opens the sheet of "Do people clock in and out?" in Workspace settings. */
async function openQuestion(page: Page, slug: string) {
	await openShell(page, destinationPath(slug, "settings"));
	const ask = main(page).getByRole("button", { name: "Change whether people clock in and out" });
	await ask.scrollIntoViewIfNeeded();
	await ask.click();
	const sheet = page.getByRole("dialog", { name: QUESTION });
	await expect(sheet).toBeVisible();
	return sheet;
}

/** Answers the question: Everyone, from today, or No. */
async function answerClocking(page: Page, slug: string, answer: "Everyone" | "No") {
	const sheet = await openQuestion(page, slug);
	// The radio itself is hidden; its label is what a pointer presses.
	await sheet.getByText(answer, { exact: true }).click();
	await expect(sheet.getByRole("radio", { name: new RegExp(`^${answer}`) })).toBeChecked();
	await sheet.getByRole("button", { name: "Save" }).click();
	await expect(sheet).toBeHidden();
	await expect(main(page).getByRole("status").first()).toContainText(
		answer === "Everyone" ? "Everyone clocks in and out from" : "Clocking is off.",
	);
}

const press = (page: Page, name: string) =>
	main(page).getByRole("button", { name, exact: true }).click();

test("an owner turns clocking on, clocks in, takes a break, clocks out, and turns it off again", async ({
	page,
}) => {
	const slug = await owner(page);

	// Nothing of clocking to start with: no way to Clock, and no page.
	await openShell(page, destinationPath(slug, "projects"));
	await expect(page.locator(`a[href="${clockPath(slug)}"]`)).toHaveCount(0);
	await expect(page.getByText(QUESTION)).toHaveCount(0);
	expect((await page.request.get(clockPath(slug))).status()).toBe(404);

	await answerClocking(page, slug, "Everyone");

	// The timer's control leads to Clock now.
	await openShell(page, destinationPath(slug, "projects"));
	await wayToClock(page, slug).click();
	await expect(main(page).getByRole("heading", { level: 1, name: "Clock" })).toBeVisible();
	await expect(main(page)).toContainText("Nothing clocked today.");

	// One project: nothing to choose, one press.
	await press(page, "Clock in");
	await expect(yourClock(page)).toContainText("Clocked in");
	await expect(yourClock(page)).toContainText("Working on Fit-out");
	await expect(yourClock(page).getByRole("timer")).toBeVisible();

	await press(page, "Start break");
	await expect(yourClock(page)).toContainText("On a break");
	await expect(main(page).getByRole("button", { name: "Start break" })).toHaveCount(0);
	await press(page, "End break");
	await expect(yourClock(page)).toContainText("Clocked in");

	await press(page, "Clock out");
	await expect(yourClock(page)).toHaveCount(0);
	const records = main(page).getByRole("list", { name: "Today's clock records" });
	await expect(records.getByRole("listitem")).toHaveCount(1);
	await expect(records).toContainText("Fit-out");
	await expect(records).toContainText("Attended");
	await expect(main(page).getByRole("button", { name: "Clock in", exact: true })).toBeVisible();

	// Turned off: Track time is back, Clock is gone, and the record was not deleted.
	await answerClocking(page, slug, "No");
	await openShell(page, destinationPath(slug, "projects"));
	await expect(page.locator(`a[href="${clockPath(slug)}"]`)).toHaveCount(0);
	await expect(page.getByRole("button", { name: "Track time" }).first()).toBeVisible();
	expect((await page.request.get(clockPath(slug))).status()).toBe(404);
});

/** Scans the page, and photographs it first when shots are asked for. */
async function check(page: Page, shot: string, unmeasurable: string[] = []) {
	const found = await problems(page, unmeasurable);
	if (SHOTS) {
		mkdirSync(SHOTS, { recursive: true });
		await page.screenshot({ path: join(SHOTS, `${shot}.png`), fullPage: true });
	}
	expect(found, `problems in ${shot}`).toEqual([]);
}

for (const viewport of [
	{ width: 390, height: 844 },
	{ width: 1280, height: 800 },
]) {
	for (const colorScheme of ["light", "dark"] as const) {
		test.describe(`in a window ${viewport.width}px wide, in the ${colorScheme} scheme`, () => {
			test.use({ viewport, chosenScheme: colorScheme });

			test("axe finds nothing on the question and on Clock, out, in, on a break and after; every control is 44px", async ({
				page,
			}) => {
				const at = `${viewport.width}-${colorScheme}`;
				const slug = await owner(page);

				const question = await openQuestion(page, slug);
				await question.getByText("Everyone", { exact: true }).click();
				await expect(question.getByLabel("Everyone clocks in from")).toBeVisible();
				await check(page, `question-${at}`, IN_A_SHEET);
				await page.keyboard.press("Escape");
				await expect(question).toBeHidden();
				await answerClocking(page, slug, "Everyone");
				await check(page, `settings-${at}`);

				await openShell(page, clockPath(slug));
				// Under 600px the floating way to Clock is not drawn over Clock itself.
				if (viewport.width < 600) {
					await expect(page.locator(`a[href="${clockPath(slug)}"]:visible`)).toHaveCount(0);
				}
				await check(page, `clock-out-${at}`);

				await press(page, "Clock in");
				await expect(yourClock(page)).toContainText("Clocked in");
				await check(page, `clock-in-${at}`);
				for (const button of await main(page).getByRole("button").all()) {
					const box = await button.boundingBox();
					expect(box?.height, (await button.textContent()) ?? "").toBeGreaterThanOrEqual(44);
				}
				const way = await wayToClock(page, slug).boundingBox();
				expect(way?.height).toBeGreaterThanOrEqual(44);

				await press(page, "Start break");
				await expect(yourClock(page)).toContainText("On a break");
				await check(page, `clock-break-${at}`);

				await press(page, "Clock out");
				await expect(
					main(page).getByRole("list", { name: "Today's clock records" }).getByRole("listitem"),
				).toHaveCount(1);
				await check(page, `clock-after-${at}`);
			});
		});
	}
}
