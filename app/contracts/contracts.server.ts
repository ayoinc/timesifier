import { and, eq, ne, or } from "drizzle-orm";
import { changes, recordStatement } from "~/activity/activity.server";
import { HELD, payClassDeletableBy } from "~/compliance/keeping";
import { among, type OrganisationScope, type ScopedStatement, uuidv7 } from "~/db";
import { limitsWords, mileageWords } from "~/expenses/rules";
import { minutesFrom } from "~/leave/entitlement";
import { parseMoney } from "~/money/typed";
import {
	type Assignment,
	assignmentOn,
	type ScheduleBook,
	type Timetable,
	timetableOf,
	versionOn,
} from "~/schedules/schedules";
import { formerPlace, placesOf, scheduleBookOf } from "~/schedules/schedules.server";
import { addDays, type Day, dayOf } from "~/time/calendar";
import * as clock from "~/time/clock";

import {
	type Contract,
	type ContractTerms,
	contractAssignments,
	contractOwnsHours,
	type EndReason,
	LARGEST_TOIL_CAP_MINUTES,
	MULTIPLIER_LABELS,
	type Multiplier,
	mayBankOvertime,
	multipliersOf,
	noticeEndsOn,
	overlapOf,
	type PriorDays,
	payWords,
	priorDaysQuestion,
	spansOf,
} from "./contracts";
import { costStatements } from "./cost.server";
import { ContractFields } from "./forms";
import { contractsOf, joinedOnOf } from "./read.server";
import { spanOn } from "./spans";
import { defaultsOf } from "./view";

/**
 * Contracts in the database (TS-098a): reading a person's, and the changes
 * owners and admins make to them. Each change is one batch: the contract or
 * its version, the person assignments its schedule gives from today on, and
 * its records in the activity log. Two contracts of a person never overlap:
 * this says so first, and the triggers of `0039_contracts` refuse the one a
 * race lets through.
 */

/** What a change came to. Every refusal but `missing` has a sentence on the page. */
export type ContractChange =
	| { change: "done"; id: string }
	| { change: "overlap"; with: Contract }
	| {
			change:
				| "missing"
				| "schedule"
				| "pay"
				| "cost-rate"
				| "contractor-toil"
				| "toil-cap"
				| "mileage"
				| "limit"
				| "fixed-term-end"
				| "ends-before-start"
				| "outside"
				| "past-hours"
				| "kind-on-first-day"
				| "ends-before-a-change"
				| "ended";
	  };

const OVERLAP_MESSAGE = "contracts never overlap";

function isOverlapViolation(error: unknown): boolean {
	return error instanceof Error && `${error.message} ${error.cause}`.includes(OVERLAP_MESSAGE);
}

/** The contract `id`, with the person's others. */
async function contractById(scope: OrganisationScope, id: string) {
	const [row] = await scope.contracts.select((c) => eq(c.id, id), { limit: 1 });
	if (!row) return null;
	const theirs = (await contractsOf(scope, [row.userId])).get(row.userId) ?? [];
	const contract = theirs.find((c) => c.id === id);
	return contract ? { contract, theirs } : null;
}

/**
 * How many owners and admins there are besides `userId`: while there is one,
 * nobody changes their own contract (contracts-model.md section 6).
 */
export async function otherAdministrators(scope: OrganisationScope, userId: string) {
	const rows = await scope.memberships.select((m) =>
		and(or(eq(m.role, "owner"), eq(m.role, "admin")), ne(m.userId, userId)),
	);
	return rows.length;
}

/** The terms a form gives, or the refusal of what it gives wrong. */
async function termsOf(
	scope: OrganisationScope,
	fields: ContractFields,
): Promise<
	| ContractTerms
	| "pay"
	| "cost-rate"
	| "schedule"
	| "contractor-toil"
	| "toil-cap"
	| "mileage"
	| "limit"
> {
	const payMinor = parseMoney(fields.pay, fields.currency);
	if (payMinor === null) return "pay";
	const costRateMinor = fields.costRate ? parseMoney(fields.costRate, fields.currency) : null;
	if (fields.costRate && costRateMinor === null) return "cost-rate";
	const banked = fields.overtimePay === "toil";
	if (banked && !mayBankOvertime(fields.kind)) return "contractor-toil";
	const toilCapMinutes =
		banked && fields.toilCap ? minutesFrom(fields.toilCap, "hours", null) : null;
	if (
		banked &&
		fields.toilCap &&
		(toilCapMinutes === null || toilCapMinutes < 0 || toilCapMinutes > LARGEST_TOIL_CAP_MINUTES)
	) {
		return "toil-cap";
	}
	if (fields.scheduleId) {
		const [schedule] = await scope.workSchedules.select((s) => eq(s.id, fields.scheduleId ?? ""), {
			limit: 1,
		});
		if (!schedule || schedule.archivedAt !== null) return "schedule";
	}
	const mileagePence = fields.mileage ? parseMoney(fields.mileage, fields.currency) : null;
	if (fields.mileage && (mileagePence === null || mileagePence > MILEAGE_PENCE_MAX)) {
		return "mileage";
	}
	const limits = await limitsOf(scope, fields);
	if (limits === null) return "limit";
	return {
		jobTitle: fields.jobTitle ?? null,
		scheduleId: fields.scheduleId ?? null,
		payBasis: fields.payBasis,
		payMinor,
		currency: fields.currency,
		overtimePay: fields.overtimePay,
		...multipliersOf(fields),
		leaveDays: fields.leaveDays ?? null,
		carryOverDays: fields.carryOverDays ?? 0,
		// Nothing carried over has nothing to last.
		carryOverExpiresAfterDays: fields.carryOverDays
			? (fields.carryOverExpiresAfterDays ?? null)
			: null,
		costRateMinor,
		// Overtime not banked has nothing to expire or cap.
		toilExpiresAfterDays: banked ? (fields.toilExpiresAfterDays ?? null) : null,
		toilCapMinutes: banked ? toilCapMinutes : null,
		optedOutOf48On: fields.optedOutOf48On ?? null,
		mileagePence,
		expenseCheck: fields.expenseCheck ?? "with_week",
		limits,
		// An opt-out always has its notice, seven days unless agreed; notice given to end one stands only after it.
		optOutNotice: fields.optedOutOf48On ? (fields.optOutNotice ?? "7d") : null,
		optOutNoticeGivenOn: fields.optedOutOf48On ? null : (fields.optOutNoticeGivenOn ?? null),
		wtReferenceWeeks: fields.wtReferenceWeeks ?? null,
		wtExemption: fields.wtExemption ?? null,
	};
}

/** The most a mile may be priced at: £1,000.00, far above any rate paid. */
const MILEAGE_PENCE_MAX = 100_000;

/**
 * The limits the sheet's rows set, one a category of this organisation's,
 * in the contract's currency; a row with neither limit sets none. Null when
 * an amount is not one, or a category is not the organisation's.
 */
async function limitsOf(
	scope: OrganisationScope,
	fields: ContractFields,
): Promise<ContractTerms["limits"] | null> {
	const limits = new Map<string, ContractTerms["limits"][number]>();
	for (const [index, categoryId] of (fields.limitCategory ?? []).entries()) {
		const claim = fields.limitClaim?.[index] ?? "";
		const month = fields.limitMonth?.[index] ?? "";
		const claimMaxMinor = claim ? parseMoney(claim, fields.currency) : null;
		const monthMaxMinor = month ? parseMoney(month, fields.currency) : null;
		if ((claim && claimMaxMinor === null) || (month && monthMaxMinor === null)) return null;
		if (claimMaxMinor === null && monthMaxMinor === null) continue;
		if (!limits.has(categoryId))
			limits.set(categoryId, { categoryId, claimMaxMinor, monthMaxMinor });
	}
	if (limits.size === 0) return [];
	const known = await scope.expenseCategories.select((c) => among(c.id, [...limits.keys()]));
	return known.length === limits.size ? [...limits.values()] : null;
}

/**
 * How `userId`'s person assignments come in line with `contracts` from
 * `today` on: the contract's own are written again, and a manual one on a day
 * a contract now gives the hours is taken away. One on a day the contracts
 * leave alone stays, and so does every day before today.
 */
function plannedAssignments(
	book: ScheduleBook,
	userId: string,
	contracts: readonly Contract[],
	today: Day,
) {
	const theirs = book.assignments.filter((a) => a.targetKind === "person" && a.targetId === userId);
	const before = assignmentOn(
		theirs.filter((a) => a.effectiveFrom < today),
		"person",
		userId,
		today,
	);
	const kept = theirs.filter(
		(a) =>
			a.effectiveFrom >= today &&
			a.sourceKind === "manual" &&
			!contractOwnsHours(contracts, a.effectiveFrom),
	);
	const keptDays = new Set(kept.map((a) => a.effectiveFrom));
	const wanted = contractAssignments(contracts, today).filter(
		(a) =>
			!keptDays.has(a.from) &&
			// Today already has it from an earlier day of the same contract's.
			!(
				a.from === today &&
				before?.sourceKind === "contract" &&
				before.scheduleId === a.scheduleId
			),
	);
	const gone = theirs.filter((a) => a.effectiveFrom >= today && !kept.includes(a)).map((a) => a.id);
	return { gone, wanted };
}

/** The statements of `plannedAssignments`. */
async function assignmentStatements(
	scope: OrganisationScope,
	userId: string,
	contracts: readonly Contract[],
	today: Day,
) {
	const { gone, wanted } = plannedAssignments(
		await scheduleBookOf(scope),
		userId,
		contracts,
		today,
	);
	return [
		...(gone.length > 0
			? [scope.scheduleAssignments.statements.delete((a) => among(a.id, gone))]
			: []),
		...(wanted.length > 0
			? [
					scope.scheduleAssignments.statements.insert(
						wanted.map((a) => ({
							id: uuidv7(),
							scheduleId: a.scheduleId,
							targetKind: "person",
							targetId: userId,
							effectiveFrom: a.from,
							sourceKind: "contract",
							sourceId: a.sourceId,
						})),
					),
				]
			: []),
	];
}

/** The fields a manager may read, as `contract.*` records them. */
const OPEN_FIELDS = [
	"contractKind",
	"startsOn",
	"endsOn",
	"effectiveFrom",
	"jobTitle",
	"scheduleId",
	"overtimePay",
	"leaveDays",
	"carryOverDays",
	"carryOverExpiresAfterDays",
	"toilExpiresAfterDays",
	"toilCapMinutes",
	"optedOutOf48On",
	"optOutNotice",
	"optOutNoticeGivenOn",
	"wtReferenceWeeks",
	"wtExemption",
	"endReason",
	"changedAlone",
	"priorDaysAtAllowance",
	"expenseCheck",
] as const;

/** The fields of pay, as `contract_pay.changed` records them, which managers never read. */
const PAY_FIELDS = [
	"userId",
	"effectiveFrom",
	"pay",
	"overtimeMultiplier",
	"restDayMultiplier",
	"worksNumber",
	"costRate",
	"mileage",
	"limits",
] as const;

/**
 * The pay of `terms` as its record says it, with the cost rate an hour the
 * version sets (`costMinor`, null for none), and its expense rules, naming
 * each limit's category from `categories` (TS-098e).
 */
function payRecord(
	terms: ContractTerms,
	worksNumber: string | null,
	costMinor: number | null,
	categories: ReadonlyMap<string, string>,
) {
	const words = (bp: number | null) => (bp === null ? null : MULTIPLIER_LABELS[bp as Multiplier]);
	return {
		pay: payWords(terms),
		overtimeMultiplier: words(terms.overtimeMultiplierBp),
		restDayMultiplier: words(terms.restDayMultiplierBp),
		worksNumber,
		costRate:
			costMinor === null
				? null
				: payWords({ payMinor: costMinor, currency: terms.currency, payBasis: "hourly" }),
		mileage: terms.mileagePence === null ? null : mileageWords(terms.mileagePence, terms.currency),
		limits: limitsWords(terms.limits, categories, terms.currency),
	};
}

/** The names of the organisation's expense categories, which a record of limits names them by. */
async function categoryNamesOf(scope: OrganisationScope): Promise<Map<string, string>> {
	const categories = await scope.expenseCategories.select(() => undefined);
	return new Map(categories.map((c) => [c.id, c.name]));
}

/** The records of a version's terms: what managers may read, about the person, and its pay, the organisation's own. */
function termRecords(
	scope: OrganisationScope,
	actor: string,
	contract: { id: string; userId: string },
	action: "contract.created" | "contract.changed",
	before: Record<string, string | number | boolean | null> | null,
	after: Record<string, string | number | boolean | null>,
	payBefore: Record<string, string | null> | null,
	payAfter: Record<string, string | null>,
) {
	const pay = changes(payBefore, payAfter, PAY_FIELDS);
	const payChanged = pay.after !== undefined || pay.before !== undefined;
	return [
		recordStatement(
			scope,
			actor,
			action,
			{ type: "contract", id: contract.id, ownerId: contract.userId },
			changes(before, after, OPEN_FIELDS),
		),
		...(payChanged
			? [
					recordStatement(
						scope,
						actor,
						"contract_pay.changed",
						// The organisation's own, as a rate is: nobody's, so no manager reads it.
						{ type: "contract", id: contract.id, ownerId: null },
						changes(
							payBefore && { ...payBefore, userId: contract.userId },
							{
								...payAfter,
								userId: contract.userId,
								effectiveFrom: after.effectiveFrom as string,
							},
							PAY_FIELDS,
						),
					),
				]
			: []),
	];
}

function openTerms(terms: ContractTerms) {
	return {
		jobTitle: terms.jobTitle,
		scheduleId: terms.scheduleId,
		overtimePay: terms.overtimePay,
		leaveDays: terms.leaveDays,
		carryOverDays: terms.carryOverDays,
		carryOverExpiresAfterDays: terms.carryOverExpiresAfterDays,
		toilExpiresAfterDays: terms.toilExpiresAfterDays,
		toilCapMinutes: terms.toilCapMinutes,
		optedOutOf48On: terms.optedOutOf48On,
		expenseCheck: terms.expenseCheck,
		optOutNotice: terms.optOutNotice,
		optOutNoticeGivenOn: terms.optOutNoticeGivenOn,
		wtReferenceWeeks: terms.wtReferenceWeeks,
		wtExemption: terms.wtExemption,
	};
}

/** The statements that write `terms` as a version of `contractId` from `from`, replacing one from the same day. */
function versionStatements(
	scope: OrganisationScope,
	actor: string,
	contractId: string,
	from: Day,
	terms: ContractTerms,
	versionId: string,
) {
	const { limits, ...columns } = terms;
	return [
		// Its limits go with it, by the foreign key.
		scope.contractVersions.statements.delete((v) =>
			and(eq(v.contractId, contractId), eq(v.effectiveFrom, from)),
		),
		scope.contractVersions.statements.insert({
			id: versionId,
			contractId,
			effectiveFrom: from,
			createdBy: actor,
			...columns,
		}),
		...limits.map((limit) =>
			scope.contractExpenseLimits.statements.insert({
				id: uuidv7(),
				contractVersionId: versionId,
				...limit,
			}),
		),
	];
}

/** Runs `statements`; an overlap the trigger refused, written by another request since, is answered as the server would have. */
async function written(
	scope: OrganisationScope,
	statements: readonly ScopedStatement<unknown>[],
	id: string,
	userId: string,
	span: { startsOn: Day; endsOn: Day | null },
): Promise<ContractChange> {
	const [first, ...rest] = statements;
	if (!first) throw new Error("A change writes at least one row.");
	try {
		await scope.batch([first, ...rest]);
	} catch (error) {
		if (!isOverlapViolation(error)) throw error;
		const now = (await contractsOf(scope, [userId])).get(userId) ?? [];
		const found = overlapOf(now, span, id);
		if (found) return { change: "overlap", with: found };
		throw error;
	}
	return { change: "done", id };
}

/**
 * The contract giving `userId` one of `fields` from `startsOn` would make,
 * with their others and its terms; or why it is refused. `priorDays` answers
 * how the leave year's days before it count where that is asked: a first
 * contract for someone who joined before it starts (decision 76). Unanswered,
 * it takes the answer the sheet suggests.
 */
async function plannedContract(
	scope: OrganisationScope,
	userId: string,
	startsOn: Day,
	fields: ContractFields,
	today: Day,
	priorDays: PriorDays | undefined,
) {
	const [member] = await scope.memberships.select((m) => eq(m.userId, userId), { limit: 1 });
	if (!member) return { change: "missing" } as const;
	const endsOn = fields.endsOn ?? null;
	if (fields.kind === "fixed_term" && !endsOn) return { change: "fixed-term-end" } as const;
	if (endsOn && endsOn < startsOn) return { change: "ends-before-start" } as const;
	const terms = await termsOf(scope, fields);
	if (typeof terms === "string") return { change: terms };
	if (terms.scheduleId && (endsOn ?? today) < today) return { change: "past-hours" } as const;
	const [theirs, joinedOn] = await Promise.all([
		contractsOf(scope, [userId]).then((found) => found.get(userId) ?? []),
		joinedOnOf(scope, userId),
	]);
	const clash = overlapOf(theirs, { startsOn, endsOn });
	if (clash) return { change: "overlap", with: clash } as const;
	const asked = priorDaysQuestion(joinedOn, theirs.length > 0, startsOn);
	const contract: Contract = {
		id: uuidv7(),
		userId,
		kind: fields.kind,
		startsOn,
		endsOn,
		endReason: null,
		worksNumber: fields.worksNumber ?? null,
		priorDaysAtAllowance: asked !== null && (priorDays ?? asked) === "allowance",
		versions: [{ id: uuidv7(), effectiveFrom: startsOn, ...terms }],
	};
	return { change: "planned", contract, terms, theirs, asked } as const;
}

/**
 * Gives `userId` a contract of `fields` from `startsOn`. Refused when it would
 * share a day with another of theirs, when a fixed term has no end, or when
 * its terms do not hold together. `priorDays` answers how the days of the
 * leave year before a first contract count, where that is asked.
 */
export async function giveContract(
	scope: OrganisationScope,
	actor: string,
	userId: string,
	startsOn: Day,
	fields: ContractFields,
	today: Day,
	priorDays?: PriorDays,
): Promise<ContractChange> {
	const planned = await plannedContract(scope, userId, startsOn, fields, today, priorDays);
	if (planned.change !== "planned") return planned;
	const { contract, terms, theirs, asked } = planned;
	const { id, endsOn } = contract;
	const categories = await categoryNamesOf(scope);
	const versionId = contract.versions[0]?.id ?? uuidv7();
	const alone = { changedAlone: actor === userId || null };
	const { timetable } = await plannedTimetable(scope, userId, [...theirs, contract], today);
	const cost = await costStatements(scope, contract, startsOn, timetable);
	return written(
		scope,
		[
			scope.contracts.statements.insert({
				id,
				userId,
				kind: fields.kind,
				startsOn,
				endsOn,
				worksNumber: contract.worksNumber,
				priorDaysAtAllowance: contract.priorDaysAtAllowance,
				createdBy: actor,
			}),
			...versionStatements(scope, actor, id, startsOn, terms, versionId),
			...(await assignmentStatements(scope, userId, [...theirs, contract], today)),
			...cost.statements,
			...termRecords(
				scope,
				actor,
				contract,
				"contract.created",
				null,
				{
					contractKind: fields.kind,
					startsOn,
					endsOn,
					effectiveFrom: startsOn,
					...openTerms(terms),
					...alone,
					// The answer, where the sheet asked how the days before count.
					...(asked ? { priorDaysAtAllowance: contract.priorDaysAtAllowance } : {}),
				},
				null,
				payRecord(terms, contract.worksNumber, cost.after.get(versionId) ?? null, categories),
			),
		],
		id,
		userId,
		{ startsOn, endsOn },
	);
}

/** What a sheet's preview counts this leave year's balance from: the person's contracts as they would be, and the schedule those give them. */
export interface PlannedContracts {
	change: "planned";
	contracts: Contract[];
	timetable: Timetable;
}

/** What a sheet's preview came to: the contracts it would make, or why the sheet would be refused. */
export type Previewed = Exclude<ContractChange, { change: "done" }> | PlannedContracts;

/** `userId`'s contracts as a sheet would leave them, and the schedule they would give, day by day. */
async function plannedTimetable(
	scope: OrganisationScope,
	userId: string,
	planned: readonly Contract[],
	today: Day,
): Promise<PlannedContracts> {
	const contracts = [...planned].sort((a, b) => a.startsOn.localeCompare(b.startsOn));
	const [book, places] = await Promise.all([scheduleBookOf(scope), placesOf(scope, [userId])]);
	const { gone, wanted } = plannedAssignments(book, userId, contracts, today);
	const assignments: Assignment[] = [
		...book.assignments.filter((a) => !gone.includes(a.id)),
		...wanted.map((a) => ({
			id: `planned:${a.from}`,
			scheduleId: a.scheduleId,
			targetKind: "person" as const,
			targetId: userId,
			effectiveFrom: a.from,
			sourceKind: "contract" as const,
			sourceId: a.sourceId,
			createdAt: clock.now(),
		})),
	];
	const place = places.get(userId) ?? formerPlace(userId);
	return {
		change: "planned",
		contracts,
		timetable: timetableOf(
			{ schedules: book.schedules, assignments },
			{ ...place, contracts: spansOf(contracts) },
		),
	};
}

/**
 * What giving `userId` that contract would make of their contracts and their
 * schedule, day by day, without writing anything: what the Give sheet counts
 * this leave year's balance from before it is saved. Refused as giving it
 * would be.
 */
export async function previewedContracts(
	scope: OrganisationScope,
	userId: string,
	startsOn: Day,
	fields: ContractFields,
	today: Day,
	priorDays: PriorDays | undefined,
): Promise<Previewed> {
	const planned = await plannedContract(scope, userId, startsOn, fields, today, priorDays);
	if (planned.change !== "planned") return planned;
	return plannedTimetable(scope, userId, [...planned.theirs, planned.contract], today);
}

/**
 * What changing `contractId` from `from` with `fields` would make of the
 * person's contracts, or why it is refused. A new kind ends it the day before
 * and starts the next (`replaced`); otherwise its terms change from that day,
 * and its last day may move (`changed`).
 */
async function plannedChange(
	scope: OrganisationScope,
	contractId: string,
	from: Day,
	fields: ContractFields,
	today: Day,
) {
	const found = await contractById(scope, contractId);
	if (!found) return { change: "missing" } as const;
	const { contract, theirs } = found;
	if (from < contract.startsOn || (contract.endsOn !== null && from > contract.endsOn)) {
		return { change: "outside" } as const;
	}
	const terms = await termsOf(scope, fields);
	if (typeof terms === "string") return { change: terms };
	const was = versionOn(contract, from);
	if (from < today && terms.scheduleId !== was.scheduleId) return { change: "past-hours" } as const;
	// An ended contract keeps its end: it is changed by ending it again, never by a change of terms.
	const endsOn = contract.endReason !== null ? contract.endsOn : (fields.endsOn ?? null);
	if (fields.kind === "fixed_term" && !endsOn) return { change: "fixed-term-end" } as const;
	const others = theirs.filter((c) => c.id !== contract.id);
	if (fields.kind !== contract.kind) {
		// A new kind is a new contract: this one ends the day before, replaced.
		if (from === contract.startsOn) return { change: "kind-on-first-day" } as const;
		const later = contract.versions.find((v) => v.effectiveFrom > from);
		if (later) return { change: "ends-before-a-change" } as const;
		if (endsOn && endsOn < from) return { change: "ends-before-start" } as const;
		const next: Contract = {
			id: uuidv7(),
			userId: contract.userId,
			kind: fields.kind,
			startsOn: from,
			endsOn,
			endReason: null,
			worksNumber: fields.worksNumber ?? null,
			// Only a person's first contract counts the days before it (decision 76).
			priorDaysAtAllowance: false,
			versions: [{ id: uuidv7(), effectiveFrom: from, ...terms }],
		};
		const ended = { ...contract, endsOn: addDays(from, -1), endReason: "replaced" as const };
		const clash = overlapOf(others, next);
		if (clash) return { change: "overlap", with: clash } as const;
		const contracts = [...others, ended, next];
		return { change: "replaced", contract, terms, ended, next, contracts } as const;
	}

	if (endsOn && endsOn < from) return { change: "ends-before-start" } as const;
	const lastVersion = contract.versions.at(-1);
	if (endsOn && lastVersion && endsOn < lastVersion.effectiveFrom) {
		return { change: "ends-before-a-change" } as const;
	}
	const clash = overlapOf(theirs, { startsOn: contract.startsOn, endsOn }, contract.id);
	if (clash) return { change: "overlap", with: clash } as const;
	const worksNumber = fields.worksNumber ?? null;
	const version = { id: uuidv7(), effectiveFrom: from, ...terms };
	const versions = [...contract.versions.filter((v) => v.effectiveFrom !== from), version].sort(
		(a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1),
	);
	const changed: Contract = { ...contract, endsOn, worksNumber, versions };
	const contracts = [...others, changed];
	return { change: "changed", contract, terms, was, version, changed, contracts } as const;
}

/**
 * What changing `contractId` that way would make of the person's contracts
 * and their schedule, without writing anything: what the Change sheet counts
 * this leave year's balance from before it is saved. Refused as changing it
 * would be.
 */
export async function previewedChange(
	scope: OrganisationScope,
	contractId: string,
	from: Day,
	fields: ContractFields,
	today: Day,
): Promise<Previewed> {
	const planned = await plannedChange(scope, contractId, from, fields, today);
	if (planned.change !== "replaced" && planned.change !== "changed") return planned;
	return plannedTimetable(scope, planned.contract.userId, planned.contracts, today);
}

/**
 * Changes `contractId` from `from` with `fields`: a version from that day,
 * replacing one from the same day, so that days before keep their terms. A
 * new last day (a fixed term extended) is the contract's own. A change of
 * kind ends the contract the day before and starts the next from `from`.
 */
export async function changeContract(
	scope: OrganisationScope,
	actor: string,
	contractId: string,
	from: Day,
	fields: ContractFields,
	today: Day,
): Promise<ContractChange> {
	const [planned, categories] = await Promise.all([
		plannedChange(scope, contractId, from, fields, today),
		categoryNamesOf(scope),
	]);
	if (planned.change === "replaced") {
		const { contract, terms, ended, next, contracts } = planned;
		const alone = { changedAlone: actor === contract.userId || null };
		const firstVersion = next.versions[0];
		if (!firstVersion) throw new Error("A contract has at least one version.");
		const { timetable } = await plannedTimetable(scope, contract.userId, contracts, today);
		const cost = await costStatements(scope, next, from, timetable);
		return written(
			scope,
			[
				scope.contracts.statements.update(
					{ endsOn: ended.endsOn, endReason: "replaced", updatedAt: new Date(clock.now()) },
					(c) => eq(c.id, contract.id),
				),
				recordStatement(
					scope,
					actor,
					"contract.ended",
					{ type: "contract", id: contract.id, ownerId: contract.userId },
					changes(
						{ endsOn: contract.endsOn, endReason: null },
						{ endsOn: ended.endsOn, endReason: "replaced", ...alone },
						["endsOn", "endReason", "changedAlone"],
					),
				),
				scope.contracts.statements.insert({
					id: next.id,
					userId: next.userId,
					kind: next.kind,
					startsOn: next.startsOn,
					endsOn: next.endsOn,
					worksNumber: next.worksNumber,
					createdBy: actor,
				}),
				...versionStatements(scope, actor, next.id, from, terms, firstVersion.id),
				...(await assignmentStatements(scope, contract.userId, contracts, today)),
				...cost.statements,
				...termRecords(
					scope,
					actor,
					next,
					"contract.created",
					null,
					{
						contractKind: next.kind,
						startsOn: from,
						endsOn: next.endsOn,
						effectiveFrom: from,
						...openTerms(terms),
						...alone,
					},
					null,
					payRecord(terms, next.worksNumber, cost.after.get(firstVersion.id) ?? null, categories),
				),
			],
			next.id,
			contract.userId,
			next,
		);
	}
	if (planned.change !== "changed") return planned;
	const { contract, terms, was, version, changed, contracts } = planned;
	const { endsOn, worksNumber } = changed;
	const alone = { changedAlone: actor === contract.userId || null };
	const { timetable } = await plannedTimetable(scope, contract.userId, contracts, today);
	const cost = await costStatements(scope, changed, from, timetable);
	return written(
		scope,
		[
			...(endsOn !== contract.endsOn || worksNumber !== contract.worksNumber
				? [
						scope.contracts.statements.update(
							{ endsOn, worksNumber, updatedAt: new Date(clock.now()) },
							(c) => eq(c.id, contract.id),
						),
					]
				: []),
			...versionStatements(scope, actor, contract.id, from, terms, version.id),
			...(await assignmentStatements(scope, contract.userId, contracts, today)),
			...cost.statements,
			...termRecords(
				scope,
				actor,
				contract,
				"contract.changed",
				{ endsOn: contract.endsOn, ...openTerms(was) },
				{ endsOn, effectiveFrom: from, ...openTerms(terms), ...alone },
				payRecord(was, contract.worksNumber, cost.before.get(was.id) ?? null, categories),
				payRecord(terms, worksNumber, cost.after.get(version.id) ?? null, categories),
			),
		],
		contract.id,
		contract.userId,
		{ startsOn: contract.startsOn, endsOn },
	);
}

/** What ending an opt-out came to: the day it ends, or why it could not. */
export type OptOutEnding =
	| { ended: "done"; on: Day }
	| { ended: "none" }
	| { ended: "refused"; change: Exclude<ContractChange, { change: "done" }> };

/**
 * Ends `userId`'s opt-out of the 48-hour week on written notice given on
 * `givenOn` (TS-153, compliance §3.3): a version of the contract that holds
 * it, from the day the notice ends, with the same terms but no opt-out and the
 * day notice was given. Until then their days stay under the opt-out. Dan,
 * who signed with one month's notice and gives it on 30 November 2026, is no
 * longer opted out from 30 December. `none` when no opt-out holds that day.
 */
export async function endOptOut(
	scope: OrganisationScope,
	actor: string,
	userId: string,
	givenOn: Day,
	today: Day,
): Promise<OptOutEnding> {
	const theirs = (await contractsOf(scope, [userId])).get(userId) ?? [];
	const contract = spanOn(theirs, givenOn);
	if (!contract) return { ended: "none" };
	const terms = versionOn(contract, givenOn);
	if (terms.optedOutOf48On === null) return { ended: "none" };
	const on = noticeEndsOn(givenOn, terms.optOutNotice ?? "7d");
	// A contract that ends first ends the opt-out with it.
	if (contract.endsOn !== null && on > contract.endsOn) return { ended: "none" };
	const fields = ContractFields.safeParse({
		...defaultsOf(contract, on),
		endsOn: contract.endsOn ?? "",
		optedOutOf48On: "",
		optOutNotice: "",
		optOutNoticeGivenOn: givenOn,
	});
	if (!fields.success) return { ended: "refused", change: { change: "missing" } };
	const change = await changeContract(scope, actor, contract.id, on, fields.data, today);
	return change.change === "done" ? { ended: "done", on } : { ended: "refused", change };
}

/**
 * Ends `contractId` on `lastDay`, for `reason`. The day after, its schedule
 * is taken away, so the person falls back to their team's, role's or the
 * organisation's; on a day already gone, from today. A contract that changes
 * after `lastDay` is refused: the change would never hold.
 */
export async function endContract(
	scope: OrganisationScope,
	actor: string,
	contractId: string,
	lastDay: Day,
	reason: EndReason,
	today: Day,
): Promise<ContractChange> {
	const found = await contractById(scope, contractId);
	if (!found) return { change: "missing" };
	const { contract, theirs } = found;
	if (contract.endReason !== null) return { change: "ended" };
	if (lastDay < contract.startsOn) return { change: "ends-before-start" };
	if (contract.versions.some((v) => v.effectiveFrom > lastDay)) {
		return { change: "ends-before-a-change" };
	}
	const ended: Contract = { ...contract, endsOn: lastDay, endReason: reason };
	const alone = { changedAlone: actor === contract.userId || null };
	return written(
		scope,
		[
			scope.contracts.statements.update(
				{ endsOn: lastDay, endReason: reason, updatedAt: new Date(clock.now()) },
				(c) => eq(c.id, contract.id),
			),
			...(await assignmentStatements(
				scope,
				contract.userId,
				[...theirs.filter((c) => c.id !== contract.id), ended],
				today,
			)),
			recordStatement(
				scope,
				actor,
				"contract.ended",
				{ type: "contract", id: contract.id, ownerId: contract.userId },
				changes(
					{ endsOn: contract.endsOn, endReason: null },
					{ endsOn: lastDay, endReason: reason, ...alone },
					["endsOn", "endReason", "changedAlone"],
				),
			),
		],
		contract.id,
		contract.userId,
		{ startsOn: contract.startsOn, endsOn: lastDay },
	);
}

/**
 * Deletes, in every organisation, each contract seven years after the end of
 * the tax year it ended in (the pay class, `app/compliance/keeping.ts`), its
 * versions with it; run by the daily job. A contract with no end is kept, as
 * is one that ended since, and every contract of a person whose records are
 * held. Leave adjustments are kept by their own leave year
 * (`deleteExpiredRecords`), not with the last contract. Returns how many
 * contracts.
 */
export async function deleteExpiredContracts(database: D1Database, now: Date): Promise<number> {
	// `meta.changes` counts the versions the foreign key deletes too: the rows returned are the contracts alone.
	const { results } = await database
		.prepare(
			`delete from contracts as c where c.ends_on is not null and c.ends_on <= ?1 and not ${HELD("c")} returning id`,
		)
		.bind(payClassDeletableBy(dayOf(now.getTime(), "UTC")))
		.all<{ id: string }>();
	return results.length;
}
