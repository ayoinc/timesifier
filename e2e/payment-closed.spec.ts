import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "@playwright/test";

import { KIND_WORDS } from "../app/notifications/kinds";
import { accountPath, destinationPath } from "../app/shell/destinations";
import { newPerson, ownAddress, signIn, TIME_WITH_TURNS } from "./auth";
import { SIGNED_OUT } from "./auth-state";
import { EMPTY_INPUT, problems } from "./axe";
import { expect, openShell, test } from "./fixtures";
import { createOrganisation } from "./organisation";

// A deployment where paying for a plan is closed (TS-160): `PAYMENT_OPEN` is
// not set, which is how every deployment starts and how the first server of
// playwright.config.ts runs. An owner makes an organisation and is shown the
// plan as Timesifier set it, with no way to pay. The hour's and the minute's
// duties then run, and tell nobody that payment has opened; nothing asks the
// owner to accept the agreement that names Stripe. `plan-payment.spec.ts`
// holds the same pages where payment is open.
//
// It reads the database the server uses while the server runs, so it is one
// of the files that run after every other, one test at a time
// (playwright.config.ts).
//
// With TS160_SHOTS set to a folder, each view is also photographed there.

test.use({ storageState: SIGNED_OUT });
test.describe.configure({ timeout: TIME_WITH_TURNS * 2 });

test.beforeEach(async ({ context, baseURL }) => {
	await ownAddress(context, baseURL);
});

const SHOTS = process.env.TS160_SHOTS;

// workers/scheduled.ts
const EVERY_MINUTE = "* * * * *";
const HOURLY = "0 * * * *";

/**
 * Runs SQL against the database the test server uses. A read while the
 * server writes finds it locked, so a refused one is tried again.
 */
function sql<Row>(command: string): Row[] {
	for (let attempt = 1; ; attempt++) {
		try {
			const out = execFileSync(
				"pnpm",
				["exec", "wrangler", "d1", "execute", "DB", "--local", "--json", "--command", command],
				{ encoding: "utf8", stdio: "pipe" },
			);
			const [result] = JSON.parse(out.slice(out.indexOf("["))) as { results: Row[] }[];
			return result?.results ?? [];
		} catch (error) {
			if (attempt === 5) throw error;
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500 * attempt);
		}
	}
}

/** Runs the Worker's scheduled handler for `cron`, as the trigger would, and waits for it to end. */
async function runTrigger(page: Page, cron: string) {
	const ran = await page.request.get(`/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(cron)}`);
	expect(ran.status(), `the ${cron} trigger`).toBe(200);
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

			test("an owner sees no way to pay, is told nothing of payment, and is not asked to accept the agreement again", async ({
				page,
			}) => {
				const owner = newPerson();
				await signIn(page, owner.email);
				const { slug } = await createOrganisation(page);
				const settings = destinationPath(slug, "settings");
				const plan = page.getByRole("region", { name: "Plan", exact: true });
				const ask = page.getByRole("region", { name: "Accept the data processing agreement" });

				// The plan as Timesifier set it: no trial, no choice of a plan, no word of Stripe.
				await openShell(page, settings);
				await expect(plan).toContainText("Plans are set by Timesifier. Ask us for more seats.");
				await expect(plan).toContainText("Free");
				await expect(plan).not.toContainText("Stripe");
				await expect(plan).not.toContainText("A trial");
				for (const name of ["Choose a plan", "Change seats", "Manage payment"]) {
					await expect(page.getByRole("button", { name })).toHaveCount(0);
				}
				await expect(page.getByRole("main")).not.toContainText("Stripe");
				// It accepted the agreement in force as it was made: nothing more is asked.
				await expect(ask).toHaveCount(0);
				await check(page, `closed-settings-owner-${at}`, [EMPTY_INPUT]);
				if (SHOTS) {
					await plan.scrollIntoViewIfNeeded();
					await plan.screenshot({ path: join(SHOTS, `closed-plan-owner-${at}.png`) });
				}

				// The form a page of an open deployment would post is refused, and leads nowhere.
				const refused = await page.request.post(settings, {
					form: { intent: "checkout", plan: "team", interval: "monthly" },
					headers: { Origin: new URL(page.url()).origin },
					maxRedirects: 0,
				});
				expect(refused.status()).toBe(404);
				expect(refused.headers().location).toBeUndefined();

				// The duties that tell owners that payment has opened, and send its email, run.
				await runTrigger(page, HOURLY);
				await runTrigger(page, EVERY_MINUTE);

				// Nobody was told: the bell is empty, and the ask is still not there.
				await openShell(page, settings);
				const band = page.getByRole("banner");
				await expect(
					band.getByRole("button", { name: "Notifications", exact: true }),
				).toBeVisible();
				await expect(band.getByRole("button", { name: /unread notification/ })).toHaveCount(0);
				await expect(ask).toHaveCount(0);
				await expect(plan).toContainText("Plans are set by Timesifier. Ask us for more seats.");
				expect(
					sql<{ told: number | null; customer: string | null; notices: number }>(
						`select payment_notice_sent_at as told, stripe_customer_id as customer, (select count(*) from notifications n where n.organisation_id = o.id) as notices from organisations o where slug = '${slug}'`,
					),
				).toEqual([{ told: null, customer: null, notices: 0 }]);

				// And "Paying for a plan" is not a kind of notification here.
				await openShell(page, accountPath(slug));
				const notifications = page.getByRole("region", { name: "Notifications" });
				await expect(notifications).toBeVisible();
				await expect(notifications).not.toContainText(KIND_WORDS["payment-opened"].label);
			});

			test("the price and security pages do not say payment is open", async ({ page }) => {
				await page.goto("/pricing");
				await expect(page.getByRole("heading", { level: 1 })).toHaveText(
					"Free until payment opens.",
				);
				const pricing = page.getByRole("main");
				await expect(pricing).toContainText("Nothing to pay today.");
				await expect(pricing).not.toContainText("Stripe");
				await expect(pricing).not.toContainText("Workspace settings");
				await check(page, `closed-pricing-${at}`);

				await page.goto("/security");
				const security = page.getByRole("main");
				await expect(security).toContainText(
					"Two companies process personal data for Timesifier, and no others.",
				);
				await expect(security).not.toContainText("Stripe");
				if (SHOTS) {
					await page.locator("#sub-processors").scrollIntoViewIfNeeded();
				}
				await check(page, `closed-security-${at}`);
			});
		});
	}
}
