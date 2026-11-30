import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { notRecordedWords } from "~/compliance/findings";
import { judgeOrganisation } from "~/compliance/findings.server";
import type { Breach, CheckOf } from "~/compliance/judge";
import { dayTotalsOf, type Interval, instantsOf, notRecordedOf } from "~/compliance/sources.server";
import { organisationScope } from "~/db";
import { addDays, type Day, daysFrom } from "~/time/calendar";
import type { TimesFrom } from "~/time/times-from";

import { freshDatabase } from "../db/database";
import { seedMember, seedOrganisation } from "../organisations/harness";
import { seedProject } from "../pages/periods-seed";

// Where the working time checks read a day from (TS-152, compliance §3.1,
// owner's answer C6). Totals count every entry's hours; instants read only
// times that were observed, `timer` and `set`. A day with any placed time
// (`typed`, `import`, `unknown`) is a day whose times were not recorded: the
// checks of instants skip it, it is counted for the Working time page, and it
// never opens or clears a finding.

const MONDAY = "2026-11-02";
const TUESDAY = "2026-11-03";
const SUNDAY = "2026-11-08";
const NOW = new Date("2026-11-09T03:17:00Z");
const HOUR = 3_600_000;

let acme: { id: string };
let site: string;
let bea: { userId: string };

beforeEach(async () => {
	await freshDatabase();
	acme = await seedOrganisation("Acme", "acme");
	bea = await seedMember(acme.id, "member", "bea@example.com");
	site = await seedProject(acme.id, "Site");
}, 60_000);

/** An entry of Bea's on `day` from `start` (UTC, `HH:MM`) for `hours`, made as `timesFrom` says. */
async function entry(day: Day, start: string, hours: number, timesFrom: TimesFrom) {
	const startedAt = new Date(`${day}T${start}:00Z`);
	const [row] = await organisationScope(env.DB, acme.id).timeEntries.insert({
		userId: bea.userId,
		projectId: site,
		startedAt,
		endedAt: new Date(startedAt.getTime() + hours * HOUR),
		spentOn: day,
		timesFrom,
	});
	if (!row) throw new Error("seed failed");
	return row.id;
}

/**
 * Daily rest, as a check of instants, for these tests only (TS-154 builds the
 * real one): fewer than eleven hours between the end of one recorded day's
 * work and the start of the next day's is a breach on the second day.
 */
const DAILY_REST: CheckOf<Map<Day, Interval[]>> = {
	check: "daily_rest",
	readsInstants: true,
	firstDay: (last) => addDays(last, -13),
	read: async (context, from, to) =>
		instantsOf(
			context.scope,
			context.people.map((p) => p.userId),
			addDays(from, -1),
			to,
		),
	judge(days, from, to) {
		const breaches: Breach[] = [];
		for (const day of daysFrom(from, to)) {
			const before = days.get(addDays(day, -1));
			const today = days.get(day);
			if (!before || !today) continue;
			const rest =
				(Math.min(...today.map((i) => i.start)) - Math.max(...before.map((i) => i.end))) / 60_000;
			if (rest < 660) {
				breaches.push({
					openedOn: day,
					closedOn: addDays(day, 1),
					windowStartsOn: addDays(day, -1),
					windowEndsOn: day,
					figures: { restMinutes: rest },
				});
			}
		}
		return breaches;
	},
};
const CHECKS = [DAILY_REST] as unknown as readonly CheckOf<never>[];
const findings = () => organisationScope(env.DB, acme.id).complianceFindings.select();

describe("where a day is read from", () => {
	it("placed times are not judged", async () => {
		await entry(MONDAY, "09:00", 8, "timer");
		await entry(TUESDAY, "09:00", 7.5, "typed");
		await entry("2026-11-04", "09:00", 6, "import");
		await entry("2026-11-05", "09:00", 4, "unknown");
		await entry("2026-11-05", "14:00", 3, "timer");
		await entry("2026-11-06", "08:30", 9, "set");
		const scope = organisationScope(env.DB, acme.id);

		// Totals count every hour, typed or not.
		const totals = await dayTotalsOf(scope, [bea.userId], MONDAY, SUNDAY);
		expect(Object.fromEntries(totals.get(bea.userId) ?? [])).toEqual({
			[MONDAY]: { minutes: 480, notRecorded: false },
			[TUESDAY]: { minutes: 450, notRecorded: true },
			"2026-11-04": { minutes: 360, notRecorded: true },
			"2026-11-05": { minutes: 420, notRecorded: true },
			"2026-11-06": { minutes: 540, notRecorded: false },
		});
		const placed = notRecordedOf(totals).get(bea.userId);
		expect([...(placed ?? [])].sort()).toEqual([TUESDAY, "2026-11-04", "2026-11-05"]);
		expect(notRecordedWords(placed?.size ?? 0)).toBe("Times not recorded on 3 days this week");

		// Instants are only the days whose times were all observed: a day with any placed time is left out whole.
		const instants = await instantsOf(scope, [bea.userId], MONDAY, SUNDAY);
		expect([...(instants.get(bea.userId)?.keys() ?? [])]).toEqual([MONDAY, "2026-11-06"]);
	});

	it("a typed 09:00 start makes no daily-rest finding", async () => {
		// Bea's timer ran to 23:00 on Monday; on Tuesday she typed 7:30, which Timesifier placed from 09:00.
		await entry(MONDAY, "14:00", 9, "timer");
		const tuesday = await entry(TUESDAY, "09:00", 7.5, "typed");
		const scope = organisationScope(env.DB, acme.id);

		const run = await judgeOrganisation(scope, SUNDAY, NOW, CHECKS);
		expect(run).toEqual({ opened: 0, changed: 0, cleared: 0 });
		expect(await findings()).toEqual([]);

		// Had she named 09:00 as her start, ten hours' rest is a breach.
		await scope.timeEntries.update({ timesFrom: "set" }, (e) => eq(e.id, tuesday));
		await judgeOrganisation(scope, SUNDAY, NOW, CHECKS);
		expect(await findings()).toMatchObject([
			{ check: "daily_rest", openedOn: TUESDAY, figures: { restMinutes: 600 }, status: "open" },
		]);

		// A correction that leaves Tuesday's times placed does not clear it either: Timesifier cannot see the rest.
		await scope.timeEntries.update({ timesFrom: "typed" }, (e) => eq(e.id, tuesday));
		const after = await judgeOrganisation(scope, SUNDAY, NOW, CHECKS);
		expect(after).toEqual({ opened: 0, changed: 0, cleared: 0 });
		expect(await findings()).toMatchObject([{ openedOn: TUESDAY, status: "open" }]);
	});
});
