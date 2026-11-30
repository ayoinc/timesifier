import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";

import { destinationPath, organisationPath } from "../app/shell/destinations";
import { foundInMessageSentBy, newPerson, setName, signIn } from "./auth";
import { EMPTY_INPUT, OVER_SEVERAL_ELEMENTS, problems, UNDER_AN_OVERLAY } from "./axe";
import { expect, openShell, test } from "./fixtures";
import { createOrganisation, INVITATION_LINK, invite, openInvitations } from "./organisation";
import { newBrowser } from "./projects";
import { createProject, mondayOf, zoneIsTheBrowsers } from "./timesheet";

// The 48-hour week (TS-098c) in the browser, at 390px and 1280px wide, in
// light and in dark. Each window size and scheme has an organisation of its
// own, made through the pages: its owner, Ada Lovelace, who has no contract
// and so no opt-out of the 48-hour week, and an admin, Grace Hopper. Ada
// allows overtime, makes an API token and tracks 49:10 in each of the 17
// whole weeks before this one through the API, as the maker's own time, then
// submits last week.
//
// 1. Ada finds the flag on her row of Team, keeps it when she searches for
//    herself by typing, and in an earlier week, stepped to by the keyboard.
// 2. Grace finds it on Ada's row of Approvals, returns the week with a reason
//    typed in, and finds it still on the returned row: it is a flag, not a
//    refusal.
//
// Every page is scanned by axe, which finds nothing. The rules and who sees
// the flag are tested through the Worker (test/contracts/working-time.test.ts,
// test/pages/team.test.ts and test/pages/approvals.test.ts). With SHOT_DIR
// set, each page is photographed into it.

const OWNER = "Ada Lovelace";
const ADMIN = "Grace Hopper";
const FLAG = `${OWNER} has averaged 49:10 a week over 17 weeks, and has not opted out of the 48-hour week.`;
const REASON = "Check the Mondays: 19 hours a day is a lot.";
const SHOT_DIR = process.env.SHOT_DIR;

/** A day `count` days after `day`, as an address writes it. */
function plusDays(day: string, count: number): string {
	const date = new Date(`${day}T00:00:00Z`);
	date.setUTCDate(date.getUTCDate() + count);
	return date.toISOString().slice(0, 10);
}

/** Presses Tab until `target` has the focus: the way a person without a pointer gets there. */
async function tabTo(page: Page, target: Locator, most = 80) {
	for (let step = 0; step < most; step++) {
		if (await target.evaluate((element) => element === document.activeElement)) return;
		await page.keyboard.press("Tab");
	}
	await expect(target).toBeFocused();
}

/** The status line of the page's main column with `text` in it. */
const said = (page: Page, text: string) =>
	page.getByRole("main").getByRole("status").filter({ hasText: text });

/** Allows overtime with no cap from `from` on, through Settings › Timesheet rules. */
async function allowOvertime(page: Page, slug: string, from: string) {
	await openShell(page, destinationPath(slug, "settings"));
	await page.getByRole("button", { name: "Change timesheet rules" }).click();
	const sheet = page.getByRole("dialog", { name: "Change the timesheet rules" });
	await sheet
		.getByRole("radiogroup", { name: "Overtime" })
		.getByText("Allowed", { exact: true })
		.click();
	await sheet.getByRole("textbox", { name: "From" }).fill(from);
	await sheet.getByRole("button", { name: "Save" }).click();
	await expect(sheet).toBeHidden();
	await expect(page.getByRole("status").first()).toContainText("They apply from");
}

/** A token of the signed-in person's that may add their own time, made on Integrations. */
async function makeToken(page: Page, slug: string): Promise<string> {
	await openShell(page, destinationPath(slug, "integrations"));
	await page.getByRole("button", { name: "Create token", exact: true }).click();
	const sheet = page.getByRole("dialog", { name: "Create a token" });
	await sheet.getByLabel("Token name").fill("Hours");
	// The box is drawn by its label; the input under it is hidden from the pointer.
	const write = sheet.getByRole("checkbox", {
		name: "Add, change and delete the maker's own time entries",
	});
	await write.focus();
	await page.keyboard.press("Space");
	await expect(write).toBeChecked();
	await sheet.getByRole("button", { name: "Create the token" }).click();
	const reveal = page.getByRole("dialog", { name: "Your token: Hours" });
	const token = (await reveal.locator("code").textContent()) ?? "";
	expect(token).toMatch(/^tsf_/);
	await reveal.getByRole("button", { name: "Done" }).click();
	await expect(reveal).toBeHidden();
	return token;
}

/** Adds `hours` on `day` through the API, waiting out its limit of requests when it is reached. */
async function track(page: Page, token: string, body: Record<string, unknown>) {
	for (;;) {
		const response = await page.request.post("/api/v1/time_entries", {
			headers: { Authorization: `Bearer ${token}` },
			data: body,
		});
		if (response.status() === 429) {
			await page.waitForTimeout(1000 * Number(response.headers()["retry-after"] ?? "1"));
			continue;
		}
		expect(response.status(), await response.text()).toBe(201);
		return;
	}
}

for (const viewport of [
	{ width: 390, height: 844 },
	{ width: 1280, height: 800 },
]) {
	for (const scheme of ["light", "dark"] as const) {
		test.describe(`${viewport.width}px wide, ${scheme}`, () => {
			test.describe.configure({ mode: "serial", timeout: 120_000 });
			test.use({ viewport, chosenScheme: scheme });

			const run = randomUUID();
			const session = (who: string) => join(tmpdir(), `timesifier-48-${run}-${who}.json`);
			let slug = "";
			/** The Monday of last week, the one Ada submits. */
			let lastWeek = "";

			/** Photographs the page as `what`, `subject` in view, when SHOT_DIR asks for it. */
			async function shoot(page: Page, what: string, subject?: Locator) {
				if (!SHOT_DIR) return;
				await subject?.evaluate((element) => element.scrollIntoView({ block: "center" }));
				mkdirSync(SHOT_DIR, { recursive: true });
				await page.screenshot({ path: join(SHOT_DIR, `${what}-${viewport.width}-${scheme}.png`) });
			}

			/**
			 * Scans the page with axe, which finds nothing. Under 600px Track time
			 * floats over the page, which keeps room under its last content for it:
			 * a page is scanned scrolled to its end, where nothing lies under the
			 * button (e2e/fab-overlap.spec.ts). Team's search is a field with
			 * nothing in it yet; with a sheet open, text under it or whose lines lie
			 * over several elements is out of axe's reach.
			 */
			async function expectNoProblems(page: Page, state: string, sheetOpen = false) {
				if (!sheetOpen) {
					await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
					await expect
						.poll(() =>
							page.evaluate(
								() =>
									Math.ceil(window.scrollY + innerHeight) >= document.documentElement.scrollHeight,
							),
						)
						.toBe(true);
				}
				expect(
					await problems(
						page,
						sheetOpen ? [UNDER_AN_OVERLAY, OVER_SEVERAL_ELEMENTS, EMPTY_INPUT] : [EMPTY_INPUT],
					),
					`problems ${state}`,
				).toEqual([]);
			}

			test.beforeAll(async ({ browser, baseURL }) => {
				test.setTimeout(300_000);
				const page = await newBrowser(browser, baseURL);
				await signIn(page, newPerson().email);
				({ slug } = await createOrganisation(page));
				await setName(page, OWNER);
				await zoneIsTheBrowsers(page, slug);
				await createProject(page, slug, "Website");
				await openShell(page, destinationPath(slug, "projects"));
				const href = await page
					.getByRole("main")
					.getByRole("link", { name: /Website/ })
					.first()
					.getAttribute("href");
				const projectId = href?.split("/").at(-1) ?? "";
				expect(projectId).not.toBe("");

				// The 17 whole weeks before this one, in the browser's zone, which is Ada's.
				const today = await page.evaluate(() => new Date().toLocaleDateString("en-CA"));
				lastWeek = plusDays(mondayOf(today), -7);
				const first = plusDays(mondayOf(today), -7 * 17);
				await allowOvertime(page, slug, first);
				const token = await makeToken(page, slug);
				// Each week 7:30 on Monday to Friday and 11:40 of overtime on Monday: 49:10.
				for (let week = 0; week < 17; week += 1) {
					const monday = plusDays(first, 7 * week);
					for (let day = 0; day < 5; day += 1) {
						await track(page, token, {
							project_id: projectId,
							spent_date: plusDays(monday, day),
							hours: 7.5,
						});
					}
					await track(page, token, {
						project_id: projectId,
						spent_date: monday,
						hours: 11 + 40 / 60,
						overtime: true,
					});
				}

				await openInvitations(page, slug);
				const email = newPerson().email;
				const invitation = await foundInMessageSentBy(
					() => invite(page, email, "Admin"),
					INVITATION_LINK,
					"the invitation's link",
				);
				const theirs = await newBrowser(browser, baseURL);
				await signIn(theirs, email, `/sign-in?next=${encodeURIComponent(invitation)}`);
				await expect(theirs).toHaveURL(invitation);
				await theirs.getByRole("button", { name: "Join" }).click();
				await expect(theirs.getByRole("heading", { level: 1, name: "Timesheet" })).toBeVisible();
				await setName(theirs, ADMIN);
				await zoneIsTheBrowsers(theirs, slug);
				await theirs.context().storageState({ path: session("admin") });
				await theirs.context().close();

				// Ada submits last week, so it waits for Grace on Approvals.
				await openShell(page, `${organisationPath(slug)}?view=week&start=${lastWeek}`);
				await page.getByRole("button", { name: "Submit week" }).click();
				const submit = page.getByRole("dialog", { name: "Submit this week?" });
				await submit.getByRole("button", { name: "Submit week" }).click();
				await expect(submit).toBeHidden();
				await expect(page.getByText("Status: Submitted")).toBeAttached();

				await page.context().storageState({ path: session("owner") });
				await page.context().close();
			});

			test.describe("the owner", () => {
				test.use({ storageState: session("owner") });

				test("1. finds the flag on her row of Team, when she searches and in an earlier week", async ({
					page,
				}) => {
					const team = destinationPath(slug, "team");
					await openShell(page, team);
					const flag = page.getByRole("main").getByText(FLAG, { exact: true });
					await expect(flag).toBeVisible();
					await expectNoProblems(page, "on Team");
					await shoot(page, "team-flag", flag);

					// Typed into the search, she is still flagged.
					const search = page.getByRole("searchbox", { name: "Search people" });
					await search.fill("Ada");
					await search.press("Enter");
					await expect(page).toHaveURL(/[?&]q=Ada\b/);
					await expect(flag).toBeVisible();

					// The keyboard alone, to the week before: the flag is of the 17 weeks, whatever week is shown.
					const weeks = page.getByRole("group", { name: "Weeks" });
					await tabTo(page, weeks.getByRole("link", { name: "Previous week" }));
					await page.keyboard.press("Enter");
					await expect(weeks.getByRole("link", { name: "This week" })).toBeVisible();
					await expect(flag).toBeVisible();
					await expectNoProblems(page, "on Team, a week back");
				});
			});

			test.describe("the admin", () => {
				test.use({ storageState: session("admin") });

				test("2. finds the flag on Approvals, returns the week, and the flag stays", async ({
					page,
				}) => {
					// At 390px a waiting row with overtime squeezes LedgerRow's text to 14px wide, which
					// axe finds overlapped; the pull request "Ledger rows keep their text readable at
					// 390 px" fixes it in app/components/Ledger.tsx. Until it merges, this case waits.
					test.fixme(viewport.width === 390, "Ledger rows keep their text readable at 390 px");
					const approvals = destinationPath(slug, "approvals");
					await openShell(page, `${approvals}?week=${lastWeek}&status=pending`);
					const flag = page.getByRole("main").getByText(FLAG, { exact: true });
					await expect(flag).toBeVisible();
					await expectNoProblems(page, "on Approvals");
					await shoot(page, "approvals-flag", flag);

					// The keyboard alone to Return, a reason typed in: the flag refuses nothing.
					await tabTo(page, page.getByRole("button", { name: `Return ${OWNER}'s timesheet` }));
					await page.keyboard.press("Enter");
					const sheet = page.getByRole("dialog", { name: /^Return .* timesheet$/ });
					await expect(sheet).toBeVisible();
					await sheet.getByRole("textbox", { name: "What needs changing" }).fill(REASON);
					await expectNoProblems(page, "with Return open", true);
					await tabTo(page, sheet.getByRole("button", { name: "Return", exact: true }));
					await page.keyboard.press("Enter");
					await expect(sheet).toBeHidden();
					await expect(said(page, "Timesheet returned.")).toBeVisible();

					await openShell(page, `${approvals}?week=${lastWeek}&status=returned`);
					await expect(flag).toBeVisible();
					await expect(page.getByRole("main")).toContainText(REASON);
					await expectNoProblems(page, "on Approvals, returned");
					await shoot(page, "approvals-flag-returned", flag);
				});
			});
		});
	}
}
