import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { destinationPath, organisationPath } from "../app/shell/destinations";
import { newPerson, ownAddress, setName, signIn, TIME_WITH_TURNS } from "./auth";
import { SIGNED_OUT } from "./auth-state";
import { EMPTY_INPUT, OVER_SEVERAL_ELEMENTS, problems, UNDER_AN_OVERLAY } from "./axe";
import { expect, openShell, test } from "./fixtures";
import { createOrganisation } from "./organisation";

// The cost rate a contract sets, in a browser (TS-098d). A sole owner sets
// the employer on-cost on Profitability's Cost rates by the keyboard alone,
// gives themselves a contract with a cost rate of its own, and Cost rates
// then shows that rate as from the contract, with no Set rate beside it. Then
// axe at 390px and 1280px in both schemes on Cost rates, its on-cost sheet,
// and the Change sheet with its cost rate. What each role may read and do is
// tested through the Worker (test/pages/report-views.test.ts, "Cost rates
// from a contract"; test/pages/contracts.test.ts).
//
// With TS098D_SHOTS set to a folder, each view the axe test scans is also
// photographed there.

test.use({ storageState: SIGNED_OUT });
test.describe.configure({ timeout: TIME_WITH_TURNS * 2 });

test.beforeEach(async ({ context, baseURL }) => {
	await ownAddress(context, baseURL);
});

const SHOTS = process.env.TS098D_SHOTS;
const NAME = "Ada Lovelace";

const main = (page: Page) => page.getByRole("main");

/** Presses Tab until `target` has the focus. */
async function tabTo(page: Page, target: Locator, most = 120) {
	for (let step = 0; step < most; step++) {
		if (await target.evaluate((element) => element === document.activeElement)) return;
		await page.keyboard.press("Tab");
	}
	await expect(target).toBeFocused();
}

/** Signs a new sole owner in, named Ada Lovelace; their organisation's Cost rates address. */
async function owner(page: Page) {
	await signIn(page, newPerson().email);
	const { slug } = await createOrganisation(page);
	await setName(page, NAME);
	return { slug, rates: `${organisationPath(slug)}/reports/profitability#cost-rates` };
}

/** Sets the employer on-cost to `percent` by the keyboard alone. */
async function setOnCost(page: Page, percent: string) {
	await tabTo(page, main(page).getByRole("button", { name: "Change employer on-cost" }));
	await page.keyboard.press("Enter");
	const sheet = page.getByRole("dialog", { name: "Employer on-cost" });
	const field = sheet.getByRole("textbox", { name: "Share of pay, in per cent" });
	await expect(field).toBeFocused();
	await field.fill(percent);
	await page.keyboard.press("Enter");
	await expect(sheet).toBeHidden();
	await expect(main(page).getByRole("status").first()).toContainText(
		`Employer on-cost set: ${percent}% of pay.`,
	);
}

/** Opens the owner's own Contract tab on Team. */
async function openContract(page: Page, slug: string) {
	await openShell(page, destinationPath(slug, "team"));
	await page.getByRole("list", { name: "People" }).getByRole("link", { name: NAME }).click();
	await page
		.getByRole("group", { name: "Their pages" })
		.getByRole("link", { name: "Contract" })
		.click();
}

/** Gives the owner a permanent contract at £32,000 a year, costing £45.00 an hour by its own rate. */
async function giveWithCostRate(page: Page) {
	await main(page).getByRole("button", { name: "Give a contract" }).click();
	const give = page.getByRole("dialog", { name: `Give ${NAME} a contract` });
	await give.getByRole("textbox", { name: /^Pay, in / }).fill("32000");
	await give.getByRole("textbox", { name: /^Cost rate an hour, in / }).fill("45.00");
	await give.getByRole("button", { name: "Give contract" }).click();
	await expect(give).toBeHidden();
	await expect(main(page).getByRole("status").first()).toContainText("The contract is given, from");
}

test("Cost rates shows a contract's rate as from the contract, to read only", async ({ page }) => {
	const { slug, rates } = await owner(page);
	await openShell(page, rates);
	const people = page.getByRole("list", { name: "Cost rates by person" });
	await expect(people).toContainText("No cost rate");
	await expect(people.getByRole("button", { name: `Set rate for ${NAME}` })).toBeVisible();
	await setOnCost(page, "13.8");
	await expect(main(page)).toContainText("13.8% of pay");

	await openContract(page, slug);
	await giveWithCostRate(page);

	await openShell(page, rates);
	const row = people.getByRole("listitem").filter({ hasText: NAME });
	await expect(row).toContainText(/£45\.00 an hour from .+From the contract/);
	await expect(row.getByRole("button", { name: `Set rate for ${NAME}` })).toHaveCount(0);
	// The on-cost stays the owner's to change, by the keyboard.
	await setOnCost(page, "15");
	await expect(row).toContainText("£45.00 an hour");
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

const IN_A_SHEET = [UNDER_AN_OVERLAY, OVER_SEVERAL_ELEMENTS, EMPTY_INPUT];

for (const viewport of [
	{ width: 390, height: 844 },
	{ width: 1280, height: 800 },
]) {
	for (const colorScheme of ["light", "dark"] as const) {
		test.describe(`in a window ${viewport.width}px wide, in the ${colorScheme} scheme`, () => {
			test.use({ viewport, chosenScheme: colorScheme });

			test("axe finds nothing on Cost rates, its on-cost sheet, and the Change sheet's cost rate", async ({
				page,
			}) => {
				const at = `${viewport.width}-${colorScheme}`;
				const { slug, rates } = await owner(page);
				await openContract(page, slug);
				await giveWithCostRate(page);

				await main(page).getByRole("button", { name: "Change contract" }).click();
				const change = page.getByRole("dialog", { name: `Change ${NAME}'s contract` });
				await expect(change.getByRole("textbox", { name: /^Cost rate an hour, in / })).toHaveValue(
					"45.00",
				);
				await check(page, `change-cost-rate-${at}`, IN_A_SHEET);
				await page.keyboard.press("Escape");
				await expect(change).toBeHidden();

				await openShell(page, rates);
				const row = page
					.getByRole("list", { name: "Cost rates by person" })
					.getByRole("listitem")
					.filter({ hasText: NAME });
				await expect(row).toContainText("From the contract");
				await row.scrollIntoViewIfNeeded();
				await check(page, `cost-rates-${at}`);

				await main(page).getByRole("button", { name: "Change employer on-cost" }).click();
				const sheet = page.getByRole("dialog", { name: "Employer on-cost" });
				await expect(sheet).toBeVisible();
				await check(page, `on-cost-${at}`, IN_A_SHEET);
				await page.keyboard.press("Escape");
				await expect(sheet).toBeHidden();
			});
		});
	}
}
