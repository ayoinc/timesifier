import { setTimeout as delay } from "node:timers/promises";

import type { Locator, Page, Request, Route } from "@playwright/test";

import { destinationPath, organisationPath } from "../app/shell/destinations";
import { newPerson, ownAddress, signIn, TIME_WITH_TURNS } from "./auth";
import { SIGNED_OUT } from "./auth-state";
import { DIGIT_CHANGING, EMPTY_INPUT, problems } from "./axe";
import { expect, openShell, test } from "./fixtures";
import { createOrganisation } from "./organisation";
import { afternoonZone, createProject, workEveryDay } from "./timesheet";

// A move made while a save's reload is on its way (organize.spec.ts at 1280px
// dark, after #128 let the page be used as soon as a save answers). A tab or a
// step of the query that a route answers with what it holds read nothing again
// for that route; when the move landed first, React Router cancelled the save's
// reload, and the page kept what it showed before the save. Here the save's
// reload is held back, the move is made at once, and the page must show what
// the save did. Once the reload has landed, the same moves read nothing again.
// By the keyboard alone, at 390px and 1280px in both schemes, with axe.

test.use({ storageState: SIGNED_OUT, timezoneId: afternoonZone() });
test.describe.configure({ timeout: TIME_WITH_TURNS * 2 });

test.beforeEach(async ({ context, baseURL }) => {
	await ownAddress(context, baseURL);
});

/** How long the save's own reload is held back, so that the move lands first. */
const RELOAD_HELD_MS = 1_500;

const main = (page: Page) => page.getByRole("main");

/** Presses Tab until `target` has the focus. */
async function tabTo(page: Page, target: Locator, most = 120) {
	for (let step = 0; step < most; step++) {
		if (await target.evaluate((element) => element === document.activeElement)) return;
		await page.keyboard.press("Tab");
	}
	await expect(target).toBeFocused();
}

/** The routes a data request reads: all of them where it names none. */
function routesRead(request: Request): string | null {
	return new URL(request.url()).searchParams.get("_routes");
}

/**
 * From `armed`: once a form posted to `path`'s data has answered, holds its
 * reload, the next GET of `path`'s data that `isReload` picks, `RELOAD_HELD_MS`.
 * `stop()` waits for a held reload to go on its way, then holds nothing more;
 * the other routes of the page, such as the test's own address, stay.
 */
async function holdSaveReload(page: Page, path: string, isReload: (url: URL) => boolean) {
	const state = { armed: false, saved: false, held: 0, released: false };
	const matches = (url: URL) => url.pathname === `${path}.data`;
	const handler = async (route: Route) => {
		const request = route.request();
		if (!state.armed) return route.fallback();
		if (request.method() === "POST") {
			const response = await route.fetch();
			await route.fulfill({ response });
			state.saved = true;
			return;
		}
		if (state.saved && state.held === 0 && isReload(new URL(request.url()))) {
			state.held++;
			await delay(RELOAD_HELD_MS);
			state.released = true;
		}
		return route.fallback().catch(() => {});
	};
	await page.route(matches, handler);
	return Object.assign(state, {
		stop: async () => {
			if (state.held > 0) {
				await expect.poll(() => state.released, { timeout: RELOAD_HELD_MS + 5_000 }).toBe(true);
			}
			await page.unroute(matches, handler);
		},
	});
}

/** Counts the GETs of `path`'s data from now, and which routes each read. */
function countReads(page: Page, path: string) {
	const reads: (string | null)[] = [];
	page.on("request", (request) => {
		if (request.method() === "GET" && new URL(request.url()).pathname === `${path}.data`) {
			reads.push(routesRead(request));
		}
	});
	return reads;
}

for (const viewport of [
	{ width: 390, height: 844 },
	{ width: 1280, height: 800 },
]) {
	for (const colorScheme of ["light", "dark"] as const) {
		test.describe(`in a window ${viewport.width}px wide, in the ${colorScheme} scheme`, () => {
			test.use({ viewport, chosenScheme: colorScheme });

			test("a project archived, then the Archived tab at once: it is there", async ({ page }) => {
				await signIn(page, newPerson().email);
				const { slug } = await createOrganisation(page);
				await createProject(page, slug, "Design");
				const projects = destinationPath(slug, "projects");
				await openShell(page, projects);
				await expect(page.getByRole("button", { name: "Edit Design", exact: true })).toBeVisible();

				// The archive's reload reads Projects as it is, Active; the tab adds `show`.
				const hold = await holdSaveReload(page, projects, (url) => !url.searchParams.has("show"));
				hold.armed = true;
				await tabTo(page, page.getByRole("button", { name: "Edit Design", exact: true }));
				await page.keyboard.press("Enter");
				const editing = page.getByRole("dialog", { name: "Edit Design" });
				await tabTo(page, editing.getByRole("button", { name: "Archive project" }));
				await page.keyboard.press("Enter");
				const archiving = page.getByRole("dialog", { name: "Archive Design?" });
				await tabTo(page, archiving.getByRole("button", { name: "Archive project" }));
				await page.keyboard.press("Enter");
				await expect(archiving).toBeHidden();
				await expect(page.getByRole("status")).toContainText("Design is archived.");

				// At once, while the archive's reload is held: the Archived tab, by the arrow keys.
				await page.getByRole("tab", { name: "Active" }).focus();
				await page.keyboard.press("ArrowRight");
				await expect(page).toHaveURL(/\?show=archived$/);
				await expect(page.getByRole("list", { name: "Archived projects" })).toContainText(
					"Design",
					{ timeout: RELOAD_HELD_MS + 5_000 },
				);
				expect(hold.held).toBe(1);
				await hold.stop();
				expect(await problems(page, [EMPTY_INPUT]), "Archived, after the archive").toEqual([]);

				// The reload has landed: the tabs read nothing again.
				const reads = countReads(page, projects);
				await page.keyboard.press("ArrowLeft");
				await expect(page.getByRole("tab", { name: "Active" })).toBeFocused();
				await expect(page).not.toHaveURL(/show=archived/);
				await expect(main(page)).toContainText("No active projects.");
				await page.keyboard.press("ArrowRight");
				await expect(page.getByRole("list", { name: "Archived projects" })).toContainText("Design");
				expect(reads).toEqual([]);
			});

			test("a timer started, then the next day at once: the timer runs", async ({ page }) => {
				await signIn(page, newPerson().email);
				const { slug } = await createOrganisation(page);
				await createProject(page, slug, "Site");
				await workEveryDay(page, slug);
				const timesheet = organisationPath(slug);
				await openShell(page, timesheet);
				const timer = page.locator('[aria-label^="Stop timer for Site"]');
				await expect(timer).toHaveCount(0);

				// The start's reload reads today's Timesheet; a step adds `day`.
				const hold = await holdSaveReload(page, timesheet, (url) => !url.searchParams.has("day"));
				hold.armed = true;
				const heading = page.getByRole("heading", { level: 1, name: "Timesheet" });
				await heading.focus();
				await page.keyboard.press("n");
				const sheet = page.getByRole("dialog", { name: "Track time" });
				await expect(sheet.getByRole("combobox", { name: "Project" })).toBeFocused();
				await tabTo(page, sheet.getByRole("button", { name: "Start timer" }));
				await page.keyboard.press("Enter");
				await expect(sheet).toBeHidden();
				await expect.poll(() => hold.saved).toBe(true);

				// At once, while the start's reload is held: the next day, by its key.
				await heading.focus();
				await page.keyboard.press("]");
				await expect(page).toHaveURL(/\?day=\d{4}-\d{2}-\d{2}$/);
				expect(hold.held).toBe(1);
				// Once the held reload has gone on its way, the pending start is no longer
				// what is shown: the organisation's band reads the timer the start began.
				await expect.poll(() => hold.released, { timeout: RELOAD_HELD_MS + 5_000 }).toBe(true);
				await expect(timer).toHaveCount(1);
				await hold.stop();
				expect(
					await problems(page, [EMPTY_INPUT, DIGIT_CHANGING]),
					"the next day, a timer running",
				).toEqual([]);

				// The reload has landed: a step reads the Timesheet alone, not the layouts above it.
				const reads = countReads(page, timesheet);
				const tomorrow = page.url();
				await heading.focus();
				await page.keyboard.press("[");
				await expect(page).not.toHaveURL(tomorrow);
				await expect.poll(() => reads.length).toBeGreaterThan(0);
				for (const routes of reads) {
					expect(routes, "a step reads the Timesheet alone").not.toBeNull();
					expect(routes).not.toMatch(/\broot\b|routes\/app\/layout|routes\/app\/organisation/);
				}
				await expect(timer).toHaveCount(1);
			});
		});
	}
}
