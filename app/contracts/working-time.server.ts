import { and, gte, lte, sql } from "drizzle-orm";

import { among, type OrganisationScope } from "~/db";
import { type Access, maySeeContractOf } from "~/organisations/access";
import type { Day } from "~/time/calendar";

import { contractsOf } from "./read.server";
import {
	AVERAGE_WEEK_LIMIT_MINUTES,
	averageWeekMinutes,
	heldTo48Hours,
	referenceDays,
} from "./working-time";

/**
 * Of `people`, those Team or Approvals flag for the 48-hour week (TS-098c):
 * held to it today, and tracking more than 48 hours a week on average over
 * the 17 whole weeks before the week that starts on `currentStartsOn`, each
 * with the seconds they tracked then, for `workingTimeFlag`. Only those whose
 * contract `access` may see are read (contracts-model.md section 6). What
 * they tracked is one sum however many they are, by the day each entry is
 * stored on, an entry still running counted up to `now`; the contracts and
 * memberships are read only of those over the limit.
 */
export async function overWorkingTimeOf(
	scope: OrganisationScope,
	access: Access,
	people: readonly { id: string }[],
	currentStartsOn: Day,
	today: Day,
	now: number,
): Promise<Map<string, number>> {
	const ids = people.map((p) => p.id).filter((id) => maySeeContractOf(access, id));
	if (ids.length === 0) return new Map();
	const days = referenceDays(currentStartsOn);
	const tracked = await scope.timeEntries.sum(
		(e) =>
			sql<number>`max(0, cast((coalesce(${e.endedAt}, ${now}) - ${e.startedAt}) / 1000 as integer))`,
		(e) => e.userId,
		(e) => and(among(e.userId, ids), gte(e.spentOn, days.startsOn), lte(e.spentOn, days.endsOn)),
	);
	const over = tracked.filter(
		({ total }) => averageWeekMinutes(total) > AVERAGE_WEEK_LIMIT_MINUTES,
	);
	if (over.length === 0) return new Map();
	const overIds = over.map(({ key }) => key);
	const [contracts, memberships] = await Promise.all([
		contractsOf(scope, overIds),
		scope.memberships.select((m) => among(m.userId, overIds)),
	]);
	const marked = new Set(memberships.filter((m) => m.isContractor).map((m) => m.userId));
	return new Map(
		over
			.filter(({ key }) => heldTo48Hours(contracts.get(key) ?? [], marked.has(key), today))
			.map(({ key, total }) => [key, total]),
	);
}
