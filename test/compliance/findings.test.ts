import { env } from "cloudflare:workers";
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import {
	decideFinding,
	judgeOrganisation,
	runWorkingTimeChecks,
} from "~/compliance/findings.server";
import { type Breach, type CheckOf, reconcile, type StoredFinding } from "~/compliance/judge";
import { type DayTotal, dayTotalsOf } from "~/compliance/sources.server";
import { organisationScope } from "~/db";
import { addDays, type Day, daysFrom } from "~/time/calendar";

import { freshDatabase } from "../db/database";
import { seedMember, seedOrganisation, value } from "../organisations/harness";
import { seedProject } from "../pages/periods-seed";

// The findings machinery (TS-152, compliance §2.6, decision 88): what the
// daily job opens, keeps and clears, and the table's CHECKs. Its checks are
// each card's (TS-153 onwards); these tests run it with a check of their own:
// a day over ten hours, which is a total, like the 48-hour average.

const MONDAY = "2026-11-02";
const SUNDAY = "2026-11-08";
const NOW = new Date("2026-11-09T03:17:00Z");

/** A check for these tests: each run of days over ten hours is one episode. */
const LONG_DAYS: CheckOf<Map<Day, DayTotal>> = {
	check: "average_48",
	readsInstants: false,
	firstDay: (last) => addDays(last, -27),
	read: (context, from, to) =>
		dayTotalsOf(
			context.scope,
			context.people.map((p) => p.userId),
			from,
			to,
		),
	judge(days, from, to) {
		const breaches: Breach[] = [];
		let open: Breach | null = null;
		for (const day of daysFrom(from, to)) {
			const minutes = days.get(day)?.minutes ?? 0;
			if (minutes > 600) {
				if (!open) {
					open = {
						openedOn: day,
						closedOn: null,
						windowStartsOn: day,
						windowEndsOn: day,
						figures: { longest: minutes },
					};
					breaches.push(open);
				}
				open.windowEndsOn = day;
				open.figures = { longest: Math.max(Number(open.figures.longest), minutes) };
			} else if (open) {
				open.closedOn = day;
				open = null;
			}
		}
		return breaches;
	},
};
const CHECKS = [LONG_DAYS] as unknown as readonly CheckOf<never>[];

let acme: { id: string; slug: string };
let site: string;
let bea: { userId: string };

beforeEach(async () => {
	await freshDatabase();
	acme = await seedOrganisation("Acme", "acme");
	bea = await seedMember(acme.id, "member", "bea@example.com");
	site = await seedProject(acme.id, "Site");
}, 60_000);

/** Bea's hours on `day`, from 08:00 UTC, as the timer tracked them. */
async function work(day: Day, hours: number, userId = bea.userId) {
	const startedAt = new Date(`${day}T08:00:00Z`);
	const [row] = await organisationScope(env.DB, acme.id).timeEntries.insert({
		userId,
		projectId: site,
		startedAt,
		endedAt: new Date(startedAt.getTime() + hours * 3_600_000),
		spentOn: day,
		timesFrom: "timer",
	});
	if (!row) throw new Error("seed failed");
	return row.id;
}

const findings = () => organisationScope(env.DB, acme.id).complianceFindings.select();

describe("the daily job", () => {
	it("opens a finding for a breach, and a second run makes no duplicate", async () => {
		await work(MONDAY, 11);
		await work("2026-11-03", 12);
		await work("2026-11-04", 8);

		const first = await judgeOrganisation(organisationScope(env.DB, acme.id), SUNDAY, NOW, CHECKS);
		expect(first).toEqual({ opened: 1, changed: 0, cleared: 0 });
		const second = await judgeOrganisation(organisationScope(env.DB, acme.id), SUNDAY, NOW, CHECKS);
		expect(second).toEqual({ opened: 0, changed: 0, cleared: 0 });

		expect(await findings()).toMatchObject([
			{
				userId: bea.userId,
				check: "average_48",
				openedOn: MONDAY,
				closedOn: "2026-11-04",
				windowStartsOn: MONDAY,
				windowEndsOn: "2026-11-03",
				figures: { longest: 720 },
				status: "open",
				raisedAt: NOW,
			},
		]);
	});

	it("keeps the finding's row as the episode goes on, and closes it when it ends", async () => {
		await work(MONDAY, 11);
		const scope = organisationScope(env.DB, acme.id);
		await judgeOrganisation(scope, MONDAY, NOW, CHECKS);
		expect(await findings()).toMatchObject([{ openedOn: MONDAY, closedOn: null }]);

		await work("2026-11-03", 13);
		await judgeOrganisation(scope, "2026-11-03", NOW, CHECKS);
		await work("2026-11-04", 7);
		const run = await judgeOrganisation(scope, "2026-11-04", NOW, CHECKS);

		expect(run).toEqual({ opened: 0, changed: 1, cleared: 0 });
		expect(await findings()).toMatchObject([
			{ openedOn: MONDAY, closedOn: "2026-11-04", figures: { longest: 780 }, status: "open" },
		]);
	});

	it("marks cleared a finding a correction ends, and keeps its row", async () => {
		const monday = await work(MONDAY, 11);
		const scope = organisationScope(env.DB, acme.id);
		await judgeOrganisation(scope, SUNDAY, NOW, CHECKS);
		const [opened] = await findings();
		if (!opened) throw new Error("no finding");

		// The correction: Monday was 9 hours, not 11.
		await scope.timeEntries.update({ endedAt: new Date(`${MONDAY}T17:00:00Z`) }, (e) =>
			eq(e.id, monday),
		);
		const run = await judgeOrganisation(scope, SUNDAY, NOW, CHECKS);

		expect(run).toEqual({ opened: 0, changed: 0, cleared: 1 });
		expect(await findings()).toMatchObject([
			{ id: opened.id, openedOn: MONDAY, status: "cleared" },
		]);

		// A later correction that brings the breach back makes the same row hold again.
		await scope.timeEntries.update({ endedAt: new Date(`${MONDAY}T20:00:00Z`) }, (e) =>
			eq(e.id, monday),
		);
		await judgeOrganisation(scope, SUNDAY, NOW, CHECKS);
		expect(await findings()).toMatchObject([{ id: opened.id, status: "open" }]);
	});

	it("leaves a decided finding's decision as it was while the breach holds", async () => {
		await work(MONDAY, 11);
		const scope = organisationScope(env.DB, acme.id);
		await judgeOrganisation(scope, MONDAY, NOW, CHECKS);
		await scope.complianceFindings.update(
			{ status: "acknowledged", note: "Spoke to Bea" },
			() => sql`1 = 1`,
		);
		await work("2026-11-03", 11);
		await judgeOrganisation(scope, "2026-11-03", NOW, CHECKS);
		expect(await findings()).toMatchObject([{ status: "acknowledged", note: "Spoke to Bea" }]);
	});

	it("keeps a decided finding's decision when a correction ends the breach, and when another brings it back", async () => {
		const ada = await seedMember(acme.id, "admin", "ada@example.com");
		const monday = await work(MONDAY, 11);
		const scope = organisationScope(env.DB, acme.id);
		await judgeOrganisation(scope, SUNDAY, NOW, CHECKS);
		const [opened] = await findings();
		if (!opened) throw new Error("no finding");
		const explained = {
			status: "explained",
			exception: "emergency",
			note: "cover for sick colleague",
			decidedBy: ada.userId,
			decidedAt: new Date("2026-11-10T10:00:00Z"),
		};

		// 10 November: Ada explains it.
		const decided = await decideFinding(
			scope,
			ada.userId,
			opened,
			{ kind: "explain", exception: "emergency", rest: null, note: "cover for sick colleague" },
			false,
			explained.decidedAt,
		);
		expect(decided).toBe(true);

		// 12 November: Monday's entry is deleted, so the breach no longer holds.
		await scope.timeEntries.delete((e) => eq(e.id, monday));
		const twelfth = await judgeOrganisation(
			scope,
			SUNDAY,
			new Date("2026-11-12T03:17:00Z"),
			CHECKS,
		);
		expect(twelfth).toEqual({ opened: 0, changed: 1, cleared: 0 });
		// It keeps its decision; it only closes, on the day it opened, as it held on none.
		expect(await findings()).toMatchObject([{ id: opened.id, closedOn: MONDAY, ...explained }]);
		// A second run writes nothing more.
		expect(
			await judgeOrganisation(scope, SUNDAY, new Date("2026-11-12T04:17:00Z"), CHECKS),
		).toEqual({ opened: 0, changed: 0, cleared: 0 });

		// 13 November: the deletion is undone, and the breach holds again.
		await work(MONDAY, 11);
		await judgeOrganisation(scope, SUNDAY, new Date("2026-11-13T03:17:00Z"), CHECKS);
		expect(await findings()).toMatchObject([
			{ id: opened.id, closedOn: "2026-11-03", ...explained },
		]);
		// Still decided, it is not offered to be decided again, so the first note stands.
		expect(
			await decideFinding(
				scope,
				ada.userId,
				opened,
				{ kind: "acknowledge", note: "Spoke to Bea" },
				false,
				new Date("2026-11-13T10:00:00Z"),
			),
		).toBe(false);
		expect(await findings()).toMatchObject([{ id: opened.id, ...explained }]);
	});

	it("does not check a contractor", async () => {
		const carl = await seedMember(acme.id, "member", "carl@example.com");
		await env.DB.prepare("update memberships set is_contractor = 1 where user_id = ?")
			.bind(carl.userId)
			.run();
		await work(MONDAY, 12, carl.userId);
		await judgeOrganisation(organisationScope(env.DB, acme.id), SUNDAY, NOW, CHECKS);
		expect(await findings()).toEqual([]);
	});

	it("runs over every organisation, up to yesterday in its zone", async () => {
		const globex = await seedOrganisation("Globex", "globex");
		const ivy = await seedMember(globex.id, "member", "ivy@example.com");
		const globexSite = await seedProject(globex.id, "Site");
		await work(SUNDAY, 11);
		await organisationScope(env.DB, globex.id).timeEntries.insert({
			userId: ivy.userId,
			projectId: globexSite,
			startedAt: new Date(`${SUNDAY}T08:00:00Z`),
			endedAt: new Date(`${SUNDAY}T20:00:00Z`),
			spentOn: SUNDAY,
			timesFrom: "timer",
		});

		const run = await runWorkingTimeChecks(NOW.getTime(), CHECKS);

		expect(run).toMatchObject({ opened: 2, organisations: 2, finished: true });
		expect(
			await value("select count(*) from compliance_findings where opened_on = ?", SUNDAY),
		).toBe(2);
	});

	it("bounds each run's queries, and reaches every organisation over the day's runs", async () => {
		// Twenty-four organisations besides Acme, each with a person over ten hours on Sunday.
		await work(SUNDAY, 11);
		for (let n = 0; n < 24; n += 1) {
			const slug = `org-${String(n).padStart(2, "0")}`;
			const other = await seedOrganisation(slug, slug);
			const person = await seedMember(other.id, "member", `${slug}@example.com`);
			const project = await seedProject(other.id, "Site");
			await organisationScope(env.DB, other.id).timeEntries.insert({
				userId: person.userId,
				projectId: project,
				startedAt: new Date(`${SUNDAY}T08:00:00Z`),
				endedAt: new Date(`${SUNDAY}T20:00:00Z`),
				spentOn: SUNDAY,
				timesFrom: "timer",
			});
		}
		const CAP = 60;
		const runs = [];
		for (let hour = 0; hour < 24; hour += 1) {
			const run = await runWorkingTimeChecks(NOW.getTime() + hour * 3_600_000, CHECKS, CAP);
			runs.push(run);
			if (run.finished) break;
		}
		// No run makes more than its share, however many organisations there are.
		expect(Math.max(...runs.map((r) => r.queries))).toBeLessThanOrEqual(CAP);
		expect(runs.length).toBeGreaterThan(2);
		expect(runs.at(-1)?.finished).toBe(true);
		// Every organisation was judged once, and each person's breach opened once.
		expect(runs.reduce((sum, r) => sum + r.organisations, 0)).toBe(25);
		expect(await value("select count(*) from compliance_findings")).toBe(25);

		// The day's pass is done: a later run that day judges nothing; the next day's begins again.
		const later = await runWorkingTimeChecks(NOW.getTime() + 20 * 3_600_000, CHECKS, CAP);
		expect(later).toMatchObject({ organisations: 0, finished: true });
		expect(later.queries).toBeLessThanOrEqual(1);
		const tomorrow = await runWorkingTimeChecks(NOW.getTime() + 24 * 3_600_000, CHECKS, CAP);
		expect(tomorrow.organisations).toBeGreaterThan(0);
		expect(tomorrow.queries).toBeLessThanOrEqual(CAP);
		expect(await value("select count(*) from compliance_findings")).toBe(25);
	});

	it("does nothing while no check is given", async () => {
		await work(MONDAY, 14);
		expect(await runWorkingTimeChecks(NOW.getTime())).toMatchObject({
			opened: 0,
			organisations: 0,
			queries: 0,
		});
		expect(await findings()).toEqual([]);
	});
});

describe("the table's CHECKs", () => {
	const base = () => ({
		userId: bea.userId,
		check: "daily_rest",
		openedOn: MONDAY,
		windowStartsOn: MONDAY,
		windowEndsOn: MONDAY,
		figures: { restMinutes: 540 },
		raisedAt: NOW,
	});
	// Rows the CHECKs refuse are not rows the compiler takes.
	const insert = (row: Record<string, unknown>) =>
		organisationScope(env.DB, acme.id).complianceFindings.insert(row as never);

	it("takes a finding as the job writes it", async () => {
		await expect(insert(base())).resolves.toHaveLength(1);
	});

	it.each([
		["an unknown check", { check: "nap" }],
		["an unknown status", { status: "ignored" }],
		["an unknown exception", { exception: "busy" }],
		["an explanation without an exception", { status: "explained" }],
		["compensatory rest without minutes", { status: "compensated", compensatedOn: MONDAY }],
		["compensatory rest without its day", { status: "compensated", compensatoryMinutes: 660 }],
		[
			"compensatory rest of no minutes",
			{ status: "compensated", compensatoryMinutes: 0, compensatedOn: MONDAY },
		],
		["a note over 500 characters", { note: "x".repeat(501) }],
		["a window that ends before it starts", { windowEndsOn: "2026-11-01" }],
		["a day that is not a day", { openedOn: "2026-02-30" }],
		["a close before the opening", { closedOn: "2026-11-01" }],
		["figures that are not JSON", { figures: sql`'not json'` }],
	])("refuses %s", async (_, change) => {
		await expect(insert({ ...base(), ...change })).rejects.toThrow();
	});

	it("refuses a second finding of the same person, check and first day", async () => {
		await insert(base());
		await expect(insert(base())).rejects.toThrow();
		await expect(
			insert({
				...base(),
				openedOn: "2026-11-03",
				windowStartsOn: "2026-11-03",
				windowEndsOn: "2026-11-03",
			}),
		).resolves.toHaveLength(1);
	});
});

describe("reconcile", () => {
	const stored = (over: Partial<StoredFinding>): StoredFinding => ({
		id: "f1",
		openedOn: "2026-10-01",
		closedOn: null,
		windowStartsOn: "2026-10-01",
		windowEndsOn: "2026-10-01",
		figures: {},
		status: "open",
		...over,
	});
	const breach = (over: Partial<Breach>): Breach => ({
		openedOn: MONDAY,
		closedOn: null,
		windowStartsOn: MONDAY,
		windowEndsOn: MONDAY,
		figures: {},
		...over,
	});

	it("continues a finding opened before the days judged, and closes one that stopped", () => {
		const running = stored({});
		expect(reconcile([running], [breach({ closedOn: "2026-11-04" })], MONDAY, SUNDAY)).toEqual({
			opened: [],
			changed: [
				{
					id: "f1",
					changes: { closedOn: "2026-11-04", windowStartsOn: MONDAY, windowEndsOn: MONDAY },
				},
			],
			cleared: [],
		});
		expect(reconcile([running], [], MONDAY, SUNDAY).changed).toEqual([
			{ id: "f1", changes: { closedOn: MONDAY } },
		]);
	});

	it("neither changes nor clears a finding it may not touch", () => {
		const held = stored({
			openedOn: "2026-11-03",
			windowStartsOn: "2026-11-03",
			windowEndsOn: "2026-11-03",
		});
		expect(reconcile([held], [], MONDAY, SUNDAY, () => true)).toEqual({
			opened: [],
			changed: [],
			cleared: [],
		});
		expect(reconcile([held], [], MONDAY, SUNDAY).cleared).toEqual(["f1"]);
	});

	it("leaves alone a finding of days it did not judge", () => {
		const old = stored({ closedOn: "2026-10-05" });
		expect(reconcile([old], [], MONDAY, SUNDAY)).toEqual({ opened: [], changed: [], cleared: [] });
	});
});
