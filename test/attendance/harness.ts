import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";

import { type OrganisationScope, organisationScope, organisations, users } from "~/db";

import { freshDatabase } from "../db/database";
import { row } from "../organisations/harness";

// What the attendance tests share (TS-143a): an organisation where everyone
// clocks in and out, two people of it and a project, against the real
// database. Every step is told its `now`, so no test reads the machine's
// clock.

export const ZONE = "Europe/London";
/** Wednesday 11 November 2026, 08:00 in London (GMT). */
export const T0 = Date.parse("2026-11-11T08:00:00Z");
export const DAY = "2026-11-11";
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

export interface Seeded {
	organisationId: string;
	scope: OrganisationScope;
	bea: string;
	cal: string;
	projectId: string;
}

/** Acme, where everyone clocks from 1 November 2026: Bea and Cal, members, and the project Fit-out. */
export async function seedClocking(
	clocking: { clocking: string; clockingFrom: string | null } = {
		clocking: "everyone",
		clockingFrom: "2026-11-01",
	},
): Promise<Seeded> {
	await freshDatabase();
	const db = drizzle(env.DB);
	const [organisation] = await db
		.insert(organisations)
		.values({ name: "Acme", slug: "acme", timeZone: ZONE, ...clocking })
		.returning();
	const [bea, cal] = await db
		.insert(users)
		.values([
			{ name: "Bea", email: "bea@example.com" },
			{ name: "Cal", email: "cal@example.com" },
		])
		.returning();
	if (!organisation || !bea || !cal) throw new Error("seed failed");
	const scope = organisationScope(env.DB, organisation.id);
	await scope.memberships.insert([
		{ userId: bea.id, role: "member" },
		{ userId: cal.id, role: "member" },
	]);
	const [project] = await scope.projects.insert({ name: "Fit-out", nameKey: "fit-out" });
	if (!project) throw new Error("seed failed");
	return {
		organisationId: organisation.id,
		scope,
		bea: bea.id,
		cal: cal.id,
		projectId: project.id,
	};
}

/** Another project of the organisation. */
export async function addProject(scope: OrganisationScope, name: string): Promise<string> {
	const [project] = await scope.projects.insert({ name, nameKey: name.toLowerCase() });
	if (!project) throw new Error("seed failed");
	return project.id;
}

/** A site of the organisation, with sites turned on. */
export async function addSite(scope: OrganisationScope, name: string): Promise<string> {
	await env.DB.prepare("update organisations set sites = 1 where id = ?")
		.bind(scope.organisationId)
		.run();
	const [site] = await scope.sites.insert({ name, nameKey: name.toLowerCase() });
	if (!site) throw new Error("seed failed");
	return site.id;
}

export interface EntryRow {
	id: string;
	project_id: string;
	site_id: string | null;
	started_at: number;
	ended_at: number | null;
	spent_on: string;
	overtime: number;
	attendance_id: string | null;
	times_from: string;
}

/** A person's entries, by start. */
export async function entriesOf(userId: string): Promise<EntryRow[]> {
	const { results } = await env.DB.prepare(
		"select id, project_id, site_id, started_at, ended_at, spent_on, overtime, attendance_id, times_from from time_entries where user_id = ? order by started_at, id",
	)
		.bind(userId)
		.all<EntryRow>();
	return results;
}

export interface RecordRow {
	id: string;
	site_id: string | null;
	spent_on: string;
	in_at: number;
	out_at: number | null;
	in_captured_at: number;
	out_captured_at: number | null;
	in_via: string;
	out_via: string | null;
	in_location: string;
	out_location: string;
	closed_by_system: number;
}

/** A person's attendance records, by clock-in. */
export async function recordsIn(userId: string): Promise<RecordRow[]> {
	const { results } = await env.DB.prepare(
		"select id, site_id, spent_on, in_at, out_at, in_captured_at, out_captured_at, in_via, out_via, in_location, out_location, closed_by_system from attendance_records where user_id = ? order by in_at",
	)
		.bind(userId)
		.all<RecordRow>();
	return results;
}

/** The breaks of a record, by start. */
export async function breaksIn(attendanceId: string) {
	const { results } = await env.DB.prepare(
		"select started_at, ended_at, via from attendance_breaks where attendance_id = ? order by started_at",
	)
		.bind(attendanceId)
		.all<{ started_at: number; ended_at: number | null; via: string }>();
	return results;
}

export { row };
