import { execFileSync } from "node:child_process";

import { COLOR_SCHEME_COOKIE } from "../app/shell/color-scheme.server";
import { destinationPath } from "../app/shell/destinations";
import { ARRIVAL, newPerson, ownAddress, signIn, TIME_WITH_TURNS } from "./auth";
import { SIGNED_OUT } from "./auth-state";
import { problems } from "./axe";
import { expect, openShell, test } from "./fixtures";
import { createOrganisation } from "./organisation";

// The terms an owner accepts for an organisation (TS-162, docs/decisions.md
// entry 95), a journey beside the data processing agreement's
// (e2e/dpa-acceptance.spec.ts). Creating an organisation accepts this version;
// an organisation that holds an older one, or none, asks its owners once, in
// Workspace settings. Such an organisation is made by writing to the database,
// so this file is one of those that run after every other, one test at a time
// (playwright.config.ts).

test.describe("the terms", () => {
	test.use({ storageState: SIGNED_OUT });
	test.describe.configure({ timeout: 2 * TIME_WITH_TURNS });

	test.beforeEach(async ({ context, baseURL }) => {
		await ownAddress(context, baseURL);
	});

	test("an owner reads the new terms and accepts them in Workspace settings", async ({
		page,
		context,
		baseURL,
	}) => {
		await signIn(page, newPerson().email);
		await expect(page).toHaveURL(ARRIVAL);
		const { name, slug } = await createOrganisation(page);
		const settings = destinationPath(slug, "settings");
		const ask = page.getByRole("region", { name: "Accept the terms" });

		// Accepted at creation: nothing is asked.
		await openShell(page, settings);
		await expect(page.getByRole("heading", { level: 2, name: "General" })).toBeVisible();
		await expect(ask).toHaveCount(0);
		const atCreation = acceptedVersion(slug);
		expect(atCreation).toMatch(/^\d{4}-\d{2}-\d{2}$/);

		// An organisation made before this version holds none.
		forgetAcceptance(slug);
		expect(acceptedVersion(slug)).toBeNull();
		for (const scheme of ["light", "dark"] as const) {
			// As My account sets it for a person who chose the scheme (e2e/fixtures.ts).
			await context.addCookies([
				{
					name: COLOR_SCHEME_COOKIE,
					value: scheme,
					domain: new URL(baseURL ?? "http://localhost").hostname,
					path: "/",
					secure: true,
					sameSite: "Lax",
				},
			]);
			for (const viewport of [
				{ width: 390, height: 844 },
				{ width: 1280, height: 800 },
			]) {
				const where = `${viewport.width}px, ${scheme}`;
				await page.setViewportSize(viewport);
				await openShell(page, settings);
				await expect(ask, where).toBeVisible();
				expect(
					await page.evaluate(() => getComputedStyle(document.body).colorScheme),
					where,
				).toContain(scheme);
				await expect(ask).toContainText(
					`It says what ${name} and the company that runs Timesifier`,
				);
				expect(await problems(page), where).toEqual([]);
				// The owner's screenshots of the ask: SHOT_DIR=<directory> writes them there.
				if (process.env.SHOT_DIR) {
					await page.screenshot({
						path: `${process.env.SHOT_DIR}/terms-ask-${viewport.width}-${scheme}.png`,
					});
				}
				expect(
					await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
					where,
				).toBeLessThanOrEqual(0);
			}
		}

		// Reading them: the link in the ask, by keyboard, leads to the terms and their new parts.
		const link = ask.getByRole("link", { name: "terms", exact: true });
		await expect(link).toHaveAttribute("href", "/terms");
		await link.focus();
		await page.keyboard.press("Enter");
		await expect(page).toHaveURL("/terms");
		await expect(page.getByRole("heading", { level: 1, name: "Terms" })).toBeVisible();
		for (const part of ["Cancelling and refunds", "Liability", "Law and disputes"]) {
			await expect(page.getByRole("heading", { level: 2, name: part })).toBeVisible();
		}

		// Accepting them, with the keyboard: the page says so, and the ask is gone for good.
		await openShell(page, settings);
		const accept = ask.getByRole("button", { name: "Accept the terms" });
		await accept.focus();
		await page.keyboard.press("Enter");
		await expect(page.getByRole("status")).toHaveText(`The terms are accepted for ${name}.`);
		await expect(ask).toHaveCount(0);
		await page.reload();
		await expect(page.getByRole("heading", { level: 2, name: "General" })).toBeVisible();
		await expect(ask).toHaveCount(0);
		// The same version an organisation created today holds.
		expect(acceptedVersion(slug)).toBe(atCreation);
	});
});

/**
 * Runs SQL against the database the test server uses. A write while the
 * server writes finds it locked, so a refused one is tried again.
 */
function sql(command: string): string {
	for (let attempt = 1; ; attempt++) {
		try {
			return execFileSync(
				"pnpm",
				["exec", "wrangler", "d1", "execute", "DB", "--local", "--json", "--command", command],
				{ encoding: "utf8", stdio: "pipe" },
			);
		} catch (error) {
			if (attempt === 5) throw error;
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500 * attempt);
		}
	}
}

/** Makes the organisation one created before acceptance of the terms was kept: it holds no version. */
function forgetAcceptance(slug: string) {
	sql(
		`update organisations set terms_version = null, terms_accepted_at = null, terms_accepted_by = null where slug = '${slug}'`,
	);
}

/** The version of the terms the organisation holds, as the database has it. */
function acceptedVersion(slug: string): string | null {
	const out = sql(`select terms_version from organisations where slug = '${slug}'`);
	const [result] = JSON.parse(out.slice(out.indexOf("["))) as {
		results: { terms_version: string | null }[];
	}[];
	return result?.results[0]?.terms_version ?? null;
}
