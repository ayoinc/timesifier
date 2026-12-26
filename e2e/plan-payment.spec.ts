import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "@playwright/test";

import { HELP_PATH, helpTopicPath, helpTopics } from "../app/landing/help";
import { chargeInWords, PLAN_DETAILS, TRIAL_DAYS, TRIAL_PLAN } from "../app/plans/plans";
import { destinationPath } from "../app/shell/destinations";
import { newPerson, ownAddress, signIn, signOut, TIME_WITH_TURNS } from "./auth";
import { SIGNED_OUT } from "./auth-state";
import { EMPTY_INPUT, OVER_SEVERAL_ELEMENTS, problems, UNDER_AN_OVERLAY } from "./axe";
import { expect, openShell, test } from "./fixtures";
import { createOrganisation } from "./organisation";

// Workspace settings' Plan (TS-160, decision 93) in a browser. A new owner
// makes an organisation, which starts on its trial; the section says the
// plan, the seats and the trial, and its one filled button opens the choice
// of a plan. Choosing one posts the form and the browser goes to Stripe's
// Checkout; an admin of the same organisation reads how the plan stands and
// is shown no form. Every view is scanned, at both widths and in both schemes.
//
// This is a deployment that has opened payment (`PAYMENT_OPEN`): the tests run
// against the second server of playwright.config.ts, which has, and seed its
// database. `payment-closed.spec.ts` holds the first server, where it is closed.
//
// Stripe is never reached. The server under test holds no key of Stripe's
// (playwright.config.ts gives it none, and the build copies only the secrets
// wrangler.jsonc declares), so the Worker's own answer to the form is its
// refusal, which the test asserts. What the browser does with the answer of a
// Worker that has a key is seen by standing in for that answer where the
// browser receives it, and for Stripe's page where the browser then goes.
// `test/plans/payment.test.ts` holds what the Worker asks of Stripe.
//
// With TS160_SHOTS set to a folder, each view is also photographed there.

test.use({ storageState: SIGNED_OUT });
test.describe.configure({ timeout: TIME_WITH_TURNS * 2 });

test.beforeEach(async ({ context, baseURL }) => {
	await ownAddress(context, baseURL);
});

const SHOTS = process.env.TS160_SHOTS;

/** Where the stand-in for the Worker's answer sends the browser: no session of Stripe's. */
const CHECKOUT = "https://checkout.stripe.com/c/pay/cs_test_browserTestsOnly";

/** Where the second server keeps its database (`PROVIDERS_STATE` in playwright.config.ts). */
const STATE = ".wrangler/state-providers";

/**
 * Runs SQL against the database the test server uses. Two workers writing at
 * once find it locked, so a refused write is tried again.
 */
function sql(command: string): string {
	for (let attempt = 1; ; attempt++) {
		try {
			return execFileSync(
				"pnpm",
				[
					"exec",
					"wrangler",
					"d1",
					"execute",
					"DB",
					"--local",
					"--persist-to",
					STATE,
					"--json",
					"--command",
					command,
				],
				{ encoding: "utf8", stdio: "pipe" },
			);
		} catch (error) {
			if (attempt === 5) throw error;
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500 * attempt);
		}
	}
}

/** Gives the organisation `slug` an admin, `admin`, who has an account and has never signed in. */
function seedAdmin(slug: string, admin: string) {
	const now = Date.now();
	const adminId = randomUUID();
	sql(
		[
			`insert into users (id, name, email, email_verified, created_at, updated_at) values ('${adminId}', 'Grace Hopper', '${admin}', 1, ${now}, ${now})`,
			`insert into memberships (id, organisation_id, user_id, role, created_at, updated_at) values ('${randomUUID()}', (select id from organisations where slug = '${slug}'), '${adminId}', 'admin', ${now}, ${now})`,
		].join("; "),
	);
}

/** Scans the page, and photographs the window first when shots are asked for. */
async function check(page: Page, shot: string, unmeasurable: string[] = []) {
	const found = await problems(page, unmeasurable);
	if (SHOTS) {
		mkdirSync(SHOTS, { recursive: true });
		await page.screenshot({ path: join(SHOTS, `${shot}.png`) });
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
			const at = `${viewport.width}-${colorScheme}`;

			test("the help pages say how to choose a plan, change its seats and cancel, by the words of the section", async ({
				page,
			}) => {
				// Help (TS-165) reads the deployment's setting and no session: nobody is signed in.
				await page.goto(HELP_PATH);
				const main = page.getByRole("main");
				await expect(main).toContainText(
					"How an organisation chooses a plan, pays for it and stops paying.",
				);
				await expect(main).not.toContainText("until payment opens");
				await check(page, `help-open-${at}`);

				for (const { slug, title, steps } of helpTopics(true).filter(({ slug }) =>
					["choosing-a-plan", "changing-seats", "cancelling"].includes(slug),
				)) {
					await main.getByRole("link", { name: title, exact: true }).click();
					await expect(page).toHaveURL(helpTopicPath(slug));
					const list = page.getByRole("main").getByRole("list", { name: "The steps" });
					await expect(list.getByRole("listitem")).toHaveCount(steps.length);
					await expect(page.getByRole("main")).not.toContainText("Plans are set by Timesifier");
					await check(page, `help-open-${slug}-${at}`);
					await page.goBack();
				}

				// The words the topics quote are the buttons' own, read from the page beside the section's test.
				await page.goto(helpTopicPath("choosing-a-plan"));
				await expect(page.getByRole("main")).toContainText('Press "Choose a plan".');
				await expect(page.getByRole("main")).toContainText(
					`tries ${PLAN_DETAILS[TRIAL_PLAN].label} for ${TRIAL_DAYS} days`,
				);
				await page.goto(helpTopicPath("cancelling"));
				await expect(page.getByRole("main")).toContainText('presses "Manage payment"');
			});

			test("an owner sees the plan, its seats and the trial, and is sent to Stripe Checkout; an admin is shown no form", async ({
				page,
			}) => {
				const owner = newPerson();
				const admin = `grace-${randomUUID()}@example.com`;
				await signIn(page, owner.email);
				const { slug } = await createOrganisation(page);
				seedAdmin(slug, admin);
				const settings = destinationPath(slug, "settings");
				const plan = page.getByRole("region", { name: "Plan", exact: true });
				const trial = PLAN_DETAILS[TRIAL_PLAN];

				// The plan a new organisation starts on, its seats and its trial.
				await openShell(page, settings);
				await expect(plan).toContainText(
					"You choose the plan and its seats here, and pay on Stripe's pages.",
				);
				await expect(plan).toContainText(trial.label);
				await expect(plan).toContainText(/A trial, until .+\. Without a paid plan/);
				await expect(plan).toContainText(`2 of ${trial.seats} seats used`);
				// One filled button, and nothing to manage before there is a customer.
				const choose = plan.getByRole("button", { name: "Choose a plan" });
				await expect(choose).toBeVisible();
				await expect(plan.getByRole("button", { name: "Manage payment" })).toHaveCount(0);
				await expect(plan.getByRole("button", { name: "Change seats" })).toHaveCount(0);
				await check(page, `settings-owner-${at}`, [EMPTY_INPUT]);
				if (SHOTS) {
					await plan.scrollIntoViewIfNeeded();
					await plan.screenshot({ path: join(SHOTS, `plan-owner-${at}.png`) });
				}

				// The Worker under test holds no key of Stripe's: its own answer to
				// the form is the refusal of a setting that is missing, and nothing
				// is asked of Stripe.
				const refused = await page.request.post(settings, {
					form: { intent: "checkout", plan: "team", interval: "monthly" },
					headers: { Origin: new URL(page.url()).origin },
					maxRedirects: 0,
				});
				expect(refused.status()).toBe(500);
				expect(refused.headers().location).toBeUndefined();

				// The choice of a plan, opened from the keyboard.
				await choose.focus();
				await page.keyboard.press("Enter");
				const sheet = page.getByRole("dialog", { name: "Choose a plan" });
				await expect(sheet).toBeVisible();
				await expect(sheet.getByRole("radio", { name: /^Team, up to 25 people/ })).toBeChecked();
				await expect(sheet.getByRole("radio", { name: /^Monthly/ })).toBeChecked();
				await expect(sheet).toContainText(`Monthly, ${chargeInWords("team", "monthly")}`);
				await expect(sheet).toContainText(
					`2 people hold a seat now, so the plan starts with 2 seats`,
				);
				await expect(sheet).toContainText(/Nothing is charged before .+\./);
				// The radios themselves are hidden; their labels are what a pointer presses.
				await sheet.getByText(/^Business, up to 100 people/).click();
				await sheet.getByText(/^Yearly/).click();
				await expect(sheet).toContainText(`Yearly, ${chargeInWords("business", "yearly")}`);
				expect(
					await problems(page, [UNDER_AN_OVERLAY, OVER_SEVERAL_ELEMENTS, EMPTY_INPUT]),
					`problems with the choice open, ${at}`,
				).toEqual([]);
				if (SHOTS) await page.screenshot({ path: join(SHOTS, `plan-choose-${at}.png`) });

				// What a Worker with a key answers the form with, and Stripe's page,
				// each stood in for where the browser meets it.
				let posted: URLSearchParams | undefined;
				await page.route(`**${settings}.data`, async (route) => {
					if (route.request().method() !== "POST") return route.fallback();
					posted = new URLSearchParams(route.request().postData() ?? "");
					await route.fulfill({ status: 204, headers: { "X-Remix-Redirect": CHECKOUT } });
				});
				await page.route("https://checkout.stripe.com/**", (route) =>
					route.fulfill({
						contentType: "text/html",
						body: "<!doctype html><html lang=en><title>Checkout</title><h1>Stripe's Checkout, stood in for</h1>",
					}),
				);
				await sheet.getByRole("button", { name: "Continue to payment" }).click();
				await page.waitForURL(CHECKOUT);
				await expect(page.getByRole("heading", { level: 1 })).toHaveText(
					"Stripe's Checkout, stood in for",
				);
				expect(Object.fromEntries(posted ?? [])).toEqual({
					intent: "checkout",
					plan: "business",
					interval: "yearly",
				});
				await page.unrouteAll();

				// Nothing was bought: the organisation is as it was made.
				await openShell(page, settings);
				await expect(plan).toContainText(`2 of ${trial.seats} seats used`);
				await expect(plan).toContainText(/A trial, until /);

				// An admin reads how the plan stands, and is shown no form for it.
				await signOut(page);
				await signIn(page, admin);
				await openShell(page, settings);
				await expect(plan).toContainText(
					"An owner chooses the plan and its seats, and pays for them.",
				);
				await expect(plan).toContainText(trial.label);
				await expect(plan).toContainText(`2 of ${trial.seats} seats used`);
				for (const name of ["Choose a plan", "Change seats", "Manage payment"]) {
					await expect(page.getByRole("button", { name })).toHaveCount(0);
				}
				await check(page, `settings-admin-${at}`, [EMPTY_INPUT]);
				if (SHOTS) {
					await plan.scrollIntoViewIfNeeded();
					await plan.screenshot({ path: join(SHOTS, `plan-admin-${at}.png`) });
				}
			});
		});
	}
}
