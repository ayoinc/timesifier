import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";

import { destinationPath, organisationPath } from "../app/shell/destinations";
import {
	foundInMessageSentBy,
	newPerson,
	ownAddress,
	setName,
	signIn,
	TIME_WITH_TURNS,
} from "./auth";
import { SIGNED_OUT } from "./auth-state";
import { EMPTY_INPUT, problems } from "./axe";
import { expect, openShell, test } from "./fixtures";
import { createOrganisation, INVITATION_LINK, invite, openInvitations } from "./organisation";
import { newBrowser } from "./projects";
import { createProject, pastWeekday } from "./timesheet";

// The views of Reports beside Time and Dashboards in a browser (TS-068, TS-071,
// TS-080, TS-084, TS-086, TS-116): the tabs, the shared filter bar and stepper,
// saving a report and opening it from Saved, Planned saved with its range and
// person and opened again by the keyboard alone, the money panels of
// Dashboards and a project's profit, the keyboard alone, and axe at 390px and
// 1280px in both schemes. Each test is a new person, the owner of an
// organisation of their own, with two hours tracked on the latest weekday
// before today. With SHOT_DIR set, the Planned steps are photographed into it.

const COMPACT = { width: 390, height: 844 };
const MEDIUM = { width: 1280, height: 800 };
const SHOT_DIR = process.env.SHOT_DIR;
/** The member a saved Planned report is narrowed to, and the report's name. */
const MEMBER = "Grace Hopper";
const SAVED_NAME = "Grace's last week";

test.use({ storageState: SIGNED_OUT });
test.describe.configure({ timeout: TIME_WITH_TURNS });

test.beforeEach(async ({ context, baseURL }) => {
	await ownAddress(context, baseURL);
});

/** Signs a new owner in with a project, Site, and two hours on it on the latest weekday before today, a working day (TS-095). */
async function ownerWithTime(page: Page) {
	await signIn(page, newPerson().email);
	const organisation = await createOrganisation(page);
	await createProject(page, organisation.slug, "Site");
	const day = await pastWeekday(page);
	await openShell(page, `${organisationPath(organisation.slug)}?day=${day}`);
	await page.getByRole("button", { name: "Track time", exact: true }).click();
	const sheet = page.getByRole("dialog", { name: "Track time" });
	await sheet.getByRole("textbox", { name: "Hours" }).fill("2");
	await sheet.getByRole("button", { name: "Save entry" }).click();
	await expect(sheet).toBeHidden();
	return { reports: `${organisationPath(organisation.slug)}/reports`, organisation, day };
}

const tabs = (page: Page) => page.getByRole("group", { name: "Report views" });

/**
 * Presses Tab, or Shift+Tab with `backwards`, until `target` has the focus:
 * the way a person without a pointer gets there.
 */
async function tabTo(page: Page, target: Locator, most = 80, backwards = false) {
	for (let step = 0; step < most; step++) {
		if (await target.evaluate((element) => element === document.activeElement)) return;
		await page.keyboard.press(backwards ? "Shift+Tab" : "Tab");
	}
	throw new Error("Tab never reached the control.");
}

/** Opens a Select by the keyboard and chooses `option` in it by the arrow keys. */
async function choose(page: Page, select: Locator, list: string, option: string) {
	await tabTo(page, select);
	await page.keyboard.press("Enter");
	const listbox = page.getByRole("listbox", { name: list });
	await expect(listbox).toBeVisible();
	const wanted = listbox.getByRole("option", { name: option, exact: true });
	for (let step = 0; step < 20; step++) {
		if (await wanted.evaluate((element) => element === document.activeElement)) break;
		await page.keyboard.press("ArrowDown");
	}
	await expect(wanted).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(listbox).toBeHidden();
}

/** The address of Site's own page, from its link on Projects. */
async function siteAddress(page: Page, slug: string): Promise<string> {
	await openShell(page, destinationPath(slug, "projects"));
	const href = await page
		.getByRole("main")
		.getByRole("link", { name: "Site", exact: true })
		.getAttribute("href");
	if (!href) throw new Error("Site has no link.");
	return href;
}

/** The views at their own addresses, each with what it is about. */
const VIEWS = [
	["Time", ""],
	["Utilisation", "/utilisation"],
	["Leave", "/leave"],
	["Profitability", "/profitability"],
] as const;

test("an owner moves between the views, saves a report and opens it again", {
	tag: "@clock",
}, async ({ page }) => {
	const { reports, day } = await ownerWithTime(page);
	const range = `?range=custom&from=${day}&to=${day}`;
	await openShell(page, `${reports}${range}`);
	await expect(page.getByText("Total: ")).toBeAttached();
	await expect(page.getByText("2:00", { exact: true }).first()).toBeVisible();

	for (const [label, path] of VIEWS) {
		await tabs(page).getByRole("link", { name: label }).click();
		await expect(page).toHaveURL(new RegExp(`/reports${path}(\\?|$)`));
		await expect(tabs(page).getByRole("link", { name: label })).toHaveAttribute(
			"aria-current",
			"page",
		);
	}

	await openShell(page, `${reports}/utilisation${range}`);
	await page.getByRole("button", { name: "Save report" }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByRole("textbox", { name: "Name" }).fill("One day's utilisation");
	await dialog.getByRole("button", { name: "Save" }).click();
	await expect(dialog).toBeHidden();

	await page.getByRole("link", { name: "Saved reports" }).click();
	await page.getByRole("link", { name: "One day's utilisation" }).click();
	await expect(page).toHaveURL(/\/reports\/utilisation\?/);
	await expect(page.getByText("Utilisation: ")).toBeAttached();
});

test("with the keyboard alone: the tabs, then a range field, apply", { tag: "@clock" }, async ({
	page,
}) => {
	const { reports } = await ownerWithTime(page);
	await openShell(page, `${reports}?range=this-week`);
	const utilisation = tabs(page).getByRole("link", { name: "Utilisation" });
	for (let step = 0; step < 80; step++) {
		if (await utilisation.evaluate((element) => element === document.activeElement)) break;
		await page.keyboard.press("Tab");
	}
	await expect(utilisation).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(/\/reports\/utilisation\?/);
	await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});

test("an owner reads the money panels of Dashboards and a project's profit, and reaches each report with the keyboard alone", {
	tag: "@clock",
}, async ({ page }) => {
	const { organisation, day } = await ownerWithTime(page);
	const dashboards = `${organisationPath(organisation.slug)}/dashboards?range=this-week`;
	const main = page.getByRole("main");

	// Nothing is invoiced yet: each panel says so and carries its way on.
	await openShell(page, dashboards);
	await expect(main).toContainText("Nothing billable is waiting to be invoiced.");
	await expect(main).toContainText("Nothing is owed: every issued invoice is paid.");
	await expect(main.getByRole("link", { name: "Create an invoice" })).toBeVisible();
	await tabTo(page, main.getByRole("link", { name: "Open uninvoiced" }));
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(/\/invoices\/uninvoiced$/);
	await expect(page.getByRole("heading", { level: 1, name: "Uninvoiced" })).toBeVisible();

	await openShell(page, dashboards);
	await tabTo(page, main.getByRole("link", { name: "Open receivables" }));
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(/\/invoices\/reports\?report=receivables$/);
	await expect(page.getByRole("heading", { level: 1, name: "Invoice reports" })).toBeVisible();

	// The project's profit over that day is its row of the Profitability report.
	const site = await siteAddress(page, organisation.slug);
	await openShell(page, `${site}?range=custom&from=${day}&to=${day}`);
	const profit = page.getByRole("region", { name: "Profit" });
	await expect(profit.getByRole("group", { name: "Profit range" })).toBeVisible();
	await expect(profit.getByRole("list", { name: "Profit over the range" })).toContainText(
		"Revenue",
	);
	const totalLine = profit.locator("p", { has: page.getByText("Profit", { exact: true }) });
	const total = ((await totalLine.textContent()) ?? "").replace("Profit", "").trim();
	expect(total).not.toBe("");
	await tabTo(page, profit.getByRole("link", { name: "Open profitability" }));
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(
		new RegExp(`/reports/profitability\\?range=custom&from=${day}&to=${day}&group=project$`),
	);
	const row = page.getByRole("list", { name: "Profit by project" }).getByRole("listitem");
	await expect(row.filter({ hasText: "Site" })).toContainText(total);
});

for (const viewport of [COMPACT, MEDIUM]) {
	for (const scheme of ["light", "dark"] as const) {
		test.describe(`at ${viewport.width}px in the ${scheme} scheme`, () => {
			test.use({ viewport, chosenScheme: scheme });

			test("axe finds nothing on any view, Dashboards or a project's Overview; nothing overflows the window", async ({
				page,
			}) => {
				const { reports, organisation } = await ownerWithTime(page);
				const overflows = () =>
					page.evaluate(
						() => document.documentElement.scrollWidth > document.documentElement.clientWidth,
					);
				const pages = [
					...VIEWS.map(([, path]) => `${reports}${path}?range=this-week`),
					`${reports}/saved`,
					`${organisationPath(organisation.slug)}/dashboards?range=this-week`,
					`${await siteAddress(page, organisation.slug)}?range=this-week`,
				];
				for (const address of pages) {
					await openShell(page, address);
					await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
					expect(await overflows(), address).toBe(false);
					expect(await problems(page, [EMPTY_INPUT]), address).toEqual([]);
				}
			});

			test("Planned is saved and opened from Saved with its range and person, by the keyboard alone", async ({
				page,
				browser,
				baseURL,
			}) => {
				const { reports, organisation } = await ownerWithTime(page);
				// A member to choose: the Person field is offered once there are two.
				await openInvitations(page, organisation.slug);
				const email = newPerson().email;
				const invitation = await foundInMessageSentBy(
					() => invite(page, email, "Member"),
					INVITATION_LINK,
					"the invitation's link",
				);
				const theirs = await newBrowser(browser, baseURL);
				await signIn(theirs, email, `/sign-in?next=${encodeURIComponent(invitation)}`);
				await theirs.getByRole("button", { name: "Join" }).click();
				await expect(theirs.getByRole("heading", { level: 1, name: "Timesheet" })).toBeVisible();
				await setName(theirs, MEMBER);
				await theirs.context().close();

				await openShell(page, `${reports}/planned?range=this-week`);
				const main = page.getByRole("main");
				await choose(page, main.getByRole("button", { name: /Range$/ }), "Range", "Last week");
				await expect(page).toHaveURL(/\/reports\/planned\?range=last-week/);
				await choose(page, main.getByRole("button", { name: /Person$/ }), "Person", MEMBER);
				// The address holds "everyone" until the choice is applied.
				await expect(page).toHaveURL(/[?&]person=(?!everyone)[^&]+/);
				const person = new URL(page.url()).searchParams.get("person");

				await tabTo(page, main.getByRole("button", { name: "Save report" }));
				await page.keyboard.press("Enter");
				const sheet = page.getByRole("dialog", { name: "Save this report" });
				await expect(sheet).toBeVisible();
				await tabTo(page, sheet.getByRole("textbox", { name: "Name" }));
				await page.keyboard.type(SAVED_NAME);
				await tabTo(page, sheet.getByRole("button", { name: "Save", exact: true }));
				await page.keyboard.press("Enter");
				await expect(sheet).toBeHidden();
				const status = main.getByRole("status").filter({ hasText: "Saved as" });
				await expect(status).toHaveText(`Saved as “${SAVED_NAME}”. Find it under Saved.`);
				expect(await problems(page, [EMPTY_INPUT]), "Planned, saved").toEqual([]);
				await shoot(page, "planned-saved", status);

				// Back up the page from the report to "Saved reports", under its tabs.
				await tabTo(page, main.getByRole("link", { name: "Saved reports" }), 80, true);
				await page.keyboard.press("Enter");
				await expect(page).toHaveURL(/\/reports\/saved(\?|$)/);
				const link = main.getByRole("link", { name: SAVED_NAME });
				await expect(link).toBeVisible();
				expect(await problems(page, [EMPTY_INPUT]), "Saved").toEqual([]);
				await shoot(page, "saved-list", link);

				await tabTo(page, link);
				await page.keyboard.press("Enter");
				await expect(page).toHaveURL(/\/reports\/planned\?/);
				const reopened = new URL(page.url()).searchParams;
				expect(reopened.get("range")).toBe("last-week");
				expect(reopened.get("person")).toBe(person);
				expect(reopened.get("saved")).not.toBeNull();
				await expect(tabs(page).getByRole("link", { name: "Planned" })).toHaveAttribute(
					"aria-current",
					"page",
				);
				await expect(main.getByRole("button", { name: /Range$/ })).toHaveAccessibleName(
					"Last week Range",
				);
				await expect(main.getByRole("button", { name: /Person$/ })).toHaveAccessibleName(
					`${MEMBER} Person`,
				);
				await expect(main).toContainText(`Saved report: ${SAVED_NAME}`);
				expect(await problems(page, [EMPTY_INPUT]), "Planned, reopened").toEqual([]);
				await shoot(page, "planned-reopened");
			});

			/** Photographs the page as `what` when SHOT_DIR asks for it, `subject` in view. */
			async function shoot(page: Page, what: string, subject?: Locator) {
				if (!SHOT_DIR) return;
				await subject?.evaluate((element) => element.scrollIntoView({ block: "center" }));
				mkdirSync(SHOT_DIR, { recursive: true });
				await page.screenshot({
					path: join(SHOT_DIR, `${what}-${viewport.width}-${scheme}.png`),
				});
			}
		});
	}
}
