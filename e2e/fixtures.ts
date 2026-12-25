import {
	type BrowserContext,
	test as base,
	expect,
	type Locator,
	type Page,
} from "@playwright/test";

import { COLOR_SCHEME_COOKIE, type ColorSchemeChoice } from "../app/shell/color-scheme.server";
import { E2E_NOW } from "./clock";

/** Turnstile's script, as app/routes/auth/RobotCheck.tsx fetches it. */
const TURNSTILE_SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

/**
 * Whether the tests run Cloudflare's own widget: only with E2E_TURNSTILE=real
 * and without E2E_NOW. Cloudflare answers some runners 403 for the widget's
 * frame, and then nobody in the run can sign in, so a run does not depend on
 * it unless it is asked to.
 */
export const REAL_TURNSTILE = process.env.E2E_TURNSTILE === "real" && E2E_NOW === undefined;

/**
 * Turnstile's API as RobotCheck calls it, standing in for Cloudflare's script.
 * Each check passes at once with the dummy token Cloudflare's test site keys
 * give, which the server's test secret accepts; with a site key of Cloudflare's
 * that fails every check ("2x…") it fails as the widget does. The page still asks for the
 * script at Cloudflare's address, so the policy that lets it in is still held
 * to. Cloudflare's widget gives no token to a page whose clock is not now, so
 * under E2E_NOW there is no other way to sign in.
 * https://developers.cloudflare.com/turnstile/troubleshooting/testing/
 */
const TURNSTILE_STAND_IN = `{
	const widgets = new Map();
	const pass = (id) => setTimeout(() => {
		const options = widgets.get(id);
		if (options?.sitekey?.startsWith("2x")) options["error-callback"]?.("600010");
		else options?.callback?.("XXXX.DUMMY.TOKEN.XXXX");
	});
	window.turnstile = {
		render(container, options) {
			const id = "stand-in-" + (widgets.size + 1);
			widgets.set(id, options);
			pass(id);
			return id;
		},
		reset: pass,
		remove: (id) => widgets.delete(id),
	};
}`;

/** Stands in for Turnstile in `context` and, with E2E_NOW, sets its clock at that instant. */
async function atTestNow(context: BrowserContext) {
	if (!REAL_TURNSTILE) {
		await context.route(TURNSTILE_SCRIPT, (route) =>
			route.fulfill({ contentType: "text/javascript", body: TURNSTILE_STAND_IN }),
		);
	}
	if (E2E_NOW !== undefined) await context.clock.setFixedTime(E2E_NOW);
}

type PolicyViolation = { directive: string; blocked: string; sample: string };

declare global {
	interface Window {
		__reportPolicyViolation?: (violation: PolicyViolation) => void;
	}
}

/**
 * Requests the server is meant to refuse: the statuses expected, by the path
 * they are answered on. An object, not a list: Playwright reads a list given
 * to `test.use` as a value with its options.
 */
export type Refusals = Record<string, number[]>;

/** Messages of the errors a test throws in its page on purpose. Any other uncaught error still fails it. */
export type Thrown = readonly string[];

/**
 * Every browser test imports `test` from here. A test fails when its page raises a
 * `securitypolicyviolation` event, logs a console error or throws: a page that
 * works but breaks the Content Security Policy is a failing page.
 *
 * Chromium logs a console error for every response with a status of 400 or
 * above. A test that makes the server refuse a request on purpose names the
 * refusal with `test.use({ refusals: { "/path": [403] } })`; any other error
 * still fails it.
 *
 * Every page is light unless the person chose otherwise on My account, whatever
 * the device prefers. A test of a page in another scheme is a test of a person
 * who chose it: `test.use({ chosenScheme: "dark" })` gives the browser the
 * cookie My account would have set.
 *
 * With E2E_NOW, every page's clock reads that instant, as the server's does
 * (e2e/clock.ts): the page a test is given and every page of a context a test
 * makes itself with `browser.newContext`. `setFixedTime` fixes `Date` and
 * leaves the page's timers running; a test that moves time itself calls
 * `page.clock.install` with `testNow()`, which takes over from it.
 *
 * Turnstile is stood in for (`TURNSTILE_STAND_IN`) in every such page and
 * context, with or without E2E_NOW, unless E2E_TURNSTILE=real.
 */
export const test = base.extend<
	{
		pageHealth: undefined;
		refusals: Refusals;
		thrown: Thrown;
		chosenScheme: ColorSchemeChoice | undefined;
		schemeCookie: undefined;
		fixedClock: undefined;
	},
	{ clockedContexts: undefined }
>({
	// Every context made in this worker, by a fixture or by a test, starts as `atTestNow` leaves it.
	clockedContexts: [
		async ({ browser }, use) => {
			const newContext = browser.newContext.bind(browser);
			browser.newContext = async (options) => {
				const context = await newContext(options);
				await atTestNow(context);
				return context;
			};
			await use(undefined);
		},
		{ scope: "worker", auto: true },
	],
	fixedClock: [
		async ({ context }, use) => {
			await atTestNow(context);
			await use(undefined);
		},
		{ auto: true },
	],
	refusals: [{}, { option: true }],
	thrown: [[], { option: true }],
	chosenScheme: [undefined, { option: true }],
	schemeCookie: [
		async ({ context, baseURL, chosenScheme, browserName }, use, testInfo) => {
			// A choice lives in a `__Host-` cookie, which must be `Secure`, and WebKit on
			// Linux keeps no `Secure` cookie for http://localhost: a test of a chosen
			// scheme other than the default, light, runs in Chromium only, as the signed-in
			// tests do for the same reason.
			testInfo.skip(
				chosenScheme !== undefined && chosenScheme !== "light" && browserName === "webkit",
				"WebKit keeps no Secure cookie on http://localhost",
			);
			if (chosenScheme) {
				// By host and path, as a saved session's cookies are given back: a
				// `__Host-` cookie named by an http address is refused.
				await context.addCookies([
					{
						name: COLOR_SCHEME_COOKIE,
						value: chosenScheme,
						domain: new URL(baseURL ?? "http://localhost").hostname,
						path: "/",
						secure: true,
						sameSite: "Lax",
					},
				]);
			}
			await use(undefined);
		},
		{ auto: true },
	],
	pageHealth: [
		async ({ page, refusals, thrown }, use) => {
			const violations: PolicyViolation[] = [];
			const errors: string[] = [];
			const meant = (text: string, url: string) =>
				(refusals[URL.parse(url)?.pathname ?? ""] ?? []).some((status) =>
					text.startsWith(
						`Failed to load resource: the server responded with a status of ${status} `,
					),
				);

			await page.exposeFunction("__reportPolicyViolation", (violation: PolicyViolation) => {
				violations.push(violation);
			});
			// Runs before any script of the page, so nothing is missed during hydration.
			await page.addInitScript(() => {
				document.addEventListener("securitypolicyviolation", (event) => {
					window.__reportPolicyViolation?.({
						directive: event.effectiveDirective,
						blocked: event.blockedURI,
						sample: event.sample,
					});
				});
			});
			page.on("console", (message) => {
				if (message.type() !== "error") return;
				if (!meant(message.text(), message.location().url)) errors.push(message.text());
			});
			page.on("pageerror", (error) => {
				if (!thrown.includes(error.message)) errors.push(`uncaught: ${error.message}`);
			});

			await use(undefined);

			expect(violations, "Content Security Policy violations").toEqual([]);
			expect(errors, "console errors").toEqual([]);
		},
		{ auto: true },
	],
});

/**
 * Opens the component gallery and waits until React has taken over the page.
 * The sign is the <style> element React Aria adds from an effect; the markup the
 * server sends looks ready before that, and its controls do not yet respond.
 */
export async function openGallery(page: Page, path = "/design") {
	await page.goto(path);
	await expect(page.locator("#react-aria-pressable-style")).toBeAttached();
}

/**
 * Waits until React has taken over the page that is open. Before that a press
 * on a link is an ordinary one, and a button does nothing. The sign is the
 * record React keeps on each element it has hydrated, read from the first link
 * or button in `within`; nothing a person can see changes at that moment.
 *
 * The navigation is taken over before the page beside it, which is drawn under
 * <Activity> (TS-096) and hydrated after it. A press, or a key pressed with the
 * focus inside the page, makes React take the page over at once. A key the
 * whole document listens for (N, [ and ], the calendar's - and +), pressed
 * with the focus still on the document, is lost until React has reached the
 * page: a test of such a key puts the focus on the page's heading first.
 */
export async function takenOver(page: Page, within = "nav") {
	await page.waitForFunction((container) => {
		const control = document.querySelector(`${container} :is(a, button)`);
		return control !== null && Object.keys(control).some((key) => key.startsWith("__reactFiber"));
	}, within);
}

/**
 * Opens a page whose links React Router handles and waits until React has taken
 * over the page: until then the browser loads the next page whole, with no
 * transition and no move of the focus.
 */
export async function openShell(page: Page, path: string, within = "nav") {
	await page.goto(path);
	await takenOver(page, within);
}

/** The destinations' links: the main navigation's list, after the timer's control (TS-051). */
export function destinationLinks(page: Page): Locator {
	return page.getByRole("navigation", { name: "Main" }).locator("ul").first().getByRole("link");
}

export { expect };
