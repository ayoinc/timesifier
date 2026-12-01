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

// Team › Working time (TS-152, decision 88) in the browser, at 390px and
// 1280px wide, in light and in dark. An owner of a new organisation, which is
// given Linus and two of his findings straight in the database (the checks
// that open them are TS-153's onwards), explains one with an exception and
// compensatory rest and acknowledges the other with a note, by the keyboard
// alone, the fields filled. axe finds nothing on the page or in either sheet,
// and Team's six tabs wrap within the page at 390px. The rules are tested
// through the Worker (test/pages/working-time.test.ts). With SHOT_DIR set,
// each step is photographed into it.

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

/** Gives the organisation `slug` Linus, a member, with two open 48-hour findings. */
function seed(slug: string) {
	const linus = randomUUID();
	const now = testNow();
	const organisation = `(select id from organisations where slug = '${slug}')`;
	const finding = (openedOn: string, average: number) =>
		`insert into compliance_findings (id, organisation_id, user_id, "check", opened_on, window_starts_on, window_ends_on, figures, status, raised_at, updated_at) values ('${randomUUID()}', ${organisation}, '${linus}', 'average_48', '${openedOn}', '${openedOn}', '${openedOn}', '{"averageMinutes":${average},"weeks":17}', 'open', ${now}, ${now});`;
	sql(
		[
			`insert into users (id, name, email, email_verified, created_at, updated_at) values ('${linus}', '${LINUS}', 'linus-${linus}@example.com', 1, ${now}, ${now});`,
			`insert into memberships (id, organisation_id, user_id, role, created_at, updated_at) values ('${randomUUID()}', ${organisation}, '${linus}', 'member', ${now}, ${now});`,
			finding("2026-10-05", 3000),
			finding("2026-10-19", 3120),
		].join(" "),
	);
}

async function shoot(page: Page, what: string, width: number, scheme: string) {
	if (!SHOT_DIR) return;
	mkdirSync(SHOT_DIR, { recursive: true });
	await page.screenshot({ path: join(SHOT_DIR, `${what}-${width}-${scheme}.png`), fullPage: true });
}

/** Opens the newest of Linus's findings' Decide menu by the keyboard, and chooses `item`. */
async function decide(page: Page, item: "Explain" | "Acknowledge") {
	await page
		.getByRole("button", { name: `Decide ${LINUS}'s finding` })
		.first()
		.focus();
	await page.keyboard.press("Enter");
	const menu = page.getByRole("menu");
	await expect(menu).toBeVisible();
	if (item === "Acknowledge") await page.keyboard.press("ArrowDown");
	await expect(page.getByRole("menuitem", { name: item })).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(page.getByRole("dialog")).toBeVisible();
}

const ALLOWED = [EMPTY_INPUT, UNDER_AN_OVERLAY, OVER_SEVERAL_ELEMENTS];

for (const viewport of [
	{ width: 390, height: 844 },
	{ width: 1280, height: 800 },
]) {
	for (const scheme of ["light", "dark"] as const) {
		test.describe(`${viewport.width}px wide, ${scheme}`, () => {
			test.use({ viewport, chosenScheme: scheme });

			test("an owner explains one of Linus's findings and acknowledges the other, by keyboard", async ({
				page,
			}) => {
				const { email } = newPerson();
				await signIn(page, email);
				const { slug } = await createOrganisation(page);
				await setName(page, OWNER);
				seed(slug);

				await openShell(page, workingTimePath(slug));
				await expect(page.getByRole("heading", { level: 1, name: "Team" })).toBeVisible();
				await expect(
					page.getByText(
						`${LINUS} has averaged 52:00 a week over 17 weeks, and has not opted out of the 48-hour week.`,
					),
				).toBeVisible();
				await expect(page.getByText(`${LINUS} has averaged 50:00 a week`)).toBeVisible();
				expect(await problems(page, ALLOWED)).toEqual([]);

				const tabs = page.getByRole("group", { name: "Team pages" }).getByRole("link");
				await expect(tabs).toHaveCount(6);
				const tops = new Set(
					await tabs.evaluateAll((links) =>
						links.map((l) => Math.round(l.getBoundingClientRect().top)),
					),
				);
				if (viewport.width === 390) expect(tops.size).toBeGreaterThan(1);
				expect(
					await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
				).toBe(true);
				await shoot(page, "working-time", viewport.width, scheme);

				// Explain the newest, with compensatory rest.
				await decide(page, "Explain");
				await page.getByLabel("Compensatory rest").fill("11");
				await page.getByLabel("Given on").fill("2026-10-21");
				await page.getByLabel("Note").fill("Rota changed for the launch");
				expect(await problems(page, ALLOWED)).toEqual([]);
				await shoot(page, "explain", viewport.width, scheme);
				await page.getByRole("button", { name: "Explain", exact: true }).focus();
				await page.keyboard.press("Enter");
				await expect(page.getByRole("status")).toHaveText(
					"The finding is explained, with compensatory rest on Wednesday 21 October 2026.",
				);
				await expect(
					page.getByText(
						"A change of shift. Compensatory rest of 11:00 on Wednesday 21 October 2026",
					),
				).toBeVisible();

				// Acknowledge the other, with a note.
				await decide(page, "Acknowledge");
				await page.getByLabel("Note").fill("Hours cut from next week");
				expect(await problems(page, ALLOWED)).toEqual([]);
				await shoot(page, "acknowledge", viewport.width, scheme);
				await page.getByRole("button", { name: "Acknowledge", exact: true }).focus();
				await page.keyboard.press("Enter");
				await expect(page.getByRole("status")).toHaveText(
					"The finding is acknowledged, with your note.",
				);
				await expect(page.getByText("“Hours cut from next week”")).toBeVisible();
				await expect(page.getByRole("button", { name: `Decide ${LINUS}'s finding` })).toHaveCount(
					0,
				);
				expect(await problems(page, ALLOWED)).toEqual([]);
				await shoot(page, "decided", viewport.width, scheme);
			});
		});
	}
}
