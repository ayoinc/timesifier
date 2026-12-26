import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";

import { ANSWER_TIME, HELP_PATH, helpTopicPath, helpTopics } from "../app/landing/help";
import { NEW_ORGANISATION_PATH } from "../app/shell/destinations";
import { newPerson, ownAddress, profileButton, signIn, TIME_WITH_TURNS } from "./auth";
import { SIGNED_OUT } from "./auth-state";
import { problems, UNDER_AN_OVERLAY } from "./axe";
import { expect, openShell, takenOver, test } from "./fixtures";
import { homePath } from "./organisation";

// Help (TS-165): a signed-in person opens it from the profile menu and reads
// how to submit a week, by the keyboard alone, at 390px and 1280px wide, in
// light and in dark, and axe finds nothing on the way. Then what holds for
// anybody: the foot of every public page leads to it, the pages work without
// script, and an address that names no topic is a 404. With SHOT_DIR set,
// each screen is photographed into it.

const SHOT_DIR = process.env.SHOT_DIR;
// This server is a deployment as every one starts, with paying for a plan
// closed; e2e/plan-payment.spec.ts reads the topics where it is open.
const HELP_TOPICS = helpTopics(false);
const SUBMITTING = HELP_TOPICS.find(({ slug }) => slug === "submitting-a-week");
if (!SUBMITTING) throw new Error("Help has no topic on submitting a week.");
const ANSWERED = `${ANSWER_TIME.sentence} ${ANSWER_TIME.workingDaysAre}`;

/** Presses Tab until the link with this address has the focus: the way a person without a pointer gets there. */
async function tabToLink(page: Page, href: string, most = 60) {
	const link = page.getByRole("main").locator(`a[href="${href}"]`);
	for (let step = 0; step < most; step++) {
		if (await link.evaluate((element) => element === document.activeElement)) return;
		await page.keyboard.press("Tab");
	}
	await expect(link).toBeFocused();
}

for (const viewport of [
	{ width: 390, height: 844 },
	{ width: 1280, height: 800 },
]) {
	for (const scheme of ["light", "dark"] as const) {
		test.describe(`in a window ${viewport.width}px wide, in the ${scheme} scheme`, () => {
			// Measured settled: with reduced motion asked for, nothing is part-way through arriving.
			test.use({ viewport, chosenScheme: scheme, reducedMotion: "reduce" });

			/** Photographs the page as `what`, when SHOT_DIR asks for it. */
			async function shot(page: Page, what: string, fullPage = true) {
				if (!SHOT_DIR) return;
				mkdirSync(SHOT_DIR, { recursive: true });
				await page.screenshot({
					path: join(SHOT_DIR, `${what}-${viewport.width}-${scheme}.png`),
					fullPage,
				});
			}

			test("a signed-in person opens Help from the profile menu and reads how to submit a week", async ({
				page,
			}) => {
				await openShell(page, homePath("timesheet"));

				// The menu, by the keyboard: Help stands just before the way out.
				const avatar = profileButton(page);
				await avatar.focus();
				await page.keyboard.press("Enter");
				const menu = page.getByRole("menu");
				await expect(menu).toBeVisible();
				await expect(menu.getByRole("menuitem").nth(-2)).toHaveText("Help");
				expect(await problems(page, [UNDER_AN_OVERLAY])).toEqual([]);
				await shot(page, "profile-menu", false);
				await page.keyboard.press("End");
				await page.keyboard.press("ArrowUp");
				await expect(menu.getByRole("menuitem", { name: "Help" })).toBeFocused();
				await page.keyboard.press("Enter");

				// Help: every topic, the support address and how soon it answers.
				await expect(page).toHaveURL(HELP_PATH);
				await expect(page.getByRole("heading", { level: 1, name: "Help." })).toBeVisible();
				const main = page.getByRole("main");
				for (const { slug, title } of HELP_TOPICS) {
					await expect(main.getByRole("link", { name: title, exact: true })).toHaveAttribute(
						"href",
						helpTopicPath(slug),
					);
				}
				// The support address is a link that writes to it, named by the address itself.
				const address = main.locator("#support").locator('a[href^="mailto:"]').first();
				const href = (await address.getAttribute("href")) ?? "";
				await expect(address).toHaveText(href.slice("mailto:".length));
				expect(href).toMatch(/^mailto:[^@\s]+@[^@\s]+$/);
				await expect(main).toContainText(ANSWERED);
				await expect(main.getByRole("list", { name: "What never to send" })).toContainText(
					"A sign-in code",
				);
				expect(await problems(page)).toEqual([]);
				expect(
					await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
				).toBeLessThanOrEqual(0);
				await shot(page, "help");

				// The topic, by the keyboard: its steps in order, by the words of the Timesheet.
				await tabToLink(page, helpTopicPath(SUBMITTING.slug));
				await page.keyboard.press("Enter");
				await expect(page).toHaveURL(helpTopicPath(SUBMITTING.slug));
				await expect(page.getByRole("heading", { level: 1, name: SUBMITTING.title })).toBeVisible();
				const steps = page.getByRole("main").getByRole("list", { name: "The steps" });
				await expect(steps.getByRole("listitem")).toHaveCount(SUBMITTING.steps.length);
				await expect(steps.getByRole("listitem").nth(1)).toContainText(
					'Step 2: Check the hours on each day, then press "Submit week".',
				);
				await expect(page.getByRole("main")).toContainText(ANSWERED);
				expect(await problems(page)).toEqual([]);
				expect(
					await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
				).toBeLessThanOrEqual(0);
				await shot(page, "help-topic");

				// And the way back to every topic.
				await tabToLink(page, HELP_PATH);
				await page.keyboard.press("Enter");
				await expect(page).toHaveURL(HELP_PATH);
			});

			test("the contact page says how soon the support address answers, with no accessibility violations", async ({
				page,
			}) => {
				await page.goto("/contact");
				await expect(page.getByRole("main")).toContainText(ANSWERED);
				expect(await problems(page)).toEqual([]);
				await shot(page, "contact");
			});
		});
	}
}

test.describe("nobody signed in", () => {
	test.use({ storageState: SIGNED_OUT });

	test("the foot of the home page leads to Help, beside Contact", async ({ page }) => {
		await page.goto("/");
		const company = page.getByRole("contentinfo").getByRole("navigation", { name: "Company" });
		await expect(company.getByRole("link")).toHaveText(["Help", "Contact", "Status"]);
		await company.getByRole("link", { name: "Help" }).click();
		await expect(page).toHaveURL(HELP_PATH);
		await expect(
			page.getByRole("contentinfo").locator(`a[href="${HELP_PATH}"][aria-current="page"]`),
		).toHaveCount(1);
	});

	test.describe("at an address that names no topic", () => {
		test.use({ refusals: { [helpTopicPath("no-such-topic")]: [404] } });

		test("the answer is a 404", async ({ page }) => {
			const response = await page.goto(helpTopicPath("no-such-topic"));
			expect(response?.status()).toBe(404);
		});
	});

	test("where paying for a plan is closed, the topic on choosing one sends nobody to a button", async ({
		page,
	}) => {
		await page.goto(helpTopicPath("choosing-a-plan"));
		const main = page.getByRole("main");
		await expect(main).toContainText("Plans are set by Timesifier for now.");
		await expect(main).not.toContainText("Stripe");
		await expect(main).not.toContainText("Choose a plan");
	});

	test.describe("without script", () => {
		test.use({ javaScriptEnabled: false });

		test("Help lists its topics, and each link opens its steps", async ({ page }) => {
			await page.goto(HELP_PATH);
			await page.getByRole("main").getByRole("link", { name: "Inviting a person" }).click();
			await expect(page).toHaveURL(helpTopicPath("inviting-a-person"));
			await expect(
				page.getByRole("main").getByRole("list", { name: "The steps" }).getByRole("listitem"),
			).toHaveCount(4);
		});
	});

	test("the profile menu leads to Help before a person has an organisation", async ({
		page,
		context,
		baseURL,
	}) => {
		test.setTimeout(TIME_WITH_TURNS);
		await ownAddress(context, baseURL);
		await signIn(page, newPerson().email);
		await expect(page).toHaveURL(NEW_ORGANISATION_PATH);
		await takenOver(page, "header");
		await profileButton(page).click();
		await page.getByRole("menu").getByRole("menuitem", { name: "Help" }).click();
		await expect(page).toHaveURL(HELP_PATH);
		await expect(page.getByRole("heading", { level: 1, name: "Help." })).toBeVisible();
	});
});
