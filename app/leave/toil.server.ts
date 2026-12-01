import { env } from "cloudflare:workers";
import { and, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { record } from "~/activity/activity.server";
import {
	type Contract,
	mayBankOvertime,
	overtimeMultiplierOn,
	TOIL_EXPIRES_AFTER_DAYS,
} from "~/contracts/contracts";
import { contractsOf } from "~/contracts/read.server";
import { END_OF_TIME, spanOn } from "~/contracts/spans";
import { among, type OrganisationScope, organisationScope, organisations, users } from "~/db";
import { lockReasonsOn } from "~/locks/locks.server";
import { versionOn, weekTotal } from "~/schedules/schedules";
import { timetableFor } from "~/schedules/schedules.server";
import { addDays, type Day, dayOf } from "~/time/calendar";
import * as clock from "~/time/clock";
import { zoneOf } from "~/time/zones";

import { halfDaysByDay, type LeaveCalendar, type LeaveSpan } from "./days";
import { HOLIDAY_KIND, type LeaveKind, TOIL_KIND } from "./kinds";
import { leaveKindsOf, publicHolidaysOf } from "./leave.server";
import { wholeMinutes } from "./rules";
import {
	cappedSentence,
	type ToilEarning,
	type ToilLedger,
	type ToilTaking,
	toilLedger,
} from "./toil";

/**
 * A person's time off in lieu read from the database (TS-098c, decision 83):
 * what their overtime earned under contracts that bank it, on days that count
 * in pay (an approved week, or on or before the lock date), and what their
 * approved requests of the kind took. Nothing is stored; `toil.ts` works it
 * out. Dormant while the organisation has no `toil` kind.
 */

/** The days a contract banked overtime: each version whose overtime is time off in lieu, to the day before the next. */
export function bankingSpans(contracts: readonly Contract[]): { first: Day; last: Day }[] {
	return contracts.flatMap((contract) =>
		mayBankOvertime(contract.kind)
			? contract.versions.flatMap((version, index) => {
					if (version.overtimePay !== "toil") return [];
					const next = contract.versions[index + 1];
					const last = next ? addDays(next.effectiveFrom, -1) : (contract.endsOn ?? END_OF_TIME);
					const end = contract.endsOn && contract.endsOn < last ? contract.endsOn : last;
					return version.effectiveFrom <= end ? [{ first: version.effectiveFrom, last: end }] : [];
				})
			: [],
	);
}

/** The minutes of working days a span takes: each day's scheduled minutes, halved for a half day (`leaveMinutes`). */
export function spanMinutes(
	span: LeaveSpan,
	calendar: Pick<LeaveCalendar, "timetable" | "holidays">,
): number {
	let sum = 0;
	for (const [day, halves] of halfDaysByDay(span, calendar)) {
		sum += (calendar.timetable(day).minutes * halves) / 2;
	}
	return Math.round(sum);
}

/** A person's time off in lieu on a day. */
export interface PersonToil {
	/** The organisation's kind Time off in lieu. */
	kind: LeaveKind;
	ledger: ToilLedger;
	/** Minutes asked for by requests still waiting for a decision. */
	waiting: number;
	/** Whether any contract of theirs banks overtime, or ever did: the kind is theirs to ask for. */
	banks: boolean;
	/** What earned, and what took: the ledger's inputs. */
	earnings: readonly ToilEarning[];
	takings: readonly ToilTaking[];
	/** Overtime under a banking contract on days that do not count yet (a week not approved), as it would earn. */
	unearned: readonly ToilEarning[];
	/** Their schedule and the organisation's public holidays: what a request of the kind takes (`spanMinutes`). */
	calendar: Pick<LeaveCalendar, "timetable" | "holidays">;
	/** The day the ledger stands on, in their zone. */
	today: Day;
}

/** The zone `userId`'s days are counted in: their own, or the organisation's. */
async function zoneFor(organisationId: string, userId: string): Promise<string> {
	const [row] = await drizzle(env.DB)
		.select({ own: users.timeZone, organisation: organisations.timeZone })
		.from(organisations)
		.leftJoin(users, eq(users.id, userId))
		.where(eq(organisations.id, organisationId))
		.limit(1);
	return zoneOf({ timeZone: row?.own ?? null }, { timeZone: row?.organisation ?? "UTC" });
}

/**
 * `userId`'s time off in lieu at `now`, on `today` where the caller knows it
 * (else the day `now` falls on where they are); null while the organisation
 * has no kind Time off in lieu, so nothing about it shows.
 */
export async function toilOf(
	scope: OrganisationScope,
	userId: string,
	{ today, now = clock.now() }: { today?: Day; now?: number } = {},
): Promise<PersonToil | null> {
	const kinds = await leaveKindsOf(scope);
	const kind = kinds.find((k) => k.key === TOIL_KIND);
	if (!kind) return null;
	const holidaysOn = kinds.find((k) => k.key === HOLIDAY_KIND)?.enabled ?? true;
	const [contracts, timetable, holidayRows, requests, zone] = await Promise.all([
		contractsOf(scope, [userId]).then((found) => found.get(userId) ?? []),
		timetableFor(scope, userId),
		holidaysOn ? publicHolidaysOf(scope) : Promise.resolve([]),
		scope.leaveRequests.select((r) =>
			and(eq(r.userId, userId), eq(r.kindId, kind.id), inArray(r.status, ["pending", "approved"])),
		),
		zoneFor(scope.organisationId, userId),
	]);
	const calendar = { timetable, holidays: new Map(holidayRows.map((h) => [h.day, h.name])) };
	const onDay = today ?? dayOf(now, zone);
	const spans = bankingSpans(contracts);
	const first = spans.reduce<Day | null>(
		(min, s) => (min === null || s.first < min ? s.first : min),
		null,
	);
	const entries =
		first !== null && first <= onDay
			? await scope.timeEntries.select((e) =>
					and(
						eq(e.userId, userId),
						eq(e.overtime, true),
						isNotNull(e.endedAt),
						gte(e.spentOn, first),
						lte(e.spentOn, onDay),
					),
				)
			: [];
	const overtimeMs = bankedOvertime(contracts, entries);
	// Only days that count in pay earn: an approved week, or on or before the lock date.
	const reasons = await lockReasonsOn(scope, userId, [...overtimeMs.keys()], { now });
	return toilFrom({ kind, contracts, calendar, overtimeMs, reasons, requests, zone, today: onDay });
}

/**
 * Overtime on the days `contracts` banked it, by day, in milliseconds, from
 * `entries` of overtime: the seconds are dropped by day in `toilFrom`, as the
 * Timesheet does.
 */
export function bankedOvertime(
	contracts: readonly Contract[],
	entries: readonly { spentOn: string; startedAt: Date; endedAt: Date | null }[],
): Map<Day, number> {
	const spans = bankingSpans(contracts);
	const overtimeMs = new Map<Day, number>();
	for (const entry of entries) {
		const day = entry.spentOn as Day;
		if (!spans.some((s) => s.first <= day && day <= s.last)) continue;
		const ms = (entry.endedAt?.getTime() ?? 0) - entry.startedAt.getTime();
		overtimeMs.set(day, (overtimeMs.get(day) ?? 0) + Math.max(0, ms));
	}
	return overtimeMs;
}

/** What `toilFrom` works a person's time off in lieu out from, all of it read already. */
export interface ToilInputs {
	kind: LeaveKind;
	contracts: readonly Contract[];
	calendar: Pick<LeaveCalendar, "timetable" | "holidays">;
	/** Banked overtime by day (`bankedOvertime`). */
	overtimeMs: ReadonlyMap<Day, number>;
	/** Why each of those days is locked, where it is. */
	reasons: ReadonlyMap<Day, string>;
	/** Their pending and approved requests of the kind. */
	requests: readonly (LeaveSpan & {
		status: string;
		decidedAt: Date | null;
		createdAt: Date;
	})[];
	zone: string;
	today: Day;
}

/**
 * A person's time off in lieu on `today` from what was read: `toilOf` reads
 * one person; payroll (TS-098f) reads everyone of a month at once and gives
 * each person's inputs here.
 */
export function toilFrom(input: ToilInputs): PersonToil {
	const { kind, contracts, calendar, overtimeMs, reasons, requests, zone, today } = input;
	const earnings: ToilEarning[] = [];
	const unearned: ToilEarning[] = [];
	for (const [day, ms] of overtimeMs) {
		const reason = reasons.get(day);
		const counted = reason === "approved" || reason === "locked-through";
		const contract = spanOn(contracts, day);
		if (!contract) continue;
		const terms = versionOn(contract, day);
		const restDay = calendar.holidays.has(day) || calendar.timetable(day).minutes === 0;
		const multiplierBp = overtimeMultiplierOn(terms, restDay);
		const minutes = wholeMinutes(ms);
		if (multiplierBp === null || minutes === 0) continue;
		(counted ? earnings : unearned).push({
			day,
			overtimeMinutes: minutes,
			multiplierBp,
			expiresAfterDays: terms.toilExpiresAfterDays ?? TOIL_EXPIRES_AFTER_DAYS,
			capMinutes: terms.toilCapMinutes ?? weekTotal(calendar.timetable(day).week),
		});
	}

	const takings: ToilTaking[] = [];
	let waiting = 0;
	for (const request of requests) {
		const minutes = spanMinutes(request, calendar);
		if (request.status === "pending") {
			waiting += minutes;
			continue;
		}
		takings.push({ day: dayOf(request.decidedAt ?? request.createdAt, zone), minutes });
	}
	return {
		kind,
		ledger: toilLedger(earnings, takings, today),
		waiting,
		banks: bankingSpans(contracts).length > 0,
		earnings,
		takings,
		unearned,
		calendar,
		today,
	};
}

/** How many days back the daily job looks for expiries not yet recorded, should a run have been missed. */
const EXPIRY_LOOKBACK_DAYS = 7;

/**
 * The daily job (TS-098c): records each lot of time off in lieu that expired
 * unused in the last week where its person is, once, in the activity log of
 * their organisation, by the system, with the minutes and the days it was
 * earned and expired. Nothing is deleted or changed: the balance already
 * leaves expired time out, as it is worked out on every read; this is the
 * record of it ("reported, never deleted", the owner's answer 3). Only people
 * whose contracts bank overtime in organisations with the kind are read.
 * Returns how many expiries it recorded.
 */
export async function recordToilExpiries(database: D1Database, now: Date): Promise<number> {
	const { results: people } = await database
		.prepare(
			`select distinct c.organisation_id as organisationId, c.user_id as userId
			from contract_versions v
			join contracts c on c.organisation_id = v.organisation_id and c.id = v.contract_id
			join leave_kinds k on k.organisation_id = c.organisation_id and k.key = 'toil'
			where v.overtime_pay = 'toil'`,
		)
		.all<{ organisationId: string; userId: string }>();
	let recorded = 0;
	for (const { organisationId, userId } of people) {
		const scope = organisationScope(database, organisationId);
		const toil = await toilOf(scope, userId, { now: now.getTime() });
		if (!toil) continue;
		const since = addDays(toil.today, -EXPIRY_LOOKBACK_DAYS);
		const due = toil.ledger.expiries.filter((e) => e.day > since && e.day <= toil.today);
		if (due.length === 0) continue;
		const subjectOf = (earnedOn: Day) => `${userId}:${earnedOn}`;
		const done = new Set(
			(
				await scope.activityRecords.select((r) =>
					and(
						eq(r.action, "toil.expired"),
						among(
							r.subjectId,
							due.map((e) => subjectOf(e.earnedOn)),
						),
					),
				)
			).map((r) => r.subjectId),
		);
		for (const expiry of due) {
			if (done.has(subjectOf(expiry.earnedOn))) continue;
			await record(
				scope,
				null,
				"toil.expired",
				{ type: "toil", id: subjectOf(expiry.earnedOn), ownerId: userId },
				{
					after: {
						minutes: expiry.minutes,
						earnedOn: expiry.earnedOn,
						expiredOn: expiry.day,
					},
				},
				"system",
			);
			recorded += 1;
		}
	}
	return recorded;
}

/**
 * What Approvals says of `userId`'s week from `first` to `last` when its
 * overtime would take their time off in lieu past its cap (TS-098c): "Bea's
 * time off in lieu is at its cap of 22:30. This week's 2:00 of overtime earns
 * none." Null when it fits, or nothing of theirs is banked.
 */
export function capFlagOf(toil: PersonToil, name: string, first: Day, last: Day): string | null {
	const week = toil.unearned.filter((e) => first <= e.day && e.day <= last);
	if (week.length === 0) return null;
	const end = last > toil.today ? last : toil.today;
	const { capped } = toilLedger([...toil.earnings, ...week], toil.takings, end);
	return cappedSentence(
		name,
		capped.filter((c) => first <= c.day && c.day <= last),
		week,
	);
}

/**
 * Approvals' cap flags for the weeks from `first` to `last` of `people`, by
 * id: read only for those a contract of theirs banks overtime in an
 * organisation with the kind, so a page of people costs two reads otherwise.
 */
export async function capFlagsOf(
	scope: OrganisationScope,
	people: readonly { id: string; name: string }[],
	first: Day,
	last: Day,
	now: number,
): Promise<Map<string, string>> {
	const found = new Map<string, string>();
	if (people.length === 0) return found;
	const kinds = await leaveKindsOf(scope);
	if (!kinds.some((k) => k.key === TOIL_KIND)) return found;
	const contracts = await contractsOf(
		scope,
		people.map((p) => p.id),
	);
	const banking = people.filter((p) => bankingSpans(contracts.get(p.id) ?? []).length > 0);
	for (const person of banking) {
		const toil = await toilOf(scope, person.id, { now });
		const flag = toil && capFlagOf(toil, person.name, first, last);
		if (flag) found.set(person.id, flag);
	}
	return found;
}
