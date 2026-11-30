import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { RECORDS_SEGMENT } from "../app/compliance/paths";
import { destinationPath, organisationPath } from "../app/shell/destinations";
import { newPerson, ownAddress, signIn, TIME_WITH_TURNS } from "./auth";
import { SIGNED_OUT } from "./auth-state";
import { OVER_SEVERAL_ELEMENTS, problems, UNDER_AN_OVERLAY } from "./axe";
import { expect, openShell, test } from "./fixtures";
import { createOrganisation } from "./organisation";

// Records kept (TS-150, decision 86). A member with leave in January 2026 is
// removed; his requests stay. The owner, with the keyboard alone, opens
// Workspace settings › Records kept, holds his records with a reason, and
// reads his leave in Reports › Leave, named "(left)". Every view is scanned,
// at both widths and in both schemes.
//
// With TS150_SHOTS set to a folder, each view is also photographed there.

test.use({ storageState: SIGNED_OUT });
test.describe.configure({ timeout: TIME_WITH_TURNS * 2 });

test.beforeEach(async ({ context, baseURL }) => {
	await ownAddress(context, baseURL);
});

const SHOTS = process.env.TS150_SHOTS;

/** Runs SQL against the database the test server uses; a locked write is tried again. */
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

/**
 * Gives the organisation `slug` a member, Linus Torvalds, with three days of
 * annual leave and a day of sick leave in January 2026, approved, and then
 * removes him, as the Members page does: his membership's row goes.
 */
function seedLeaver(slug: string): void {
	const now = Date.now();
	const organisation = `(select id from organisations where slug = '${slug}')`;
	const linus = randomUUID();
	const kind = (key: string) =>
		`(select id from leave_kinds where organisation_id = ${organisation} and key = '${key}')`;
	const leave = (key: string, startsOn: string, endsOn: string) =>
		`insert into leave_requests (id, organisation_id, user_id, kind_id, starts_on, ends_on, status, created_at, updated_at) values ('${randomUUID()}', ${organisation}, '${linus}', ${kind(key)}, '${startsOn}', '${endsOn}', 'approved', ${now}, ${now})`;
	sql(
		[
			`insert into users (id, name, email, email_verified, created_at, updated_at) values ('${linus}', 'Linus Torvalds', 'linus-${linus}@example.com', 1, ${now}, ${now})`,
			`insert into memberships (id, organisation_id, user_id, role, created_at, updated_at) values ('${randomUUID()}', ${organisation}, '${linus}', 'member', ${now}, ${now})`,
			leave("annual", "2026-01-05", "2026-01-07"),
			leave("sick", "2026-01-12", "2026-01-12"),
			`delete from memberships where organisation_id = ${organisation} and user_id = '${linus}'`,
			// The record of his leaving, as the Members page writes it, on 30 November 2026.
			`insert into activity_records (id, organisation_id, actor_id, source, action, subject_type, subject_id, owner_id, summary, created_at) values ('${randomUUID()}', ${organisation}, null, 'web', 'membership.removed', 'membership', '${randomUUID()}', '${linus}', '{}', ${Date.parse("2026-11-30T12:00:00Z")})`,
		].join("; "),
	);
}

/** Scans the page, and photographs it first when shots are asked for. */
async function check(page: Page, shot: string, unmeasurable: string[] = []) {
	const found = await problems(page, unmeasurable);
	if (SHOTS) {
		mkdirSync(SHOTS, { recursive: true });
		await page.screenshot({ path: join(SHOTS, `${shot}.png`), fullPage: true });
	}
	expect(found, `problems in ${shot}`).toEqual([]);
}

/** Moves the focus to `control` and presses Enter on it. */
async function pressEnterOn(page: Page, control: Locator) {
	await control.focus();
	await expect(control).toBeFocused();
	await page.keyboard.press("Enter");
}

for (const viewport of [
	{ width: 390, height: 844 },
	{ width: 1280, height: 800 },
]) {
	for (const colorScheme of ["light", "dark"] as const) {
		test.describe(`in a window ${viewport.width}px wide, in the ${colorScheme} scheme`, () => {
			test.use({ viewport, chosenScheme: colorScheme });
			const at = `${viewport.width}-${colorScheme}`;

			test("a removed member's leave stays: the owner holds his records and reads his leave in Reports", async ({
				page,
			}) => {
				const owner = newPerson();
				await signIn(page, owner.email);
				const { slug } = await createOrganisation(page);
				seedLeaver(slug);
				const main = page.getByRole("main");

				// Workspace settings leads to Records kept.
				await openShell(page, destinationPath(slug, "settings"));
				await pressEnterOn(page, main.getByRole("link", { name: "Records kept" }));
				await expect(page).toHaveURL(new RegExp(`${organisationPath(slug)}/${RECORDS_SEGMENT}$`));
				await expect(main.getByRole("heading", { level: 1 })).toHaveText("Records kept");
				await expect(main).toContainText("Sick and parental leave");
				await expect(main).toContainText("Each hold you place is listed here");
				await check(page, `TS-150-records-${at}`);

				// The owner holds Linus's records, though he has left.
				await pressEnterOn(page, main.getByRole("button", { name: "Hold someone's records" }));
				const sheet = page.getByRole("dialog", { name: "Hold someone's records" });
				await expect(sheet).toBeVisible();
				const whose = sheet.getByRole("button", { name: /Whose records/ });
				// Typing a name on the field chooses it, as a native select does.
				await whose.focus();
				await expect(whose).toBeFocused();
				await page.keyboard.type("Linus");
				await expect(whose).toContainText("Linus Torvalds (left)");
				await sheet.getByLabel("Reason").focus();
				await page.keyboard.type("Tribunal claim 6000123/2026");
				await check(page, `TS-150-hold-sheet-${at}`, [UNDER_AN_OVERLAY, OVER_SEVERAL_ELEMENTS]);
				await pressEnterOn(page, sheet.getByRole("button", { name: "Hold", exact: true }));
				await expect(sheet).toBeHidden();
				await expect(main.getByRole("status")).toHaveText(
					"Held. Nothing of theirs is deleted for its age until you lift it.",
				);
				await expect(main).toContainText("Linus Torvalds: held");
				await expect(main).toContainText("Tribunal claim 6000123/2026");
				await check(page, `TS-150-held-${at}`);

				// His leave of 2026 is still read, after the members, named "(left)".
				await openShell(page, `${destinationPath(slug, "reports")}/leave?year=2026`);
				await expect(main).toContainText("Linus Torvalds (left)");
				await expect(main).toContainText("3 days taken");
				await expect(main).toContainText("1 day taken");
				await expect(main).toContainText(
					"22 days untaken when they left on Monday 30 November 2026",
				);
				await check(page, `TS-150-leave-report-${at}`);
			});
		});
	}
}
