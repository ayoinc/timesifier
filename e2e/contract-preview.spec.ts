import { setTimeout as delay } from "node:timers/promises";

import type { Locator, Page, Request, Route } from "@playwright/test";

import { destinationPath } from "../app/shell/destinations";
import { newPerson, ownAddress, setName, signIn, TIME_WITH_TURNS } from "./auth";
import { SIGNED_OUT } from "./auth-state";
import { EMPTY_INPUT, OVER_SEVERAL_ELEMENTS, problems, UNDER_AN_OVERLAY } from "./axe";
import { expect, openShell, test } from "./fixtures";
import { createOrganisation } from "./organisation";

// A contract given while the Give sheet's balance preview is still on its way
// (CI on #133, contracts.spec.ts:190). The preview, asked as the fields change,
// answered after the Give; the reload it brought read every route but the
// Contract page's, landed first, and cancelled the Give's own reload, so the
// page went on saying there was no contract. Here the last preview is held
// until the Give has answered, and the Give's reload a moment longer, which is
// the order that lost it; the page must show the contract all the same. A sole
// owner, by the keyboard alone, at 390px and 1280px in both schemes, with axe.

test.use({ storageState: SIGNED_OUT });
test.describe.configure({ timeout: TIME_WITH_TURNS * 2 });

test.beforeEach(async ({ context, baseURL }) => {
	await ownAddress(context, baseURL);
});

const NAME = "Ada Lovelace";
/** How long the Give's own reload is held back, so that a preview's lands first. */
const GIVE_RELOAD_HELD_MS = 1_500;

const main = (page: Page) => page.getByRole("main");

/** Presses Tab until `target` has the focus. */
async function tabTo(page: Page, target: Locator, most = 120) {
	for (let step = 0; step < most; step++) {
		if (await target.evaluate((element) => element === document.activeElement)) return;
		await page.keyboard.press("Tab");
	}
	await expect(target).toBeFocused();
}

/** Whether a request is the Give or Change sheet's balance preview, however it is asked. */
function isPreview(request: Request): boolean {
	const { pathname } = new URL(request.url());
	if (request.method() === "GET") return /\/contract\/preview(?:\.data)?$/.test(pathname);
	const body = request.postDataBuffer()?.toString() ?? "";
	return /(?:^|&)intent=preview(?:&|$)|name="intent"\r\n\r\npreview\r\n/.test(body);
}

/**
 * From `arm()`: holds each preview until the Give has answered, then holds the
 * Give's own reload of the Contract page `GIVE_RELOAD_HELD_MS` longer, so that
 * whatever a preview brings lands before it.
 */
async function holdPreviewsPastGive(page: Page) {
	let armed = false;
	const given = Promise.withResolvers<void>();
	const state = { previews: 0, given: false };
	await page.route(
		(url) => /\/contract(?:\/preview)?(?:\.data)?$/.test(url.pathname),
		async (route: Route) => {
			const request = route.request();
			if (!armed) return route.fallback();
			if (isPreview(request)) {
				state.previews++;
				await given.promise;
				return route.fallback().catch(() => {});
			}
			if (request.method() === "POST") {
				const response = await route.fetch();
				await route.fulfill({ response });
				state.given = true;
				given.resolve();
				return;
			}
			// The Give's own reload reads the Contract page; a preview's left it out.
			const routes = new URL(request.url()).searchParams.get("_routes");
			if (state.given && (routes === null || routes.includes("routes/app/contract"))) {
				await delay(GIVE_RELOAD_HELD_MS);
			}
			return route.fallback().catch(() => {});
		},
	);
	return {
		arm: () => {
			armed = true;
		},
		state,
	};
}

for (const viewport of [
	{ width: 390, height: 844 },
	{ width: 1280, height: 800 },
]) {
	for (const colorScheme of ["light", "dark"] as const) {
		test.describe(`in a window ${viewport.width}px wide, in the ${colorScheme} scheme`, () => {
			test.use({ viewport, chosenScheme: colorScheme });

			test("a contract given while its preview is on its way shows on the page", async ({
				page,
			}) => {
				await signIn(page, newPerson().email);
				const { slug } = await createOrganisation(page);
				await setName(page, NAME);
				await openShell(page, destinationPath(slug, "team"));
				await tabTo(
					page,
					page.getByRole("list", { name: "People" }).getByRole("link", { name: NAME }),
				);
				await page.keyboard.press("Enter");
				const contractTab = page
					.getByRole("group", { name: "Their pages" })
					.getByRole("link", { name: "Contract" });
				await tabTo(page, contractTab);
				await page.keyboard.press("Enter");
				await expect(contractTab).toHaveAttribute("aria-current", "page");
				await expect(main(page)).toContainText("You have no contract here.");

				const hold = await holdPreviewsPastGive(page);
				await tabTo(page, main(page).getByRole("button", { name: "Give a contract" }));
				await page.keyboard.press("Enter");
				const give = page.getByRole("dialog", { name: `Give ${NAME} a contract` });
				await expect(give.getByLabel("First day")).not.toHaveValue("");
				await tabTo(page, give.getByRole("textbox", { name: "Job title" }));
				await page.keyboard.type("Designer");
				await tabTo(page, give.getByRole("textbox", { name: /^Pay, in / }));
				// The preview the pay asks for is held until the Give has answered.
				hold.arm();
				await page.keyboard.type("18000");
				await expect.poll(() => hold.state.previews).toBeGreaterThan(0);
				// While the preview is held the page waits, and from 150ms its pending bar
				// runs across the top for as long as it does: the page never holds still to
				// be scanned. With reduced motion the bar stands still across the width
				// (app/app.css, `.pending-bar`), so the sheet is scanned as it waits.
				await page.emulateMedia({ reducedMotion: "reduce" });
				expect(
					await problems(page, [UNDER_AN_OVERLAY, OVER_SEVERAL_ELEMENTS, EMPTY_INPUT]),
					"the Give sheet",
				).toEqual([]);
				await page.emulateMedia({ reducedMotion: "no-preference" });
				await tabTo(page, give.getByRole("button", { name: "Give contract" }));
				await page.keyboard.press("Enter");

				await expect(give).toBeHidden({ timeout: GIVE_RELOAD_HELD_MS + 5_000 });
				await expect(main(page).getByRole("status").first()).toContainText(
					"The contract is given, from",
				);
				expect(hold.state.given).toBe(true);
				// The page reads the contract it was given, not the none it had.
				await expect(main(page)).toContainText("Paid £18,000.00 a year.", {
					timeout: GIVE_RELOAD_HELD_MS + 5_000,
				});
				await expect(main(page)).toContainText("Designer.");
				await expect(main(page)).not.toContainText("You have no contract here.");
				await page.unrouteAll({ behavior: "ignoreErrors" });
				expect(await problems(page), "the contract given").toEqual([]);
			});
		});
	}
}
