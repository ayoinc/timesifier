import type { SQL } from "drizzle-orm";

import {
	activityExpiry,
	HELD,
	PAY_CLASS_SUBJECTS,
	payClassActivityExpiry,
} from "~/compliance/keeping";
import type { ActivitySummary, ActivityValue, OrganisationScope } from "~/db";

import type { ActivityAction, ActivitySource, SubjectType } from "./actions";

/**
 * The activity log (TS-064): one row for each change a person, the API, an
 * import or the system makes, saying who made it, to what, whose record it
 * is about, and what it was before and after. A write and its row go in the
 * same D1 batch where the write is batched (`recordStatement`), so neither
 * lands without the other; elsewhere the row is written once the change is.
 * Rows are never changed (a trigger refuses an UPDATE) and are kept by their
 * retention class (`app/compliance/keeping.ts`).
 *
 * Free text a person typed is never copied into the log: a description, a
 * note or a comment that changed is recorded as the marker `"changed"`. Two
 * administrators' statements are kept as `after.reason`: why the lock date
 * moved back, and why approved leave that had begun was cancelled (TR-04).
 * A correction's reason (TS-151) is the exception: what the person said is
 * kept, in the row's own `reason`, because why a record changed is what an
 * auditor reads it for.
 */

/** The fields whose text is never recorded, only that it changed. */
export const REDACTED_FIELDS: readonly string[] = ["description", "notes", "comment"];

/** What a redacted field holds in a summary in place of its text. */
export const REDACTED = "changed";

/** What an action was taken on, and whose it is: the person an entry or period belongs to, null for the organisation's own things. */
export interface Subject {
	type: SubjectType;
	id: string;
	ownerId?: string | null;
}

/** A value a summary can be built from: a date is recorded as milliseconds; `undefined` is no value given. */
type Recordable = ActivityValue | Date | undefined;

function recordable(value: Recordable): ActivityValue | undefined {
	return value instanceof Date ? value.getTime() : value;
}

const hasText = (value: ActivityValue | undefined) => typeof value === "string" && value !== "";

/**
 * The fields among `fields` that differ between `before` and `after`, each
 * side holding its own value. `before` null is a thing created, `after` null
 * one deleted. A redacted field is recorded as `REDACTED` on the side that
 * stands now (after, or before for a deletion), and not at all when neither
 * side has text.
 */
export function changes<K extends string>(
	before: { readonly [F in NoInfer<K>]?: Recordable } | null,
	after: { readonly [F in NoInfer<K>]?: Recordable } | null,
	fields: readonly K[],
): ActivitySummary {
	const was: Record<string, ActivityValue> = {};
	const is: Record<string, ActivityValue> = {};
	for (const field of fields) {
		const old = before ? recordable(before[field]) : undefined;
		const now = after ? recordable(after[field]) : undefined;
		if (old === now) continue;
		if (REDACTED_FIELDS.includes(field)) {
			if (hasText(old) || hasText(now)) (after ? is : was)[field] = REDACTED;
			continue;
		}
		if (old !== undefined) was[field] = old;
		if (now !== undefined) is[field] = now;
	}
	const summary: ActivitySummary = {};
	if (Object.keys(was).length > 0) summary.before = was;
	if (Object.keys(is).length > 0) summary.after = is;
	return summary;
}

/** `side` with the text of every redacted field replaced by the marker. */
function redactSide(side: Record<string, ActivityValue> | undefined) {
	if (!side) return undefined;
	return Object.fromEntries(
		Object.entries(side).map(([field, value]) => [
			field,
			REDACTED_FIELDS.includes(field) && hasText(value) ? REDACTED : value,
		]),
	);
}

/** The summary as it is stored: a caller that built its own never stores free text either. */
function redact(summary: ActivitySummary): ActivitySummary {
	const stored: ActivitySummary = {};
	const before = redactSide(summary.before);
	const after = redactSide(summary.after);
	if (before) stored.before = before;
	if (after) stored.after = after;
	return stored;
}

/** The row that records `action`, with its summary redacted, and the reason given for it, if any. */
function rowOf(
	actor: string | null,
	action: ActivityAction,
	subject: Subject,
	summary: ActivitySummary,
	source: ActivitySource,
	reason: string | null = null,
) {
	return {
		actorId: actor,
		source,
		action,
		subjectType: subject.type,
		subjectId: subject.id,
		ownerId: subject.ownerId ?? null,
		summary: redact(summary),
		reason,
	};
}

/**
 * The row recording `action`, built and not sent, for the `scope.batch` that
 * makes the change it records. `actor` is the person who acted, null for the
 * system; `reason`, why they made it, where they said (TS-151).
 */
export function recordStatement(
	scope: OrganisationScope,
	actor: string | null,
	action: ActivityAction,
	subject: Subject,
	summary: ActivitySummary = {},
	source: ActivitySource = "web",
	reason: string | null = null,
) {
	return scope.activityRecords.statements.insert(
		rowOf(actor, action, subject, summary, source, reason),
	);
}

/**
 * The row recording `action`, written only when `condition` holds as the
 * batch reaches it: for a change whose own statement may find nothing to
 * change (another request got there first), so the record lands exactly when
 * the change did.
 */
export function recordStatementWhen(
	scope: OrganisationScope,
	condition: SQL,
	actor: string | null,
	action: ActivityAction,
	subject: Subject,
	summary: ActivitySummary = {},
	source: ActivitySource = "web",
) {
	return scope.activityRecords.statements.insertWhen(
		rowOf(actor, action, subject, summary, source),
		condition,
	);
}

/** One record of a change made to many things at once. */
export interface Recorded {
	action: ActivityAction;
	subject: Subject;
	summary?: ActivitySummary;
}

/**
 * The rows recording `records`, as one statement, for the batch that makes
 * them (an import's rows), each with `reason`: an import's is its file name
 * (TS-151). D1 binds at most 100 values to a statement, so a caller sends at
 * most 8 records to one.
 */
export function recordsStatement(
	scope: OrganisationScope,
	actor: string | null,
	records: readonly Recorded[],
	source: ActivitySource,
	reason: string | null = null,
) {
	return scope.activityRecords.statements.insert(
		records.map((r) => rowOf(actor, r.action, r.subject, r.summary ?? {}, source, reason)),
	);
}

/** Records `action` on its own, for a change that has already been made. */
export async function record(
	scope: OrganisationScope,
	actor: string | null,
	action: ActivityAction,
	subject: Subject,
	summary: ActivitySummary = {},
	source: ActivitySource = "web",
): Promise<void> {
	await scope.activityRecords.insert(rowOf(actor, action, subject, summary, source));
}

/**
 * Deletes the rows of every organisation whose class has run out at `now`
 * (TS-150, `app/compliance/keeping.ts`), and returns how many went: a record
 * about time, leave, requests for work, contracts, expenses, invoices,
 * payments, memberships or holds is kept with the pay class, any other for
 * two calendar years. A record about a person whose records are held stays.
 * It is the one statement that crosses organisations on purpose, so it is
 * plain SQL rather than a scoped accessor. TS-033's daily job runs it.
 */
export async function deleteExpiredActivity(database: D1Database, now: Date): Promise<number> {
	const result = await database
		.prepare(
			`delete from activity_records as a
			where not ${HELD("a", "owner_id")}
				and case when a.subject_type in (select value from json_each(?3))
					then a.created_at < ?2 else a.created_at < ?1 end`,
		)
		.bind(
			activityExpiry(now).getTime(),
			payClassActivityExpiry(now).getTime(),
			JSON.stringify(PAY_CLASS_SUBJECTS),
		)
		.run();
	return result.meta.changes;
}
