import { env, withEnv } from "cloudflare:workers";
import { and, asc, desc, eq, gt, gte, isNull, lte, ne, or } from "drizzle-orm";

import { recordStatementWhen } from "~/activity/activity.server";
import { contractsOf } from "~/contracts/read.server";
import { type ContractSpan, contractorOn } from "~/contracts/spans";
import {
	among,
	countedDatabase,
	isQueriesSpent,
	keepWorkingTimePass,
	type OrganisationScope,
	organisationScope,
	organisationsAfter,
	QueryBudget,
	type TenantRow,
	workingTimePassOf,
} from "~/db";
import { addDays, type Day, dayOf } from "~/time/calendar";

import { AVERAGE_48 } from "./average.server";
import {
	type FindingCheck,
	type FindingException,
	type FindingStatus,
	type FindingView,
	hoursAndMinutes,
} from "./findings";
import { type CheckOf, type HeldPerson, reaches, reconcile, type StoredFinding } from "./judge";
import { dayTotalsOf, notRecordedOf } from "./sources.server";

// Working time findings (TS-152, compliance §2.6 and §3.1, decision 88): the
// daily job that opens and clears them, what a page reads of them, and what
// an owner, admin or manager decides about one.

/**
 * The checks the daily job runs. Each card adds its own: the 48-hour average
 * (TS-153); rest breaks, daily and weekly rest (TS-154); night work (TS-155);
 * young workers (TS-156). Each reads data of its own type, so the list holds
 * them as data of no one type.
 */
export const CHECKS: readonly CheckOf<never>[] = [AVERAGE_48 as unknown as CheckOf<never>];

/** Statements a batch sends at most: each finding's insert or update binds about twenty values. */
const BATCH = 40;

/**
 * The members of the organisation the checks hold, each with the days they
 * hold them on: a contractor is not checked, while their contract, or with
 * none their membership's mark, says so (compliance §3.1).
 */
export async function heldPeopleOf(scope: OrganisationScope): Promise<HeldPerson[]> {
	const memberships = await scope.memberships.select();
	if (memberships.length === 0) return [];
	const contracts = await contractsOf(
		scope,
		memberships.map((m) => m.userId),
	);
	return memberships.map((m) => {
		const spans: ContractSpan[] = (contracts.get(m.userId) ?? []).map((c) => ({
			startsOn: c.startsOn,
			endsOn: c.endsOn,
			contractor: c.kind === "contractor",
		}));
		return {
			userId: m.userId,
			heldOn: (day: Day) => !contractorOn(spans, m.isContractor, day),
		};
	});
}

/** What a run did, for its log and its tests. */
export interface Judged {
	opened: number;
	changed: number;
	cleared: number;
}

/** A finding as the table stores it. */
type FindingRow = TenantRow<"complianceFindings">;

/** A stored finding as the job compares it. */
function storedOf(row: FindingRow): StoredFinding {
	return {
		id: row.id,
		openedOn: row.openedOn,
		closedOn: row.closedOn,
		windowStartsOn: row.windowStartsOn,
		windowEndsOn: row.windowEndsOn,
		figures: row.figures,
		status: row.status as FindingStatus,
	};
}

/**
 * Runs `checks` over the organisation's days up to `last`, and writes what
 * they found: a breach opens a finding, a finding still holding takes its
 * days and figures, and one a correction made stop holding is `cleared` and
 * kept. A second run over the same days writes nothing new: a finding is
 * known by its person, check and first day, which the table keeps unique.
 */
export async function judgeOrganisation(
	scope: OrganisationScope,
	last: Day,
	now: Date,
	checks: readonly CheckOf<never>[] = CHECKS,
): Promise<Judged> {
	const judged: Judged = { opened: 0, changed: 0, cleared: 0 };
	if (checks.length === 0) return judged;
	const people = await heldPeopleOf(scope);
	const ids = people.map((p) => p.userId);
	if (ids.length === 0) return judged;
	for (const check of checks as readonly CheckOf<unknown>[]) {
		const from = check.firstDay(last);
		const notRecorded = check.readsInstants
			? notRecordedOf(await dayTotalsOf(scope, ids, from, last))
			: new Map<string, Set<Day>>();
		const [data, rows] = await Promise.all([
			check.read({ scope, people, notRecorded }, from, last),
			scope.complianceFindings.select((f) =>
				and(
					eq(f.check, check.check),
					among(f.userId, ids),
					lte(f.openedOn, last),
					or(gte(f.openedOn, from), isNull(f.closedOn), gt(f.closedOn, from)),
				),
			),
		]);
		const statements = [];
		for (const person of people) {
			const theirs = data.get(person.userId);
			// A breach that opens on a day the person is not held to the checks, as a contractor, is none.
			const breaches = (theirs === undefined ? [] : check.judge(theirs, from, last)).filter(
				(breach) => person.heldOn(breach.openedOn),
			);
			const placed = notRecorded.get(person.userId);
			const result = reconcile(
				rows.filter((r) => r.userId === person.userId).map(storedOf),
				breaches,
				from,
				last,
				placed ? (finding) => reaches(finding, placed) : undefined,
			);
			for (const breach of result.opened) {
				statements.push(
					scope.complianceFindings.statements.insertIfAbsent({
						userId: person.userId,
						check: check.check,
						...breach,
						raisedAt: now,
					}),
				);
			}
			for (const { id, changes } of result.changed) {
				statements.push(scope.complianceFindings.statements.update(changes, (f) => eq(f.id, id)));
			}
			for (const id of result.cleared) {
				statements.push(
					scope.complianceFindings.statements.update({ status: "cleared" }, (f) => eq(f.id, id)),
				);
			}
			judged.opened += result.opened.length;
			judged.changed += result.changed.length;
			judged.cleared += result.cleared.length;
		}
		for (let at = 0; at < statements.length; at += BATCH) {
			const [first, ...rest] = statements.slice(at, at + BATCH);
			if (first) await scope.batch([first, ...rest]);
		}
	}
	return judged;
}

/** The queries one run of the checks may make: a share of the invocation's 1,000, beside the reminders' (decision 69). */
export const WORKING_TIME_QUERIES_PER_RUN = 300;

/**
 * The room one organisation's judging needs before it is begun: its people
 * and contracts, and per check its reading, its findings and its writes. An
 * organisation that needs more still finishes when the run's share allows,
 * and is judged again by the next run when it does not, which writes nothing twice.
 */
const ORGANISATION_QUERIES = 20;

/** The organisations a run lists at once: more than any share of queries can judge. */
const LISTED = 50;

/** What a run of the checks did. */
export interface ChecksRun extends Judged {
	/** The organisations it judged. */
	organisations: number;
	/** Whether the day's pass has reached the last organisation. */
	finished: boolean;
	/** The queries it made. */
	queries: number;
}

/**
 * One run of the checks at `now`, run every hour (`workers/scheduled.ts`),
 * making at most `cap` queries. Each UTC day is one pass over every
 * organisation in the order of their ids, each judged over its days up to
 * yesterday in its zone; a run goes on from where the last stopped, so no run
 * does more as organisations grow, and every organisation is judged each day
 * while the day's runs have room. Corrections since its last judging are
 * caught because each check judges as far back as a correction can move it.
 */
export async function runWorkingTimeChecks(
	now: number,
	checks: readonly CheckOf<never>[] = CHECKS,
	cap = WORKING_TIME_QUERIES_PER_RUN,
): Promise<ChecksRun> {
	const run: ChecksRun = {
		opened: 0,
		changed: 0,
		cleared: 0,
		organisations: 0,
		finished: true,
		queries: 0,
	};
	if (checks.length === 0) return run;
	// One query is kept back for writing where the pass stands.
	const budget = new QueryBudget(cap - 1);
	await withEnv({ ...env, DB: countedDatabase(env.DB, budget) }, async () => {
		const pass = await workingTimePassOf(env.DB, dayOf(now, "UTC"));
		run.finished = pass.finished;
		if (pass.finished) return;
		// The organisation being judged: one that a whole run's share cannot judge is passed over, and said.
		let judging: string | null = null;
		try {
			while (budget.left >= ORGANISATION_QUERIES) {
				const rows = await organisationsAfter(env.DB, pass.lastOrganisation, LISTED);
				if (rows.length === 0) {
					pass.finished = true;
					break;
				}
				for (const row of rows) {
					if (budget.left < ORGANISATION_QUERIES) break;
					judging = row.id;
					const judged = await judgeOrganisation(
						organisationScope(env.DB, row.id),
						addDays(dayOf(now, row.timeZone), -1),
						new Date(now),
						checks,
					);
					run.opened += judged.opened;
					run.changed += judged.changed;
					run.cleared += judged.cleared;
					run.organisations += 1;
					pass.lastOrganisation = row.id;
				}
			}
		} catch (error) {
			if (!isQueriesSpent(error)) throw error;
			if (run.organisations === 0 && judging !== null) {
				console.error(`working time: organisation ${judging} needs more than a run's queries`);
				pass.lastOrganisation = judging;
			}
		} finally {
			budget.extend(1);
			await keepWorkingTimePass(env.DB, pass);
		}
		run.finished = pass.finished;
	});
	run.queries = budget.spent;
	return run;
}

/** A finding row as a page reads it. */
function viewOf(row: FindingRow): FindingView & { decidedBy: string | null } {
	return {
		id: row.id,
		userId: row.userId,
		check: row.check as FindingCheck,
		openedOn: row.openedOn,
		closedOn: row.closedOn,
		windowStartsOn: row.windowStartsOn,
		windowEndsOn: row.windowEndsOn,
		figures: row.figures,
		status: row.status as FindingStatus,
		exception: row.exception as FindingException | null,
		compensatoryMinutes: row.compensatoryMinutes,
		compensatedOn: row.compensatedOn,
		note: row.note,
		decidedBy: row.decidedBy,
	};
}

/**
 * The findings of `people` a page shows for the days `first` to `last`:
 * every one still open, whenever it began, and every other that held on one
 * of those days. Newest first.
 */
export async function findingsOf(
	scope: OrganisationScope,
	people: readonly string[],
	first: Day,
	last: Day,
) {
	if (people.length === 0) return [];
	const rows = await scope.complianceFindings.select(
		(f) =>
			and(
				among(f.userId, people),
				or(
					eq(f.status, "open"),
					and(lte(f.openedOn, last), or(isNull(f.closedOn), gte(f.closedOn, first))),
				),
			),
		{ orderBy: (f) => [desc(f.openedOn), asc(f.id)] },
	);
	return rows.map(viewOf);
}

/**
 * The people of `people` over the 48-hour average now (TS-153): an episode
 * still open, in a line Team and Approvals show beside them. The caller
 * passes only people the viewer may see the working time of.
 */
export async function averageFlagsOf(
	scope: OrganisationScope,
	people: readonly string[],
): Promise<Map<string, string>> {
	const flags = new Map<string, string>();
	if (people.length === 0) return flags;
	const rows = await scope.complianceFindings.select((f) =>
		and(
			among(f.userId, people),
			eq(f.check, "average_48"),
			isNull(f.closedOn),
			ne(f.status, "cleared"),
		),
	);
	for (const row of rows) {
		const { averageMinutes, weeks, provisional } = row.figures;
		if (typeof averageMinutes !== "number") continue;
		flags.set(
			row.userId,
			`Over the 48-hour average: ${hoursAndMinutes(averageMinutes)} a week over ${weeks} weeks${provisional === true ? " (provisional)" : ""}`,
		);
	}
	return flags;
}

/** One finding of the organisation, or null. */
export async function findingOf(scope: OrganisationScope, id: string) {
	const [row] = await scope.complianceFindings.select((f) => eq(f.id, id), { limit: 1 });
	return row ? viewOf(row) : null;
}

/** What somebody decides about a finding. */
export type Decision =
	| {
			kind: "explain";
			exception: FindingException;
			/** Compensatory rest given for it, and the day; none for an explanation alone. */
			rest: { minutes: number; on: Day } | null;
			note: string | null;
	  }
	| { kind: "acknowledge"; note: string };

/**
 * Records `decision` on the finding `id` of `userId`, by `actor`, while it is
 * still open, and logs it in the same batch: `compliance_finding.explained`,
 * `.compensated` or `.acknowledged`. `alone` marks a person deciding their
 * own because nobody else here could. False when it was no longer open.
 */
export async function decideFinding(
	scope: OrganisationScope,
	actor: string,
	finding: { id: string; userId: string },
	decision: Decision,
	alone: boolean,
	now: Date,
): Promise<boolean> {
	const status: FindingStatus =
		decision.kind === "acknowledge" ? "acknowledged" : decision.rest ? "compensated" : "explained";
	const changes = {
		status,
		exception: decision.kind === "explain" ? decision.exception : null,
		compensatoryMinutes: decision.kind === "explain" ? (decision.rest?.minutes ?? null) : null,
		compensatedOn: decision.kind === "explain" ? (decision.rest?.on ?? null) : null,
		note: decision.note,
		decidedBy: actor,
		decidedAt: now,
	};
	const after: Record<string, string | number | boolean> = { status };
	if (changes.exception) after.exception = changes.exception;
	if (changes.compensatoryMinutes !== null) after.compensatoryMinutes = changes.compensatoryMinutes;
	if (changes.compensatedOn) after.compensatedOn = changes.compensatedOn;
	if (alone) after.alone = true;
	const [updated] = await scope.batch([
		scope.complianceFindings.statements.update(changes, (f) =>
			and(eq(f.id, finding.id), eq(f.status, "open")),
		),
		recordStatementWhen(
			scope,
			scope.complianceFindings.exists((f) =>
				and(eq(f.id, finding.id), eq(f.decidedBy, actor), eq(f.decidedAt, now)),
			),
			actor,
			`compliance_finding.${status as "explained" | "compensated" | "acknowledged"}`,
			{ type: "compliance_finding", id: finding.id, ownerId: finding.userId },
			{ before: { status: "open" }, after },
		),
	]);
	return updated.length > 0;
}
