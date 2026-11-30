import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

import { destinationPath } from "../app/shell/destinations";
import { newPerson, ownAddress, signIn, TIME_WITH_TURNS } from "./auth";
import { SIGNED_OUT } from "./auth-state";
import { problems } from "./axe";
import { expect, openShell, test } from "./fixtures";
import { createOrganisation } from "./organisation";

// A ledger's row keeps its text readable on a phone. An Approvals row has the
// most beside its text: a week's hours with its overtime apart, and Approve and
// Return. At 390px they no longer fit beside it, so they wrap under the text,
// which keeps its own width, instead of squeezing it to a column a word wide.
// The week is put in place in the database; Approvals is what is tested here.

const WEEK = "2026-01-05";
const PERSON = "Grace Hopper";

test.use({ storageState: SIGNED_OUT, viewport: { width: 390, height: 844 } });
test.describe.configure({ timeout: TIME_WITH_TURNS });

test.beforeEach(async ({ context, baseURL }) => {
	await ownAddress(context, baseURL);
});

/** Runs SQL against the local database the server under test reads. */
function sql(command: string) {
	execFileSync(
		"pnpm",
		["exec", "wrangler", "d1", "execute", "DB", "--local", "--command", command],
		{ stdio: "pipe" },
	);
}

/** A member whose week of 40 hours and 5 of overtime waits for approval. */
function submittedWeekWithOvertime(slug: string) {
	const now = Date.now();
	const organisation = `(select id from organisations where slug = '${slug}')`;
	const [person, project] = [randomUUID(), randomUUID()];
	const entry = (day: string, hours: number, overtime: 0 | 1) => {
		const start = Date.parse(`${day}T09:00:00Z`);
		return `insert into time_entries (id, organisation_id, user_id, project_id, started_at, spent_on, ended_at, overtime, created_at, updated_at) values ('${randomUUID()}', ${organisation}, '${person}', '${project}', ${start}, '${day}', ${start + hours * 3_600_000}, ${overtime}, ${now}, ${now})`;
	};
	sql(
		[
			`insert into users (id, name, email, email_verified, created_at, updated_at) values ('${person}', '${PERSON}', '${newPerson().email}', 1, ${now}, ${now})`,
			`insert into memberships (id, organisation_id, user_id, role, created_at, updated_at) values ('${randomUUID()}', ${organisation}, '${person}', 'member', ${now}, ${now})`,
			`insert into projects (id, organisation_id, name, name_key, created_at, updated_at) values ('${project}', ${organisation}, 'Website', 'website', ${now}, ${now})`,
			...["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09"].map((day) =>
				entry(day, 8, 0),
			),
			entry("2026-01-08", 2, 1),
			entry("2026-01-09", 3, 1),
			`insert into periods (id, organisation_id, user_id, starts_on, ends_on, status, submitted_at, created_at, updated_at) values ('${randomUUID()}', ${organisation}, '${person}', '${WEEK}', '2026-01-11', 'submitted', ${now}, ${now}, ${now})`,
		].join("; "),
	);
}

for (const colorScheme of ["light", "dark"] as const) {
	test.describe(`in the ${colorScheme} scheme`, () => {
		test.use({ chosenScheme: colorScheme });

		test("a pending week with overtime keeps its text at least 120px wide at 390px; nothing overflows; axe finds nothing", async ({
			page,
		}) => {
			await signIn(page, newPerson().email);
			const { slug } = await createOrganisation(page);
			submittedWeekWithOvertime(slug);
			await openShell(page, `${destinationPath(slug, "approvals")}?week=${WEEK}&status=pending`);

			const approve = page.getByRole("button", { name: `Approve ${PERSON}'s timesheet` });
			await expect(approve).toBeVisible();
			await expect(
				page.getByRole("button", { name: `Return ${PERSON}'s timesheet` }),
			).toBeVisible();
			const row = page.getByRole("listitem").filter({ has: approve });
			await expect(row).toContainText("overtime");

			const text = row.locator(":scope > span").first();
			expect((await text.boundingBox())?.width).toBeGreaterThanOrEqual(120);
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth > document.documentElement.clientWidth,
				),
				"the page overflows the window",
			).toBe(false);
			expect(await problems(page)).toEqual([]);
		});
	});
}
