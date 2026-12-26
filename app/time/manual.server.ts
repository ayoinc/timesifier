import { and, eq } from "drizzle-orm";

import type { ActivitySource } from "~/activity/actions";
import { changes, recordStatement } from "~/activity/activity.server";
import { CLOCKER_REFUSAL } from "~/attendance/clocking";
import { type OrganisationScope, uuidv7 } from "~/db";
import { refusalOf } from "~/leave/rules.server";
import { lockedDays } from "~/periods/locks.server";
import { findActiveProject } from "~/projects/projects.server";
import { entryTeamOf } from "~/projects/teams.server";
import { entryPackageOf } from "~/projects/work-packages.server";
import type { SiteWish } from "~/sites/entry-site";
import { entrySiteOf, keptSite } from "~/sites/entry-site.server";
import { entryTagStatements, tagsAllowed, tagsOfEntries } from "~/tags/tags.server";
import { entryTaskOf } from "~/tasks/tasks.server";

import { type Day, dayOf } from "./calendar";
import { formatDuration } from "./format";
import { gridEntryStart, placeOnDay } from "./grid";
import { type TimesFrom, timesFromAfter, timesFromOf } from "./times-from";

/**
 * Entries a person writes by hand: hours tracked on a day from the Day view's
 * "Track time" (TS-056), an entry changed or deleted in the Day view
 * (TS-012b), and the hours of one cell of the week's grid (TS-052). Each
 * acts on the caller's own entries alone: an entry of anybody else, in this
 * organisation or another, is not found, whatever the caller's role
 * (`mayChangeTimeOf`). A day in a submitted or approved period is refused,
 * before and after the change (`lockedDays`), and so is time a day does not
 * take: a public holiday, whole-day leave, regular time past the day's
 * expected hours, or overtime the organisation's rules do not allow (TS-090,
 * TS-095, `refusalOf`), and so is an entry of a project with an open work
 * package that names none, or names a closed one (TS-115b, `entryPackageOf`),
 * and, where tracking is by assignment, time on a day its person is not on
 * the project's team (TS-115c, `entryTeamOf`).
 * Each change goes in one batch with its row in the activity log.
 */

/** Why a change was not made. */
export type NotWritten =
	| "no-project"
	| "locked"
	| "not-found"
	| "running"
	| "ends-before-start"
	| "in-day-view"
	| "limit"
	| "invoiced"
	| "no-task"
	| "no-work-package"
	| "work-package-closed"
	| "no-site"
	| "not-assigned"
	| "no-tag"
	| "ahead"
	| "too-long";

export interface Span {
	projectId: string;
	description: string | null;
	startedAt: number;
	endedAt: number;
	/** The task chosen; left out, the entry keeps its own, or a new project's first (TS-066). */
	taskId?: string;
	/** The entry's tags; left out, they stay as they are (TS-085). */
	tagIds?: readonly string[];
	/** Whether the entry is overtime (TS-095); left out, it stays as it is. */
	overtime?: boolean;
	/** The work package chosen, null for none (TS-115b); left out, the entry keeps its own. */
	workPackageId?: string | null;
	/** The site, given only while the organisation works at sites (TS-140); with no choice in it, the entry keeps its own. */
	site?: SiteWish;
	/**
	 * Whether the person named the start and end, as the Day view's sheet does;
	 * false where only a new length was given (the API's `hours`). Left out, true.
	 */
	timesNamed?: boolean;
}

export const refuse = (reason: Exclude<NotWritten, "limit" | "invoiced">) => ({
	ok: false as const,
	reason,
});
/** A change the day's limit does not take, with what to tell the person (TS-090). */
export const limited = (message: string) => ({
	ok: false as const,
	reason: "limit" as const,
	message,
});

/**
 * What a refused change says, wherever it came from: the Timesheet, and the
 * API in the same words (TR-18c).
 */
export const REFUSAL_SENTENCES = {
	locked:
		"That day is locked: its week is submitted or approved, or it is on or before the lock date. Withdraw the week, or ask an owner or admin to move the lock date back.",
	ahead: "That is ahead of now.",
	"too-long": "An entry cannot be longer than 24 hours.",
} as const;

/** The longest an entry can be: a day holds no more (TR-13). */
export const LONGEST_ENTRY_MS = 24 * 60 * 60_000;

/**
 * Refuses a change to an entry on an invoice, naming the invoice and who can
 * let the entry go (TR-09): an owner, admin or Finance, by taking it off a
 * draft or voiding the invoice once it is issued. Null when it is on none.
 */
export async function invoicedRefusal(scope: OrganisationScope, entryId: string) {
	const [source] = await scope.invoiceLineSources.select((s) => eq(s.timeEntryId, entryId), {
		limit: 1,
	});
	if (!source) return null;
	const [line] = await scope.invoiceLines.select((l) => eq(l.id, source.lineId), { limit: 1 });
	const [invoice] = line
		? await scope.invoices.select((i) => eq(i.id, line.invoiceId), { limit: 1 })
		: [];
	const message = !invoice
		? "That entry is on an invoice, so it cannot be changed until it is taken off."
		: invoice.status === "draft"
			? `That entry is on the draft invoice ${invoice.number}, so it cannot be changed. An owner, admin or Finance can take it off the draft, or delete the draft.`
			: `That entry is on invoice ${invoice.number}, so it cannot be changed. An owner, admin or Finance can void the invoice to let it go.`;
	return { ok: false as const, reason: "invoiced" as const, message };
}

/** What the activity log records of an entry. */
export const ENTRY_FIELDS = [
	"projectId",
	"taskId",
	"billable",
	"description",
	"startedAt",
	"endedAt",
	"overtime",
	"workPackageId",
] as const;

/** The entry `id` of `userId`, as the activity log names it. */
export const subject = (userId: string, id: string) =>
	({ type: "time_entry", id, ownerId: userId }) as const;

/** The caller's entry by id, or null: another person's is none. */
async function ownEntry(scope: OrganisationScope, userId: string, id: string) {
	const [entry] = await scope.timeEntries.select((e) => and(eq(e.id, id), eq(e.userId, userId)), {
		limit: 1,
	});
	return entry ?? null;
}

/**
 * Changes an entry of `userId` that has ended. The project must be active,
 * unless it is the one the entry already has: an entry of a project archived
 * since keeps it. A running entry is changed by the timer, not here. Time
 * may always be taken off a day, or moved off it; what it adds to a day must
 * fit in the day's limit.
 */
export async function editEntry(
	scope: OrganisationScope,
	userId: string,
	zone: string,
	id: string,
	span: Span,
	now: number,
	source: ActivitySource = "web",
) {
	const entry = await ownEntry(scope, userId, id);
	if (!entry) return refuse("not-found");
	if (entry.endedAt === null) return refuse("running");
	if (span.endedAt <= span.startedAt) return refuse("ends-before-start");
	if (span.endedAt > now) return refuse("ahead");
	if (span.endedAt - span.startedAt > LONGEST_ENTRY_MS) return refuse("too-long");
	if (span.projectId !== entry.projectId && !(await findActiveProject(scope, span.projectId))) {
		return refuse("no-project");
	}
	// An entry keeps its day unless its start moves (TS-111).
	const spentOn =
		span.startedAt === entry.startedAt.getTime() ? entry.spentOn : dayOf(span.startedAt, zone);
	if (
		(await lockedDays(scope, userId, [entry.spentOn, spentOn], [entry.projectId, span.projectId]))
			.size > 0
	) {
		return refuse("locked");
	}
	const invoiced = await invoicedRefusal(scope, id);
	if (invoiced) return invoiced;
	const overtime = span.overtime ?? entry.overtime;
	const startMoved = span.startedAt !== entry.startedAt.getTime();
	const endMoved = span.endedAt !== entry.endedAt.getTime();
	const keepsTimes = !startMoved && !endMoved && overtime === entry.overtime;
	// Clocked time is moved only by a correction; what it was for may change (TS-143a).
	if (entry.attendanceId && !keepsTimes) return limited(CLOCKER_REFUSAL);
	const over = await refusalOf(scope, userId, now, {
		day: spentOn,
		// An entry that changes kind is new time of its new kind.
		replaces: overtime === entry.overtime ? id : null,
		afterMs: span.endedAt - span.startedAt,
		overtime,
		keepsTimes,
	});
	if (over) return limited(over);
	const task = await entryTaskOf(
		scope,
		span.projectId,
		span.taskId,
		span.projectId === entry.projectId ? entry.taskId : null,
	);
	if (!task.ok) return refuse("no-task");
	const wp = await entryPackageOf(
		scope,
		span.projectId,
		span.workPackageId,
		span.projectId === entry.projectId
			? {
					workPackageId: entry.workPackageId,
					addsTime:
						span.endedAt - span.startedAt > entry.endedAt.getTime() - entry.startedAt.getTime(),
				}
			: null,
	);
	if (!wp.ok) return refuse(wp.reason);
	// Where tracking is by assignment, its project's team must take it on its day (TS-115c).
	const team = await entryTeamOf(scope, userId, span.projectId, spentOn, {
		projectId: entry.projectId,
		spentOn: entry.spentOn,
		addsTime: span.endedAt - span.startedAt > entry.endedAt.getTime() - entry.startedAt.getTime(),
	});
	if (!team.ok) return refuse(team.reason);
	// A clocked entry stays at its attendance record's site, whatever its project (attendance.md section 3.13).
	const site = await entrySiteOf(
		scope,
		span.projectId,
		entry.attendanceId ? undefined : span.site,
		entry,
	);
	if (!site.ok) return refuse(site.reason);
	const currentTags = (await tagsOfEntries(scope, [id])).get(id) ?? [];
	if (span.tagIds && !(await tagsAllowed(scope, currentTags, span.tagIds))) return refuse("no-tag");
	const changed = {
		projectId: span.projectId,
		taskId: task.taskId,
		workPackageId: wp.workPackageId,
		...site.fields,
		billable: task.billable && wp.billable,
		description: span.description,
		startedAt: new Date(span.startedAt),
		endedAt: new Date(span.endedAt),
		spentOn,
		overtime,
		timesFrom: timesFromAfter(timesFromOf(entry.timesFrom), {
			startMoved,
			endMoved,
			named: span.timesNamed ?? true,
		}),
	};
	await scope.batch([
		scope.timeEntries.statements.update(changed, (e) => and(eq(e.id, id), eq(e.userId, userId))),
		...(span.tagIds ? entryTagStatements(scope, id, currentTags, span.tagIds) : []),
		recordStatement(
			scope,
			userId,
			"time_entry.updated",
			subject(userId, id),
			// The site is recorded only where the change names one (TS-140): with sites off the record is as it was.
			changes(entry, changed, "siteId" in site.fields ? [...ENTRY_FIELDS, "siteId"] : ENTRY_FIELDS),
			source,
		),
	]);
	return { ok: true as const };
}

/** An entry as it was when it was deleted: what "Undo" puts back (taste HT-A). */
export interface DeletedEntry {
	id: string;
	projectId: string;
	taskId: string | null;
	billable: boolean;
	description: string | null;
	startedAt: number;
	endedAt: number;
	tagIds: string[];
	/** Whether it was overtime (TS-095): it is put back as the same kind. */
	overtime: boolean;
	/** The day it belonged to (TS-111): it is put back on the same day. */
	spentOn: Day;
	/** Its work package (TS-115b): it is put back on it, while it takes time. Absent from an older undo. */
	workPackageId?: string | null;
	/** Its site (TS-140): it is put back at it, while it is still a site. Absent for none. */
	siteId?: string | null;
	/** How its times were made (TS-151): it is put back as it was. Absent from an older undo. */
	timesFrom?: TimesFrom;
}

/** Deletes an entry of `userId` that has ended, and answers what it was, so it can be put back. */
export async function deleteEntry(
	scope: OrganisationScope,
	userId: string,
	id: string,
	source: ActivitySource = "web",
) {
	const entry = await ownEntry(scope, userId, id);
	if (!entry) return refuse("not-found");
	if (entry.endedAt === null) return refuse("running");
	// Clocked time is taken away only by a correction (TS-143a).
	if (entry.attendanceId) return limited(CLOCKER_REFUSAL);
	if ((await lockedDays(scope, userId, [entry.spentOn], [entry.projectId])).size > 0) {
		return refuse("locked");
	}
	const invoiced = await invoicedRefusal(scope, id);
	if (invoiced) return invoiced;
	const tagIds = (await tagsOfEntries(scope, [id])).get(id) ?? [];
	await scope.batch([
		scope.timeEntries.statements.delete((e) => and(eq(e.id, id), eq(e.userId, userId))),
		recordStatement(
			scope,
			userId,
			"time_entry.deleted",
			subject(userId, id),
			changes(entry, null, ENTRY_FIELDS),
			source,
		),
	]);
	const deleted: DeletedEntry = {
		id,
		projectId: entry.projectId,
		taskId: entry.taskId,
		billable: entry.billable,
		description: entry.description,
		startedAt: entry.startedAt.getTime(),
		endedAt: entry.endedAt.getTime(),
		tagIds,
		overtime: entry.overtime,
		spentOn: entry.spentOn,
		workPackageId: entry.workPackageId,
		...(entry.siteId ? { siteId: entry.siteId } : {}),
		timesFrom: timesFromOf(entry.timesFrom),
	};
	return { ok: true as const, deleted };
}

/**
 * Puts back an entry of `userId` deleted moments ago, with its id, times,
 * task and tags (taste HT-A, "Undo"). The day must still take it: a day
 * locked since, or with no room left under its limit, refuses it as any new
 * time is refused; so does a project archived since. An entry with that id
 * already there is not written twice.
 */
export async function restoreEntry(
	scope: OrganisationScope,
	userId: string,
	entry: DeletedEntry,
	now: number,
) {
	if (await ownEntry(scope, userId, entry.id)) return { ok: true as const };
	if (!(await findActiveProject(scope, entry.projectId))) return refuse("no-project");
	if ((await lockedDays(scope, userId, [entry.spentOn], [entry.projectId])).size > 0) {
		return refuse("locked");
	}
	const over = await refusalOf(scope, userId, now, {
		day: entry.spentOn,
		replaces: null,
		afterMs: entry.endedAt - entry.startedAt,
		overtime: entry.overtime,
	});
	if (over) return limited(over);
	// Put back is new time: its work package must still take it (TS-115b).
	const wp = await entryPackageOf(scope, entry.projectId, entry.workPackageId ?? null);
	if (!wp.ok) return refuse(wp.reason);
	// And its project's team must take it on its day (TS-115c).
	const team = await entryTeamOf(scope, userId, entry.projectId, entry.spentOn);
	if (!team.ok) return refuse(team.reason);
	const restored = {
		id: entry.id,
		userId,
		projectId: entry.projectId,
		taskId: entry.taskId,
		workPackageId: wp.workPackageId,
		...(await keptSite(scope, entry.siteId)),
		billable: entry.billable,
		description: entry.description,
		startedAt: new Date(entry.startedAt),
		endedAt: new Date(entry.endedAt),
		spentOn: entry.spentOn,
		overtime: entry.overtime,
		timesFrom: entry.timesFrom ?? "unknown",
	};
	const kept = entry.tagIds.length > 0 && (await tagsAllowed(scope, [], entry.tagIds));
	await scope.batch([
		scope.timeEntries.statements.insert(restored),
		...entryTagStatements(scope, entry.id, [], kept ? entry.tagIds : []),
		recordStatement(
			scope,
			userId,
			"time_entry.created",
			subject(userId, entry.id),
			changes(null, restored, ENTRY_FIELDS),
		),
	]);
	return { ok: true as const };
}

/** The entries of `userId` that belong to `day`: those stored on it (TS-111). */
export function entriesOfDay(scope: OrganisationScope, userId: string, day: Day) {
	return scope.timeEntries.select((e) => and(eq(e.userId, userId), eq(e.spentOn, day)));
}

export interface DayHours {
	projectId: string;
	description: string | null;
	day: Day;
	/** Whole minutes, more than none. */
	minutes: number;
	/** When it starts, an instant on `day`, where a slot of the calendar was chosen (TS-062); else `gridEntryStart` places it. */
	startedAt?: number;
	zone: string;
	/** The server's clock. */
	now: number;
	/** The task chosen; left out, the project's first active task (TS-066). */
	taskId?: string;
	/** The entry's tags (TS-085). */
	tagIds?: readonly string[];
	/** Whether the hours are overtime (TS-095). */
	overtime?: boolean;
	/** The work package chosen (TS-115b); required while the project has an open one. */
	workPackageId?: string | null;
	/** The site, given only while the organisation works at sites (TS-140). */
	site?: SiteWish;
}

/** The refusal of hours a day has no room for, saying what it has left (TS-091, W08). */
const dayFull = (minutesLeft: number) => ({
	ok: false as const,
	reason: "day-full" as const,
	message: `This day has only ${formatDuration(minutesLeft * 60)} left`,
});

/**
 * Adds one entry of `minutes` on `day` for `userId`, on an active project
 * (TS-056): it starts at `startedAt` when given, or where `gridEntryStart`
 * says, as an hour typed into an empty cell of the week's grid does, and
 * lasts the time typed. It is placed within its day by `placeOnDay` (TS-091,
 * W08); a start the person chose is kept, so the hours must fit after it.
 */
export async function addHours(
	scope: OrganisationScope,
	userId: string,
	hours: DayHours,
	source: ActivitySource = "web",
) {
	const ready = await hoursToAdd(scope, userId, hours, source);
	if (!ready.ok) return ready;
	const [[entry]] = await scope.batch([ready.insert, ...ready.rest]);
	return { ok: true as const, entry };
}

/**
 * Adds one entry for each of `each`, the same hours on several days chosen on
 * the calendar (TS-161), or none at all: every day is checked as `addHours`
 * checks one, the first that refuses is answered with its day, and the
 * entries are written in one batch, which D1 runs as one transaction.
 */
export async function addHoursOnDays(
	scope: OrganisationScope,
	userId: string,
	each: readonly DayHours[],
	source: ActivitySource = "web",
) {
	const ready = [];
	for (const hours of each) {
		const one = await hoursToAdd(scope, userId, hours, source);
		if (!one.ok) return { ...one, day: hours.day };
		ready.push(one);
	}
	const [first, ...others] = ready;
	if (!first) return { ok: true as const, entries: [] };
	await scope.batch([
		first.insert,
		...first.rest,
		...others.flatMap((one) => [one.insert, ...one.rest]),
	]);
	return { ok: true as const, entries: ready.map((one) => one.added) };
}

/** Checks hours as `addHours` does and, where they are taken, gives what writes them: the entry, then its tags and its row in the activity log. */
async function hoursToAdd(
	scope: OrganisationScope,
	userId: string,
	hours: DayHours,
	source: ActivitySource,
) {
	const { projectId, description, day, minutes, zone, now } = hours;
	if (!(await findActiveProject(scope, projectId))) return refuse("no-project");
	if ((await lockedDays(scope, userId, [day], [projectId])).size > 0) return refuse("locked");
	const overtime = hours.overtime ?? false;
	const over = await refusalOf(scope, userId, now, {
		day,
		replaces: null,
		afterMs: minutes * 60_000,
		overtime,
	});
	if (over) return limited(over);
	const task = await entryTaskOf(scope, projectId, hours.taskId);
	if (!task.ok) return refuse("no-task");
	const wp = await entryPackageOf(scope, projectId, hours.workPackageId ?? null);
	if (!wp.ok) return refuse(wp.reason);
	const team = await entryTeamOf(scope, userId, projectId, day);
	if (!team.ok) return refuse(team.reason);
	const site = await entrySiteOf(scope, projectId, hours.site);
	if (!site.ok) return refuse(site.reason);
	if (hours.tagIds && !(await tagsAllowed(scope, [], hours.tagIds))) return refuse("no-tag");
	const wanted =
		hours.startedAt ?? gridEntryStart(day, zone, await entriesOfDay(scope, userId, day), now);
	const placed = placeOnDay(day, zone, wanted, minutes, now, {
		keepStart: hours.startedAt !== undefined,
	});
	if (!placed.fits) return dayFull(placed.minutesLeft);
	const added = {
		id: uuidv7(),
		userId,
		projectId,
		taskId: task.taskId,
		workPackageId: wp.workPackageId,
		...site.fields,
		billable: task.billable && wp.billable,
		description,
		startedAt: new Date(placed.start),
		endedAt: new Date(placed.start + minutes * 60_000),
		spentOn: day,
		overtime,
		// A start the person chose, on the calendar or the API, is theirs; else Timesifier placed it (TS-151).
		timesFrom: hours.startedAt === undefined ? ("typed" as const) : ("set" as const),
	};
	return {
		ok: true as const,
		added,
		insert: scope.timeEntries.statements.insert(added),
		rest: [
			...entryTagStatements(scope, added.id, [], hours.tagIds ?? []),
			recordStatement(
				scope,
				userId,
				"time_entry.created",
				subject(userId, added.id),
				changes(null, added, site.fields.siteId ? [...ENTRY_FIELDS, "siteId"] : ENTRY_FIELDS),
				source,
			),
		],
	};
}

export interface CellHours {
	projectId: string;
	day: Day;
	/** Whole minutes; 0 removes the cell's time. */
	minutes: number;
	/** Whether the cell is the project's overtime on the day, rather than its regular time (TS-095). */
	overtime?: boolean;
	/** The row's work package, null for the project's time on none (TS-115b). */
	workPackageId?: string | null;
	/** Given only while the organisation works at sites (TS-140): a new cell's entry is at its project's only site. */
	site?: SiteWish;
	zone: string;
	/** The server's clock. */
	now: number;
}

/**
 * Sets the time of one project on one day to `minutes` (TS-052), of regular
 * time or of overtime (TS-095): a cell is the entries of one project, one
 * work package (TS-115b) and one kind. A cell with no entry gains one, which starts where `gridEntryStart`
 * says; a cell of one entry keeps its start and has its end moved; 0 deletes
 * it. A cell of more than one entry, or of a running one, is changed in the
 * Day view. Either way the entry is placed within its day by `placeOnDay`
 * (TS-091, W08): it never
 * ends past the end of the day or past now, and a day without room for the
 * hours is refused, saying what it has left. A new entry's times are `typed`;
 * a new length keeps what the entry's times came from, except a timer's,
 * which becomes `set` (TS-151, attendance.md section 3.1), and a start moved
 * to fit makes them `typed`.
 */
export async function setCellHours(scope: OrganisationScope, userId: string, cell: CellHours) {
	const { projectId, day, minutes, zone, now } = cell;
	const overtime = cell.overtime ?? false;
	const workPackageId = cell.workPackageId ?? null;
	if ((await lockedDays(scope, userId, [day], [projectId])).size > 0) return refuse("locked");

	const ofDay = await entriesOfDay(scope, userId, day);
	const inCell = ofDay.filter(
		(entry) =>
			entry.projectId === projectId &&
			entry.overtime === overtime &&
			entry.workPackageId === workPackageId,
	);
	if (inCell.length > 1 || inCell.some((entry) => entry.endedAt === null)) {
		return refuse("in-day-view");
	}
	const [entry] = inCell;
	// Clocked time is moved only by a correction (TS-143a).
	if (entry?.attendanceId) return limited(CLOCKER_REFUSAL);
	const invoiced = entry ? await invoicedRefusal(scope, entry.id) : null;
	if (invoiced) return invoiced;
	const over = await refusalOf(scope, userId, now, {
		day,
		replaces: entry?.id ?? null,
		afterMs: minutes * 60_000,
		overtime,
	});
	if (over) return limited(over);

	if (minutes === 0) {
		if (entry) {
			await scope.batch([
				scope.timeEntries.statements.delete((e) => and(eq(e.id, entry.id), eq(e.userId, userId))),
				recordStatement(
					scope,
					userId,
					"time_entry.deleted",
					subject(userId, entry.id),
					changes(entry, null, ENTRY_FIELDS),
				),
			]);
		}
		return { ok: true as const };
	}
	if (!entry && !(await findActiveProject(scope, projectId))) return refuse("no-project");
	// The cell's entry keeps the row's work package; what it adds must be taken by it (TS-115b).
	const wp = await entryPackageOf(
		scope,
		projectId,
		workPackageId,
		entry
			? {
					workPackageId,
					addsTime:
						minutes * 60_000 > (entry.endedAt?.getTime() ?? now) - entry.startedAt.getTime(),
				}
			: null,
	);
	if (!wp.ok) return refuse(wp.reason);
	// So must the project's team on the day (TS-115c), unless the cell only loses time.
	const team = await entryTeamOf(
		scope,
		userId,
		projectId,
		day,
		entry
			? {
					projectId,
					spentOn: day,
					addsTime:
						minutes * 60_000 > (entry.endedAt?.getTime() ?? now) - entry.startedAt.getTime(),
				}
			: null,
	);
	if (!team.ok) return refuse(team.reason);

	const wanted = entry ? entry.startedAt.getTime() : gridEntryStart(day, zone, ofDay, now);
	const placed = placeOnDay(day, zone, wanted, minutes, now);
	if (!placed.fits) return dayFull(placed.minutesLeft);
	const span = {
		startedAt: new Date(placed.start),
		endedAt: new Date(placed.start + minutes * 60_000),
		spentOn: day,
	};
	if (entry) {
		const timesFrom = timesFromAfter(timesFromOf(entry.timesFrom), {
			startMoved: placed.start !== entry.startedAt.getTime(),
			endMoved: span.endedAt.getTime() !== entry.endedAt?.getTime(),
			named: false,
		});
		await scope.batch([
			scope.timeEntries.statements.update({ ...span, timesFrom }, (e) =>
				and(eq(e.id, entry.id), eq(e.userId, userId)),
			),
			recordStatement(
				scope,
				userId,
				"time_entry.updated",
				subject(userId, entry.id),
				changes(entry, span, ["startedAt", "endedAt"]),
			),
		]);
	} else {
		// A cell's entry has the project's first active task, as Track time gives one by default.
		const task = await entryTaskOf(scope, projectId, undefined);
		if (!task.ok) return refuse("no-task");
		const site = await entrySiteOf(scope, projectId, cell.site);
		if (!site.ok) return refuse(site.reason);
		const added = {
			id: uuidv7(),
			userId,
			projectId,
			taskId: task.taskId,
			workPackageId,
			...site.fields,
			billable: task.billable && wp.billable,
			description: null,
			overtime,
			timesFrom: "typed" as const,
			...span,
		};
		await scope.batch([
			scope.timeEntries.statements.insert(added),
			recordStatement(
				scope,
				userId,
				"time_entry.created",
				subject(userId, added.id),
				changes(null, added, ENTRY_FIELDS),
			),
		]);
	}
	return { ok: true as const };
}
