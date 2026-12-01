import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";

import { destinationPath } from "../app/shell/destinations";
import { newPerson, ownAddress, setName, signIn } from "./auth";
import { SIGNED_OUT } from "./auth-state";
import { EMPTY_INPUT, OVER_SEVERAL_ELEMENTS, problems, UNDER_AN_OVERLAY } from "./axe";
import { expect, openShell, test } from "./fixtures";
import { createOrganisation } from "./organisation";

// TS-098f in the browser (research/contracts-model.md section 9). Finance opens
// Reports › Payroll for November 2026, sees what stops its export — a week of
// Bea's not approved and Tom's leave waiting — and is offered no export; once
// the week and the leave are approved, Finance exports it and downloads the
// run, all with the keyboard alone. The page, refused and exported, and the
// export's sheet are scanned at 390px and 1280px in both schemes, with no
// WCAG 2.2 A or AA violation. The server's 409 for a refused export is a
// Worker test's (test/pages/payroll.test.ts, "refusals"), so no console error
// is expected here.
//
// A new owner makes an organisation of their own. Its Finance person, its two
// employees with their contracts, their time and their weeks are written
// straight to the local D1 the server reads, as reports.spec.ts does, so the
// file is in the seeded project. November 2026 is fixed: it has ended on any
// day this runs, so nothing depends on the date.
//
// With SHOT_DIR set, each view is also photographed there.

const FINANCE_SESSION = join(tmpdir(), `timesifier-ts098f-${randomUUID()}.json`);
test.use({ storageState: FINANCE_SESSION });
test.describe.configure({ mode: "serial" });

const MONTH = "2026-11";
const NOVEMBER = "November 2026";
/** Every Monday of a week with a day of November. */
const WEEKS = ["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"];
const BEA_WAITS = "Bea Hartley's week of Mon 23 Nov isn't approved.";
const TOM_WAITS = "Leave waiting: Tom Lee, Thu 26 to Fri 27.";

let slug: string;
const bea = randomUUID();
const tom = randomUUID();

/** Runs SQL against the local D1 of the server under test. */
function execute(sql: string) {
	execFileSync("pnpm", ["exec", "wrangler", "d1", "execute", "DB", "--local", "--command", sql], {
		stdio: "pipe",
	});
}

const org = () => `(select id from organisations where slug = '${slug}')`;
const payrollPath = () => `${destinationPath(slug, "reports")}/payroll?month=${MONTH}`;

/** A weekday of November worked 09:00 to 16:30 UTC, the organisation's zone in winter. */
function workday(userId: string, project: string, day: string) {
	const start = Date.parse(`${day}T09:00:00Z`);
	return `insert into time_entries (id, organisation_id, user_id, project_id, started_at, spent_on, ended_at, created_at, updated_at) values ('${randomUUID()}', ${org()}, '${userId}', '${project}', ${start}, '${day}', ${start + 7.5 * 3_600_000}, 0, 0);`;
}

/** An employee paid by the hour from January, with their weeks of November approved. */
function employee(userId: string, name: string, worksNumber: string) {
	const contract = randomUUID();
	return [
		`insert into users (id, name, email, email_verified, created_at, updated_at) values ('${userId}', '${name}', '${userId}@example.com', 1, 0, 0);`,
		`insert into memberships (id, organisation_id, user_id, role, created_at, updated_at) values ('${randomUUID()}', ${org()}, '${userId}', 'member', 0, 0);`,
		`insert into contracts (id, organisation_id, user_id, kind, starts_on, works_number, created_at, updated_at) values ('${contract}', ${org()}, '${userId}', 'permanent', '2026-01-05', '${worksNumber}', 0, 0);`,
		`insert into contract_versions (id, organisation_id, contract_id, effective_from, pay_basis, pay_minor, currency, created_at, updated_at) values ('${randomUUID()}', ${org()}, '${contract}', '2026-01-05', 'hourly', 1500, 'GBP', 0, 0);`,
		...WEEKS.map(
			(week) =>
				`insert into periods (id, organisation_id, user_id, starts_on, ends_on, status, submitted_at, created_at, updated_at) values ('${randomUUID()}', ${org()}, '${userId}', '${week}', date('${week}', '+6 days'), 'approved', 0, 0, 0);`,
		),
	];
}

test.beforeAll(async ({ browser, baseURL }) => {
	test.setTimeout(180_000);
	const owner = await browser.newContext({ baseURL, storageState: SIGNED_OUT });
	await ownAddress(owner, baseURL);
	const page = await owner.newPage();
	await signIn(page, newPerson().email);
	({ slug } = await createOrganisation(page));
	await owner.close();

	const finance = await browser.newContext({ baseURL, storageState: SIGNED_OUT });
	await ownAddress(finance, baseURL);
	const financeEmail = newPerson().email;
	const financePage = await finance.newPage();
	await signIn(financePage, financeEmail);
	await setName(financePage, "Katherine Finance");
	await finance.storageState({ path: FINANCE_SESSION });
	await finance.close();

	const project = randomUUID();
	execute(
		[
			`insert into memberships (id, organisation_id, user_id, role, created_at, updated_at) values ('${randomUUID()}', ${org()}, (select id from users where email = '${financeEmail}'), 'finance', 0, 0);`,
			`insert into projects (id, organisation_id, name, name_key, created_at, updated_at) values ('${project}', ${org()}, 'Site', 'site', 0, 0);`,
			...employee(bea, "Bea Hartley", "W-001"),
			...employee(tom, "Tom Lee", "W-002"),
			...["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-23"].map(
				(day) => workday(bea, project, day),
			),
			...["2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13"].map((day) =>
				workday(tom, project, day),
			),
			// What stops the export: Bea's last full week is only submitted, and Tom's leave waits.
			`update periods set status = 'submitted' where user_id = '${bea}' and starts_on = '2026-11-23';`,
			`insert into leave_requests (id, organisation_id, user_id, kind_id, starts_on, ends_on, starts_half, ends_half, status, created_at, updated_at) values ('${randomUUID()}', ${org()}, '${tom}', (select id from leave_kinds where organisation_id = ${org()} and key = 'annual'), '2026-11-26', '2026-11-27', 0, 0, 'pending', 0, 0);`,
		].join(" "),
	);
});

/** Photographs the page when SHOT_DIR is set: the whole page, or the window as it stands. */
async function shot(page: Page, name: string, { window = false } = {}) {
	const directory = process.env.SHOT_DIR;
	if (!directory) return;
	const path = join(directory, `${name}.png`);
	const size = page.viewportSize();
	if (window || !size) {
		await page.screenshot({ path });
		return;
	}
	const height = await page.evaluate(() => document.documentElement.scrollHeight);
	await page.setViewportSize({ width: size.width, height: Math.max(height, size.height) });
	await page.screenshot({ path });
	await page.setViewportSize(size);
}

async function expectNoProblems(page: Page, what: string, unmeasurable: string[] = []) {
	await expect(page.getByRole("heading", { level: 1, name: "Reports", exact: true })).toBeVisible();
	expect(await problems(page, unmeasurable), `problems in ${what}`).toEqual([]);
}

/** Presses Tab until `target` has the focus. */
async function tabTo(page: Page, target: Locator) {
	for (let presses = 0; presses < 40; presses++) {
		if (await target.evaluate((element) => element === document.activeElement)) break;
		await page.keyboard.press("Tab");
	}
	await expect(target).toBeFocused();
}

const stops = (page: Page) => page.getByRole("region", { name: "What stops the export" });
const exportButton = (page: Page) =>
	page.getByRole("button", { name: `Export ${NOVEMBER}`, exact: true });
const exportSheet = (page: Page) => page.getByRole("dialog", { name: `Export ${NOVEMBER}` });

/** Opens the export's sheet from the keyboard and presses its Export. */
async function exportWithKeyboard(page: Page) {
	await tabTo(page, exportButton(page));
	await page.keyboard.press("Enter");
	const sheet = exportSheet(page);
	await expect(sheet).toBeVisible();
	await expect(sheet).toContainText("Generic CSV, a summary and a detail");
	await tabTo(page, sheet.getByRole("button", { name: "Export", exact: true }));
	await page.keyboard.press("Enter");
	return sheet;
}

/**
 * The page scanned and photographed at each size and scheme: refused, with no
 * export offered; exported, with the sheet of a second export open too.
 */
function scanned(state: "refused" | "exported") {
	for (const viewport of [
		{ width: 390, height: 844 },
		{ width: 1280, height: 800 },
	]) {
		for (const colorScheme of ["light", "dark"] as const) {
			test.describe(`${state}, in a window ${viewport.width}px wide, in the ${colorScheme} scheme`, () => {
				test.use({ viewport, chosenScheme: colorScheme });
				const suffix = `${state}-${viewport.width}-${colorScheme}`;

				test(`Reports › Payroll ${state}`, async ({ page }) => {
					await openShell(page, payrollPath());
					await expect(stops(page)).toBeVisible();
					await expectNoProblems(page, `Payroll ${state}`, [EMPTY_INPUT]);
					await shot(page, `payroll-${suffix}`);
					if (state === "refused") {
						await expect(exportButton(page)).toHaveCount(0);
						return;
					}

					await exportButton(page).focus();
					await page.keyboard.press("Enter");
					await expect(exportSheet(page)).toBeVisible();
					expect(
						await problems(page, [UNDER_AN_OVERLAY, OVER_SEVERAL_ELEMENTS, EMPTY_INPUT]),
						"problems with the sheet open",
					).toEqual([]);
					await shot(page, `payroll-sheet-${suffix}`, { window: true });
					await page.keyboard.press("Escape");
					await expect(exportSheet(page)).toBeHidden();
				});
			});
		}
	}
}

scanned("refused");

test("Finance previews November, sees what stops it, and exports it once approved", async ({
	page,
}) => {
	await openShell(page, payrollPath());
	await expect(
		page.getByRole("heading", { level: 2, name: "What stops the export" }),
	).toBeVisible();
	// One sentence each, in whichever order the people come.
	await expect(stops(page).getByRole("listitem")).toHaveCount(2);
	await expect(stops(page)).toContainText(BEA_WAITS);
	await expect(stops(page)).toContainText(TOM_WAITS);
	// Both are in the preview all the same, with their works numbers and hours as the app writes them.
	const people = page.getByRole("list", { name: "People in the payroll" });
	await expect(people).toContainText("Bea Hartley");
	await expect(people).toContainText("Works number W-001");
	await expect(people).toContainText("Tom Lee");
	await expect(people).toContainText("157:30");
	await expect(people).not.toContainText("157.500000");
	await expect(page.getByRole("region", { name: "Exports" })).toContainText(
		`${NOVEMBER} hasn't been exported.`,
	);

	// No export is offered while anything stops it.
	await expect(exportButton(page)).toHaveCount(0);
	await expect(stops(page)).toContainText(
		`${NOVEMBER} can be exported once nothing above stops it.`,
	);

	// A manager approves Bea's week and Tom's leave.
	execute(
		[
			`update periods set status = 'approved' where user_id = '${bea}' and starts_on = '2026-11-23';`,
			`update leave_requests set status = 'approved' where user_id = '${tom}';`,
		].join(" "),
	);
	await page.reload();
	await expect(stops(page)).toContainText(`Nothing stops the export of ${NOVEMBER}.`);
	await exportWithKeyboard(page);
	await expect(exportSheet(page)).toBeHidden();
	await expect(page.getByRole("status")).toHaveText(
		`Exported ${NOVEMBER} for 2 people. Download it under Exports.`,
	);
	const exports = page.getByRole("region", { name: "Exports" });
	await expect(exports).toContainText("Generic CSV, a summary and a detail, 2 people");
	await expect(exports).toContainText("by Katherine Finance");

	// The run downloads as a ZIP, from the keyboard.
	const download = exports.getByRole("link", { name: "Download" });
	await tabTo(page, download);
	const downloading = page.waitForEvent("download");
	await page.keyboard.press("Enter");
	expect((await downloading).suggestedFilename()).toMatch(/payroll-2026-11.*\.zip$/);
});

scanned("exported");
