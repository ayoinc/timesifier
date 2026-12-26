import { env } from "cloudflare:workers";
import { and, gte, lte } from "drizzle-orm";

import { among, organisationScope } from "~/db";
import { dayLabel } from "~/leave/days";
import { leaveOfPeople } from "~/leave/leave.server";
import { listedName, matchingPeople, pageOf } from "~/lib/paging";
import { isAdministrator } from "~/organisations/access";
import { accessOf } from "~/organisations/access.server";
import type { Membership } from "~/organisations/membership.server";
import { type Day, dayOf } from "~/time/calendar";
import { zoneOfMember } from "~/time/zones.server";
import { toSheetEntry } from "~/timesheet/timesheet.server";

import {
	dayTotals,
	type TeamCalendarQuery,
	type TeamCalendarScale,
	teamCalendarDays,
} from "./calendar";
import { teamPeopleOf } from "./people.server";
import { managedTeams, teamsWithMembers } from "./teams.server";

/**
 * What Team › Calendar reads (TS-041): the people the viewer may see as rows,
 * the days of a week or a month as columns, and for each person and day the
 * time tracked on it and what the day is for them: approved leave, a public
 * holiday or a day their schedule does not work.
 *
 * Who is listed is who is a member now: everyone for an owner or admin; for a
 * manager, of any role, the people of the teams they manage, each once. The
 * organisation's layout has already answered 404 to whoever is not shown Team.
 * Everything is read through the organisation's scope, and nothing is stored.
 */

/** What a day is drawn as: hatched whole or in its lower half for leave, muted where nothing is worked. */
export type DayMark = "leave" | "half-leave" | "quiet";

/** One day of one person. */
export interface CalendarCell {
	/** The time tracked on the day, in whole seconds. */
	seconds: number;
	mark: DayMark | null;
	/** What the day is, in words: the kind of leave, the holiday's name or "Not a working day"; null for a working day. */
	status: string | null;
}

export interface CalendarPerson {
	id: string;
	name: string;
	/** A cell for each day shown, in their order. */
	cells: CalendarCell[];
	/** Their time over the days shown, in whole seconds. */
	seconds: number;
}

export interface TeamCalendar {
	scale: TeamCalendarScale;
	/** The date and the team the address names; null where it leaves them out. */
	asked: { date: Day | null; team: string | null };
	days: Day[];
	/** The viewer's today, in their zone. */
	today: Day;
	/** The teams the Team field offers, by name: none where the viewer may see one team or no team. */
	teams: { id: string; name: string }[];
	/** The people of the page; none only for a team with nobody in it. */
	people: CalendarPerson[];
	page: { number: number; pages: number; total: number; first: number };
}

/**
 * The calendar `query` asks for, for the person behind `membership`, or null
 * where it names a team they may not see: another organisation's, one that
 * does not exist, or one a manager does not manage.
 */
export async function teamCalendar(
	membership: Membership,
	query: TeamCalendarQuery,
	now: number,
): Promise<TeamCalendar | null> {
	const { organisation } = membership;
	const scope = organisationScope(env.DB, organisation.id);
	const [access, zone] = await Promise.all([accessOf(membership), zoneOfMember(membership)]);
	const administers = isAdministrator(access.role);
	const [teams, onTeam] = await Promise.all([
		teamsWithMembers(scope, administers ? undefined : await managedTeams(scope, access.userId)),
		teamPeopleOf(scope, organisation, access),
	]);
	// Team shows Finance everyone's time, as every page does; the kind of a
	// person's leave is their manager's to see, so a manager of any role is
	// listed the people of their teams alone.
	let seen = administers ? onTeam : onTeam.filter((person) => access.managed.has(person.id));
	if (query.team !== null) {
		const team = teams.find((each) => each.id === query.team);
		if (!team) return null;
		const members = new Set(team.members.map((member) => member.userId));
		seen = seen.filter((person) => members.has(person.id));
	}

	const today = dayOf(now, zone);
	const days = teamCalendarDays(query.scale, query.date ?? today, organisation.weekStartsOn);
	const first = days[0] as Day;
	const last = days.at(-1) as Day;
	const page = pageOf(matchingPeople(seen, ""), query.page);
	const shown = page.items;
	const [entries, leave] =
		shown.length === 0
			? [[], new Map()]
			: await Promise.all([
					scope.timeEntries.select((e) =>
						and(
							among(
								e.userId,
								shown.map((person) => person.id),
							),
							gte(e.spentOn, first),
							lte(e.spentOn, last),
						),
					),
					leaveOfPeople(scope, access, shown, first, last, now),
				]);
	const totals = dayTotals(
		entries.map((row) => ({ ...toSheetEntry(row), userId: row.userId })),
		days,
		now,
	);

	return {
		scale: query.scale,
		asked: { date: query.date, team: query.team },
		days,
		today,
		teams: teams.length > 1 ? teams.map(({ id, name }) => ({ id, name })) : [],
		people: shown.map((person) => {
			const theirs = totals.get(person.id);
			const statuses = leave.get(person.id)?.days ?? [];
			return {
				id: person.id,
				name: listedName(person),
				cells: days.map((_, index) => {
					const status = statuses[index];
					return {
						seconds: Math.floor((theirs?.days[index] ?? 0) / 1000),
						mark:
							status === undefined || status.is.kind === "working"
								? null
								: status.is.kind !== "leave"
									? "quiet"
									: status.is.halves === 1
										? "half-leave"
										: "leave",
						status: status ? dayLabel(status) : null,
					};
				}),
				seconds: Math.floor((theirs?.total ?? 0) / 1000),
			};
		}),
		page: { number: page.number, pages: page.pages, total: page.total, first: page.first },
	};
}
