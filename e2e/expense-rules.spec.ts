import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";

import { destinationPath } from "../app/shell/destinations";
import {
	foundInMessageSentBy,
	ownAddress,
	type Person,
	setName,
	signIn,
	TIME_WITH_TURNS,
} from "./auth";
import { SIGNED_OUT } from "./auth-state";
import { EMPTY_INPUT, OVER_SEVERAL_ELEMENTS, problems, UNDER_AN_OVERLAY } from "./axe";
import { expect, openShell, test } from "./fixtures";
import { createOrganisation, INVITATION_LINK, openInvitations } from "./organisation";
import { createProject } from "./timesheet";

// Expense rules from the contract in a browser (TS-098e). Ada, the owner,
// gives herself a contract by the keyboard with `fill()`: mileage at 60p a
// mile, reimbursable expenses accepted for payroll by Finance, and a limit of
// £20.00 a claim on Mileage. She files 50 miles, £30.00, which is flagged and
// not refused, and submits her week, which is approved as nobody else can.
// Katherine, Finance, finds it on Ada's Expenses and accepts it for payroll
// by the keyboard. Then axe at 390px and 1280px in both schemes on Ada's
// Expenses as Finance reads them and on the Change sheet's Expenses section.
// What each role may read and do is tested through the Worker
// (test/pages/expenses.test.ts and test/pages/contracts.test.ts, "TS-098e").
//
// With TS098E_SHOTS set to a folder, each view the axe test scans is also
// photographed there.

const SHOTS = process.env.TS098E_SHOTS;
const owner: Person = { name: "Ada Lovelace", email: `ada-${randomUUID()}@example.com` };
const finance: Person = {
	name: "Katherine Johnson",
	email: `katherine-${randomUUID()}@example.com`,
};
const FINANCE_SESSION = join(tmpdir(), `timesifier-098e-finance-${randomUUID()}.json`);
const OWNER_SESSION = join(tmpdir(), `timesifier-098e-owner-${randomUUID()}.json`);

let slug: string;

test.use({ storageState: FINANCE_SESSION });
test.describe.configure({ mode: "serial", timeout: TIME_WITH_TURNS * 2 });

const main = (page: Page) => page.getByRole("main");
const today = () => new Date().toISOString().slice(0, 10);

/** Presses Tab until `target` has the focus. */
async function tabTo(page: Page, target: Locator, most = 200) {
	for (let step = 0; step < most; step++) {
		if (await target.evaluate((element) => element === document.activeElement)) return;
		await page.keyboard.press("Tab");
	}
	await expect(target).toBeFocused();
}

/** Opens the list of `button`, a Select, from the keyboard and picks `option` by typing. */
async function choose(page: Page, button: Locator, list: string, option: string) {
	await button.focus();
	await page.keyboard.press("Enter");
	const listbox = page.getByRole("listbox", { name: list });
	await expect(listbox).toBeVisible();
	await page.keyboard.type(option.slice(0, 4));
	await expect(listbox.getByRole("option", { name: option })).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(listbox).toBeHidden();
}

/** Takes the owner's session into `page`'s browser, keeping its chosen scheme. */
async function asOwner(page: Page) {
	const { cookies } = JSON.parse(readFileSync(OWNER_SESSION, "utf8"));
	await page.context().addCookies(cookies);
}

/** Opens Ada's own Contract tab on Team. */
async function openContract(page: Page) {
	await openShell(page, destinationPath(slug, "team"));
	await page.getByRole("list", { name: "People" }).getByRole("link", { name: owner.name }).click();
	await page
		.getByRole("group", { name: "Their pages" })
		.getByRole("link", { name: "Contract" })
		.click();
}

test.beforeAll(async ({ browser, baseURL }) => {
	test.setTimeout(4 * TIME_WITH_TURNS);
	const owners = await browser.newContext({ baseURL, storageState: SIGNED_OUT });
	await ownAddress(owners, baseURL);
	const page = await owners.newPage();
	await signIn(page, owner.email);
	({ slug } = await createOrganisation(page));
	await setName(page, owner.name);
	await createProject(page, slug, "Site");

	await openInvitations(page, slug);
	await page.getByRole("button", { name: "Invite a person" }).click();
	const inviting = page.getByRole("dialog", { name: "Invite a person" });
	await inviting.getByLabel("Email address").fill(finance.email);
	await inviting.getByText("Finance", { exact: true }).click();
	const link = await foundInMessageSentBy(
		() => inviting.getByRole("button", { name: "Send invitation" }).click(),
		INVITATION_LINK,
		"the invitation's link",
	);
	await expect(page.getByText("Invited as a Finance member.")).toBeVisible();
	await owners.storageState({ path: OWNER_SESSION });
	await owners.close();

	const theirs = await browser.newContext({ baseURL, storageState: SIGNED_OUT });
	await ownAddress(theirs, baseURL);
	const other = await theirs.newPage();
	await signIn(other, finance.email, `/sign-in?next=${encodeURIComponent(link)}`);
	await expect(other).toHaveURL(link);
	const joining = other.getByRole("button", { name: "Join" });
	await joining.focus();
	await other.keyboard.press("Enter");
	await expect(other).toHaveURL(new RegExp(`/app/${slug}`));
	await setName(other, finance.name);
	await theirs.storageState({ path: FINANCE_SESSION });
	await theirs.close();
});

test("a contract's mileage rate and limit price and flag a claim, and Finance accepts it for payroll", async ({
	page,
	context,
	baseURL,
}) => {
	await ownAddress(context, baseURL);
	await asOwner(page);

	// The keyboard alone gives the contract, the expenses section filled in.
	await openContract(page);
	await tabTo(page, main(page).getByRole("button", { name: "Give a contract" }));
	await page.keyboard.press("Enter");
	const give = page.getByRole("dialog", { name: `Give ${owner.name} a contract` });
	await expect(give).toBeVisible();
	await give.getByRole("textbox", { name: "First day" }).fill("2026-01-05");
	await give.getByRole("textbox", { name: /^Pay, in / }).fill("32000");
	await give.getByRole("textbox", { name: /^Mileage, GBP a mile/ }).fill("0.60");
	await choose(
		page,
		give.getByRole("button", { name: /Reimbursable expenses are checked/ }),
		"Reimbursable expenses are checked",
		"Then accepted for payroll by Finance",
	);
	const claim = give
		.getByRole("group", { name: "Mileage", exact: true })
		.getByRole("textbox", { name: "Most a claim, GBP" });
	await claim.fill("20");
	await expect(claim).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(give).toBeHidden();
	await expect(main(page).getByRole("status").first()).toContainText("The contract is given, from");
	await expect(main(page)).toContainText("Mileage is paid at £0.60 a mile.");
	await expect(main(page)).toContainText("Expense limits: Mileage: £20.00 a claim.");
	await expect(main(page)).toContainText(
		"Reimbursable expenses are then accepted for payroll by Finance.",
	);

	// 50 miles at the contract's 60p: £30.00, over the limit, and recorded.
	await openShell(page, destinationPath(slug, "expenses"));
	await tabTo(page, page.getByRole("button", { name: "Record expense" }));
	await page.keyboard.press("Enter");
	const sheet = page.getByRole("dialog", { name: "Record an expense" });
	await expect(sheet).toBeVisible();
	await sheet.getByRole("textbox", { name: "Date" }).fill(today());
	await choose(page, sheet.getByRole("button", { name: /Category/ }), "Category", "Mileage");
	await expect(sheet.getByText("£0.60 per mile on that day.")).toBeVisible();
	const reimburse = sheet.getByRole("checkbox", { name: "Reimburse me" });
	await reimburse.focus();
	await page.keyboard.press("Space");
	await expect(reimburse).toBeChecked();
	await sheet.getByLabel(/^Quantity \(mile\)/).fill("50");
	await page.keyboard.press("Enter");
	await expect(sheet).toBeHidden();
	await expect(page.getByRole("status").first()).toHaveText("Expense recorded.");
	const week = page.getByRole("list", { name: /^Expenses, week of/ });
	await expect(week).toContainText("50 × £0.60 per mile");
	await expect(week).toContainText("£30.00");
	await expect(week).toContainText("Over your limit of £20.00 a claim");
	await expect(week).toContainText("Not yet accepted for payroll.");

	// Ada is the only approver, so her week is approved as it is submitted (D5).
	await page.getByRole("button", { name: "Submit week" }).click();
	const confirming = page.getByRole("dialog", { name: "Submit this week?" });
	await confirming.getByRole("button", { name: "Submit week" }).click();
	await expect(page.getByRole("status").first()).toHaveText(
		"Week submitted and approved automatically: nobody else can approve it.",
	);
	// Somebody else accepts her own: no button for her.
	await expect(week.getByRole("button", { name: /^Accept for payroll/ })).toHaveCount(0);

	// Katherine, Finance, accepts it by the keyboard.
	await context.clearCookies();
	const { cookies } = JSON.parse(readFileSync(FINANCE_SESSION, "utf8"));
	await context.addCookies(cookies);
	await openShell(page, destinationPath(slug, "expenses"));
	await choose(
		page,
		page.getByRole("button", { name: /Whose expenses/ }),
		"Whose expenses",
		owner.name,
	);
	await page.getByRole("button", { name: "Show" }).press("Enter");
	await expect(week).toContainText(`Over ${owner.name}'s limit of £20.00 a claim`);
	const accept = week.getByRole("button", { name: /^Accept for payroll/ });
	await tabTo(page, accept);
	await page.keyboard.press("Enter");
	await expect(page.getByRole("status").first()).toHaveText("Accepted for payroll.");
	await expect(week).toContainText(`Accepted for payroll by ${finance.name} on`);
	await expect(accept).toHaveCount(0);

	// The Activity log keeps it.
	await openShell(page, destinationPath(slug, "activity"));
	await expect(main(page)).toContainText(`Accepted for payroll an expense of ${owner.name}`);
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

/** What axe says of text that the sheet's scrolled body clips: the long sheet scrolls under its header. */
const PARTLY_SCROLLED_AWAY = "elmPartiallyObscured";
const IN_A_SHEET = [UNDER_AN_OVERLAY, OVER_SEVERAL_ELEMENTS, EMPTY_INPUT, PARTLY_SCROLLED_AWAY];

for (const viewport of [
	{ width: 390, height: 844 },
	{ width: 1280, height: 800 },
]) {
	for (const colorScheme of ["light", "dark"] as const) {
		test.describe(`in a window ${viewport.width}px wide, in the ${colorScheme} scheme`, () => {
			test.use({ viewport, chosenScheme: colorScheme });

			test("axe finds nothing on Expenses with its flag and acceptance, nor on the contract's Expenses section", async ({
				page,
			}) => {
				const at = `${viewport.width}-${colorScheme}`;
				// As Finance: Ada's week, flagged and accepted.
				await openShell(page, destinationPath(slug, "expenses"));
				await choose(
					page,
					page.getByRole("button", { name: /Whose expenses/ }),
					"Whose expenses",
					owner.name,
				);
				await page.getByRole("button", { name: "Show" }).press("Enter");
				const week = page.getByRole("list", { name: /^Expenses, week of/ });
				await expect(week).toContainText(`Over ${owner.name}'s limit of £20.00 a claim`);
				await expect(week).toContainText("Accepted for payroll by");
				await check(page, `expenses-finance-${at}`);

				// As Ada: the Change sheet's Expenses section.
				await asOwner(page);
				await openContract(page);
				await main(page).getByRole("button", { name: "Change contract" }).click();
				const change = page.getByRole("dialog", { name: `Change ${owner.name}'s contract` });
				const mileage = change.getByRole("textbox", { name: /^Mileage, GBP a mile/ });
				await expect(mileage).toHaveValue("0.60");
				await mileage.scrollIntoViewIfNeeded();
				await check(page, `contract-expenses-${at}`, IN_A_SHEET);
			});
		});
	}
}
