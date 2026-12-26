import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "@playwright/test";

import { destinationPath, organisationPath, sitesPath } from "../app/shell/destinations";
import { newPerson, ownAddress, setName, signIn, TIME_WITH_TURNS } from "./auth";
import { SIGNED_OUT } from "./auth-state";
import { EMPTY_INPUT, OVER_SEVERAL_ELEMENTS, problems, UNDER_AN_OVERLAY } from "./axe";
import { expect, openShell, test } from "./fixtures";
import { createOrganisation, expectRefusal } from "./organisation";
import { createProject, mondayOf, pastWeekday, zoneIsTheBrowsers } from "./timesheet";

// Sites and labour cost by site, in a browser (TS-140). A sole owner finds no
// sign of sites, says in Workspace settings that people work at them, adds a
// site, links a project to it, tracks time on the project and reads what the
// site cost on Reports. Then the same at 390px and 1280px in both schemes,
// with axe on each new screen. Who may do what, and what an organisation with
// sites off is spared, are tested through the Worker (test/pages/sites.test.ts,
// test/pages/workspace.test.ts, test/reports/sums.test.ts).
//
// With TS140_SHOTS set to a folder, each screen the axe test scans is also
// photographed there.

test.use({ storageState: SIGNED_OUT });
test.describe.configure({ timeout: TIME_WITH_TURNS * 3 });

test.beforeEach(async ({ context, baseURL }) => {
	await ownAddress(context, baseURL);
});

const SHOTS = process.env.TS140_SHOTS;
const NAME = "Ada Lovelace";
const PROJECT = "Fit-out";
const IN_A_SHEET = [UNDER_AN_OVERLAY, OVER_SEVERAL_ELEMENTS, EMPTY_INPUT];

const main = (page: Page) => page.getByRole("main");
const said = (page: Page) => main(page).getByRole("status").first();

/** Signs a new sole owner in, named Ada Lovelace, with a project; their organisation's slug. */
async function owner(page: Page) {
	await signIn(page, newPerson().email);
	const { slug } = await createOrganisation(page);
	await setName(page, NAME);
	await createProject(page, slug, PROJECT);
	return slug;
}

/** Answers "Do people work at sites?" in Workspace settings. */
async function answerSites(page: Page, slug: string, answer: "Yes" | "No") {
	await openShell(page, destinationPath(slug, "settings"));
	await main(page).getByRole("button", { name: "Change whether people work at sites" }).click();
	const sheet = page.getByRole("dialog", { name: "Do people work at sites?" });
	// The radio itself is hidden; its label is what a pointer presses.
	await sheet.getByText(answer, { exact: true }).click();
	await expect(sheet.getByRole("radio", { name: new RegExp(`^${answer}`) })).toBeChecked();
	await sheet.getByRole("button", { name: "Save" }).click();
	await expect(sheet).toBeHidden();
	await expect(said(page)).toContainText(
		answer === "Yes" ? "People work at sites now." : "Sites are off.",
	);
}

/** Opens the Add a site sheet on Sites. */
async function openAddSite(page: Page, slug: string) {
	await openShell(page, sitesPath(slug));
	await main(page).getByRole("button", { name: "Add site" }).click();
	const sheet = page.getByRole("dialog", { name: "Add a site" });
	await expect(sheet).toBeVisible();
	return sheet;
}

/** Adds the site Leeds, with a code and an address. */
async function addLeeds(page: Page, slug: string) {
	const sheet = await openAddSite(page, slug);
	await sheet.getByLabel("Site name").fill("Leeds");
	await sheet.getByLabel("Code", { exact: true }).fill("LDS");
	await sheet.getByLabel("Address").fill("1 Wharf Street");
	await sheet.getByLabel("Postcode").fill("LS1 4AP");
	await sheet.getByRole("button", { name: "Add the site" }).click();
	await expect(sheet).toBeHidden();
	await expect(said(page)).toHaveText("Site added: Leeds.");
}

/** Opens the sheet of the projects worked at Leeds, from the site's own sheet. */
async function openProjectsOfLeeds(page: Page) {
	await page
		.getByRole("list", { name: "Active sites" })
		.getByRole("button", { name: "LDS · Leeds" })
		.click();
	const change = page.getByRole("dialog", { name: "Change Leeds" });
	await change.getByRole("button", { name: "Change projects" }).click();
	const sheet = page.getByRole("dialog", { name: "Projects worked at Leeds" });
	await expect(sheet).toBeVisible();
	return sheet;
}

/** Links the project to Leeds. */
async function linkProject(page: Page) {
	const sheet = await openProjectsOfLeeds(page);
	const box = sheet.getByRole("checkbox", { name: PROJECT });
	await box.focus();
	await page.keyboard.press("Space");
	await expect(box).toBeChecked();
	await sheet.getByRole("button", { name: "Save" }).click();
	await expect(sheet).toBeHidden();
	await expect(said(page)).toHaveText("1 project is worked at Leeds.");
	await expect(page.getByRole("list", { name: "Active sites" })).toContainText(PROJECT);
}

/** Sets the owner's cost rate to £45.00 an hour from the start of the year, on Profitability's Cost rates. */
async function costFortyFive(page: Page, slug: string) {
	await openShell(page, `${organisationPath(slug)}/reports/profitability#cost-rates`);
	await main(page)
		.getByRole("button", { name: `Set rate for ${NAME}` })
		.click();
	const sheet = page.getByRole("dialog", { name: `Cost rate for ${NAME}` });
	await sheet.getByRole("textbox", { name: /^An hour, in / }).fill("45.00");
	// From before the day the time is tracked on, which has passed.
	const today = await sheet.getByLabel("From").inputValue();
	await sheet.getByLabel("From").fill(`${Number(today.slice(0, 4)) - 1}-01-01`);
	await sheet.getByRole("button", { name: "Set rate" }).click();
	await expect(sheet).toBeHidden();
	await expect(
		page.getByRole("list", { name: "Cost rates by person" }).getByRole("listitem").filter({
			hasText: NAME,
		}),
	).toContainText("£45.00 an hour");
}

/** Tracks two hours on the project on a weekday that has passed; the Monday of its week. */
async function trackTwoHours(page: Page, slug: string): Promise<string> {
	await zoneIsTheBrowsers(page, slug);
	const day = await pastWeekday(page);
	await openShell(page, `${organisationPath(slug)}?day=${day}`);
	await main(page).getByRole("button", { name: "Track time", exact: true }).click();
	const sheet = page.getByRole("dialog", { name: "Track time" });
	// The project has one site, so nothing asks which.
	await expect(sheet.getByRole("button", { name: /^Site/ })).toHaveCount(0);
	await sheet.getByRole("textbox", { name: "Description" }).fill("Plastering");
	await sheet.getByRole("textbox", { name: "Hours" }).fill("2");
	await sheet.getByRole("button", { name: "Save entry" }).click();
	await expect(sheet).toBeHidden();
	await expect(page.getByRole("list", { name: "Entries" })).toContainText("Plastering");
	return mondayOf(day);
}

/** Reports for the week of `monday`, grouped by site. */
function bySite(slug: string, monday: string) {
	return `${destinationPath(slug, "reports")}?range=week&from=${monday}&group=site`;
}

test("an owner adds a site, links a project, and reads its cost", async ({ page, refusals }) => {
	const slug = await owner(page);

	// Sites are off: Reports offers no Site, and the Sites page is not there.
	await openShell(page, destinationPath(slug, "reports"));
	await expect(main(page).getByRole("button", { name: /^Site/ })).toHaveCount(0);
	expectRefusal(refusals, sitesPath(slug), 404);
	await page.goto(sitesPath(slug));
	await expect(page.getByText("There is no page at this address")).toBeVisible();

	await answerSites(page, slug, "Yes");
	await main(page).getByRole("link", { name: "Sites", exact: true }).click();
	await expect(page).toHaveURL(sitesPath(slug));
	await expect(page.getByRole("heading", { level: 2, name: "No sites yet" })).toBeVisible();

	await addLeeds(page, slug);
	const sites = page.getByRole("list", { name: "Active sites" });
	await expect(sites).toContainText("LDS · Leeds");
	await expect(sites).toContainText("1 Wharf Street, LS1 4AP");
	await linkProject(page);

	await costFortyFive(page, slug);
	const monday = await trackTwoHours(page, slug);

	await openShell(page, bySite(slug, monday));
	await expect(main(page).getByRole("list", { name: "Time by site" })).toContainText(
		/LDS · Leeds\s*2:00/,
	);
	const cost = main(page).getByRole("list", { name: "Labour cost by site" });
	await expect(cost).toContainText("LDS · Leeds");
	// Two hours at £45.00 an hour.
	await expect(cost).toContainText("£90.00");
	await expect(main(page)).toContainText(/Total labour cost\s*£90\.00/);

	// Turned off again, the report is by project and names no site; on again, the cost is as it was.
	await answerSites(page, slug, "No");
	await openShell(page, bySite(slug, monday));
	await expect(main(page)).toContainText(`By project`);
	await expect(main(page)).not.toContainText("Leeds");
	await answerSites(page, slug, "Yes");
	await openShell(page, bySite(slug, monday));
	await expect(main(page).getByRole("list", { name: "Labour cost by site" })).toContainText(
		"£90.00",
	);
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

			test("axe finds nothing on the question, Sites, its sheets, and a site's cost on Reports", async ({
				page,
			}) => {
				const at = `${viewport.width}-${colorScheme}`;
				const slug = await owner(page);

				// The question in How you work, and its sheet.
				await openShell(page, destinationPath(slug, "settings"));
				const ask = main(page).getByRole("button", {
					name: "Change whether people work at sites",
				});
				await ask.scrollIntoViewIfNeeded();
				await ask.click();
				const question = page.getByRole("dialog", { name: "Do people work at sites?" });
				await expect(question).toBeVisible();
				await check(page, `question-${at}`, IN_A_SHEET);
				await page.keyboard.press("Escape");
				await expect(question).toBeHidden();
				await answerSites(page, slug, "Yes");
				await check(page, `settings-${at}`);

				// Sites with none yet, and the sheet that adds one.
				const add = await openAddSite(page, slug);
				await check(page, `add-site-${at}`, IN_A_SHEET);
				await page.keyboard.press("Escape");
				await expect(add).toBeHidden();
				await check(page, `sites-empty-${at}`);

				// The list with a site, and the sheet of its projects.
				await addLeeds(page, slug);
				await linkProject(page);
				// The search by name has nothing typed in it.
				await check(page, `sites-${at}`, [EMPTY_INPUT]);
				const projects = await openProjectsOfLeeds(page);
				await check(page, `site-projects-${at}`, IN_A_SHEET);
				await page.keyboard.press("Escape");
				await expect(projects).toBeHidden();

				// Reports by site, with what the site cost.
				await costFortyFive(page, slug);
				const monday = await trackTwoHours(page, slug);
				await openShell(page, bySite(slug, monday));
				const cost = main(page).getByRole("list", { name: "Labour cost by site" });
				await expect(cost).toContainText("£90.00");
				await cost.scrollIntoViewIfNeeded();
				await check(page, `cost-by-site-${at}`);
			});
		});
	}
}
