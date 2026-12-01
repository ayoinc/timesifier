import type { Page } from "@playwright/test";

import { SIGNED_OUT } from "./auth-state";
import { expect, test } from "./fixtures";
import { layout } from "./layout";

// Sofia Sans and its stand-ins (app/styles/fonts.css; docs/decisions.md 92). Until
// a face's file arrives, the page is drawn in its stand-in: a face already on the
// machine, resized to Sofia Sans's widths and line box, so that nothing moves when
// the file comes. Runs in Chromium and in WebKit, on the home page, which needs
// no session.

test.use({ storageState: SIGNED_OUT });

/** The status of each stand-in face once it has been asked for, by family. */
function standIns(page: Page) {
	return page.evaluate(async () => {
		const faces = [...document.fonts].filter((face) => face.family.endsWith("Fallback"));
		await Promise.all(faces.map((face) => face.load().catch(() => face)));
		return faces.map((face) => `${face.family}: ${face.status}`).sort();
	});
}

/** Whether the faces of Sofia Sans the page uses have arrived. */
function sofiaArrived(page: Page) {
	return page.evaluate(() => {
		const used = [...document.fonts].filter(
			(face) => face.family.endsWith("Variable") && face.status !== "unloaded",
		);
		return used.length >= 2 && used.every((face) => face.status === "loaded");
	});
}

/**
 * The height of every element the page lays out, in document order, to the 1/64px
 * a layout is computed in. WebKit reports an inline box's height with float noise
 * past that (33.59998 against 33.59985), which is no difference in layout.
 */
function heights(page: Page) {
	return page.evaluate(() =>
		[...document.body.querySelectorAll<HTMLElement>("*")]
			.filter((element) => element instanceof HTMLElement)
			.map((element) => Math.round(element.getBoundingClientRect().height * 64) / 64),
	);
}

test("each stand-in is a face this machine has", async ({ page }) => {
	// local() names a face, not a family a system substitutes, so a machine without
	// any face the stand-in names draws in its default face instead: in Chrome on
	// Linux that was DejaVu Sans, and the home page was 274px taller until Sofia
	// Sans came.
	await page.goto("/");
	expect(await standIns(page)).toEqual([
		"Sofia Sans Condensed Fallback: loaded",
		"Sofia Sans Fallback: loaded",
	]);
});

for (const viewport of [
	{ width: 390, height: 844 },
	{ width: 1280, height: 800 },
]) {
	test.describe(`in a window ${viewport.width}px wide`, () => {
		// Without script the page holds still while it is measured: no clock ticks.
		// Without motion nothing on it is transformed.
		test.use({ viewport, javaScriptEnabled: false, reducedMotion: "reduce" });

		test("Sofia Sans arriving after the page is drawn moves nothing on it", async ({ page }) => {
			test.skip(
				process.platform === "linux",
				"On Linux the stand-ins cannot match Sofia Sans exactly. WebKit rounds a font's own ascent and descent to whole pixels but not a stand-in's overrides, so a row that lines its faces up on their baselines is about 0.2px shorter in the stand-in. Chromium hints its glyphs, which makes the stand-ins about 4% narrower than Sofia Sans, so three texts on this page wrap onto one more line once it arrives (docs/decisions.md 92).",
			);
			const { promise: held, resolve: arrive } = Promise.withResolvers<void>();
			await page.route("**/*.woff2", async (route) => {
				await held;
				await route.continue();
			});

			await page.goto("/", { waitUntil: "domcontentloaded" });
			await expect
				.poll(() => standIns(page))
				.toEqual(["Sofia Sans Condensed Fallback: loaded", "Sofia Sans Fallback: loaded"]);
			expect(await sofiaArrived(page)).toBe(false);
			const drawn = { layout: await layout(page), heights: await heights(page) };

			arrive();
			await expect.poll(() => sofiaArrived(page)).toBe(true);

			expect({ layout: await layout(page), heights: await heights(page) }).toEqual(drawn);
		});
	});
}
