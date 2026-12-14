import { and, asc, eq, gte, lte } from "drizzle-orm";

import type { Contract } from "~/contracts/contracts";
import { contractsOf } from "~/contracts/read.server";
import { spanOn } from "~/contracts/spans";
import { among, type OrganisationScope } from "~/db";
import { publicHolidaysOf } from "~/leave/leave.server";
import { versionOn } from "~/schedules/schedules";
import { timetablesOf } from "~/schedules/schedules.server";
import { addDays, type Day, dayOf, daysFrom } from "~/time/calendar";

import { type AveragePerson, averageBreaches, type PeriodRule } from "./average";
import type { CheckOf, ReadContext } from "./judge";
import { dayTotalsOf } from "./sources.server";

// Where the 48-hour average reads a person's days from (TS-153, compliance
// §3.1 and §3.2, decision 89): their daily minutes, every entry counted; their
// approved whole days of annual, holiday, sick or parental leave, on the days
// their own schedule works, as leave itself counts them; public holidays they
// did not work; their contract versions, day by day, for an opt-out, an
// exemption or their own reference period; and the organisation's dated
// reference period.

/** The kinds of leave whose whole days are excluded days (regulation 4(7)). */
const EXCLUDED_KINDS: readonly string[] = ["annual", "holiday", "sick", "parental"];

/** The longest reference period, in days: a window of the run's first day reads as far back. */
const LONGEST = 52 * 7;

/**
 * How far back a run judges: windows ending in the last 120 days, so a
 * correction that far back moves or clears its finding. An older one stands as
 * it was judged.
 */
export const AVERAGE_REACH_DAYS = 120;

/** The organisation's reference period, as dated by its timesheet rule versions. */
export interface OrganisationPeriods {
	on(day: Day): PeriodRule;
}

/** The organisation's dated reference periods: 17 rolling weeks before any version says otherwise. */
export async function organisationPeriodsOf(
	scope: OrganisationScope,
): Promise<OrganisationPeriods> {
	const rows = await scope.timesheetRuleVersions.select(undefined, {
		orderBy: (v) => [asc(v.effectiveFrom)],
	});
	return {
		on(day) {
			let found: (typeof rows)[number] | undefined;
			for (const row of rows) {
				if (row.effectiveFrom <= day) found = row;
				else break;
			}
			return { weeks: found?.wtReferenceWeeks ?? 17, from: found?.wtReferenceFrom ?? null };
		},
	};
}

/** The version of `contracts` in force on `day`, if a contract covers it. */
function termsOn(contracts: readonly Contract[], day: Day) {
	const contract = spanOn(contracts, day);
	return contract ? versionOn(contract, day) : null;
}

/** The people of `context` as the average reads them, from `first` to `last`. */
export async function averagePeopleOf(
	context: ReadContext,
	first: Day,
	last: Day,
): Promise<Map<string, AveragePerson>> {
	const { scope, people } = context;
	const ids = people.map((p) => p.userId);
	const result = new Map<string, AveragePerson>();
	if (ids.length === 0) return result;
	const [totals, contracts, leave, kinds, holidays, timetables, memberships, periods] =
		await Promise.all([
			dayTotalsOf(scope, ids, first, last),
			contractsOf(scope, ids),
			scope.leaveRequests.select((l) =>
				and(
					among(l.userId, ids),
					eq(l.status, "approved"),
					lte(l.startsOn, last),
					gte(l.endsOn, first),
				),
			),
			scope.leaveKinds.select(),
			publicHolidaysOf(scope, { first, last }),
			timetablesOf(scope, ids),
			scope.memberships.select((m) => among(m.userId, ids)),
			organisationPeriodsOf(scope),
		]);
	const keyOf = new Map(kinds.map((k) => [k.id, k.key]));
	const joinedOf = new Map(memberships.map((m) => [m.userId, m]));

	for (const person of people) {
		const theirs = contracts.get(person.userId) ?? [];
		// Their working days are their own schedule's, day by day (TS-097).
		const timetable = timetables(person.userId);
		const minutes = new Map(
			[...(totals.get(person.userId) ?? new Map()).entries()].map(([day, total]) => [
				day,
				total.minutes,
			]),
		);
		const excluded = new Set<Day>();
		// Whole days of leave of the excluded kinds, on working days: a half day keeps its hours in A.
		for (const request of leave) {
			if (request.userId !== person.userId) continue;
			if (!EXCLUDED_KINDS.includes(keyOf.get(request.kindId) ?? "")) continue;
			for (const day of daysFrom(request.startsOn, request.endsOn)) {
				if (day < first || day > last || timetable(day).minutes === 0) continue;
				if (day === request.startsOn && request.startsHalf) continue;
				if (day === request.endsOn && request.endsHalf) continue;
				excluded.add(day);
			}
		}
		// A public holiday on a working day they did not work is treated as annual leave (regulation 13A).
		for (const holiday of holidays) {
			if (timetable(holiday.day).minutes === 0) continue;
			if (holiday.workedBy.includes(person.userId) || (minutes.get(holiday.day) ?? 0) > 0) continue;
			excluded.add(holiday.day);
		}
		const optedOutOn = (day: Day) => {
			const terms = termsOn(theirs, day);
			return terms?.optedOutOf48On != null && terms.optedOutOf48On <= day;
		};
		// Days under an opt-out are excluded days too, judged by the version in force on each.
		for (const day of daysFrom(first, last)) if (optedOutOn(day)) excluded.add(day);

		const membership = joinedOf.get(person.userId);
		const joined = membership ? dayOf(membership.createdAt, "UTC") : last;
		const firstEntry = [...minutes.keys()].sort()[0];
		const startsOn =
			theirs[0]?.startsOn ?? (firstEntry && firstEntry < joined ? firstEntry : joined);
		result.set(person.userId, {
			startsOn,
			minutes,
			excluded,
			optedOutOn,
			// A contractor is not held (TS-152's `heldOn`), nor somebody who decides their own hours.
			heldOn: (day) => person.heldOn(day) && termsOn(theirs, day)?.wtExemption !== "unmeasured",
			periodOn: (day) => {
				const terms = termsOn(theirs, day);
				const organisation = periods.on(day);
				const weeks =
					terms?.wtReferenceWeeks ??
					(terms?.wtExemption === "special_case" ? 26 : organisation.weeks);
				return { weeks, from: organisation.from };
			},
		});
	}
	return result;
}

/** The 48-hour average as a check of the daily pass (TS-152's `CHECKS`). */
export const AVERAGE_48: CheckOf<AveragePerson> = {
	check: "average_48",
	readsInstants: false,
	firstDay: (last) => addDays(last, -(AVERAGE_REACH_DAYS - 1)),
	read: (context, from, to) => averagePeopleOf(context, addDays(from, -LONGEST), to),
	judge: (person, from, to) => averageBreaches(person, from, to),
};
