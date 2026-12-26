import { env } from "cloudflare:workers";
import { and, eq, gte, isNull, lte, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import {
	among,
	clockingOrganisations,
	type OrganisationScope,
	openClocksSince,
	organisationScope,
	users,
} from "~/db";
import { notify } from "~/notifications/notify.server";
import { type NewNotification, pathBelow } from "~/notifications/words";
import {
	locksEntries,
	PeriodStatus,
	periodBounds,
	periodContaining,
	periodOfWeek,
} from "~/periods/periods";
import { submissionStatements } from "~/periods/submission.server";
import { clockPath } from "~/shell/destinations";
import { addDays, dayOf } from "~/time/calendar";
import { formatDay } from "~/time/format";

import { CLOCK_OPEN_AFTER_MS, CLOSE_AFTER_MS } from "./attendance";
import { closeBySystem } from "./clock.server";
import { Clocking } from "./clocking";
import { clocksOnDay } from "./clocking.server";

/**
 * The clock's part of the minute pass (TS-143a, attendance.md section 3.7),
 * run by the scheduled handler (`workers/scheduled.ts`): a record still open
 * 12 hours after its clock-in gets its person one clock-open reminder, and
 * one still open after 16 hours is closed by the system at that instant.
 *
 * One statement finds every record due, over an index that holds only open
 * records: where nobody is clocked in, which is everywhere an organisation
 * does not clock, the pass makes that one query and stops. A record is read
 * whatever the organisation's answer now is: turning clocking off closes
 * nothing by itself, and an open record still ends.
 */

/** The most records one run handles; the rest wait a minute. */
export const CLOCK_PASS_LIMIT = 50;

/** To the person, once for a record: they have been clocked in for 12 hours. */
export function clockOpen(userId: string, recordId: string, day: string): NewNotification {
	return {
		userId,
		kind: "clock-open",
		title: `You are still clocked in from ${formatDay(day)}.`,
		body: "Clock out when you finish. A clock left running is closed by the system 16 hours after you clocked in.",
		path: pathBelow(clockPath),
		key: `clock-open:${recordId}`,
	};
}

/** To the person whose record the system closed. */
export function clockClosed(userId: string, day: string): NewNotification {
	return {
		userId,
		kind: "system",
		title: `Your clock from ${formatDay(day)} was closed by the system.`,
		body: "Nobody clocked out, so it was closed 16 hours after you clocked in. If you finished earlier, ask for a correction.",
		path: pathBelow(clockPath),
	};
}

/** Reminds and closes at `now`. Returns how many records it reminded of and closed. */
export async function runClockPass(now: number): Promise<{ reminded: number; closed: number }> {
	const due = await openClocksSince(env.DB, new Date(now - CLOCK_OPEN_AFTER_MS), CLOCK_PASS_LIMIT);
	let reminded = 0;
	let closed = 0;
	for (const record of due) {
		const scope = organisationScope(env.DB, record.organisationId);
		if (record.inAt.getTime() + CLOSE_AFTER_MS <= now) {
			if (!(await closeBySystem(scope, record.userId, now))) continue;
			closed++;
			await tell(scope, clockClosed(record.userId, record.spentOn));
			continue;
		}
		// Keyed by the record, so a person is reminded of it once however often the pass runs.
		const [known] = await scope.notifications.select(
			(n) => and(eq(n.userId, record.userId), eq(n.key, `clock-open:${record.id}`)),
			{ limit: 1 },
		);
		if (known) continue;
		if (await tell(scope, clockOpen(record.userId, record.id, record.spentOn))) reminded++;
	}
	return { reminded, closed };
}

/** Why the system submitted a clocker's week, told to its person and kept with the step. */
export const SUBMITTED_FROM_THE_CLOCK = "Submitted from the clock";

/**
 * The week that submits itself (TS-143a, attendance.md section 3.2), run
 * every hour beside the lock date's own submission (TR-01): for each
 * organisation that clocks, each person who clocks on the last day of a week
 * that has ended where they are, with time clocked in it, nothing of theirs
 * open and the week not submitted, approved or returned, has it submitted
 * with the same writes as their own submission. An organisation that does
 * not clock is not read: the one statement that finds those that do reads no
 * other. Returns how many weeks were submitted.
 */
export async function submitClockedWeeks(now: number): Promise<number> {
	const rows = await clockingOrganisations(env.DB);
	let submitted = 0;
	for (const organisation of rows) {
		const scope = organisationScope(env.DB, organisation.id);
		const answer = {
			clocking: Clocking.catch("off").parse(organisation.clocking),
			clockingFrom: organisation.clockingFrom,
		};
		// No zone is more than a day from UTC's date: the week that ended last is one of these two.
		const today = dayOf(now, "UTC");
		const weeks = [addDays(today, -8), addDays(today, -1)].map((day) =>
			periodContaining(day, organisation.weekStartsOn),
		);
		const first = weeks[0]?.startsOn ?? today;
		const last = weeks[1]?.endsOn ?? today;
		const records = await scope.attendanceRecords.select((r) =>
			or(and(gte(r.spentOn, first), lte(r.spentOn, last)), isNull(r.outAt)),
		);
		if (records.length === 0) continue;
		const people = [...new Set(records.map((r) => r.userId))];
		const [members, own, periods, running] = await Promise.all([
			scope.memberships.select((m) => among(m.userId, people)),
			drizzle(env.DB)
				.select({ id: users.id, timeZone: users.timeZone })
				.from(users)
				.where(among(users.id, people)),
			scope.periods.select((p) =>
				and(among(p.userId, people), lte(p.startsOn, last), gte(p.endsOn, first)),
			),
			scope.timeEntries.select((e) => and(among(e.userId, people), isNull(e.endedAt))),
		]);
		for (const { userId } of members) {
			const zone = own.find((user) => user.id === userId)?.timeZone ?? organisation.timeZone;
			const theirs = records.filter((r) => r.userId === userId);
			if (theirs.some((r) => r.outAt === null) || running.some((e) => e.userId === userId)) {
				continue;
			}
			for (const week of weeks) {
				if (periodBounds(week, zone).to > now) continue;
				if (!theirs.some((r) => week.startsOn <= r.spentOn && r.spentOn <= week.endsOn)) continue;
				const { period, row } = periodOfWeek(
					periods.filter((p) => p.userId === userId),
					week,
				);
				const status = row ? PeriodStatus.parse(row.status) : null;
				if (locksEntries(status) || status === "returned") continue;
				if (!(await clocksOnDay(scope, userId, answer, period.endsOn))) continue;
				const { statements } = await submissionStatements(scope, {
					userId,
					period,
					row: row && status ? { id: row.id, status } : null,
					actorId: null,
					now,
					why: `${SUBMITTED_FROM_THE_CLOCK}: the week ended, and your time in it came from your clock.`,
				});
				await scope.batch(statements);
				submitted++;
			}
		}
	}
	return submitted;
}

/** Writes the notification for a person still in the organisation; one who has left is told nothing. */
async function tell(scope: OrganisationScope, notification: NewNotification): Promise<boolean> {
	const [member] = await scope.memberships.select((m) => eq(m.userId, notification.userId), {
		limit: 1,
	});
	if (!member) return false;
	await notify(scope, [notification]);
	return true;
}
