import { env } from "cloudflare:workers";
import { and, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import { changes, recordStatement } from "~/activity/activity.server";
import { among, type OrganisationScope, organisations } from "~/db";
import { type Timetable, versionOn } from "~/schedules/schedules";
import { scheduleBookOf } from "~/schedules/schedules.server";
import type { Day } from "~/time/calendar";
import * as clock from "~/time/clock";

import type { Contract } from "./contracts";
import { costChanges, costRateOf, type PersonCostRate, type VersionCost } from "./cost";

// The cost rate a contract sets, as the server reads and writes it (TS-098d,
// decision 84). The rules are ./cost.ts; a version's rate is a row of
// `rates`, `source_kind` `contract`, written in the batch that writes the
// version, so every report that prices time by cost rates reads it as it
// reads one set on Rates.

/** The organisation's employer on-cost, in basis points: 0 until an owner or admin sets one. */
export async function onCostOf(organisationId: string): Promise<number> {
	const [row] = await drizzle(env.DB)
		.select({ onCost: organisations.employerOnCostBp })
		.from(organisations)
		.where(eq(organisations.id, organisationId))
		.limit(1);
	return row?.onCost ?? 0;
}

/**
 * Sets the organisation's employer on-cost to `basisPoints` (0 to 10 000).
 * It prices only versions given or changed from now on: a rate a version
 * already wrote keeps its figure. Recorded as the organisation's own, so no
 * manager reads it.
 */
export async function changeOnCost(
	scope: OrganisationScope,
	actorId: string,
	basisPoints: number,
): Promise<void> {
	const before = await onCostOf(scope.organisationId);
	if (before === basisPoints) return;
	const orm = drizzle(env.DB);
	await orm.batch([
		orm
			.update(organisations)
			.set({ employerOnCostBp: basisPoints, updatedAt: new Date(clock.now()) })
			.where(eq(organisations.id, scope.organisationId)),
		recordStatement(
			scope,
			actorId,
			"organisation.settings_changed",
			{ type: "organisation", id: scope.organisationId, ownerId: null },
			changes({ employerOnCost: `${before / 100}%` }, { employerOnCost: `${basisPoints / 100}%` }, [
				"employerOnCost",
			]),
		).query,
	]);
}

/** Each of `userIds`' default cost rates (no project, no task), by person. */
export async function personCostRatesOf(
	scope: OrganisationScope,
	userIds: readonly string[],
): Promise<Map<string, PersonCostRate[]>> {
	const rows = await scope.rates.select((r) =>
		and(eq(r.kind, "cost"), among(r.userId, userIds), isNull(r.projectId), isNull(r.taskId)),
	);
	const found = new Map<string, PersonCostRate[]>();
	for (const r of rows) {
		if (!r.userId) continue;
		found.set(r.userId, [
			...(found.get(r.userId) ?? []),
			{
				id: r.id,
				amountMinor: r.amountMinor,
				currency: r.currency,
				effectiveFrom: r.effectiveFrom,
				sourceKind: r.sourceKind === "contract" ? "contract" : "manual",
				sourceId: r.sourceId,
			},
		]);
	}
	return found;
}

/** The rate each contract version wrote, by the version's id. */
function byVersion(rows: readonly Omit<PersonCostRate, "id">[]): Map<string, number> {
	return new Map(
		rows.flatMap((r) => (r.sourceId === null ? [] : [[r.sourceId, r.amountMinor] as const])),
	);
}

/**
 * The statements that bring `contract`'s person's default cost rate in line
 * with it from `from` on, each version priced with the organisation's on-cost
 * and the week of its own schedule on its day, or, where it gives none, the
 * week `timetable` gives the person that day; with the
 * rate each version held before and holds after, by its id, for the records.
 * Days before `from` keep their rate.
 */
export async function costStatements(
	scope: OrganisationScope,
	contract: Contract,
	from: Day,
	timetable: Timetable,
) {
	const [rows, onCost, book] = await Promise.all([
		personCostRatesOf(scope, [contract.userId]).then((found) => found.get(contract.userId) ?? []),
		onCostOf(scope.organisationId),
		scheduleBookOf(scope),
	]);
	const versions: VersionCost[] = contract.versions.map((v) => {
		// A contract's schedule is the person's from today on; a version from a day gone still counts its own hours.
		const own = v.scheduleId ? book.schedules.get(v.scheduleId) : undefined;
		const week = own ? versionOn(own, v.effectiveFrom).week : timetable(v.effectiveFrom).week;
		return {
			id: v.id,
			effectiveFrom: v.effectiveFrom,
			amountMinor: costRateOf(v, onCost, week),
			currency: v.currency,
		};
	});
	const { deleted, added } = costChanges(rows, { endsOn: contract.endsOn, versions }, from);
	return {
		before: byVersion(rows),
		after: byVersion([...rows.filter((r) => !deleted.includes(r.id)), ...added]),
		statements: [
			...(deleted.length > 0 ? [scope.rates.statements.delete((r) => among(r.id, deleted))] : []),
			...added.map((row) =>
				scope.rates.statements.insert({ kind: "cost", userId: contract.userId, ...row }),
			),
		],
	};
}
