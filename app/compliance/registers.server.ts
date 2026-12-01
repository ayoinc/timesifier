import { asc, gte } from "drizzle-orm";

import { recordStatement } from "~/activity/activity.server";
import { noticeEndsOn, type OptOutNotice } from "~/contracts/contracts";
import { contractsOf } from "~/contracts/read.server";
import { spanOn } from "~/contracts/spans";
import { among, type OrganisationScope, uuidv7 } from "~/db";
import { timesheetRulesOf } from "~/leave/rules.server";
import { versionOn } from "~/schedules/schedules";
import type { Day } from "~/time/calendar";

// The registers of TS-153 (compliance §2.5, §2.10 and §3.3, decision 89): who
// has opted out of the 48-hour week, and any notice to end it; Sunday
// objections; and the organisation's reference period for the average.

/** One opt-out in force today, as the register lists it. */
export interface OptOutEntry {
	userId: string;
	signedOn: Day;
	notice: OptOutNotice;
	/** Notice to end it already given, and the day it ends; null while none is. */
	ending: { givenOn: Day; endsOn: Day } | null;
}

/** The opt-outs of `people` in force on `today`, with any notice already given to end them. */
export async function optOutRegisterOf(
	scope: OrganisationScope,
	people: readonly string[],
	today: Day,
): Promise<OptOutEntry[]> {
	const contracts = await contractsOf(scope, people);
	const entries: OptOutEntry[] = [];
	for (const [userId, theirs] of contracts) {
		const contract = spanOn(theirs, today);
		if (!contract) continue;
		const terms = versionOn(contract, today);
		if (terms.optedOutOf48On === null || terms.optedOutOf48On > today) continue;
		const later = contract.versions.find(
			(v) => v.effectiveFrom > today && v.optOutNoticeGivenOn !== null,
		);
		entries.push({
			userId,
			signedOn: terms.optedOutOf48On,
			notice: terms.optOutNotice ?? "7d",
			ending:
				later?.optOutNoticeGivenOn != null
					? { givenOn: later.optOutNoticeGivenOn, endsOn: later.effectiveFrom }
					: null,
		});
	}
	return entries;
}

/**
 * The day a Sunday objection takes effect (Employment Rights Act 1996
 * sections 40, 41 and 42): one month after notice for a large shop, three
 * months otherwise, and one month where the employer never gave the
 * explanatory statement.
 */
export function sundayObjectionTakesEffectOn(
	noticeGivenOn: Day,
	largeShop: boolean,
	statementGiven: boolean,
): Day {
	return noticeEndsOn(noticeGivenOn, largeShop || !statementGiven ? "1m" : "3m");
}

/** The Sunday objections of `people`, the latest notice first. */
export function sundayObjectionsOf(scope: OrganisationScope, people: readonly string[]) {
	if (people.length === 0) return Promise.resolve([]);
	return scope.sundayObjections.select((s) => among(s.userId, people), {
		orderBy: (s) => [asc(s.takesEffectOn)],
	});
}

/** Records `userId`'s Sunday objection, by `actor`, with its day of effect, and logs it. */
export async function recordSundayObjection(
	scope: OrganisationScope,
	actor: string,
	userId: string,
	objection: { noticeGivenOn: Day; largeShop: boolean; statementGiven: boolean },
): Promise<Day> {
	const takesEffectOn = sundayObjectionTakesEffectOn(
		objection.noticeGivenOn,
		objection.largeShop,
		objection.statementGiven,
	);
	const id = uuidv7();
	await scope.batch([
		scope.sundayObjections.statements.insert({
			id,
			userId,
			...objection,
			takesEffectOn,
			recordedBy: actor,
		}),
		recordStatement(
			scope,
			actor,
			"sunday_objection.recorded",
			{ type: "sunday_objection", id, ownerId: userId },
			{ after: { noticeGivenOn: objection.noticeGivenOn, takesEffectOn } },
		),
	]);
	return takesEffectOn;
}

/** The organisation's reference period for the 48-hour average as Working time states it. */
export interface WorkingTimeRules {
	weeks: number;
	from: Day | null;
	agreement: string | null;
}

/** The organisation's reference period in force on `day`: 17 rolling weeks before any version says otherwise. */
export async function workingTimeRulesOf(
	scope: OrganisationScope,
	day: Day,
): Promise<WorkingTimeRules> {
	const rows = await scope.timesheetRuleVersions.select(undefined, {
		orderBy: (v) => [asc(v.effectiveFrom)],
	});
	const found = rows.filter((v) => v.effectiveFrom <= day).at(-1);
	return {
		weeks: found?.wtReferenceWeeks ?? 17,
		from: found?.wtReferenceFrom ?? null,
		agreement: found?.wtAgreement ?? null,
	};
}

/**
 * Sets the organisation's reference period from `effectiveFrom` on (TS-153,
 * compliance §2.5): a dated version of the timesheet rules from that day,
 * carrying the rules in force then, and every later version takes the new
 * period too, so the rules dated after it keep their own overtime settings.
 * Logged as a change of the timesheet rules.
 */
export async function setWorkingTimeRules(
	scope: OrganisationScope,
	actor: string,
	rules: WorkingTimeRules,
	effectiveFrom: Day,
): Promise<void> {
	const [before, timesheet] = await Promise.all([
		workingTimeRulesOf(scope, effectiveFrom),
		timesheetRulesOf(scope.organisationId, effectiveFrom),
	]);
	const columns = {
		wtReferenceWeeks: rules.weeks,
		wtReferenceFrom: rules.from,
		wtAgreement: rules.agreement,
	};
	await scope.batch([
		scope.timesheetRuleVersions.statements.insertIfAbsent({
			effectiveFrom,
			overtimePolicy: timesheet.overtime,
			nonWorkingDays: timesheet.weekend,
			overtimeDayCapMinutes: timesheet.overtimeDayCap,
			overtimeWeekCapMinutes: timesheet.overtimeWeekCap,
			...columns,
		}),
		scope.timesheetRuleVersions.statements.update(columns, (v) =>
			gte(v.effectiveFrom, effectiveFrom),
		),
		recordStatement(
			scope,
			actor,
			"timesheet_rules.changed",
			{ type: "organisation", id: scope.organisationId, ownerId: null },
			{
				before: { wtReferenceWeeks: before.weeks, wtReferenceFrom: before.from ?? "" },
				after: {
					wtReferenceWeeks: rules.weeks,
					wtReferenceFrom: rules.from ?? "",
					appliesFrom: effectiveFrom,
				},
			},
		),
	]);
}
