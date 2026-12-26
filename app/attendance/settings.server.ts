import { asc, isNull } from "drizzle-orm";

import { changes, recordStatement } from "~/activity/activity.server";
import { among, type OrganisationScope, type ScopedStatement } from "~/db";
import type { Day } from "~/time/calendar";
import * as clock from "~/time/clock";
import { changeGeneral } from "~/workspace/general.server";

import { closeBySystem } from "./clock.server";
import type { Clocking } from "./clocking";

/**
 * The answer to "Do people clock in and out?" being changed (TS-143a), by an
 * owner or admin: who may is the caller's to decide. Changing the answer
 * deletes nothing: every attendance record stays, and the organisation's day
 * and each team's day are kept so that they are offered again. Turned off, a
 * clock still open is closed at that moment by the system, since nobody can
 * reach Clock any more.
 */

/** A team and the day its people clock in from, as the question's sheet lists them. */
export interface TeamClocking {
	id: string;
	name: string;
	clocksFrom: Day | null;
}

/** Every team, by name, with its "Clocks in from" day. */
export async function teamClockings(scope: OrganisationScope): Promise<TeamClocking[]> {
	const teams = await scope.teams.select(undefined, { orderBy: (t) => [asc(t.nameKey)] });
	return teams.map(({ id, name, clocksFrom }) => ({ id, name, clocksFrom }));
}

export const EVERYONE_NEEDS_DAY = "Choose the day everyone clocks in from.";
export const TEAMS_NEED_ONE = "Give at least one team the day it clocks in from.";
export const NO_TEAMS = "There are no teams yet. Add a team under Team, then choose it here.";

export interface ClockingChange {
	clocking: Clocking;
	/** The day everyone clocks in from; needed under Everyone. */
	from?: Day;
	/** Under Chosen teams: each team's day, null for a team that does not clock. Teams left out keep theirs. */
	teams?: readonly { id: string; clocksFrom: Day | null }[];
}

/** Changes the answer, recorded in Activity as any setting is. */
export async function changeClocking(
	db: D1Database,
	scope: OrganisationScope,
	change: ClockingChange,
	actorId: string,
): Promise<{ ok: true } | { ok: false; problem: string }> {
	if (change.clocking === "everyone") {
		if (!change.from) return { ok: false, problem: EVERYONE_NEEDS_DAY };
		await changeGeneral(
			db,
			scope.organisationId,
			{ clocking: "everyone", clockingFrom: change.from },
			actorId,
		);
		return { ok: true };
	}
	if (change.clocking === "teams") {
		const asked = change.teams ?? [];
		const known = await scope.teams.select((t) =>
			among(
				t.id,
				asked.map((team) => team.id),
			),
		);
		if ((await scope.teams.select(undefined, { limit: 1 })).length === 0) {
			return { ok: false, problem: NO_TEAMS };
		}
		const statements: ScopedStatement<unknown>[] = [];
		let clocking = 0;
		for (const team of known) {
			const clocksFrom = asked.find((each) => each.id === team.id)?.clocksFrom ?? null;
			if (clocksFrom !== null) clocking++;
			if (clocksFrom === team.clocksFrom) continue;
			statements.push(
				scope.teams.statements.update({ clocksFrom, updatedAt: new Date(clock.now()) }, (t) =>
					among(t.id, [team.id]),
				),
				recordStatement(
					scope,
					actorId,
					"team.clocking_changed",
					{ type: "team", id: team.id },
					changes(team, { clocksFrom }, ["clocksFrom"]),
				),
			);
		}
		if (clocking === 0) return { ok: false, problem: TEAMS_NEED_ONE };
		const [first, ...rest] = statements;
		if (first) await scope.batch([first, ...rest]);
	}
	await changeGeneral(db, scope.organisationId, { clocking: change.clocking }, actorId);
	if (change.clocking === "off") {
		// Nobody can reach Clock once it is off, so every clock still open is closed now, as the system's.
		const open = await scope.attendanceRecords.select((r) => isNull(r.outAt));
		for (const record of open) await closeBySystem(scope, record.userId, clock.now(), true);
	}
	return { ok: true };
}
