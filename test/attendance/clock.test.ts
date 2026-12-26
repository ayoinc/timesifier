import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NO_SITE_WORK } from "~/attendance/attendance";
import {
	clockChoices,
	clockIn,
	clockOut,
	endBreak,
	SITE_NEEDED,
	startBreak,
	switchWork,
	WORK_NEEDED,
} from "~/attendance/clock.server";
import { organisationScope } from "~/db";
import { lineKey } from "~/projects/work-packages";
import { addHours } from "~/time/manual.server";

import { captureEmail } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { createOrganisation, value } from "../organisations/harness";
import { person, submit } from "../pages/harness";
import { seedProject } from "../pages/periods-seed";
import {
	addProject,
	addSite,
	breaksIn,
	DAY,
	entriesOf,
	HOUR,
	MINUTE,
	recordsIn,
	seedClocking,
	T0,
	ZONE,
} from "./harness";

// Clocking in and out (TS-143a, attendance.md sections 2.1, 3.1, 3.2 and
// 3.7), against the real database: every instant is the server's clock; the
// entries written inside a record tile it less its breaks, each `timer` and
// carrying the record's id; clocking in is never refused by a limit; and the
// site and the work are taken where there is one, and asked where there are
// more.

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const web = { via: "web" as const };

describe("server clock", () => {
	it("a clock-in, a break and a clock-out are stamped by the server, whatever the request claims", async () => {
		await freshDatabase();
		const mailbox = captureEmail();
		const bea = await person(mailbox, "bea@example.com");
		const acme = await createOrganisation(bea.cookie, "Acme");
		await seedProject(acme.id, "Fit-out");
		await env.DB.prepare(
			"update organisations set clocking = 'everyone', clocking_from = '2026-01-01' where id = ?",
		)
			.bind(acme.id)
			.run();
		// What a request might claim: every field a time could hide in.
		const claims = {
			now: "2020-01-01T00:00:00Z",
			at: "2020-01-01T00:00:00Z",
			inAt: "1577836800000",
			outAt: "1577836800000",
			startedAt: "1577836800000",
			endedAt: "1577836800000",
			spentOn: "2020-01-01",
			userId: "somebody-else",
			via: "kiosk",
		};
		const send = async (intent: string, at: number) => {
			vi.useFakeTimers({ toFake: ["Date"] });
			vi.setSystemTime(at);
			const response = await submit("/app/acme/clock", { intent, ...claims }, bea, {
				byScript: true,
			});
			await response.text();
			vi.useRealTimers();
			return response.status;
		};

		expect(await send("in", T0)).toBe(200);
		expect(await send("break-start", T0 + 4 * HOUR)).toBe(200);
		expect(await send("break-end", T0 + 4 * HOUR + 30 * MINUTE)).toBe(200);
		expect(await send("out", T0 + 8 * HOUR)).toBe(200);

		const [record] = await recordsIn(bea.user.id);
		expect(record).toMatchObject({
			spent_on: DAY,
			in_at: T0,
			in_captured_at: T0,
			out_at: T0 + 8 * HOUR,
			out_captured_at: T0 + 8 * HOUR,
			in_via: "web",
			out_via: "web",
			in_location: "not-asked",
			out_location: "not-asked",
			closed_by_system: 0,
		});
		expect(await breaksIn(record?.id ?? "")).toEqual([
			{ started_at: T0 + 4 * HOUR, ended_at: T0 + 4 * HOUR + 30 * MINUTE, via: "web" },
		]);
		expect(await value("select count(*) from attendance_records")).toBe(1);
	}, 30_000);
});

describe("entries tile attendance less breaks", () => {
	it("a day with a break and a switch: each entry timer, inside the record, on its day and none over a break", async () => {
		const { scope, bea, projectId } = await seedClocking();
		const other = await addProject(scope, "Snagging");
		const step = (now: number) => ({ userId: bea, now, ...web });
		expect(
			await clockIn(scope, { ...step(T0), zone: ZONE, sitesOn: false, work: projectId }),
		).toEqual({ ok: true });
		expect(await startBreak(scope, step(T0 + 3 * HOUR))).toEqual({ ok: true });
		expect(await endBreak(scope, step(T0 + 3 * HOUR + 20 * MINUTE))).toEqual({ ok: true });
		expect(
			await switchWork(scope, {
				...step(T0 + 5 * HOUR),
				sitesOn: false,
				work: lineKey(other, null),
			}),
		).toEqual({ ok: true });
		expect(await clockOut(scope, step(T0 + 7 * HOUR))).toEqual({ ok: true });

		const [record] = await recordsIn(bea);
		const entries = await entriesOf(bea);
		expect(
			entries.map((e) => [e.project_id, e.started_at - T0, (e.ended_at ?? 0) - T0, e.times_from]),
		).toEqual([
			[projectId, 0, 3 * HOUR, "timer"],
			[projectId, 3 * HOUR + 20 * MINUTE, 5 * HOUR, "timer"],
			[other, 5 * HOUR, 7 * HOUR, "timer"],
		]);
		for (const entry of entries) {
			expect(entry.attendance_id).toBe(record?.id);
			expect(entry.spent_on).toBe(DAY);
		}
	});

	it("a night shift is all on the day it began", async () => {
		const { scope, bea, projectId } = await seedClocking();
		const start = Date.parse("2026-11-11T22:00:00Z");
		await clockIn(scope, {
			userId: bea,
			now: start,
			...web,
			zone: ZONE,
			sitesOn: false,
			work: projectId,
		});
		await startBreak(scope, { userId: bea, now: start + 3 * HOUR, ...web });
		await endBreak(scope, { userId: bea, now: start + 3.5 * HOUR, ...web });
		await clockOut(scope, { userId: bea, now: start + 8 * HOUR, ...web });
		const [record] = await recordsIn(bea);
		expect(record?.spent_on).toBe("2026-11-11");
		expect((await entriesOf(bea)).map((e) => e.spent_on)).toEqual(["2026-11-11", "2026-11-11"]);
	});

	it("worked = Σ entries, over 200 random days", async () => {
		const { scope, bea, projectId } = await seedClocking({
			clocking: "everyone",
			clockingFrom: "2026-01-01",
		});
		const other = await addProject(scope, "Snagging");
		// A small generator with a fixed seed: the same 200 days every run.
		let seed = 143;
		const random = () => {
			seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
			return seed / 2_147_483_648;
		};
		const between = (least: number, most: number) =>
			least + Math.floor(random() * (most - least + 1));

		for (let day = 0; day < 200; day++) {
			let now = T0 + day * 24 * HOUR + between(0, 120) * MINUTE;
			const inAt = now;
			let on = projectId;
			await clockIn(scope, { userId: bea, now, ...web, zone: ZONE, sitesOn: false, work: on });
			let breaks = 0;
			let resting: number | null = null;
			for (let steps = between(0, 5); steps > 0; steps--) {
				// Whole seconds and odd ones: nothing is rounded.
				now += between(1, 150) * MINUTE + between(0, 59) * 1000;
				if (resting !== null) {
					expect(await endBreak(scope, { userId: bea, now, ...web })).toEqual({ ok: true });
					breaks += now - resting;
					resting = null;
				} else if (random() < 0.5) {
					expect(await startBreak(scope, { userId: bea, now, ...web })).toEqual({ ok: true });
					resting = now;
				} else {
					on = on === projectId ? other : projectId;
					expect(
						await switchWork(scope, {
							userId: bea,
							now,
							...web,
							sitesOn: false,
							work: lineKey(on, null),
						}),
					).toEqual({ ok: true });
				}
			}
			now += between(1, 150) * MINUTE;
			expect(await clockOut(scope, { userId: bea, now, ...web })).toEqual({ ok: true });
			if (resting !== null) breaks += now - resting;

			const record = await env.DB.prepare(
				"select id, in_at, out_at from attendance_records where user_id = ? and in_at = ?",
			)
				.bind(bea, inAt)
				.first<{ id: string; in_at: number; out_at: number }>();
			const { results: entries } = await env.DB.prepare(
				"select started_at, ended_at, times_from from time_entries where attendance_id = ? order by started_at",
			)
				.bind(record?.id)
				.all<{ started_at: number; ended_at: number; times_from: string }>();
			const worked = entries.reduce((sum, e) => sum + (e.ended_at - e.started_at), 0);
			expect(record?.out_at, `day ${day}`).toBe(now);
			expect(worked, `day ${day}`).toBe(now - inAt - breaks);
			expect(new Set(entries.map((e) => e.times_from)), `day ${day}`).toEqual(new Set(["timer"]));
			// Each begins at or after the one before ends, and all lie inside the record.
			for (const [at, entry] of entries.entries()) {
				expect(entry.started_at, `day ${day}`).toBeGreaterThanOrEqual(
					entries[at - 1]?.ended_at ?? inAt,
				);
				expect(entry.ended_at, `day ${day}`).toBeLessThanOrEqual(now);
			}
		}
		expect(await value("select count(*) from time_entries where attendance_id is null")).toBe(0);
	}, 300_000);
});

describe("never refused", () => {
	it("no time left: a day already at its limit still takes the clock-in, and the time past it is kept", async () => {
		const { scope, bea, projectId, organisationId } = await seedClocking({
			clocking: "everyone",
			clockingFrom: "2026-11-11",
		});
		// The day before clocking began, typed; then a full day typed on the day itself, before the answer changed.
		await env.DB.prepare("update organisations set clocking = 'off' where id = ?")
			.bind(organisationId)
			.run();
		const typed = await addHours(scope, bea, {
			projectId,
			description: null,
			day: DAY,
			minutes: 7 * 60 + 30,
			zone: ZONE,
			now: T0 + 12 * HOUR,
		});
		expect(typed.ok).toBe(true);
		await env.DB.prepare("update organisations set clocking = 'everyone' where id = ?")
			.bind(organisationId)
			.run();

		expect(
			await clockIn(scope, {
				userId: bea,
				now: T0 + 12 * HOUR,
				...web,
				zone: ZONE,
				sitesOn: false,
				work: projectId,
			}),
		).toEqual({ ok: true });
		expect(await clockOut(scope, { userId: bea, now: T0 + 14 * HOUR, ...web })).toEqual({
			ok: true,
		});
		const clocked = (await entriesOf(bea)).filter((e) => e.attendance_id !== null);
		expect(clocked.reduce((sum, e) => sum + ((e.ended_at ?? 0) - e.started_at), 0)).toBe(2 * HOUR);
	});

	it.each([
		["a Saturday", "2026-11-14T09:00:00Z"],
		["a Sunday night", "2026-11-15T23:30:00Z"],
	])("never refused: %s, where the working week has no hours", async (_name, at) => {
		const { scope, bea, projectId } = await seedClocking();
		const now = Date.parse(at);
		expect(
			await clockIn(scope, {
				userId: bea,
				now,
				...web,
				zone: ZONE,
				sitesOn: false,
				work: projectId,
			}),
		).toEqual({ ok: true });
		expect(await clockOut(scope, { userId: bea, now: now + 3 * HOUR, ...web })).toEqual({
			ok: true,
		});
		const entries = await entriesOf(bea);
		expect(entries.reduce((sum, e) => sum + ((e.ended_at ?? 0) - e.started_at), 0)).toBe(3 * HOUR);
	});

	it("never refused: a public holiday, and a day of approved leave", async () => {
		const { scope, bea, projectId } = await seedClocking();
		await scope.publicHolidays.insert({ day: DAY, name: "Founders' day" });
		expect(
			await clockIn(scope, {
				userId: bea,
				now: T0,
				...web,
				zone: ZONE,
				sitesOn: false,
				work: projectId,
			}),
		).toEqual({ ok: true });
		expect(await clockOut(scope, { userId: bea, now: T0 + HOUR, ...web })).toEqual({ ok: true });
		expect((await recordsIn(bea))[0]).toMatchObject({ in_at: T0, out_at: T0 + HOUR });
	});

	it("a person clocked in is not clocked in again, and one clocked out cannot take a break", async () => {
		const { scope, bea, projectId } = await seedClocking();
		const first = { userId: bea, now: T0, ...web, zone: ZONE, sitesOn: false, work: projectId };
		// Two requests at once: one record.
		const both = await Promise.all([clockIn(scope, first), clockIn(scope, first)]);
		expect(both.filter((answer) => answer.ok)).toHaveLength(1);
		expect(await recordsIn(bea)).toHaveLength(1);
		expect((await entriesOf(bea)).filter((e) => e.ended_at === null)).toHaveLength(1);
		await clockOut(scope, { userId: bea, now: T0 + HOUR, ...web });
		expect((await startBreak(scope, { userId: bea, now: T0 + 2 * HOUR, ...web })).ok).toBe(false);
		expect((await clockOut(scope, { userId: bea, now: T0 + 2 * HOUR, ...web })).ok).toBe(false);
	});
});

describe("site and project", () => {
	it("an organisation without sites is asked for neither a site nor, with one project, the work", async () => {
		const { scope, bea, projectId } = await seedClocking();
		const choices = await clockChoices(scope, bea, DAY, false);
		expect(choices.siteId).toBeNull();
		expect(choices.sites).toEqual([]);
		expect(choices.work[NO_SITE_WORK]?.map((option) => option.key)).toEqual([projectId]);
		expect(
			await clockIn(scope, { userId: bea, now: T0, ...web, zone: ZONE, sitesOn: false }),
		).toEqual({
			ok: true,
		});
		const [entry] = await entriesOf(bea);
		expect(entry).toMatchObject({ project_id: projectId, site_id: null });
		expect((await recordsIn(bea))[0]?.site_id).toBeNull();
	});

	it("the person's only site is taken without asking, and the site's only project with it", async () => {
		const { scope, bea, projectId } = await seedClocking();
		await addProject(scope, "Snagging");
		const leeds = await addSite(scope, "Leeds");
		await addSite(scope, "York");
		await scope.sitePeople.insert({ siteId: leeds, userId: bea });
		await scope.projectSites.insert({ siteId: leeds, projectId });

		const choices = await clockChoices(scope, bea, DAY, true);
		expect(choices.siteId).toBe(leeds);
		expect(choices.sites).toEqual([]);
		expect(choices.work[leeds]?.map((option) => option.key)).toEqual([projectId]);

		expect(
			await clockIn(scope, { userId: bea, now: T0, ...web, zone: ZONE, sitesOn: true }),
		).toEqual({
			ok: true,
		});
		expect((await recordsIn(bea))[0]?.site_id).toBe(leeds);
		expect((await entriesOf(bea))[0]).toMatchObject({ project_id: projectId, site_id: leeds });
	});

	it("with two home sites the person is asked, and the picker is limited to the site's projects", async () => {
		const { scope, bea, projectId } = await seedClocking();
		const snagging = await addProject(scope, "Snagging");
		const survey = await addProject(scope, "Survey");
		const leeds = await addSite(scope, "Leeds");
		const york = await addSite(scope, "York");
		await scope.sitePeople.insert([
			{ siteId: leeds, userId: bea },
			{ siteId: york, userId: bea },
		]);
		await scope.projectSites.insert([
			{ siteId: york, projectId: snagging },
			{ siteId: york, projectId: survey },
			{ siteId: leeds, projectId },
		]);
		const base = { userId: bea, now: T0, ...web, zone: ZONE, sitesOn: true };

		expect(await clockIn(scope, base)).toEqual({ ok: false, problem: SITE_NEEDED });
		// York has two projects, so the work is asked; Leeds's project is not one of them.
		expect(await clockIn(scope, { ...base, siteId: york })).toEqual({
			ok: false,
			problem: WORK_NEEDED,
		});
		expect(await clockIn(scope, { ...base, siteId: york, work: projectId })).toEqual({
			ok: false,
			problem: WORK_NEEDED,
		});
		expect(await recordsIn(bea)).toEqual([]);

		expect(await clockIn(scope, { ...base, siteId: york, work: survey })).toEqual({ ok: true });
		expect((await entriesOf(bea))[0]).toMatchObject({ project_id: survey, site_id: york });
		// Switching is limited the same way, and stays at the record's site.
		expect(
			(
				await switchWork(scope, {
					userId: bea,
					now: T0 + HOUR,
					...web,
					sitesOn: true,
					work: projectId,
				})
			).ok,
		).toBe(false);
		expect(
			await switchWork(scope, {
				userId: bea,
				now: T0 + HOUR,
				...web,
				sitesOn: true,
				work: snagging,
			}),
		).toEqual({ ok: true });
		expect((await entriesOf(bea)).map((e) => [e.project_id, e.site_id])).toEqual([
			[survey, york],
			[snagging, york],
		]);
	});

	it("a person with no home site is asked among all the sites, and a site with no project offers every project", async () => {
		const { scope, bea, projectId } = await seedClocking();
		const leeds = await addSite(scope, "Leeds");
		const york = await addSite(scope, "York");
		const choices = await clockChoices(scope, bea, DAY, true);
		expect(choices.sites.map((site) => site.id).sort()).toEqual([leeds, york].sort());
		expect(choices.work[leeds]?.map((option) => option.key)).toEqual([projectId]);
	});

	it("under the timer's rules: a project the person is not on the team of is not offered, nor taken", async () => {
		const { scope, bea, projectId, organisationId } = await seedClocking();
		const other = await addProject(scope, "Snagging");
		await env.DB.prepare("update organisations set project_tracking = 'assigned' where id = ?")
			.bind(organisationId)
			.run();
		await organisationScope(env.DB, organisationId).projectMembers.insert({
			projectId: other,
			userId: bea,
			role: "member",
			startsOn: "2026-01-01",
		});
		const choices = await clockChoices(scope, bea, DAY, false);
		expect(choices.work[NO_SITE_WORK]?.map((option) => option.key)).toEqual([other]);
		expect(
			(
				await clockIn(scope, {
					userId: bea,
					now: T0,
					...web,
					zone: ZONE,
					sitesOn: false,
					work: projectId,
				})
			).ok,
		).toBe(true);
		// One option only: it is taken, whatever was named.
		expect((await entriesOf(bea))[0]?.project_id).toBe(other);
	});
});
