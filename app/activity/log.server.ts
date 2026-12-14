import { env } from "cloudflare:workers";
import { and, desc, eq, gte, inArray, isNull, lt, or, type SQLWrapper, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as z from "zod";
import { EXCEPTION_LABELS, STATUS_LABELS } from "~/compliance/findings";
import { END_REASON_LABELS, KIND_LABELS, OVERTIME_PAY_LABELS } from "~/contracts/contracts";
import {
	type ActivitySummary,
	type ActivityValue,
	among,
	notAmong,
	type OrganisationScope,
	users,
} from "~/db";
import { EXPENSE_CHECK_LABELS } from "~/expenses/rules";
import { halfDaysLabel } from "~/leave/kinds";
import {
	NON_WORKING_RULE_LABELS,
	OVERTIME_RULE_LABELS,
	SHORT_NOTICE_LABELS,
	WORK_KIND_LABELS,
	WorkKind,
} from "~/leave/rules";
import { WEEKDAY_NAMES } from "~/leave/words";
import {
	type Access,
	activityScopeOf,
	type TimeScope,
	workingTimeReadOf,
} from "~/organisations/access";
import { accessOf } from "~/organisations/access.server";
import type { Membership } from "~/organisations/membership.server";
import { nameOrEmail } from "~/organisations/people";
import { SIGN_IN_POLICY_LABELS } from "~/organisations/sign-in-policy";
import { PROJECT_TRACKING_LABELS, TEAM_ROLE_LABELS } from "~/projects/teams";
import { addDays, bounds, Day, dayOf, daysFrom } from "~/time/calendar";
import { formatDayWithYear, formatDuration, formatRange, formatTime } from "~/time/format";
import { zoneOfMember } from "~/time/zones.server";
import { WORK_MODEL_LABELS } from "~/workspace/work-model";

import { ActivityAction, ActivitySource, SubjectType, WORKING_TIME_SUBJECT_TYPES } from "./actions";
import { REDACTED } from "./activity.server";
import { SYSTEM } from "./log";

/**
 * The activity log as people read it (TS-072): the records of a range of days,
 * newest first, narrowed by kind, project, who performed them and whose they
 * are, each put into words. Who reads which records is `activityScopeOf`: an
 * owner, admin or Finance every record; a team manager the records about
 * their own and their teams' people; anyone else their own. Records about the
 * organisation's own things, which are nobody's, are read by those who read
 * everything. Records about a person's working time (`WORKING_TIME_SUBJECT_TYPES`)
 * are read only by those who may read that person's working time
 * (`workingTimeReadOf`): Finance as such reads its own alone. The query takes
 * the scope to SQL; nothing is filtered after.
 */

/** The longest range one page or one export covers. */
export const LONGEST_LOG_DAYS = 366;

const Optional = <T extends z.ZodType>(schema: T) =>
	z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

/** The filters as the address carries them. Anything else in it is ignored. */
const LogQuery = z.object({
	from: Optional(Day),
	to: Optional(Day),
	kind: Optional(SubjectType),
	project: Optional(z.string().max(64)),
	actor: Optional(z.string().max(64)),
	owner: Optional(z.string().max(64)),
});
export type LogQuery = z.infer<typeof LogQuery>;

/** The filters of an address, or null when one of them is not one this page knows. */
export function parseLogQuery(params: URLSearchParams): LogQuery | null {
	const parsed = LogQuery.safeParse(Object.fromEntries(params));
	return parsed.success ? parsed.data : null;
}

/** One record as a page and the export show it. */
export interface LogRow {
	id: string;
	/** When, as an instant, and in the viewer's zone. */
	at: number;
	when: string;
	/** Who performed it: a name, or "Timesifier" for the system. */
	actor: string;
	source: ActivitySource;
	action: ActivityAction;
	/** What was done, in words: "Changed project Website". */
	what: string;
	/** Whose record it is, or null for the organisation's own things. */
	owner: string | null;
	/** Each changed field: its label, what it was and what it became. */
	changes: { field: string; before: string; after: string }[];
	/** The changes in one line: "Project: Website → Launch · End: 12 Nov 2026, 17:00". */
	changesText: string;
	/** Why it was done, as whoever did it said (TS-151); null where nobody was asked. */
	reason: string | null;
	subjectType: SubjectType;
	subjectId: string;
}

/**
 * Whose records a viewer reads: `visible`, by `activityScopeOf`; of those,
 * the records about working time (`WORKING_TIME_SUBJECT_TYPES`) only of
 * `workingTime`, by `workingTimeReadOf` (compliance §5).
 */
export interface LogReaders {
	visible: TimeScope;
	workingTime: TimeScope;
}

/** Whose records `access` reads. */
export function logReadersOf(access: Access): LogReaders {
	return { visible: activityScopeOf(access), workingTime: workingTimeReadOf(access) };
}

/** The records `readers` may read, as SQL; none of `r` is filtered after. */
function readable(
	r: { ownerId: SQLWrapper; subjectType: SQLWrapper },
	{ visible, workingTime }: LogReaders,
) {
	return and(
		visible.everyone ? undefined : among(r.ownerId, visible.people),
		workingTime.everyone
			? undefined
			: or(
					notAmong(r.subjectType, WORKING_TIME_SUBJECT_TYPES),
					among(r.ownerId, workingTime.people),
				),
	);
}

/** What a log is read for. */
export interface LogRequest extends LogReaders {
	scope: OrganisationScope;
	zone: string;
	first: Day;
	last: Day;
	query: LogQuery;
}

/**
 * The records `membership` asks for with `query`, at `now`: a range of
 * `query.from` to `query.to` in the viewer's zone, the last 30 days by default.
 * Null for a range that ends before it starts or is longer than a year.
 */
export async function logRequest(
	membership: Membership,
	query: LogQuery,
	now: number,
	scope: OrganisationScope,
): Promise<LogRequest | null> {
	const [access, zone] = await Promise.all([accessOf(membership), zoneOfMember(membership)]);
	const today = dayOf(now, zone);
	const last = query.to ?? today;
	const first = query.from ?? addDays(last, -29);
	if (first > last || daysFrom(first, last).length > LONGEST_LOG_DAYS) return null;
	return { scope, ...logReadersOf(access), zone, first, last, query };
}

/** Where a page of records ends: the last record it held, so the next starts after it. */
export interface LogCursor {
	at: Date;
	id: string;
}

/** The records of a request, newest first: `limit` of them, those after `after` when it is given. */
export async function logRecords(log: LogRequest, limit: number, after?: LogCursor) {
	const { scope, zone, first, last, query } = log;
	const { from, to } = bounds(first, last, zone);
	return scope.activityRecords.select(
		(r) =>
			and(
				gte(r.createdAt, new Date(from)),
				lt(r.createdAt, new Date(to)),
				after === undefined
					? undefined
					: or(lt(r.createdAt, after.at), and(eq(r.createdAt, after.at), lt(r.id, after.id))),
				readable(r, log),
				query.kind === undefined ? undefined : eq(r.subjectType, query.kind),
				query.actor === undefined
					? undefined
					: query.actor === SYSTEM
						? isNull(r.actorId)
						: eq(r.actorId, query.actor),
				query.owner === undefined ? undefined : eq(r.ownerId, query.owner),
				query.project === undefined
					? undefined
					: or(
							and(inArray(r.subjectType, ["project", "budget"]), eq(r.subjectId, query.project)),
							sql`json_extract(${r.summary}, '$.before.projectId') = ${query.project}`,
							sql`json_extract(${r.summary}, '$.after.projectId') = ${query.project}`,
						),
			),
		{ orderBy: (r) => [desc(r.createdAt), desc(r.id)], limit },
	);
}

/** The records of one subject that `readers` may read, oldest first: an entry's history. */
export function subjectRecords(
	scope: OrganisationScope,
	readers: LogReaders,
	subject: { type: SubjectType; id: string },
) {
	return scope.activityRecords.select(
		(r) => and(eq(r.subjectType, subject.type), eq(r.subjectId, subject.id), readable(r, readers)),
		{ orderBy: (r) => [r.createdAt, r.id] },
	);
}

/** A record as the log reads it. */
interface RecordRow {
	id: string;
	actorId: string | null;
	ownerId: string | null;
	source: string;
	action: string;
	subjectType: string;
	subjectId: string;
	summary: ActivitySummary;
	/** Why, where it was asked for (TS-151). */
	reason: string | null;
	createdAt: Date;
}

/** What "<verb> <noun>" each step reads as. */
const STEPS: Record<string, string> = {
	created: "Created",
	updated: "Changed",
	deleted: "Deleted",
	started: "Started",
	stopped: "Stopped",
	submitted: "Submitted",
	withdrawn: "Withdrew",
	approved: "Approved",
	returned: "Returned",
	reopened: "Reopened",
	renamed: "Renamed",
	archived: "Archived",
	restored: "Restored",
	client_changed: "Changed the client of",
	role_changed: "Changed the role of",
	contractor_changed: "Changed the contractor status of",
	removed: "Removed",
	cancelled: "Cancelled",
	member_added: "Added a member to",
	member_removed: "Removed a member from",
	member_changed: "Changed a member of",
	member_skipped: "Could not add a member to",
	share_set: "Set a time share on",
	share_changed: "Changed a time share on",
	share_removed: "Removed a time share from",
	manager_changed: "Changed a manager of",
	manager_added: "Added an account manager to",
	manager_removed: "Removed an account manager from",
	sent: "Sent",
	voided: "Voided",
	accepted: "Recorded as accepted",
	declined: "Declined",
	recorded: "Recorded",
	requested: "Requested",
	changed: "Changed",
	revoked: "Revoked",
	imported: "Imported",
	reverted: "Reverted",
	assigned: "Assigned",
	granted: "Granted",
	used: "Used",
	added: "Added",
	settings_changed: "Changed",
	time_zone_changed: "Changed the time zone of",
	verified: "Verified",
	unverified: "Stopped verifying",
	joined: "Joined",
	made: "Made",
	failed: "Could not make",
	closed: "Closed",
	downloaded: "Downloaded",
	ended: "Ended",
	expired: "Expired",
	placed: "Placed",
	lifted: "Lifted",
	explained: "Explained",
	compensated: "Recorded compensatory rest for",
	acknowledged: "Acknowledged",
};

/** What each kind of thing an action names is called in a sentence. */
const NOUNS: Record<string, string> = {
	time_entry: "a time entry",
	period: "a week",
	project: "project",
	work_package: "work package",
	client: "client",
	membership: "member",
	invitation: "an invitation",
	team: "team",
	task: "task",
	rate: "a rate",
	budget: "the budget of project",
	expense: "an expense",
	expense_category: "expense category",
	retainer: "a retainer",
	recurring_invoice: "a recurring invoice",
	invoice: "invoice",
	estimate: "estimate",
	payment: "a payment",
	leave: "leave",
	lock_date: "the lock date",
	deadline: "the timesheet deadline",
	api_token: "an API token",
	webhook: "a webhook",
	import: "an import",
	timesheet_rules: "the timesheet rules",
	work_schedule: "work schedule",
	brand: "the brand",
	support_access: "support access for Timesifier",
	leave_kind: "kind of leave",
	public_holiday: "public holiday",
	organisation: "the organisation's settings",
	dpa: "the data processing agreement",
	sign_in_policy: "the sign-in policy",
	organisation_domain: "domain",
	organisation_export: "an export of everything",
	toil: "time off in lieu",
	compliance_finding: "a working time finding",
};

/** How a changed field is named. Any other is shown by its own name. */
const FIELD_LABELS: Record<string, string> = {
	hours: "Hours",
	projectId: "Project",
	workPackageId: "Work package",
	clientId: "Client",
	duplicatedFromId: "Duplicated from",
	taskId: "Task",
	kindId: "Kind of leave",
	description: "Description",
	notes: "Notes",
	comment: "Comment",
	startedAt: "Start",
	endedAt: "End",
	spentOn: "Day",
	name: "Name",
	status: "Status",
	role: "Role",
	isContractor: "Contractor",
	isManager: "Manager",
	archived: "Archived",
	lockedThrough: "Lock date",
	overLimit: "Approved over its limit",
	reason: "Reason",
	startsOn: "First day",
	endsOn: "Last day",
	startsHalf: "Starts at midday",
	endsHalf: "Ends at midday",
	deadlineKind: "Deadline",
	deadlineDay: "Deadline day",
	deadlineTime: "Deadline time",
	autoLockDays: "Auto-lock after (days)",
	autoSubmitAtLock: "Auto-submit",
	amountMinor: "Amount",
	currency: "Currency",
	effectiveFrom: "From",
	unitName: "Unit",
	unitPriceMinor: "Unit price",
	userId: "Person",
	budgetKind: "Budget",
	budgetAmount: "Budget amount",
	billingContact: "Billing contact",
	line: "Line",
	frequency: "Frequency",
	paymentTermsDays: "Payment terms (days)",
	tags: "Tags",
	overtime: "Overtime",
	weekend: "Weekend and non-working days",
	overtimeDayCap: "Overtime cap a day",
	overtimeWeekCap: "Overtime cap a week",
	shortNotice: "Short notice",
	days: "Days",
	weekMinutes: "Hours a week",
	scheduleId: "Schedule",
	teamId: "Team",
	organisation: "Organisation",
	logo: "Logo",
	colour: "Colour",
	timeZone: "Time zone",
	weekStartsOn: "Week starts on",
	day: "Day",
	keptFor: "Time already tracked, kept",
	appliesFrom: "Applies from",
	enabled: "Switched on",
	needsApproval: "Needs approval",
	allowanceHalfDays: "Allowance",
	noticeDays: "Notice (working days)",
	kind: "Kind",
	minutesPerDay: "Hours a day",
	dpaVersion: "Version",
	signInPolicy: "Sign-in",
	signInTenant: "Workspace domain or Microsoft tenant",
	selfJoin: "People at the domain may join on their own",
	code: "Code",
	workModel: "How you work",
	internalTerm: "Name for internal work",
	projectCodeRequired: "Every project has a code",
	projectCodePattern: "Project codes numbered from",
	projectTracking: "Who tracks time",
	contractKind: "Kind of contract",
	jobTitle: "Job title",
	overtimePay: "Overtime",
	leaveDays: "Annual leave (days a year)",
	endReason: "Why it ended",
	changedAlone: "Changed by the person themselves, as nobody else here could",
	pay: "Pay",
	overtimeMultiplier: "Overtime multiplier",
	restDayMultiplier: "On days off and public holidays",
	worksNumber: "Works number",
	carryOverDays: "Days carried over",
	carryOverExpiresAfterDays: "Carried leave lasts (days)",
	costRate: "Cost rate",
	employerOnCost: "Employer on-cost",
	toilExpiresAfterDays: "Time off in lieu lasts (days)",
	earnedOn: "Earned on",
	expiredOn: "Expired on",
	toilCapMinutes: "Time off in lieu cap (minutes)",
	optedOutOf48On: "Opted out of the 48-hour week on",
	leaveYear: "Leave year",
	minutes: "Minutes",
	leaveYearStarts: "Leave year starts (month-day)",
	starterMonth: "A starter's first month",
	holidaysFromAllowance: "Public holidays come out of annual leave",
	priorDaysAtAllowance: "Earlier this leave year counts at the usual allowance",
	// The expense rules of a contract, and an expense accepted for payroll (TS-098e).
	expenseCheck: "Reimbursable expenses are checked",
	mileage: "Mileage rate",
	limits: "Expense limits",
	acceptedForPayroll: "Accepted for payroll",
	// A set-up import's counts (TS-115d).
	projects: "Projects",
	workPackages: "Work packages",
	assignments: "Assignments",
	waiting: "Waiting for invited people to join",
	skipped: "Rows skipped",
	// A working time finding's decision (TS-152).
	exception: "Exception",
	compensatoryMinutes: "Compensatory rest",
	compensatedOn: "Rest given on",
	alone: "Decided by the person themselves, as nobody else here could",
};

/** The values of the timesheet rules, in words (TS-095). */
const RULE_VALUES: Record<string, Record<string, string>> = {
	overtime: OVERTIME_RULE_LABELS,
	weekend: NON_WORKING_RULE_LABELS,
	shortNotice: SHORT_NOTICE_LABELS,
	kind: WORK_KIND_LABELS,
	signInPolicy: SIGN_IN_POLICY_LABELS,
	workModel: WORK_MODEL_LABELS,
	projectTracking: PROJECT_TRACKING_LABELS,
	// A project team's roles (TS-115c); an organisation's roles are their own words.
	role: TEAM_ROLE_LABELS,
	contractKind: KIND_LABELS,
	overtimePay: OVERTIME_PAY_LABELS,
	endReason: END_REASON_LABELS,
	expenseCheck: EXPENSE_CHECK_LABELS,
	exception: EXCEPTION_LABELS,
	// Only a finding's statuses are named here; a period's or leave's read as they are stored.
	status: STATUS_LABELS,
};

/** The names a page shows for the ids its records hold. */
interface Names {
	people: Map<string, string>;
	things: Map<string, string>;
}

/** The tables a record names things in, each looked up for the ids that can be its own. */
type Named =
	| "projects"
	| "workPackages"
	| "clients"
	| "teams"
	| "tasks"
	| "tags"
	| "leaveKinds"
	| "expenseCategories"
	| "workSchedules"
	| "invoices"
	| "estimates";

/** The table whose row a record's subject is, for each kind of subject that has a name or number. */
const SUBJECT_TABLES: Partial<Record<string, Named>> = {
	project: "projects",
	work_package: "workPackages",
	budget: "projects",
	client: "clients",
	team: "teams",
	task: "tasks",
	tag: "tags",
	expense_category: "expenseCategories",
	work_schedule: "workSchedules",
	invoice: "invoices",
	estimate: "estimates",
};

/** The table a changed field's id is a row of. `userId` is a person; `tags` holds comma-joined tag ids. */
const FIELD_TABLES: Partial<Record<string, Named>> = {
	projectId: "projects",
	workPackageId: "workPackages",
	clientId: "clients",
	duplicatedFromId: "projects",
	teamId: "teams",
	taskId: "tasks",
	kindId: "leaveKinds",
	categoryId: "expenseCategories",
	scheduleId: "workSchedules",
};

/**
 * The names of the people and things `records` name. Each table is asked
 * only for the ids that can be its own, the subjects of its kind and the
 * fields that name it, each as one list (decision 40): a page of 200 records,
 * or an export's 500, names as many things as it likes.
 */
async function namesOf(scope: OrganisationScope, records: readonly RecordRow[]): Promise<Names> {
	const people = new Set<string>();
	const ids = new Map<Named, Set<string>>();
	const add = (table: Named | undefined, id: string) => {
		if (!table) return;
		const set = ids.get(table) ?? new Set<string>();
		ids.set(table, set.add(id));
	};
	for (const r of records) {
		if (r.actorId) people.add(r.actorId);
		if (r.ownerId) people.add(r.ownerId);
		add(SUBJECT_TABLES[r.subjectType], r.subjectId);
		for (const side of [r.summary.before, r.summary.after]) {
			for (const [key, value] of Object.entries(side ?? {})) {
				if (typeof value !== "string") continue;
				if (key === "userId") people.add(value);
				else if (key === "tags") {
					for (const tag of value.split(",")) if (tag !== "") add("tags", tag);
				} else add(FIELD_TABLES[key], value);
			}
		}
	}
	/** The rows of `table` among the ids gathered for it, none read when there are none. */
	const read = async <Row>(table: Named, select: (wanted: Set<string>) => Promise<Row[]>) => {
		const wanted = ids.get(table);
		return wanted ? select(wanted) : [];
	};
	const named = (rows: { id: string; name: string }[]) =>
		rows.map((row) => [row.id, row.name] as const);
	const numbered = (rows: { id: string; number: string }[]) =>
		rows.map((row) => [row.id, row.number] as const);
	const [accounts, ...things] = await Promise.all([
		people.size === 0
			? []
			: drizzle(env.DB)
					.select({ id: users.id, name: users.name, email: users.email })
					.from(users)
					.where(among(users.id, people)),
		read("projects", (w) => scope.projects.select((p) => among(p.id, w))).then(named),
		read("workPackages", (w) => scope.workPackages.select((p) => among(p.id, w))).then((rows) =>
			rows.map((row) => [row.id, `${row.code} ${row.name}`] as const),
		),
		read("clients", (w) => scope.clients.select((c) => among(c.id, w))).then(named),
		read("teams", (w) => scope.teams.select((t) => among(t.id, w))).then(named),
		read("tasks", (w) => scope.tasks.select((t) => among(t.id, w))).then(named),
		read("tags", (w) => scope.tags.select((t) => among(t.id, w))).then(named),
		read("leaveKinds", (w) => scope.leaveKinds.select((k) => among(k.id, w))).then(named),
		read("expenseCategories", (w) => scope.expenseCategories.select((c) => among(c.id, w))).then(
			named,
		),
		read("workSchedules", (w) => scope.workSchedules.select((s) => among(s.id, w))).then(named),
		read("invoices", (w) => scope.invoices.select((i) => among(i.id, w))).then(numbered),
		read("estimates", (w) => scope.estimates.select((e) => among(e.id, w))).then(numbered),
	]);
	return {
		people: new Map(accounts.map((a) => [a.id, nameOrEmail(a)])),
		things: new Map(things.flat()),
	};
}

/**
 * An instant as the log writes it in `zone`: the day with its year, since the
 * log reaches back two years, and the time, "Thursday 12 November 2026 at 14:05".
 */
export function when(instant: number, zone: string): string {
	return `${formatDayWithYear(dayOf(instant, zone))} at ${formatTime(instant, zone)}`;
}

/** One value of a changed field in words. */
function valueText(key: string, value: ActivityValue | undefined, names: Names, zone: string) {
	if (value === undefined || value === null || value === "") return "none";
	if (typeof value === "boolean") return value ? "Yes" : "No";
	if (key.endsWith("At") && typeof value === "number") return when(value, zone);
	// An expense's tags: comma-joined ids, read as the tags' names.
	if (key === "tags" && typeof value === "string") {
		return value
			.split(",")
			.map((id) => names.things.get(id) ?? "a deleted tag")
			.join(", ");
	}
	if (typeof value === "string" && RULE_VALUES[key]?.[value]) return RULE_VALUES[key][value];
	if (
		(key.endsWith("Cap") ||
			key === "weekMinutes" ||
			key === "minutesPerDay" ||
			key === "compensatoryMinutes") &&
		typeof value === "number"
	)
		return formatDuration(value * 60);
	if (key === "weekStartsOn" && typeof value === "number") return WEEKDAY_NAMES[value - 1] ?? "";
	if (key === "allowanceHalfDays" && typeof value === "number") return halfDaysLabel(value);
	if (key.endsWith("Id") && typeof value === "string") {
		return names.things.get(value) ?? names.people.get(value) ?? "a deleted one";
	}
	if (
		(key.endsWith("On") || key === "lockedThrough" || key === "day" || key === "appliesFrom") &&
		typeof value === "string"
	) {
		return Day.safeParse(value).success ? formatRange(value, value) : value;
	}
	return String(value);
}

/**
 * The changed fields of a summary, each in words. A redacted field's text is
 * never shown: it reads "added", "changed" or "removed".
 */
function changesOf(summary: ActivitySummary, names: Names, zone: string) {
	const before = summary.before ?? {};
	const after = summary.after ?? {};
	const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
	return keys.map((key) => {
		const field = FIELD_LABELS[key] ?? key;
		if (before[key] === REDACTED || after[key] === REDACTED) {
			const what = !(key in before) ? "added" : !(key in after) ? "removed" : "changed";
			return { field, before: "none", after: `${what} (not shown)` };
		}
		return {
			field,
			before: valueText(key, before[key], names, zone),
			after: valueText(key, after[key], names, zone),
		};
	});
}

/** What an action did, in words, with the thing's name where it has one. */
function whatOf(r: RecordRow, names: Names): string {
	const action = ActivityAction.parse(r.action);
	const [prefix = "", step = ""] = action.split(".");
	const verb = STEPS[step] ?? step;
	const noun = NOUNS[prefix] ?? prefix;
	const named =
		names.things.get(r.subjectId) ??
		(typeof r.summary.after?.name === "string" ? r.summary.after.name : undefined) ??
		(typeof r.summary.before?.name === "string" ? r.summary.before.name : undefined);
	if (action === "time_entry.started") return "Started the timer";
	if (action === "time_entry.stopped") return "Stopped the timer";
	if (action === "time_entry.split") return "Split a time entry at the day's expected hours";
	if (prefix === "work_request") {
		const kind = WorkKind.safeParse(r.summary.after?.kind ?? r.summary.before?.kind);
		const what = kind.success ? WORK_KIND_LABELS[kind.data].toLowerCase() : "work";
		return `${verb} ${what}`;
	}
	if (action === "dpa.accepted") return "Accepted the data processing agreement";
	if (action === "membership.joined" && r.ownerId) {
		return `${names.people.get(r.ownerId) ?? "A former member"} joined by their verified domain`;
	}
	if ((prefix === "membership" || prefix === "user") && r.ownerId) {
		return `${verb} ${names.people.get(r.ownerId) ?? "a former member"}`;
	}
	if (action === "expense.accepted" && r.ownerId) {
		return `Accepted for payroll an expense of ${names.people.get(r.ownerId) ?? "a former member"}`;
	}
	if (prefix === "contract" && r.ownerId) {
		return `${verb} the contract of ${names.people.get(r.ownerId) ?? "a former member"}`;
	}
	if (prefix === "contract_pay") {
		const person = r.summary.after?.userId ?? r.summary.before?.userId;
		const name = typeof person === "string" ? names.people.get(person) : undefined;
		return `Changed the pay in the contract of ${name ?? "a former member"}`;
	}
	if (prefix === "toil" && r.ownerId) {
		return `Expired time off in lieu of ${names.people.get(r.ownerId) ?? "a former member"}`;
	}
	if (prefix === "record_hold") {
		const person = r.summary.after?.userId ?? r.summary.before?.userId;
		const name = (typeof person === "string" && names.people.get(person)) || "a former member";
		return step === "placed"
			? `Placed a hold on the records of ${name}`
			: `Lifted the hold on the records of ${name}`;
	}
	if (prefix === "leave_adjustment" && r.ownerId) {
		return `${verb} a change to the leave of ${names.people.get(r.ownerId) ?? "a former member"}`;
	}
	if (prefix === "compliance_finding" && r.ownerId) {
		return `${verb} a working time finding of ${names.people.get(r.ownerId) ?? "a former member"}`;
	}
	return named && !noun.startsWith("a") ? `${verb} ${noun} ${named}` : `${verb} ${noun}`;
}

/** The changes, and the same in one line. */
function withText(changes: LogRow["changes"]) {
	const changesText = changes
		.map(({ field, before, after }) =>
			before === "none" ? `${field}: ${after}` : `${field}: ${before} → ${after}`,
		)
		.join(" · ");
	return { changes, changesText };
}

/** The records in words, for `zone`. */
export async function logRows(
	scope: OrganisationScope,
	records: readonly RecordRow[],
	zone: string,
): Promise<LogRow[]> {
	const names = await namesOf(scope, records);
	return records.map((r) => ({
		id: r.id,
		at: r.createdAt.getTime(),
		when: when(r.createdAt.getTime(), zone),
		actor: r.actorId === null ? "Timesifier" : (names.people.get(r.actorId) ?? "A former member"),
		source: ActivitySource.parse(r.source),
		action: ActivityAction.parse(r.action),
		what: whatOf(r, names),
		owner: r.ownerId === null ? null : (names.people.get(r.ownerId) ?? "A former member"),
		...withText(changesOf(r.summary, names, zone)),
		reason: r.reason ?? null,
		subjectType: SubjectType.parse(r.subjectType),
		subjectId: r.subjectId,
	}));
}
