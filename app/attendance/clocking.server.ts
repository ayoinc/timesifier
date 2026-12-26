import { and, eq, isNotNull } from "drizzle-orm";

import type { OrganisationScope } from "~/db";
import type { Day } from "~/time/calendar";

import { type Clocking, type ClockingPlace, clocksOn } from "./clocking";

/**
 * Who clocks, read from the database (TS-143a). The organisation's answer
 * comes with the organisation, which every request has read already; only
 * under Chosen teams is anything more read, and then one statement: the
 * "Clocks in from" days of the person's teams.
 */

/** The organisation's answer, as the membership and the rules both carry it. */
export interface ClockingAnswer {
	clocking: Clocking;
	clockingFrom: Day | null;
}

/** Where `userId` stands for clocking. Under No and under Everyone nothing is read. */
export async function placeOf(
	scope: OrganisationScope,
	userId: string,
	answer: ClockingAnswer,
): Promise<ClockingPlace> {
	if (answer.clocking !== "teams") return { ...answer, teamsClockFrom: [] };
	const teams = await scope.teams.select((t) =>
		and(
			isNotNull(t.clocksFrom),
			scope.teamMembers.exists((m) => and(eq(m.teamId, t.id), eq(m.userId, userId))),
		),
	);
	return { ...answer, teamsClockFrom: teams.map((team) => team.clocksFrom) };
}

/** Whether `userId` clocks in and out on `day`. */
export async function clocksOnDay(
	scope: OrganisationScope,
	userId: string,
	answer: ClockingAnswer,
	day: Day,
): Promise<boolean> {
	if (answer.clocking === "off") return false;
	return clocksOn(await placeOf(scope, userId, answer), day);
}

/**
 * Those of `userIds` who clock in and out on `day`, for the passes that tell
 * many people at once: nobody under No, and one statement under Chosen teams.
 */
export async function clockersAmong(
	scope: OrganisationScope,
	userIds: readonly string[],
	answer: ClockingAnswer,
	day: Day,
): Promise<Set<string>> {
	if (answer.clocking === "off" || userIds.length === 0) return new Set();
	if (answer.clocking === "everyone") {
		return new Set(clocksOn({ ...answer, teamsClockFrom: [] }, day) ? userIds : []);
	}
	const [teams, places] = await Promise.all([
		scope.teams.select((t) => isNotNull(t.clocksFrom)),
		scope.teamMembers.select(),
	]);
	const from = new Map(teams.map((team) => [team.id, team.clocksFrom]));
	const asked = new Set(userIds);
	return new Set(
		places
			.filter((place) => {
				const day0 = from.get(place.teamId);
				return asked.has(place.userId) && day0 != null && day0 <= day;
			})
			.map((place) => place.userId),
	);
}
