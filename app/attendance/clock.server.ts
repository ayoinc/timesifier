import { and, asc, eq, gte, isNull, lte, not, or, type SQL } from "drizzle-orm";

import type { ActivitySource } from "~/activity/actions";
import { changes, recordStatementWhen } from "~/activity/activity.server";
import { among, type OrganisationScope, type ScopedStatement, uuidv7 } from "~/db";
import { codedName } from "~/lib/codes";
import { lockedDays } from "~/periods/locks.server";
import { recentProjectIds } from "~/projects/recent.server";
import { entryTeamOf, teamRules } from "~/projects/teams.server";
import { lineKey, lineOf, workPackageLabel } from "~/projects/work-packages";
import { entryPackageOf, takesTime, workPackagesOf } from "~/projects/work-packages.server";
import type { SiteChoice } from "~/sites/sites";
import { entryTaskOf } from "~/tasks/tasks.server";
import { type Day, dayOf } from "~/time/calendar";
import { endingOf, runningEntry, stopTimer } from "~/time/entries.server";

import { CLOSE_AFTER_MS, NO_SITE_WORK, type Via } from "./attendance";

/**
 * Clocking in and out, and breaks (TS-143a, attendance.md sections 2.1, 3.7
 * and 3.8). An attendance record is the fact of a person being at work; the
 * time entries written inside it say what the time was for, and tile it less
 * its breaks:
 *
 * - Clocking in opens a record and starts an entry.
 * - Starting a break ends the running entry and opens a break; ending it
 *   closes the break and starts an entry on the same work.
 * - Switching work ends the running entry and starts another at the same
 *   instant.
 * - Clocking out ends the running entry, or the break being taken, and
 *   closes the record. The system closes a record nobody clocked out of,
 *   16 hours after its clock-in.
 *
 * Every instant is `now`, which the caller takes from the server's clock:
 * nothing a request says is ever read as a time. Every entry is `timer` and
 * carries `attendanceId`, is on the record's day whatever the hour (a night
 * shift is all on the day it began, decision 39), and is at the record's
 * site. An entry is ended as a stopped timer is (`endingOf`): cut at its
 * day's limit into regular time and overtime where the day takes overtime,
 * otherwise kept and the day flagged. Clocking in is never refused by a
 * limit: no rule of the day is asked.
 *
 * Each step is one batch whose statements are conditional on the record
 * still being as the step found it, so two requests at once make one step.
 *
 * Nothing here is called while the organisation's `clocking` is `off`.
 * TS-143b gives a record its shift; TS-145 its location results, which are
 * `not-asked` until then; TS-144 corrects a record, and is the only thing
 * that will ever change one.
 */

/** A choice of what to work on: a project, or a project and one of its open work packages. */
export interface WorkOption {
	/** `lineKey`: the project's id, or the project's and the work package's. */
	key: string;
	label: string;
}

/** What `/clock` asks before clocking in, and before switching work. */
export interface ClockChoices {
	/** The site taken without asking: the person's only one. Null for none. */
	siteId: string | null;
	/** The sites the person chooses among, when there are two or more; else empty. */
	sites: SiteChoice[];
	/** What may be worked on at each site, by site id; `NO_SITE_WORK` holds the list for no site. */
	work: Record<string, WorkOption[]>;
	/** The option offered first: the person's most recent work, where it is among the options. */
	recent: string | null;
}

export const SITE_NEEDED = "Choose the site you are at.";
export const WORK_NEEDED = "Choose what you are working on.";
export const NO_WORK =
	"There is no project you can put time on here. Ask an owner or admin to add you to one.";
export const NOT_A_CLOCKER = "You do not clock in and out today.";
export const ALREADY_IN = "You are already clocked in.";
export const NOT_IN = "You are not clocked in.";
export const ON_BREAK = "You are on a break. End it first.";
export const NOT_ON_BREAK = "You are not on a break.";
export const SAME_WORK = "You are working on that already.";
export const DAY_LOCKED =
	"Today is locked: its week is submitted or approved, or it is on or before the lock date. Withdraw the week, or ask an owner or admin to move the lock date back.";

/** What a step answered. */
export type Stepped = { ok: true } | { ok: false; problem: string };

const refused = (problem: string): Stepped => ({ ok: false, problem });

/** Who makes a step, and how: the person on their device, or the system. */
export interface Stepper {
	userId: string;
	/** The server's clock. */
	now: number;
	via: Via;
}

/**
 * What the person may clock in at and work on, on `day`. The site is their
 * only home site, or they are asked among their home sites, or among all the
 * organisation's when they have none; an organisation that works at no site
 * is asked for none. The work at a site is the site's active projects, or
 * every active project where it has none, less those the person may not
 * track to on the day (TS-115c); a project with open work packages is
 * offered once for each (TS-115b).
 */
export async function clockChoices(
	scope: OrganisationScope,
	userId: string,
	day: Day,
	sitesOn: boolean,
): Promise<ClockChoices> {
	const [projects, sites, homes, links, recent] = await Promise.all([
		scope.projects.select((p) => isNull(p.archivedAt), { orderBy: (p) => [asc(p.nameKey)] }),
		sitesOn
			? scope.sites.select((s) => isNull(s.archivedAt), { orderBy: (s) => [asc(s.nameKey)] })
			: [],
		sitesOn ? scope.sitePeople.select((p) => eq(p.userId, userId)) : [],
		sitesOn ? scope.projectSites.select() : [],
		recentProjectIds(scope, userId, 1),
	]);
	const ids = projects.map((p) => p.id);
	const [team, packages] = await Promise.all([teamRules(scope, ids), workPackagesOf(scope, ids)]);
	const optionsOf = (list: typeof projects): WorkOption[] =>
		list
			.filter((p) => team.admits(userId, p.id, day))
			.flatMap((p) => {
				const all = packages.get(p.id) ?? [];
				const open = all.filter(takesTime);
				const named = codedName(p.code, p.name);
				return open.length === 0
					? [{ key: lineKey(p.id, null), label: named }]
					: open.map((wp) => ({
							key: lineKey(p.id, wp.id),
							label: `${named} › ${workPackageLabel(wp)}`,
						}));
			});
	const work: Record<string, WorkOption[]> = { [NO_SITE_WORK]: optionsOf(projects) };
	for (const site of sites) {
		const linked = new Set(links.filter((l) => l.siteId === site.id).map((l) => l.projectId));
		const theirs = projects.filter((p) => linked.has(p.id));
		work[site.id] = optionsOf(theirs.length > 0 ? theirs : projects);
	}
	const home = new Set(homes.map((h) => h.siteId));
	const mine = sites.filter((s) => home.has(s.id));
	const offered = (mine.length > 0 ? mine : sites).map(({ id, name, code }) => ({
		id,
		name,
		code,
	}));
	const [only, second] = offered;
	return {
		siteId: only !== undefined && second === undefined ? only.id : null,
		sites: second === undefined ? [] : offered,
		work,
		recent: recent[0] ?? null,
	};
}

/** The work chosen among `options`: the only one, or the one named; null when it must be asked again. */
function chosenWork(options: readonly WorkOption[], key: string | undefined) {
	const [only, second] = options;
	if (only !== undefined && second === undefined) return lineOf(only.key);
	return key !== undefined && options.some((o) => o.key === key) ? lineOf(key) : null;
}

/** The person's open record, its open break and the entry running inside it. */
export async function openClock(scope: OrganisationScope, userId: string) {
	const [record] = await scope.attendanceRecords.select(
		(r) => and(eq(r.userId, userId), isNull(r.outAt)),
		{ limit: 1 },
	);
	if (!record) return null;
	const [[onBreak], running] = await Promise.all([
		scope.attendanceBreaks.select((b) => and(eq(b.attendanceId, record.id), isNull(b.endedAt)), {
			limit: 1,
		}),
		runningEntry(scope, userId),
	]);
	return {
		record,
		onBreak: onBreak ?? null,
		running: running?.attendanceId === record.id ? running : null,
	};
}

/** A person clocked in: their open record, the break being taken and the entry running. */
export type OpenClock = NonNullable<Awaited<ReturnType<typeof openClock>>>;

/** Whether the record `id` is still open as the batch reaches the statement. */
const stillOpen = (scope: OrganisationScope, id: string) =>
	scope.attendanceRecords.exists((r) => and(eq(r.id, id), isNull(r.outAt)));

/** What an entry written inside a record is made of. */
interface Work {
	projectId: string;
	taskId: string | null;
	workPackageId: string | null;
	billable: boolean;
	description: string | null;
}

/**
 * The writes that start an entry inside `record` at `at`, while `condition`
 * holds: the entry, on the record's day and at its site, and its row in the
 * activity log.
 */
function entryStarting(
	scope: OrganisationScope,
	record: { id: string; userId: string; spentOn: Day; siteId: string | null },
	work: Work,
	at: Date,
	condition: SQL,
	source: ActivitySource,
): ScopedStatement<unknown>[] {
	const id = uuidv7();
	const entry = {
		id,
		userId: record.userId,
		...work,
		...(record.siteId ? { siteId: record.siteId } : {}),
		startedAt: at,
		endedAt: null,
		spentOn: record.spentOn,
		overtime: false,
		attendanceId: record.id,
		// The server's clock starts it and ends it (attendance.md section 3.1).
		timesFrom: "timer",
	};
	return [
		scope.timeEntries.statements.insertWhen(entry, condition),
		recordStatementWhen(
			scope,
			scope.timeEntries.exists((e) => eq(e.id, id)),
			source === "system" ? null : record.userId,
			"time_entry.started",
			{ type: "time_entry", ownerId: record.userId, id },
			changes(null, entry, [
				"projectId",
				"taskId",
				"workPackageId",
				...(record.siteId ? (["siteId"] as const) : []),
				"billable",
				"startedAt",
			]),
			source,
		),
	];
}

/** The task, work package and team rules of an entry on `line`, as the timer asks them. */
async function workOf(
	scope: OrganisationScope,
	userId: string,
	line: { projectId: string; workPackageId: string | null },
	day: Day,
): Promise<Work | null> {
	const [task, wp, team] = await Promise.all([
		entryTaskOf(scope, line.projectId, undefined),
		entryPackageOf(scope, line.projectId, line.workPackageId),
		entryTeamOf(scope, userId, line.projectId, day),
	]);
	if (!task.ok || !wp.ok || !team.ok) return null;
	return {
		projectId: line.projectId,
		taskId: task.taskId,
		workPackageId: wp.workPackageId,
		billable: task.billable && wp.billable,
		description: null,
	};
}

export interface ClockIn extends Stepper {
	/** The person's zone, which decides the day the record belongs to. */
	zone: string;
	/** Whether the organisation works at sites (TS-140). */
	sitesOn: boolean;
	/** The site chosen, where the person was asked. */
	siteId?: string;
	/** The work chosen (`WorkOption.key`), where the person was asked. */
	work?: string;
}

/**
 * Clocks `userId` in at `now`: an attendance record on today in their zone,
 * and the entry that starts with it. The caller has checked that the person
 * clocks today (`clocksOn`). Never refused by the day's limit, a public
 * holiday, leave or a weekend: none is asked, and what the time comes to is
 * settled as each entry ends. Refused only where no entry could be written
 * at all: a site or work that must be chosen and was not, a day that is
 * locked, or a person already clocked in.
 */
export async function clockIn(scope: OrganisationScope, step: ClockIn): Promise<Stepped> {
	const { userId, now, via, zone } = step;
	const day = dayOf(now, zone);
	const [open, choices] = await Promise.all([
		openClock(scope, userId),
		clockChoices(scope, userId, day, step.sitesOn),
	]);
	if (open) return refused(ALREADY_IN);
	const asked = choices.sites.find((site) => site.id === step.siteId);
	if (choices.sites.length > 0 && !asked) return refused(SITE_NEEDED);
	const siteId = asked?.id ?? choices.siteId;
	const options = choices.work[siteId ?? NO_SITE_WORK] ?? [];
	if (options.length === 0) return refused(NO_WORK);
	const line = chosenWork(options, step.work);
	if (!line) return refused(WORK_NEEDED);
	const work = await workOf(scope, userId, line, day);
	if (!work) return refused(WORK_NEEDED);
	if ((await lockedDays(scope, userId, [day], [line.projectId])).size > 0) {
		return refused(DAY_LOCKED);
	}
	// A timer left running from before the person clocked ends as they clock in.
	await stopTimer(scope, userId, now);
	const at = new Date(now);
	const record = {
		id: uuidv7(),
		userId,
		siteId,
		spentOn: day,
		inAt: at,
		inCapturedAt: at,
		inVia: via,
	};
	const written = scope.attendanceRecords.exists((r) => eq(r.id, record.id));
	const results = await scope.batch([
		// One open record a person: a second clock-in at once writes nothing.
		scope.attendanceRecords.statements.insertIfAbsent(record),
		...entryStarting(scope, record, work, at, written, "web"),
		recordStatementWhen(
			scope,
			written,
			userId,
			"attendance.clocked_in",
			{ type: "attendance_record", id: record.id, ownerId: userId },
			changes(null, { ...record, siteId: siteId ?? undefined }, ["inAt", "inVia", "siteId"]),
		),
	]);
	return (results[0] as unknown[]).length > 0 ? { ok: true } : refused(ALREADY_IN);
}

/**
 * Starts a break at `now`: the running entry ends, as a stopped timer does,
 * and the break opens, in one batch.
 */
export async function startBreak(scope: OrganisationScope, step: Stepper): Promise<Stepped> {
	const { userId, now, via } = step;
	const open = await openClock(scope, userId);
	if (!open) return refused(NOT_IN);
	if (open.onBreak) return refused(ON_BREAK);
	const { record, running } = open;
	const ending = running
		? await endingOf(scope, running, now, { actorId: userId, source: "web" })
		: null;
	const id = uuidv7();
	const [first, ...rest] = [
		...(ending?.statements ?? []),
		scope.attendanceBreaks.statements.insertWhen(
			{ id, attendanceId: record.id, startedAt: new Date(now), via },
			and(
				stillOpen(scope, record.id),
				// One break at a time: a second start at once writes nothing.
				not(
					scope.attendanceBreaks.exists((b) =>
						and(eq(b.attendanceId, record.id), isNull(b.endedAt)),
					),
				),
			) as SQL,
		),
		recordStatementWhen(
			scope,
			scope.attendanceBreaks.exists((b) => eq(b.id, id)),
			userId,
			"attendance.break_started",
			{ type: "attendance_record", id: record.id, ownerId: userId },
			changes(null, { breakStartedAt: new Date(now) }, ["breakStartedAt"]),
		),
	] as ScopedStatement<unknown>[];
	if (!first) throw new Error("A break writes at least itself.");
	await scope.batch([first, ...rest]);
	return { ok: true };
}

/** The work of the record's latest entry: what a break's end goes back to. */
async function lastWorkOf(scope: OrganisationScope, attendanceId: string): Promise<Work | null> {
	const entries = await scope.timeEntries.select((e) => eq(e.attendanceId, attendanceId));
	const last = entries.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0];
	if (!last) return null;
	const { projectId, taskId, workPackageId, billable, description } = last;
	return { projectId, taskId, workPackageId, billable, description };
}

/** Ends the break being taken at `now`, and starts an entry on the work the person left. */
export async function endBreak(scope: OrganisationScope, step: Stepper): Promise<Stepped> {
	const { userId, now } = step;
	const open = await openClock(scope, userId);
	if (!open) return refused(NOT_IN);
	const { record, onBreak } = open;
	if (!onBreak) return refused(NOT_ON_BREAK);
	const work = await lastWorkOf(scope, record.id);
	if (!work) return refused(WORK_NEEDED);
	const at = new Date(Math.max(now, onBreak.startedAt.getTime() + 1));
	const breakOpen = scope.attendanceBreaks.exists((b) =>
		and(eq(b.id, onBreak.id), isNull(b.endedAt)),
	);
	const [first, ...rest] = [
		// The entry first, while the break is still open: two ends at once start one entry.
		...entryStarting(
			scope,
			record,
			work,
			at,
			and(stillOpen(scope, record.id), breakOpen) as SQL,
			"web",
		),
		recordStatementWhen(
			scope,
			breakOpen,
			userId,
			"attendance.break_ended",
			{ type: "attendance_record", id: record.id, ownerId: userId },
			changes({ breakEndedAt: null }, { breakEndedAt: at }, ["breakEndedAt"]),
		),
		scope.attendanceBreaks.statements.update({ endedAt: at }, (b) =>
			and(eq(b.id, onBreak.id), isNull(b.endedAt)),
		),
	] as ScopedStatement<unknown>[];
	if (!first) throw new Error("A break's end writes at least itself.");
	await scope.batch([first, ...rest]);
	return { ok: true };
}

export interface SwitchWork extends Stepper {
	/** Whether the organisation works at sites (TS-140). */
	sitesOn: boolean;
	/** The work chosen (`WorkOption.key`). */
	work: string;
}

/**
 * Switches work at `now`: the running entry ends and another starts at the
 * same instant, at the record's site, on work the site and the timer's rules
 * allow. The record itself is not touched.
 */
export async function switchWork(scope: OrganisationScope, step: SwitchWork): Promise<Stepped> {
	const { userId, now } = step;
	const open = await openClock(scope, userId);
	if (!open) return refused(NOT_IN);
	if (open.onBreak) return refused(ON_BREAK);
	const { record, running } = open;
	const choices = await clockChoices(scope, userId, record.spentOn, step.sitesOn);
	const options = choices.work[record.siteId ?? NO_SITE_WORK] ?? choices.work[NO_SITE_WORK] ?? [];
	if (!options.some((option) => option.key === step.work)) return refused(WORK_NEEDED);
	const line = lineOf(step.work);
	if (
		running &&
		running.projectId === line.projectId &&
		running.workPackageId === line.workPackageId
	) {
		return refused(SAME_WORK);
	}
	const work = await workOf(scope, userId, line, record.spentOn);
	if (!work) return refused(WORK_NEEDED);
	const ending = running
		? await endingOf(scope, running, now, { actorId: userId, source: "web" })
		: null;
	const [first, ...rest] = [
		...(ending?.statements ?? []),
		...entryStarting(scope, record, work, new Date(now), stillOpen(scope, record.id), "web"),
	] as ScopedStatement<unknown>[];
	if (!first) throw new Error("A switch writes at least its entry.");
	await scope.batch([first, ...rest]);
	return { ok: true };
}

/**
 * The writes that close `open` at `outAt`: the running entry ended as a
 * stopped timer is, the break being taken ended with the record, and the
 * record's clock-out. `capturedAt` is the server's clock as the close was
 * made, which is later than `outAt` when the system closes a record.
 */
async function closing(
	scope: OrganisationScope,
	open: OpenClock,
	outAt: number,
	capturedAt: number,
	via: Via,
) {
	const { record, onBreak, running } = open;
	const bySystem = via === "system";
	const by = {
		actorId: bySystem ? null : record.userId,
		source: bySystem ? "system" : "web",
	} as const;
	const ending = running ? await endingOf(scope, running, outAt, by) : null;
	const out = new Date(outAt);
	return [
		...(ending?.statements ?? []),
		...(onBreak
			? [
					scope.attendanceBreaks.statements.update(
						{ endedAt: new Date(Math.max(outAt, onBreak.startedAt.getTime() + 1)) },
						(b) => and(eq(b.id, onBreak.id), isNull(b.endedAt)),
					),
				]
			: []),
		recordStatementWhen(
			scope,
			stillOpen(scope, record.id),
			by.actorId,
			bySystem ? "attendance.closed" : "attendance.clocked_out",
			{ type: "attendance_record", id: record.id, ownerId: record.userId },
			changes({ outAt: null }, { outAt: out, outVia: via }, ["outAt", "outVia"]),
			by.source,
		),
		// The clock-out comes last: every statement before it still sees the record open.
		scope.attendanceRecords.statements.update(
			{ outAt: out, outCapturedAt: new Date(capturedAt), outVia: via, closedBySystem: bySystem },
			(r) => and(eq(r.id, record.id), isNull(r.outAt)),
		),
	] as ScopedStatement<unknown>[];
}

/** Clocks `userId` out at `now`. */
export async function clockOut(scope: OrganisationScope, step: Stepper): Promise<Stepped> {
	const open = await openClock(scope, step.userId);
	if (!open) return refused(NOT_IN);
	// A record is a day at most; one the minute pass has not reached yet closes where the system would close it.
	const inAt = open.record.inAt.getTime();
	const outAt = Math.max(inAt + 1, Math.min(step.now, inAt + CLOSE_AFTER_MS));
	const [first, ...rest] = await closing(scope, open, outAt, step.now, step.via);
	if (!first) throw new Error("A clock-out writes at least itself.");
	await scope.batch([first, ...rest]);
	return { ok: true };
}

/**
 * Closes the open record of `userId` as the system, 16 hours after its
 * clock-in: `out_via = 'system'`, `closed_by_system = 1`, and the record says
 * "Closed by the system: no clock-out". Its last entry ends at the same
 * instant and stays `timer`. With `early`, it is closed at `now` instead,
 * however long it has run: clocking was turned off under it. Returns the
 * record closed, or null when there was none due.
 */
export async function closeBySystem(
	scope: OrganisationScope,
	userId: string,
	now: number,
	early = false,
) {
	const open = await openClock(scope, userId);
	if (!open) return null;
	const inAt = open.record.inAt.getTime();
	const outAt = early
		? Math.max(inAt + 1, Math.min(now, inAt + CLOSE_AFTER_MS))
		: inAt + CLOSE_AFTER_MS;
	if (outAt > now && !early) return null;
	const [first, ...rest] = await closing(scope, open, outAt, now, "system");
	if (!first) throw new Error("A close writes at least itself.");
	const results = await scope.batch([first, ...rest]);
	return (results.at(-1) as unknown[]).length > 0 ? open.record : null;
}

/** A person's records on the days from `first` to `last`, earliest first, each with its breaks and entries. */
export async function recordsOf(
	scope: OrganisationScope,
	userIds: readonly string[],
	first: Day,
	last: Day,
) {
	const records = await scope.attendanceRecords.select(
		(r) =>
			and(
				among(r.userId, userIds),
				or(and(gte(r.spentOn, first), lte(r.spentOn, last)), isNull(r.outAt)),
			),
		{ orderBy: (r) => [asc(r.inAt)] },
	);
	if (records.length === 0) return [];
	const ids = records.map((r) => r.id);
	const [breaks, entries] = await Promise.all([
		scope.attendanceBreaks.select((b) => among(b.attendanceId, ids), {
			orderBy: (b) => [asc(b.startedAt)],
		}),
		scope.timeEntries.select((e) => among(e.attendanceId, ids), {
			orderBy: (e) => [asc(e.startedAt)],
		}),
	]);
	return records.map((record) => ({
		record,
		breaks: breaks.filter((b) => b.attendanceId === record.id),
		entries: entries.filter((e) => e.attendanceId === record.id),
	}));
}
