import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { instantAt } from "~/time/calendar";
import { captureEmail, type Mailbox } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { createOrganisation } from "../organisations/harness";
import { open, type Person, pageBody, person, textOf } from "./harness";
import { seedLeave } from "./leave-seed";
import { seedEntry, seedProject } from "./periods-seed";

// A person's own calendar on Timesheet (TS-062) with their leave on it
// (TS-061): proof, for TS-041, of what those cards built. For a chosen week or
// month in the person's zone it shows their tracked entries and their approved
// leave, each on the local day it belongs to.

const PAGE = "/app/acme";
const WEEK = `${PAGE}?view=calendar&date=2026-11-11`;
const MONTH = `${PAGE}?view=calendar&scale=month&date=2026-11-11`;
const HOUR = 3_600_000;
/** A Wednesday morning in London, and the same Wednesday's last hour in Auckland. */
const T0 = Date.parse("2026-11-11T10:00:00Z");

let mailbox: Mailbox;
let ada: Person;
let acme: { id: string };
let site: string;

beforeEach(async () => {
	await freshDatabase();
	mailbox = captureEmail();
	ada = await person(mailbox, "ada@example.com");
	acme = await createOrganisation(ada.cookie, "Acme");
	site = await seedProject(acme.id, "Site");
	vi.spyOn(Date, "now").mockReturnValue(T0);
}, 30_000);

afterEach(() => {
	vi.restoreAllMocks();
});

function setZone(zone: string) {
	return env.DB.prepare("update users set time_zone = ? where id = ?")
		.bind(zone, ada.user.id)
		.run();
}

async function textAt(path: string) {
	const response = await open(path, ada);
	expect(response.status, path).toBe(200);
	return textOf(await pageBody(response));
}

describe("a person's own calendar, with their leave (TS-062, TS-061)", () => {
	it.each([
		["London", "Europe/London"],
		["Auckland", "Pacific/Auckland"],
	])(
		"a person's week and month calendars show their entries and their approved leave on its days, a half day said, in Auckland as in London (%s)",
		async (_place, zone) => {
			await setZone(zone);
			// Monday whole and Tuesday a half day, approved.
			await seedLeave(acme.id, ada.user.id, "annual", "2026-11-09", "2026-11-10", {
				endsHalf: true,
			});
			// An hour on the Tuesday, and two from 08:00 on the Friday, where the
			// person is: in Auckland that Friday morning is still Thursday in UTC.
			const tuesday = instantAt("2026-11-10", 14 * 60, zone);
			const friday = instantAt("2026-11-13", 8 * 60, zone);
			await seedEntry(acme.id, ada.user.id, site, tuesday, tuesday + HOUR, "Plans");
			await seedEntry(acme.id, ada.user.id, site, friday, friday + 2 * HOUR, "Build");

			const week = await textAt(WEEK);
			expect(week).toMatch(/Week total 3:00/);
			expect(week).toMatch(/Monday 9 November, 0:00 tracked ?, Annual leave(?! \()/);
			expect(week).toMatch(/Tuesday 10 November, 1:00 tracked ?, Annual leave \(half day\)/);
			expect(week).toMatch(/Wednesday 11 November, 0:00 tracked(?! ?, Annual)/);
			expect(week).toMatch(/Thursday 12 November, 0:00 tracked(?! ?, Annual)/);
			expect(week).toMatch(/Friday 13 November, 2:00 tracked(?! ?, Annual)/);
			// Each entry is a block on its own day, at the time on the person's clock.
			expect(week).toContain("Plans, Site, 14:00–15:00, 1:00, edit");
			expect(week).toContain("Build, Site, 08:00–10:00, 2:00, edit");

			const month = await textAt(MONTH);
			expect(month).toMatch(/Month total 3:00/);
			expect(month).toContain("Monday 9 November, 0:00, Annual leave");
			expect(month).not.toContain("Monday 9 November, 0:00, Annual leave (half day)");
			expect(month).toContain("Tuesday 10 November, 1:00, Annual leave (half day)");
			expect(month).toMatch(/Wednesday 11 November, 0:00(?!, Annual)/);
			expect(month).toMatch(/Thursday 12 November, 0:00(?!, Annual)/);
			expect(month).toMatch(/Friday 13 November, 2:00(?!, Annual)/);
			expect(month).toContain("Week of 9 November, 3:00");
		},
	);

	it("a request that is pending, refused, withdrawn or cancelled is not on the calendar", async () => {
		await setZone("Europe/London");
		await seedLeave(acme.id, ada.user.id, "annual", "2026-11-09", "2026-11-09", {
			status: "pending",
		});
		await seedLeave(acme.id, ada.user.id, "study", "2026-11-10", "2026-11-10", {
			status: "refused",
		});
		await seedLeave(acme.id, ada.user.id, "unpaid", "2026-11-12", "2026-11-12", {
			status: "withdrawn",
		});
		await seedLeave(acme.id, ada.user.id, "parental", "2026-11-13", "2026-11-13", {
			status: "cancelled",
		});
		// The one approved request beside them is there.
		await seedLeave(acme.id, ada.user.id, "sick", "2026-11-11", "2026-11-11");

		for (const path of [WEEK, MONTH]) {
			const text = await textAt(path);
			expect(text, path).toContain("Sick leave");
			for (const kind of ["Annual leave", "Study leave", "Unpaid leave", "Parental leave"]) {
				expect(text, `${path}: ${kind}`).not.toContain(kind);
			}
		}
		const month = await textAt(MONTH);
		expect(month).toContain("Wednesday 11 November, 0:00, Sick leave");
	});
});
