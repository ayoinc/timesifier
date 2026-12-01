import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";

import { workingTimePath } from "../app/shell/destinations";
import { newPerson, ownAddress, setName, signIn, TIME_WITH_TURNS } from "./auth";
import { SIGNED_OUT } from "./auth-state";
import { EMPTY_INPUT, OVER_SEVERAL_ELEMENTS, problems, UNDER_AN_OVERLAY } from "./axe";
import { testNow } from "./clock";
import { expect, openShell, test } from "./fixtures";
import { createOrganisation } from "./organisation";

// The 48-hour average and the opt-out register on Team › Working time
// (TS-153, decision 89) in the browser, at 390px and 1280px wide, in light and
// in dark. An owner of a new organisation, which is given Linus straight in
// the database, with a contract that opted him out from 2 March 2026 and an
// open 48-hour finding, provisional, from before it, reads both, records a
// Sunday objection and sets fixed reference periods under an agreement, by the
// keyboard alone, the fields filled. axe finds nothing on the page or in
// either sheet. The rules are tested through the Worker
// (test/compliance/average-48.test.ts, test/pages/opt-outs.test.ts). With
// SHOT_DIR set, each step is photographed into it.

const SHOT_DIR = process.env.SHOT_DIR;
const OWNER = "Ada Lovelace";
const LINUS = "Linus Torvalds";

test.use({ storageState: SIGNED_OUT });
test.describe.configure({ timeout: TIME_WITH_TURNS * 2 });

test.beforeEach(async ({ context, baseURL }) => {
	await ownAddress(context, baseURL);
});

/** Runs SQL against the test server's database; a write refused while it is locked is tried again. */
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

/** Gives the organisation `slug` Linus, opted out from 2 March 2026 with a month's notice, over the average before. */
function seed(slug: string) {
	const linus = randomUUID();
	const contract = randomUUID();
	const now = testNow();
	const organisation = `(select id from organisations where slug = '${slug}')`;
	sql(
		[
			`insert into users (id, name, email, email_verified, created_at, updated_at) values ('${linus}', '${LINUS}', 'linus-${linus}@example.com', 1, ${now}, ${now});`,
			`insert into memberships (id, organisation_id, user_id, role, created_at, updated_at) values ('${randomUUID()}', ${organisation}, '${linus}', 'member', ${now}, ${now});`,
			`insert into contracts (id, organisation_id, user_id, kind, starts_on, created_at, updated_at) values ('${contract}', ${organisation}, '${linus}', 'permanent', '2026-01-05', ${now}, ${now});`,
			`insert into contract_versions (id, organisation_id, contract_id, effective_from, pay_basis, pay_minor, currency, created_at, updated_at) values ('${randomUUID()}', ${organisation}, '${contract}', '2026-01-05', 'yearly', 3000000, 'GBP', ${now}, ${now});`,
			`insert into contract_versions (id, organisation_id, contract_id, effective_from, pay_basis, pay_minor, currency, opted_out_of_48_on, opt_out_notice, created_at, updated_at) values ('${randomUUID()}', ${organisation}, '${contract}', '2026-03-02', 'yearly', 3000000, 'GBP', '2026-03-02', '1m', ${now}, ${now});`,
			`insert into compliance_findings (id, organisation_id, user_id, "check", opened_on, window_starts_on, window_ends_on, figures, status, raised_at, updated_at) values ('${randomUUID()}', ${organisation}, '${linus}', 'average_48', '2026-02-02', '2025-10-13', '2026-02-08', '{"averageMinutes":3000,"weeks":17,"provisional":true}', 'open', ${now}, ${now});`,
		].join(" "),
	);
}

async function shoot(page: Page, what: string, width: number, scheme: string) {
	if (!SHOT_DIR) return;
	mkdirSync(SHOT_DIR, { recursive: true });
	await page.screenshot({ path: join(SHOT_DIR, `${what}-${width}-${scheme}.png`), fullPage: true });
}

/** Presses the button named `name` by the keyboard, and waits for its sheet. */
async function openSheet(page: Page, name: string, title: string) {
	await page.getByRole("button", { name, exact: true }).focus();
	await page.keyboard.press("Enter");
	await expect(page.getByRole("dialog", { name: title })).toBeVisible();
}

const ALLOWED = [EMPTY_INPUT, UNDER_AN_OVERLAY, OVER_SEVERAL_ELEMENTS];

for (const viewport of [
	{ width: 390, height: 844 },
	{ width: 1280, height: 800 },
]) {
	for (const scheme of ["light", "dark"] as const) {
		test.describe(`${viewport.width}px wide, ${scheme}`, () => {
			test.use({ viewport, chosenScheme: scheme });

			test("an owner reads the average and the register, records a Sunday objection and sets the period, by keyboard", async ({
				page,
			}) => {
				const { email } = newPerson();
				await signIn(page, email);
				const { slug } = await createOrganisation(page);
				await setName(page, OWNER);
				seed(slug);

				await openShell(page, workingTimePath(slug));
				await expect(
					page.getByText(
						`${LINUS} has averaged 50:00 a week over 17 weeks (provisional), and has not opted out of the 48-hour week.`,
					),
				).toBeVisible();
				await expect(
					page.getByText("Signed Monday 2 March 2026; ended by one month's written notice"),
				).toBeVisible();
				await expect(
					page.getByText("Each person's hours are averaged over any 17 weeks in a row"),
				).toBeVisible();
				expect(await problems(page, ALLOWED)).toEqual([]);
				expect(
					await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
				).toBe(true);
				await shoot(page, "average", viewport.width, scheme);

				// A Sunday objection, the person as the sheet offers them, notice given today in a large shop.
				await openSheet(page, "Record a Sunday objection", "Record a Sunday objection");
				await page.getByLabel("Notice given on").fill("2026-11-30");
				await page.getByRole("checkbox", { name: /A large shop/ }).focus();
				await page.keyboard.press("Space");
				expect(await problems(page, ALLOWED)).toEqual([]);
				await shoot(page, "sunday", viewport.width, scheme);
				await page.getByRole("button", { name: "Record", exact: true }).focus();
				await page.keyboard.press("Enter");
				await expect(page.getByRole("status")).toHaveText(
					"The Sunday objection is recorded. It takes effect on Wednesday 30 December 2026.",
				);
				await expect(
					page.getByText(
						"Notice given Monday 30 November 2026; takes effect on Wednesday 30 December 2026",
					),
				).toBeVisible();

				// Fixed periods of 17 weeks from 11 May, under an agreement, from 1 January.
				await openSheet(
					page,
					"Change the reference period",
					"The reference period of the 48-hour average",
				);
				const sheet = page.getByRole("dialog", {
					name: "The reference period of the 48-hour average",
				});
				await sheet.getByLabel("Fixed periods from", { exact: true }).fill("2026-05-11");
				await sheet.getByLabel("Agreement", { exact: true }).fill("The 2026 workforce agreement");
				await sheet.getByLabel("Applies from").fill("2026-01-01");
				expect(await problems(page, ALLOWED)).toEqual([]);
				await shoot(page, "period", viewport.width, scheme);
				await page.getByRole("button", { name: "Save", exact: true }).focus();
				await page.keyboard.press("Enter");
				await expect(page.getByRole("status")).toHaveText(
					"The reference period is set from Thursday 1 January 2026.",
				);
				await expect(
					page.getByText(
						"Each person's hours are averaged over successive fixed periods of 17 weeks from Monday 11 May 2026, under The 2026 workforce agreement",
						{ exact: false },
					),
				).toBeVisible();
				expect(await problems(page, ALLOWED)).toEqual([]);
				await shoot(page, "registers", viewport.width, scheme);
			});
		});
	}
}
