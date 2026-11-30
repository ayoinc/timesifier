import { env } from "cloudflare:workers";
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { among, users } from "~/db";
import { halfDaysByDay } from "~/leave/days";
import { HOLIDAY_KIND, LeaveStatus } from "~/leave/kinds";
import { leaveKindsOf, publicHolidaysOf } from "~/leave/leave.server";
import { isAdministrator, maySeeLeaveKindOf } from "~/organisations/access";
import { nameOrEmail } from "~/organisations/people";
import { timetablesOf } from "~/schedules/schedules.server";
import { type Day, dayOf } from "~/time/calendar";
import type { Person, ReportRequest } from "./reports.server";

/**
 * The Leave view of Reports (TS-084): for the leave year, each person's
 * allowance of each kind of leave, what they have taken, what is booked,
 * what waits for a decision, and what remains. The leave year is the
 * calendar year (TS-061). Taken is approved leave on days up to today;
 * booked is approved leave after it; remaining is the allowance less
 * approved and pending leave, as Time off's balance counts it. All figures
 * are half days of working days. The page and its CSV read this one function,
 * so they hold the same figures.
 *
 * Which kind of leave a person is on is shown only where `maySeeLeaveKindOf`
 * allows: to the person, the managers of their teams, owners and admins. So
 * the view lists those people alone, and Finance sees its own.
 *
 * A person's requests stay when they leave (TS-150): owners and admins, who
 * see every member's leave, see a leaver's too, after the members, named with
 * "(left)", while they have leave in the year.
 */

export interface LeaveBalanceLine {
	personId: string;
	person: string;
	address: string | null;
	email: string;
	kindId: string;
	kind: string;
	/** Half days a year, or null for a kind with no allowance. */
	allowance: number | null;
	taken: number;
	booked: number;
	pending: number;
	/** The allowance less approved and pending leave; null with no allowance. */
	remaining: number | null;
	/**
	 * For a person who has left, when: the day of the last record of their
	 * leaving, or null when none is kept. Their `remaining` is then the leave
	 * they had not taken by that day, which payment in lieu is worked from
	 * (Working Time Regulations 1998, regulation 14), not days still to take.
	 */
	left?: { on: Day | null };
}

/** The people of `request` whose leave the viewer may see by kind. */
export function leavePeopleOf(request: Pick<ReportRequest, "choices" | "access">): Person[] {
	return request.choices.filter((p) => maySeeLeaveKindOf(request.access, p.id));
}

/**
 * One line for each person and kind of leave in `year`, people by name, kinds
 * in their order. A kind switched off is listed only for a person who has
 * leave of it in the year. `today` divides taken from booked.
 */
export async function leaveBalances(
	request: Pick<ReportRequest, "scope" | "choices" | "access" | "query">,
	year: number,
	today: Day,
): Promise<LeaveBalanceLine[]> {
	const { scope } = request;
	const members = leavePeopleOf(request).filter(
		(p) => request.query.person === undefined || p.id === request.query.person,
	);
	// Everyone's leave, leavers' too, for an owner or admin looking at everyone.
	const withLeavers = isAdministrator(request.access.role) && request.query.person === undefined;
	if (members.length === 0 && !withLeavers) return [];
	const first = `${year}-01-01`;
	const last = `${year}-12-31`;
	const [kinds, holidays, rows] = await Promise.all([
		leaveKindsOf(scope),
		publicHolidaysOf(scope, { first, last }),
		scope.leaveRequests.select((r) =>
			and(
				withLeavers
					? undefined
					: among(
							r.userId,
							members.map((p) => p.id),
						),
				inArray(r.status, ["approved", "pending"]),
				lte(r.startsOn, last),
				gte(r.endsOn, first),
			),
		),
	]);
	const memberIds = new Set(request.choices.map((p) => p.id));
	const leaverIds = [...new Set(rows.map((r) => r.userId))].filter((id) => !memberIds.has(id));
	const [leavers, leftOn] = await Promise.all([leaversOf(leaverIds), leftOnOf(scope, leaverIds)]);
	const people = [...members, ...leavers];
	if (people.length === 0) return [];
	const timetables = await timetablesOf(
		scope,
		people.map((p) => p.id),
	);
	const holidaysOn = kinds.find((k) => k.key === HOLIDAY_KIND)?.enabled ?? true;
	const holidaysByDay = new Map(holidaysOn ? holidays.map((h) => [h.day, h.name]) : []);
	const counted = kinds.filter((k) => k.key !== HOLIDAY_KIND);

	return people.flatMap((person) => {
		const theirs = rows.filter((r) => r.userId === person.id);
		const calendar = { timetable: timetables(person.id), holidays: holidaysByDay };
		const left = memberIds.has(person.id) ? undefined : { on: leftOn.get(person.id) ?? null };
		// A leaver's leave is counted as taken up to the day they left.
		const until = left?.on ?? today;
		return counted
			.filter((kind) => kind.enabled || theirs.some((r) => r.kindId === kind.id))
			.map((kind) => {
				let taken = 0;
				let booked = 0;
				let pending = 0;
				for (const request of theirs) {
					if (request.kindId !== kind.id) continue;
					const status = LeaveStatus.parse(request.status);
					for (const [day, halves] of halfDaysByDay(request, calendar)) {
						if (day < first || day > last) continue;
						if (status === "pending") pending += halves;
						else if (day <= until) taken += halves;
						else booked += halves;
					}
				}
				const allowance = kind.allowanceHalfDays;
				return {
					personId: person.id,
					person: person.name,
					address: person.address,
					email: person.email,
					kindId: kind.id,
					kind: kind.name,
					allowance,
					taken,
					booked,
					pending,
					remaining:
						allowance === null
							? null
							: left
								? allowance - taken
								: allowance - taken - booked - pending,
					...(left ? { left } : {}),
				};
			});
	});
}

/** The figures of `lines` added up, as the foot of the view and of its CSV show them. */
export function leaveTotals(lines: readonly LeaveBalanceLine[]) {
	return lines.reduce(
		(sum, line) => ({
			taken: sum.taken + line.taken,
			booked: sum.booked + line.booked,
			pending: sum.pending + line.pending,
		}),
		{ taken: 0, booked: 0, pending: 0 },
	);
}

/** People who have left, named as the view lists them: "(left)" after the name, by name. */
async function leaversOf(ids: readonly string[]): Promise<Person[]> {
	if (ids.length === 0) return [];
	const rows = await drizzle(env.DB)
		.select({ id: users.id, name: users.name, email: users.email })
		.from(users)
		.where(among(users.id, ids));
	return rows
		.map((row) => ({
			id: row.id,
			name: `${nameOrEmail(row)} (left)`,
			address: null,
			email: row.email,
		}))
		.sort((a, b) => a.name.localeCompare(b.name, "en") || (a.id < b.id ? -1 : 1));
}

/** The day each of these people last left the organisation, by the activity log's record of it, in UTC. */
async function leftOnOf(
	scope: ReportRequest["scope"],
	ids: readonly string[],
): Promise<Map<string, Day>> {
	if (ids.length === 0) return new Map();
	const records = await scope.activityRecords.select((a) =>
		and(eq(a.action, "membership.removed"), among(a.ownerId, ids)),
	);
	const left = new Map<string, Day>();
	for (const r of records) {
		const day = dayOf(r.createdAt.getTime(), "UTC");
		if (r.ownerId && day > (left.get(r.ownerId) ?? "")) left.set(r.ownerId, day);
	}
	return left;
}
