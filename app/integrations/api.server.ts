import { env } from "cloudflare:workers";
import { and, asc, desc, eq, gt, gte, isNull, lt, lte, or, type SQL, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as z from "zod";
import {
	AllocationUnit,
	amountText,
	SHARE_PROBLEMS,
	type Share,
	type ShareProblem,
} from "~/allocations/allocations";
import {
	allocatorOf,
	changeShare,
	mayAllocate,
	removeShare,
	sees,
	setShare,
	shareById,
	shareSightOf,
	toShare,
} from "~/allocations/allocations.server";
import { managedClientIds } from "~/clients/managers.server";
import { among, users } from "~/db";
import { dayStatus } from "~/leave/days";
import { calendarOf, leaveContext } from "~/leave/leave.server";
import { inBackground } from "~/lib/background.server";
import {
	type Access,
	isAdministrator,
	mayInvoice,
	maySeeExpensesOf,
	maySeeLeaveKindOf,
	maySeeRates,
	timeScopeOf,
} from "~/organisations/access";
import {
	NAMES_LEADS_ONLY,
	TEAM_PROBLEMS,
	TEAM_REFUSAL,
	type TeamProblem,
	TeamRole,
} from "~/projects/teams";
import {
	type Assignment,
	assignToTeam,
	changeStretch,
	mayManageTeam,
	mayNameDeliveryManagers,
	oversightOf,
	removeStretch,
} from "~/projects/teams.server";
import { WORK_PACKAGE_REFUSALS } from "~/projects/work-packages";
import { clockTime } from "~/schedules/schedules";
import { canSee } from "~/shell/destinations";
import { Day, dayOf, daysFrom } from "~/time/calendar";
import * as clock from "~/time/clock";
import { addHours, deleteEntry, editEntry, REFUSAL_SENTENCES } from "~/time/manual.server";
import { hasClients } from "~/workspace/work-model";

import { authenticate, type TokenCaller } from "./api-tokens.server";
import { viewerOfCaller, zoneOfCaller } from "./caller.server";
import { API_PATH } from "./paths";
import type { ApiScope } from "./scopes";
import { dispatchWebhooks } from "./webhooks.server";

/**
 * The public API (TS-081), at `/api/v1/…`. A request carries an API token as
 * `Authorization: Bearer tsf_…`; it acts as the token's maker, with their role
 * as it is now, and only within the token's scopes. Each resource obeys the
 * rules its page obeys (`app/organisations/access.ts`): whose time, whose
 * expenses and which money the maker may see, and that nobody changes anybody's
 * entries but their own. Writes go through the same functions the Timesheet
 * uses, so the same locks hold, and are recorded in the activity log with the
 * source `api`. Everything answers JSON; `docs/api.md` and `docs/openapi.yaml`
 * describe it.
 */

/** The most rows one page of a list holds. */
const MAX_PAGE = 100;

/** The longest range one request for entries or leave may ask for, in days. */
const MAX_RANGE_DAYS = 366;

type Json = Record<string, unknown>;

/** A JSON answer, never cached. */
function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
	return new Response(status === 204 ? null : JSON.stringify(body), {
		status,
		headers: {
			...(status === 204 ? {} : { "Content-Type": "application/json; charset=utf-8" }),
			"Cache-Control": "no-store",
			...headers,
		},
	});
}

/** An error answer: `{ "error": { "code", "message" } }`. */
function problem(
	status: number,
	code: string,
	message: string,
	headers: Record<string, string> = {},
) {
	return json({ error: { code, message } }, status, headers);
}

const notFound = () => problem(404, "not_found", "There is nothing at this address.");

function missingScope(scope: ApiScope) {
	return problem(403, "insufficient_scope", `This token does not have the ${scope} scope.`);
}

const forbidden = (message: string) => problem(403, "forbidden", message);

/** The answer to a request of `method` for `request`'s address under `/api/v1`. */
export async function handleApiRequest(request: Request, now = clock.now()): Promise<Response> {
	const signedIn = await authenticate(request, now);
	if (!signedIn.ok) {
		const { refusal } = signedIn;
		if (refusal.status === 429) {
			return problem(429, "rate_limited", "Too many requests: wait, then try again.", {
				"Retry-After": String(refusal.retryAfter),
			});
		}
		return problem(401, "unauthorized", "Send a working API token as a Bearer token.", {
			"WWW-Authenticate": 'Bearer realm="timesifier"',
		});
	}
	const { caller } = signedIn;
	const url = new URL(request.url);
	const parts = url.pathname
		.slice(API_PATH.length)
		.split("/")
		.filter((part) => part !== "");
	const method = request.method.toUpperCase();
	const [resource, id, ...rest] = parts;
	if (rest.length > 0 || resource === undefined) return notFound();

	const route = ROUTES[resource];
	if (!route) return notFound();
	const handler = id === undefined ? route.collection?.[method] : route.item?.[method];
	if (!handler) {
		const allowed = Object.keys((id === undefined ? route.collection : route.item) ?? {});
		if (allowed.length === 0) return notFound();
		return problem(405, "method_not_allowed", `Use ${allowed.join(" or ")}.`, {
			Allow: allowed.join(", "),
		});
	}
	if (!caller.scopes.has(route.scope[method === "GET" ? "read" : "write"] as ApiScope)) {
		return missingScope(route.scope[method === "GET" ? "read" : "write"] as ApiScope);
	}
	return handler({ caller, request, url, id: id ?? "", now });
}

interface Call {
	caller: TokenCaller;
	request: Request;
	url: URL;
	id: string;
	now: number;
}

type Handler = (call: Call) => Promise<Response>;

interface ApiRoute {
	scope: { read: ApiScope; write?: ApiScope };
	collection?: Record<string, Handler>;
	item?: Record<string, Handler>;
}

const ROUTES: Record<string, ApiRoute> = {
	me: { scope: { read: "time:read" }, collection: { GET: me } },
	users: { scope: { read: "people:read" }, collection: { GET: listUsers } },
	clients: { scope: { read: "projects:read" }, collection: { GET: listClients } },
	projects: { scope: { read: "projects:read" }, collection: { GET: listProjects } },
	tasks: { scope: { read: "projects:read" }, collection: { GET: listTasks } },
	work_packages: { scope: { read: "projects:read" }, collection: { GET: listWorkPackages } },
	project_members: {
		scope: { read: "projects:read", write: "projects:write" },
		collection: { GET: listProjectMembers, POST: createProjectMember },
		item: { GET: showProjectMember, PATCH: changeProjectMember, DELETE: removeProjectMember },
	},
	allocations: {
		scope: { read: "projects:read", write: "projects:write" },
		collection: { GET: listAllocations, POST: createAllocation },
		item: { GET: showAllocation, PATCH: changeAllocation, DELETE: removeAllocation },
	},
	time_entries: {
		scope: { read: "time:read", write: "time:write" },
		collection: { GET: listEntries, POST: createEntry },
		item: { GET: showEntry, PATCH: changeEntry, DELETE: removeEntry },
	},
	leave: { scope: { read: "people:read" }, collection: { GET: listLeave } },
	work_days: { scope: { read: "time:read" }, collection: { GET: listWorkDays } },
	expenses: { scope: { read: "expenses:read" }, collection: { GET: listExpenses } },
	invoices: { scope: { read: "invoices:read" }, collection: { GET: listInvoices } },
};

/**
 * Every operation the API answers, as `docs/openapi.yaml` writes it: `GET /me`,
 * `PATCH /time_entries/{id}`. test/integrations/api.test.ts holds the
 * description to this list, both ways.
 */
export function apiOperations(): string[] {
	return Object.entries(ROUTES).flatMap(([resource, { collection = {}, item = {} }]) => [
		...Object.keys(collection).map((method) => `${method} /${resource}`),
		...Object.keys(item).map((method) => `${method} /${resource}/{id}`),
	]);
}

// ── Reading the query ────────────────────────────────────────────────────────

const PageQuery = z.object({
	per_page: z.coerce.number().int().min(1).max(MAX_PAGE).default(MAX_PAGE),
	cursor: z.string().max(200).optional(),
});

const RangeQuery = z
	.object({
		from: Day.optional(),
		to: Day.optional(),
		user_id: z.string().min(1).max(64).optional(),
		project_id: z.string().min(1).max(64).optional(),
	})
	.refine(({ from, to }) => !from || !to || from <= to, "`to` is before `from`.");

function queryOf<S extends z.ZodType>(url: URL, schema: S) {
	const given = Object.fromEntries(
		[...url.searchParams].filter(([, value]) => value !== ""),
	) as Record<string, string>;
	return schema.safeParse(given);
}

function invalid(error: z.ZodError): Response {
	return json(
		{
			error: {
				code: "invalid",
				message: "The request has values that cannot be used.",
				fields: Object.fromEntries(
					error.issues.map((issue) => [issue.path.join(".") || "request", issue.message]),
				),
			},
		},
		422,
	);
}

/** A cursor names the last row of the page before: its sort value and id. */
function readCursor(cursor: string | undefined): { at: number; id: string } | null {
	if (!cursor) return null;
	const [at, id] = cursor.split("_", 2);
	const instant = Number(at);
	return Number.isSafeInteger(instant) && id ? { at: instant, id } : null;
}

/** A cursor of a list by day names the last row of the page before: its day and id. */
function readDayCursor(cursor: string | undefined): { day: Day; id: string } | null {
	if (!cursor) return null;
	const [day, id] = cursor.split("_", 2);
	return Day.safeParse(day).success && day && id ? { day, id } : null;
}

/** The page of `rows` to answer with: at most `perPage`, and the cursor of the next page, if one. */
function page<R>(rows: R[], perPage: number, cursorOf: (row: R) => string) {
	const shown = rows.slice(0, perPage);
	const last = shown.at(-1);
	return {
		data: shown,
		next_cursor: rows.length > perPage && last !== undefined ? cursorOf(last) : null,
	};
}

/** Whose rows the caller may read: the people a query is limited to, or null for everyone. */
function peopleOf(access: Access, asked: string | undefined): string[] | null | "none" {
	const scope = timeScopeOf(access);
	if (asked) return scope.everyone || scope.people.includes(asked) ? [asked] : "none";
	return scope.everyone ? null : scope.people;
}

// ── Names ────────────────────────────────────────────────────────────────────

async function namesOfPeople(ids: Iterable<string>): Promise<Map<string, string>> {
	const unique = [...new Set(ids)];
	if (unique.length === 0) return new Map();
	const rows = await drizzle(env.DB)
		.select({ id: users.id, name: users.name })
		.from(users)
		.where(among(users.id, unique));
	return new Map(rows.map((row) => [row.id, row.name]));
}

const ref = (id: string | null, names: Map<string, string>) =>
	id === null ? null : { id, name: names.get(id) ?? null };

/**
 * A client or project as another row names it: its id, name and code, null
 * when it has none (TS-115a). An id no longer found names nothing.
 */
const codedRef = (id: string | null, rows: Map<string, { name: string; code: string | null }>) =>
	id === null ? null : { id, name: rows.get(id)?.name ?? null, code: rows.get(id)?.code ?? null };

const iso = (date: Date | null) => (date === null ? null : date.toISOString());

// ── Me, people, clients, projects, tasks ────────────────────────────────────

async function me({ caller }: Call) {
	return json({
		user: { id: caller.user.id, name: caller.user.name },
		organisation: {
			id: caller.organisation.id,
			name: caller.organisation.name,
			slug: caller.organisation.slug,
			time_zone: caller.organisation.timeZone,
		},
		role: caller.role,
		manages_teams: caller.managesTeams,
		scopes: [...caller.scopes],
	});
}

async function listUsers({ caller, url }: Call) {
	const paging = queryOf(url, PageQuery);
	if (!paging.success) return invalid(paging.error);
	const perPage = paging.data.per_page;
	const cursor = paging.data.cursor;
	const people = peopleOf(caller.access, undefined);
	if (people === "none") return json({ data: [], next_cursor: null });
	// By id, the cursor the last id of the page before.
	const memberships = await caller.scope.memberships.select(
		(m) =>
			and(
				people === null ? undefined : among(m.userId, people),
				cursor ? gt(m.userId, cursor) : undefined,
			),
		{ orderBy: (m) => [asc(m.userId)], limit: perPage + 1 },
	);
	const rows = memberships.length
		? await drizzle(env.DB)
				.select({ id: users.id, name: users.name, email: users.email })
				.from(users)
				.where(
					among(
						users.id,
						memberships.map((m) => m.userId),
					),
				)
		: [];
	const byId = new Map(rows.map((row) => [row.id, row]));
	const administrator = isAdministrator(caller.role);
	const data = memberships.map((membership) => {
		const person = byId.get(membership.userId);
		return {
			id: membership.userId,
			name: person?.name ?? null,
			// An address is for those who administer people, as on Team.
			...(administrator ? { email: person?.email ?? null } : {}),
			role: membership.role,
			is_contractor: membership.isContractor,
		};
	});
	return json(page(data, perPage, (row) => row.id));
}

async function listClients({ caller }: Call) {
	if (!canSee(viewerOfCaller(caller), "clients")) {
		return forbidden("This token's maker is not shown Clients.");
	}
	const clients = await caller.scope.clients.select(undefined, { orderBy: (c) => [c.nameKey] });
	return json({
		data: clients.map((client) => ({
			id: client.id,
			name: client.name,
			code: client.code,
			archived: client.archivedAt !== null,
			currency: client.currency,
		})),
	});
}

async function listProjects({ caller }: Call) {
	const [projects, clients] = await Promise.all([
		caller.scope.projects.select(undefined, { orderBy: (p) => [p.nameKey] }),
		caller.scope.clients.select(),
	]);
	const clientById = new Map(clients.map((client) => [client.id, client]));
	const money = maySeeRates(caller.role);
	return json({
		data: projects.map((project) => ({
			id: project.id,
			name: project.name,
			code: project.code,
			client: hasClients(caller.organisation.workModel)
				? codedRef(project.clientId, clientById)
				: null,
			archived: project.archivedAt !== null,
			// Money is for those the pages show it to (docs/security.md, "Rates and money").
			...(money
				? {
						billing_type: project.billingType,
						rate_mode: project.rateMode,
						fee_minor: project.feeMinor,
						currency: project.currency,
						budget: {
							kind: project.budgetKind,
							amount: project.budgetAmount,
							resets_monthly: project.budgetResetsMonthly,
						},
					}
				: {}),
		})),
	});
}

async function listTasks({ caller }: Call) {
	const [tasks, links] = await Promise.all([
		caller.scope.tasks.select(undefined, { orderBy: (t) => [t.nameKey] }),
		caller.scope.projectTasks.select(),
	]);
	return json({
		data: tasks.map((task) => ({
			id: task.id,
			name: task.name,
			archived: task.archivedAt !== null,
			billable_by_default: task.billableByDefault,
			common: task.common,
			projects: links
				.filter((link) => link.taskId === task.id)
				.map((link) => ({ id: link.projectId, billable: link.billable })),
		})),
	});
}

const WorkPackagesQuery = z.object({ project_id: z.string().min(1).max(64).optional() });

/**
 * Each project's work packages (TS-115b), by project then code, archived ones
 * too: code, name, days, state and whether billable; the budget only to those
 * who see money, as a project's is.
 */
async function listWorkPackages({ caller, url }: Call) {
	const query = queryOf(url, WorkPackagesQuery);
	if (!query.success) return invalid(query.error);
	const { project_id } = query.data;
	const rows = await caller.scope.workPackages.select(
		project_id === undefined ? undefined : (w) => eq(w.projectId, project_id),
		{ orderBy: (w) => [w.projectId, w.codeKey] },
	);
	const money = maySeeRates(caller.role);
	return json({
		data: rows.map((wp) => ({
			id: wp.id,
			project_id: wp.projectId,
			code: wp.code,
			name: wp.name,
			starts_on: wp.startsOn,
			ends_on: wp.endsOn,
			state: wp.state,
			billable: wp.billable,
			archived: wp.archivedAt !== null,
			// An hours budget is shown to everyone who reads projects; fees, as money, to those who see rates.
			budget:
				wp.budgetKind === "none" || (wp.budgetKind === "fees" && !money)
					? null
					: { kind: wp.budgetKind, amount: wp.budgetAmount },
		})),
	});
}

// ── Project teams (TS-115c) ──────────────────────────────────────────────────

/**
 * What the caller may see and do of projects' teams, as a project's Team tab
 * and its actions allow (`teamTab`, `teamAction`): the whole team to owners,
 * admins, Finance, managers of teams and those who oversee the project (its
 * delivery managers, its client's account managers), and anyone else their
 * own stretches alone; owners, admins, the client's account managers (where
 * the organisation has clients) and its delivery managers manage the team,
 * and only the first three name its delivery managers.
 */
interface TeamPowers {
	/** Whether they see every project's whole team. */
	everyone: boolean;
	/** The projects whose whole team they see besides: every team they manage is among them. */
	overseen: ReadonlySet<string>;
	manages(project: { id: string; clientId: string | null }): boolean;
	namesLeads(project: { clientId: string | null }): boolean;
}

async function teamPowersOf(caller: TokenCaller, now: number): Promise<TeamPowers> {
	const showsClients = hasClients(caller.organisation.workModel);
	const [{ led, overseen }, managed] = await Promise.all([
		oversightOf(caller.scope, caller.user.id, dayOf(now, caller.organisation.timeZone)),
		showsClients ? managedClientIds(caller.scope, caller.user.id) : [],
	]);
	const clientOf = (project: { clientId: string | null }) =>
		showsClients ? project.clientId : null;
	return {
		everyone: isAdministrator(caller.role) || caller.role === "finance" || caller.managesTeams,
		overseen,
		manages: (project) =>
			mayManageTeam(caller.role, managed, clientOf(project), led.has(project.id)),
		namesLeads: (project) => mayNameDeliveryManagers(caller.role, managed, clientOf(project)),
	};
}

/** Whether `powers` show `stretch`: every stretch of a team seen whole, and one's own. */
function seesStretch(caller: TokenCaller, powers: TeamPowers, stretch: Assignment): boolean {
	return (
		powers.everyone || powers.overseen.has(stretch.projectId) || stretch.userId === caller.user.id
	);
}

/** Stretches as the API shows them: the person's name beside their id. */
async function stretchesOut(rows: Assignment[]): Promise<Json[]> {
	const names = await namesOfPeople(rows.map((row) => row.userId));
	return rows.map((row) => ({
		id: row.id,
		project_id: row.projectId,
		user: ref(row.userId, names),
		role: row.role,
		starts_on: row.startsOn,
		ends_on: row.endsOn,
		source: row.sourceKind,
	}));
}

/** The stretch `id` of this organisation, whoever may see it. */
async function stretchById(caller: TokenCaller, id: string) {
	const [row] = await caller.scope.projectMembers.select((m) => eq(m.id, id), { limit: 1 });
	return row;
}

/** What a refused change to a team answers, in the Team tab's words. */
function teamRefused(refusal: TeamProblem): Response {
	const status = refusal === "overlaps" || refusal === "has-time" ? 409 : 422;
	return problem(status, refusal.replaceAll("-", "_"), TEAM_PROBLEMS[refusal]);
}

const NOT_TEAM_MANAGER =
	"Owners, admins, the client's account managers and the project's delivery managers manage its team.";

/**
 * Why `caller` may not make a change to `project`'s team that touches a
 * delivery manager (`touchesLead`), or null when they may.
 */
function teamRefusal(
	powers: TeamPowers,
	project: { id: string; clientId: string | null },
	touchesLead: boolean,
): Response | null {
	if (!powers.manages(project)) return forbidden(NOT_TEAM_MANAGER);
	if (touchesLead && !powers.namesLeads(project)) return forbidden(NAMES_LEADS_ONLY);
	return null;
}

const ProjectMembersQuery = PageQuery.extend({
	project_id: z.string().min(1).max(64).optional(),
	user_id: z.string().min(1).max(64).optional(),
});

/**
 * The stretches of projects' teams the caller sees, by id: every one of a
 * team they see whole, and their own of any other. A project not of this
 * organisation answers 404.
 */
async function listProjectMembers({ caller, url, now }: Call) {
	const query = queryOf(url, ProjectMembersQuery);
	if (!query.success) return invalid(query.error);
	const { project_id, user_id, per_page: perPage, cursor } = query.data;
	if (project_id !== undefined) {
		const [project] = await caller.scope.projects.select((p) => eq(p.id, project_id), {
			limit: 1,
		});
		if (!project) return notFound();
	}
	const powers = await teamPowersOf(caller, now);
	const rows = await caller.scope.projectMembers.select(
		(m) => {
			const conditions: (SQL | undefined)[] = [];
			if (!powers.everyone) {
				conditions.push(or(among(m.projectId, powers.overseen), eq(m.userId, caller.user.id)));
			}
			if (project_id) conditions.push(eq(m.projectId, project_id));
			if (user_id) conditions.push(eq(m.userId, user_id));
			if (cursor) conditions.push(gt(m.id, cursor));
			return conditions.length ? and(...conditions) : undefined;
		},
		{ orderBy: (m) => [asc(m.id)], limit: perPage + 1 },
	);
	return json(page(await stretchesOut(rows), perPage, (row) => String(row.id)));
}

async function showProjectMember({ caller, id, now }: Call) {
	const stretch = await stretchById(caller, id);
	if (!stretch || !seesStretch(caller, await teamPowersOf(caller, now), stretch)) {
		return notFound();
	}
	const [shown] = await stretchesOut([stretch]);
	return json(shown);
}

/** The stretch `id` as the API shows it after a change, or 404 when it is gone. */
async function stretchAnswer(caller: TokenCaller, id: string, status = 200) {
	const stretch = await stretchById(caller, id);
	if (!stretch) return notFound();
	const [shown] = await stretchesOut([stretch]);
	return json(
		shown,
		status,
		status === 201 ? { Location: `${API_PATH}/project_members/${id}` } : {},
	);
}

const NewProjectMember = z
	.object({
		project_id: z.string().min(1).max(64),
		user_id: z.string().min(1).max(64),
		role: TeamRole,
		starts_on: Day,
		ends_on: Day.nullable().optional(),
	})
	.strict();

const ProjectMemberChange = z
	.object({ ends_on: Day.nullable().optional(), role: TeamRole.optional(), from: Day.optional() })
	.strict()
	.refine((body) => (body.ends_on === undefined) !== (body.role === undefined), {
		message: "Send `ends_on`, or `role` with `from`.",
	})
	.refine((body) => (body.role === undefined) === (body.from === undefined), {
		message: "Send `role` with `from`.",
		path: ["from"],
	});

/** Puts a person on a project's team for a stretch (TS-115c). */
async function createProjectMember({ caller, request, now }: Call) {
	const body = await bodyOf(request, NewProjectMember);
	if (!body.ok) return body.response;
	const { project_id, user_id, role, starts_on, ends_on } = body.data;
	const [project] = await caller.scope.projects.select((p) => eq(p.id, project_id), { limit: 1 });
	if (!project) return notFound();
	const refusal = teamRefusal(
		await teamPowersOf(caller, now),
		project,
		role === "delivery_manager",
	);
	if (refusal) return refusal;
	const change = await assignToTeam(
		caller.scope,
		{ userId: caller.user.id, source: "api" },
		{ projectId: project.id, userId: user_id, role, startsOn: starts_on, endsOn: ends_on ?? null },
	);
	if (change === null) return notFound();
	if (!change.ok) return teamRefused(change.problem);
	return stretchAnswer(caller, change.id, 201);
}

/**
 * The stretch `id` and its project, for a change: 404 when it is not of this
 * organisation, or the caller may not see it.
 */
async function stretchToChange(caller: TokenCaller, id: string, powers: TeamPowers) {
	const stretch = await stretchById(caller, id);
	if (!stretch || !seesStretch(caller, powers, stretch)) return null;
	const [project] = await caller.scope.projects.select((p) => eq(p.id, stretch.projectId), {
		limit: 1,
	});
	return project ? { stretch, project } : null;
}

/**
 * Ends a stretch, or changes its role from a day: from its first day or
 * before, the stretch's own; from a later day, it ends the day before and a
 * new stretch of the new role runs on, which the answer is.
 */
async function changeProjectMember({ caller, request, id, now }: Call) {
	const body = await bodyOf(request, ProjectMemberChange);
	if (!body.ok) return body.response;
	const powers = await teamPowersOf(caller, now);
	const found = await stretchToChange(caller, id, powers);
	if (!found) return notFound();
	const { stretch, project } = found;
	const { ends_on, role, from } = body.data;
	const refusal = teamRefusal(
		powers,
		project,
		stretch.role === "delivery_manager" || role === "delivery_manager",
	);
	if (refusal) return refusal;
	const actor = { userId: caller.user.id, source: "api" as const };
	const change = await changeStretch(
		caller.scope,
		actor,
		project.id,
		id,
		role !== undefined && from !== undefined ? { role, from } : { endsOn: ends_on ?? null },
	);
	if (change === null) return notFound();
	if (!change.ok) return teamRefused(change.problem);
	return stretchAnswer(caller, change.id);
}

/** Takes away a stretch put there in error: one in which its person tracked no time to the project. */
async function removeProjectMember({ caller, id, now }: Call) {
	const powers = await teamPowersOf(caller, now);
	const found = await stretchToChange(caller, id, powers);
	if (!found) return notFound();
	const { stretch, project } = found;
	const refusal = teamRefusal(powers, project, stretch.role === "delivery_manager");
	if (refusal) return refusal;
	const change = await removeStretch(
		caller.scope,
		{ userId: caller.user.id, source: "api" },
		project.id,
		id,
	);
	if (change === null) return notFound();
	if (!change.ok) return teamRefused(change.problem);
	return json(null, 204);
}

// ── Time shares (TS-116) ─────────────────────────────────────────────────────

/**
 * Who sees and sets time shares through the API, as the project's Team tab
 * and the Team page let them (TS-116, decision 78): owners and admins see
 * every share; anyone else their own, those of the people in teams they
 * manage, and every share on the projects they lead as delivery manager or
 * whose client they are account manager of. Owners, admins, the client's
 * account managers and the project's delivery managers set them.
 */
async function sharePowersOf(caller: TokenCaller, now: number) {
	const allocator = await allocatorOf(
		caller.scope,
		{ userId: caller.user.id, role: caller.role },
		dayOf(now, caller.organisation.timeZone),
	);
	return { allocator, sight: await shareSightOf(caller.scope, caller.access, allocator) };
}

/** A share as the API shows it: its amount in its unit, 2.5 days or 22.5 hours, and in words. */
function shareOut(share: Share): Json {
	return {
		id: share.id,
		user_id: share.userId,
		project_id: share.projectId,
		work_package_id: share.workPackageId,
		starts_on: share.startsOn,
		ends_on: share.endsOn,
		amount: share.amount / 100,
		unit: share.unit,
		amount_text: amountText(share),
	};
}

/** What a refused share answers, in the Team tab's words: one sharing a day with another is a conflict. */
function shareRefused(refusal: ShareProblem): Response {
	const status = refusal === "overlaps" ? 409 : 422;
	return problem(status, refusal.replaceAll("-", "_"), SHARE_PROBLEMS[refusal]);
}

const NOT_ALLOCATOR =
	"Owners, admins, the client's account managers and the project's delivery managers set its time shares.";

/**
 * An amount in its unit, 2.5 or 22.5, as the hundredths a share keeps. Whether
 * it is more than none and within the unit is `setShare`'s and `changeShare`'s
 * to say, so the answer is the Team tab's sentence.
 */
const ShareAmount = z
	.number()
	.finite()
	.refine((amount) => Math.abs(Math.round(amount * 100) - amount * 100) < 1e-6, {
		message: "Give the amount to two decimal places at most.",
	})
	.transform((amount) => Math.round(amount * 100));

const AllocationsQuery = PageQuery.extend({
	user_id: z.string().min(1).max(64).optional(),
	project_id: z.string().min(1).max(64).optional(),
	from: Day.optional(),
	to: Day.optional(),
}).refine(({ from, to }) => !from || !to || from <= to, "`to` is before `from`.");

/**
 * The time shares the caller sees, by id, of a person or a project where
 * asked, and that run on a day from `from` to `to` where given. A project not
 * of this organisation answers 404.
 */
async function listAllocations({ caller, url, now }: Call) {
	const query = queryOf(url, AllocationsQuery);
	if (!query.success) return invalid(query.error);
	const { user_id, project_id, from, to, per_page: perPage, cursor } = query.data;
	if (project_id !== undefined) {
		const [project] = await caller.scope.projects.select((p) => eq(p.id, project_id), {
			limit: 1,
		});
		if (!project) return notFound();
	}
	const { sight } = await sharePowersOf(caller, now);
	const rows = await caller.scope.allocations.select(
		(a) =>
			and(
				// Filtered here rather than after, so a page holds only shares the caller sees.
				sight.everyone
					? undefined
					: or(among(a.userId, sight.people), among(a.projectId, sight.projects)),
				user_id ? eq(a.userId, user_id) : undefined,
				project_id ? eq(a.projectId, project_id) : undefined,
				to ? lte(a.startsOn, to) : undefined,
				from ? or(isNull(a.endsOn), gte(a.endsOn, from)) : undefined,
				cursor ? gt(a.id, cursor) : undefined,
			),
		{ orderBy: (a) => [asc(a.id)], limit: perPage + 1 },
	);
	return json(page(rows.map(toShare).map(shareOut), perPage, (row) => String(row.id)));
}

async function showAllocation({ caller, id, now }: Call) {
	const share = await shareById(caller.scope, id);
	if (!share || !sees((await sharePowersOf(caller, now)).sight, share)) return notFound();
	return json(shareOut(share));
}

/** The share `id` as the API shows it after a change, or 404 when it is gone. */
async function shareAnswer(caller: TokenCaller, id: string, status = 200) {
	const share = await shareById(caller.scope, id);
	if (!share) return notFound();
	return json(
		shareOut(share),
		status,
		status === 201 ? { Location: `${API_PATH}/allocations/${id}` } : {},
	);
}

const NewAllocation = z
	.object({
		user_id: z.string().min(1).max(64),
		project_id: z.string().min(1).max(64),
		work_package_id: z.string().min(1).max(64).nullable().optional(),
		starts_on: Day,
		ends_on: Day.nullable().optional(),
		amount: ShareAmount,
		unit: AllocationUnit,
	})
	.strict();

const AllocationChange = z
	.object({
		ends_on: Day.nullable().optional(),
		amount: ShareAmount.optional(),
		unit: AllocationUnit.optional(),
		from: Day.optional(),
	})
	.strict()
	.refine((body) => (body.ends_on === undefined) !== (body.amount === undefined), {
		message: "Send `ends_on`, or `amount` with `unit`.",
	})
	.refine((body) => (body.amount === undefined) === (body.unit === undefined), {
		message: "Send `amount` with `unit`.",
		path: ["unit"],
	})
	.refine((body) => body.from === undefined || body.amount !== undefined, {
		message: "Send `from` with `amount`.",
		path: ["from"],
	});

/** Gives a person a time share of a project, or of one of its work packages (TS-116). */
async function createAllocation({ caller, request, now }: Call) {
	const body = await bodyOf(request, NewAllocation);
	if (!body.ok) return body.response;
	const { user_id, project_id, work_package_id, starts_on, ends_on, amount, unit } = body.data;
	const [project] = await caller.scope.projects.select((p) => eq(p.id, project_id), { limit: 1 });
	if (!project) return notFound();
	if (!mayAllocate((await sharePowersOf(caller, now)).allocator, project)) {
		return forbidden(NOT_ALLOCATOR);
	}
	const change = await setShare(
		caller.scope,
		{ userId: caller.user.id, source: "api" },
		{
			projectId: project.id,
			workPackageId: work_package_id ?? null,
			userId: user_id,
			startsOn: starts_on,
			endsOn: ends_on ?? null,
			amount,
			unit,
		},
	);
	if (change === null) return notFound();
	if (!change.ok) return shareRefused(change.problem);
	return shareAnswer(caller, change.id, 201);
}

/**
 * The share `id`, for a change: 404 when it is not of this organisation or
 * the caller does not see it, 403 when they see it but may not set the
 * project's shares.
 */
async function shareToChange(
	caller: TokenCaller,
	id: string,
	now: number,
): Promise<{ ok: true; share: Share } | { ok: false; response: Response }> {
	const share = await shareById(caller.scope, id);
	const { allocator, sight } = await sharePowersOf(caller, now);
	if (!share || !sees(sight, share)) return { ok: false, response: notFound() };
	const [project] = await caller.scope.projects.select((p) => eq(p.id, share.projectId), {
		limit: 1,
	});
	if (!project) return { ok: false, response: notFound() };
	if (!mayAllocate(allocator, project)) return { ok: false, response: forbidden(NOT_ALLOCATOR) };
	return { ok: true, share };
}

/**
 * Ends a share, or changes its amount from a day (its first day unless
 * given): from its first day or before, the share's own; from a later day,
 * it ends the day before and a new share of the new amount runs on, which
 * the answer is.
 */
async function changeAllocation({ caller, request, id, now }: Call) {
	const body = await bodyOf(request, AllocationChange);
	if (!body.ok) return body.response;
	const found = await shareToChange(caller, id, now);
	if (!found.ok) return found.response;
	const { share } = found;
	const { ends_on, amount, unit, from } = body.data;
	const change = await changeShare(
		caller.scope,
		{ userId: caller.user.id, source: "api" },
		id,
		amount !== undefined && unit !== undefined
			? { amount, unit, from: from ?? share.startsOn }
			: { endsOn: ends_on ?? null },
		share.projectId,
	);
	if (change === null) return notFound();
	if (!change.ok) return shareRefused(change.problem);
	return shareAnswer(caller, change.id);
}

/** Removes a share, all of its days. */
async function removeAllocation({ caller, id, now }: Call) {
	const found = await shareToChange(caller, id, now);
	if (!found.ok) return found.response;
	const change = await removeShare(
		caller.scope,
		{ userId: caller.user.id, source: "api" },
		id,
		found.share.projectId,
	);
	if (change === null) return notFound();
	if (!change.ok) return shareRefused(change.problem);
	return json(null, 204);
}

// ── Time entries ─────────────────────────────────────────────────────────────

/** What the API reads of a time entry. */
interface EntryRow {
	id: string;
	userId: string;
	projectId: string;
	taskId: string | null;
	workPackageId: string | null;
	description: string | null;
	startedAt: Date;
	endedAt: Date | null;
	billable: boolean;
	overtime: boolean;
	importId: string | null;
	createdAt: Date;
	updatedAt: Date;
	spentOn: string;
}

/** Entries as the API shows them: names beside ids, their stored day, and descriptions only with the scope. */
async function entriesOut(caller: TokenCaller, entries: EntryRow[], now: number): Promise<Json[]> {
	const packageIds = new Set(entries.flatMap((e) => (e.workPackageId ? [e.workPackageId] : [])));
	const [people, projects, clients, tasks, packages] = await Promise.all([
		namesOfPeople(entries.map((e) => e.userId)),
		// Each project once: a page of 101 entries on one project is one id, not 101.
		caller.scope.projects.select((p) => among(p.id, new Set(entries.map((e) => e.projectId)))),
		caller.scope.clients.select(),
		caller.scope.tasks.select(),
		packageIds.size === 0 ? [] : caller.scope.workPackages.select((w) => among(w.id, packageIds)),
	]);
	const packageById = new Map(packages.map((wp) => [wp.id, wp]));
	const projectById = new Map(projects.map((p) => [p.id, p]));
	const clientById = new Map(clients.map((c) => [c.id, c]));
	const taskNames = new Map(tasks.map((t) => [t.id, t.name]));
	const describe = caller.scopes.has("descriptions:read");
	return entries.map((entry) => {
		const project = projectById.get(entry.projectId);
		const end = entry.endedAt?.getTime() ?? now;
		return {
			id: entry.id,
			user: ref(entry.userId, people),
			project: codedRef(entry.projectId, projectById),
			client:
				hasClients(caller.organisation.workModel) && project?.clientId
					? codedRef(project.clientId, clientById)
					: null,
			task: ref(entry.taskId, taskNames),
			work_package_id: entry.workPackageId,
			work_package: codedRef(entry.workPackageId, packageById),
			spent_date: entry.spentOn,
			started_at: iso(entry.startedAt),
			ended_at: iso(entry.endedAt),
			running: entry.endedAt === null,
			hours: Math.round(((end - entry.startedAt.getTime()) / 3_600_000) * 100) / 100,
			overtime: entry.overtime,
			billable: entry.billable,
			...(describe ? { description: entry.description } : {}),
			import_id: entry.importId,
			created_at: iso(entry.createdAt),
			updated_at: iso(entry.updatedAt),
		};
	});
}

async function listEntries({ caller, url, now }: Call) {
	const range = queryOf(url, RangeQuery);
	const paging = queryOf(url, PageQuery);
	if (!range.success) return invalid(range.error);
	if (!paging.success) return invalid(paging.error);
	const { from, to, user_id, project_id } = range.data;
	if (from && to && (Date.parse(to) - Date.parse(from)) / 86_400_000 >= MAX_RANGE_DAYS) {
		return problem(422, "invalid", `A range is at most ${MAX_RANGE_DAYS} days.`);
	}
	const people = peopleOf(caller.access, user_id);
	if (people === "none") return json({ data: [], next_cursor: null });
	const cursor = readCursor(paging.data.cursor);
	const perPage = paging.data.per_page;
	const entries = await caller.scope.timeEntries.select(
		(e) => {
			const conditions: (SQL | undefined)[] = [];
			if (people !== null) conditions.push(among(e.userId, people));
			if (project_id) conditions.push(eq(e.projectId, project_id));
			// Each entry's own day, stored in its person's zone (TS-111).
			if (from) conditions.push(gte(e.spentOn, from));
			if (to) conditions.push(lte(e.spentOn, to));
			if (cursor) {
				conditions.push(
					or(
						lt(e.startedAt, new Date(cursor.at)),
						and(eq(e.startedAt, new Date(cursor.at)), lt(e.id, cursor.id)),
					),
				);
			}
			return conditions.length ? and(...conditions) : undefined;
		},
		{ orderBy: (e) => [desc(e.startedAt), desc(e.id)], limit: perPage + 1 },
	);
	const shown = await entriesOut(caller, entries, now);
	return json(
		page(shown, perPage, (row) => `${Date.parse(String(row.started_at))}_${String(row.id)}`),
	);
}

/** The entry `id`, when the caller may see it; null otherwise, which answers 404 alike. */
async function visibleEntry(caller: TokenCaller, id: string) {
	const [entry] = await caller.scope.timeEntries.select((e) => eq(e.id, id), { limit: 1 });
	if (!entry) return null;
	const people = peopleOf(caller.access, entry.userId);
	return people === "none" ? null : entry;
}

async function showEntry({ caller, id, now }: Call) {
	const entry = await visibleEntry(caller, id);
	if (!entry) return notFound();
	const [shown] = await entriesOut(caller, [entry], now);
	return json(shown);
}

const Description = z.string().trim().max(2000).nullable().optional();

const NewEntry = z
	.object({
		user_id: z.string().max(64).optional(),
		project_id: z.string().min(1).max(64),
		task_id: z.string().min(1).max(64).optional(),
		/** The work package (TS-115b): required while the project has an open one. */
		work_package_id: z.string().min(1).max(64).nullable().optional(),
		spent_date: Day.optional(),
		started_at: z.iso.datetime({ offset: true }).optional(),
		hours: z.number().positive().max(24).optional(),
		description: Description,
		/** Whether the hours are overtime (TS-095): held to the organisation's rules, as on the Timesheet. */
		overtime: z.boolean().optional(),
	})
	.strict()
	.refine((body) => body.spent_date !== undefined || body.started_at !== undefined, {
		message: "Give `spent_date` or `started_at`.",
		path: ["spent_date"],
	})
	.refine((body) => body.hours !== undefined, { message: "Give `hours`.", path: ["hours"] });

const EntryChange = z
	.object({
		project_id: z.string().min(1).max(64).optional(),
		task_id: z.string().min(1).max(64).optional(),
		/** Left out, the entry keeps its work package; null takes it off. */
		work_package_id: z.string().min(1).max(64).nullable().optional(),
		started_at: z.iso.datetime({ offset: true }).optional(),
		ended_at: z.iso.datetime({ offset: true }).optional(),
		hours: z.number().positive().max(24).optional(),
		description: Description,
		overtime: z.boolean().optional(),
	})
	.strict()
	.refine((body) => !(body.ended_at && body.hours), {
		message: "Give `ended_at` or `hours`, not both.",
		path: ["hours"],
	});

/** The request's JSON body, checked against `schema`; or the answer to give instead. */
async function bodyOf<S extends z.ZodType>(
	request: Request,
	schema: S,
): Promise<{ ok: true; data: z.output<S> } | { ok: false; response: Response }> {
	if (!request.headers.get("Content-Type")?.toLowerCase().includes("application/json")) {
		return {
			ok: false,
			response: problem(415, "unsupported_media_type", "Send the body as application/json."),
		};
	}
	const text = await request.text();
	if (text.length > 16 * 1024) {
		return { ok: false, response: problem(413, "too_large", "A body is at most 16 KB.") };
	}
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		return { ok: false, response: problem(400, "bad_json", "The body is not JSON.") };
	}
	const parsed = schema.safeParse(raw);
	return parsed.success
		? { ok: true, data: parsed.data }
		: { ok: false, response: invalid(parsed.error) };
}

/**
 * What a refused write answers, by why the Timesheet functions refused it, in
 * the Timesheet's words (TR-18c); a refusal that says why itself (a day's
 * limit, TS-090; a full day; an invoice, TR-09) says so here too.
 */
function refused(refusal: { reason: string; message?: string }): Response {
	const { reason, message } = refusal;
	switch (reason) {
		case "not-found":
			return notFound();
		case "locked":
			return problem(409, "locked", REFUSAL_SENTENCES.locked);
		case "invoiced":
			return problem(409, "invoiced", message ?? "That entry is on an invoice.");
		case "ahead":
			return problem(422, "invalid", REFUSAL_SENTENCES.ahead);
		case "too-long":
			return problem(422, "invalid", REFUSAL_SENTENCES["too-long"]);
		case "running":
			return problem(409, "running", "A running entry is changed by stopping its timer.");
		case "ends-before-start":
			return problem(422, "invalid", "An entry ends after it starts.");
		case "no-project":
			return problem(422, "invalid", "Choose an active project of this organisation.");
		case "no-work-package":
			return problem(422, "work_package_required", WORK_PACKAGE_REFUSALS["no-work-package"]);
		case "work-package-closed":
			return problem(409, "work_package_closed", WORK_PACKAGE_REFUSALS["work-package-closed"]);
		case "not-assigned":
			return problem(403, "not_assigned", TEAM_REFUSAL);
		default:
			return problem(422, "invalid", message ?? `The entry was not written: ${reason}.`);
	}
}

/** After a write, an organisation's webhooks hear of it now rather than at the next minute. */
async function tellWebhooks(caller: TokenCaller, now: number) {
	const [active] = await caller.scope.webhooks.select((w) => eq(w.active, true), { limit: 1 });
	if (active) inBackground(dispatchWebhooks({ organisations: [caller.organisation.id], now }));
}

/** Hours that round to no minutes write nothing (TR-13). */
const NO_MINUTES = "`hours` is less than a minute.";

async function createEntry({ caller, request, now }: Call) {
	const body = await bodyOf(request, NewEntry);
	if (!body.ok) return body.response;
	const {
		user_id,
		project_id,
		task_id,
		work_package_id,
		spent_date,
		started_at,
		hours,
		description,
		overtime,
	} = body.data;
	// Nobody changes anybody's entries but their own (decision 25), on a page or here.
	if (user_id !== undefined && user_id !== caller.user.id) {
		return forbidden("A token adds its maker's own time, and nobody else's.");
	}
	const zone = zoneOfCaller(caller);
	const startedAt = started_at === undefined ? undefined : Date.parse(started_at);
	const day = startedAt === undefined ? (spent_date as Day) : dayOf(startedAt, zone);
	if (spent_date !== undefined && spent_date !== day) {
		return problem(422, "invalid", "`started_at` is not on `spent_date`.");
	}
	const minutes = Math.round((hours ?? 0) * 60);
	if (minutes === 0) return problem(422, "invalid", NO_MINUTES);
	// The task travels to the Timesheet's own rules where they take one (TS-067).
	const dayHours = {
		projectId: project_id,
		taskId: task_id,
		workPackageId: work_package_id ?? null,
		description: description?.length ? description : null,
		day,
		minutes,
		startedAt,
		zone,
		now,
		overtime,
		// While the organisation works at sites, the entry is at its project's only site (TS-140).
		site: caller.organisation.sites ? {} : undefined,
	};
	const written = await addHours(caller.scope, caller.user.id, dayHours, "api");
	if (!written.ok) return refused(written);
	await tellWebhooks(caller, now);
	const [shown] = await entriesOut(caller, [written.entry as EntryRow], now);
	return json(shown, 201, {
		Location: `${API_PATH}/time_entries/${written.entry?.id ?? ""}`,
	});
}

async function changeEntry({ caller, request, id, now }: Call) {
	const body = await bodyOf(request, EntryChange);
	if (!body.ok) return body.response;
	const entry = await visibleEntry(caller, id);
	if (!entry) return notFound();
	if (entry.userId !== caller.user.id) {
		return forbidden("A token changes its maker's own entries, and nobody else's.");
	}
	if (entry.endedAt === null) return refused({ reason: "running" });
	const {
		project_id,
		task_id,
		work_package_id,
		started_at,
		ended_at,
		hours,
		description,
		overtime,
	} = body.data;
	const startedAt = started_at === undefined ? entry.startedAt.getTime() : Date.parse(started_at);
	const length = entry.endedAt.getTime() - entry.startedAt.getTime();
	if (hours !== undefined && Math.round(hours * 60) === 0) {
		return problem(422, "invalid", NO_MINUTES);
	}
	const endedAt =
		ended_at !== undefined
			? Date.parse(ended_at)
			: hours !== undefined
				? startedAt + Math.round(hours * 60) * 60_000
				: startedAt + length;
	const span = {
		projectId: project_id ?? entry.projectId,
		taskId: task_id,
		workPackageId: work_package_id,
		description:
			description === undefined ? entry.description : description?.length ? description : null,
		startedAt,
		endedAt,
		overtime,
		// Times the caller named are theirs; `hours` alone states a length (TS-151).
		timesNamed: started_at !== undefined || ended_at !== undefined,
		// Moved to another project, the entry is at that project's only site (TS-140).
		site: caller.organisation.sites ? {} : undefined,
	};
	const written = await editEntry(
		caller.scope,
		caller.user.id,
		zoneOfCaller(caller),
		id,
		span,
		now,
		"api",
	);
	if (!written.ok) return refused(written);
	await tellWebhooks(caller, now);
	return showEntry({ caller, request, url: new URL(request.url), id, now });
}

async function removeEntry({ caller, id, now }: Call) {
	const entry = await visibleEntry(caller, id);
	if (!entry) return notFound();
	if (entry.userId !== caller.user.id) {
		return forbidden("A token deletes its maker's own entries, and nobody else's.");
	}
	const written = await deleteEntry(caller.scope, caller.user.id, id, "api");
	if (!written.ok) return refused(written);
	await tellWebhooks(caller, now);
	return json(null, 204);
}

// ── Work days (TS-097) ───────────────────────────────────────────────────────

/** Each day's work as the person's schedule sets it: required `from` and `to`, at most 62 days. */
const WorkDaysQuery = z
	.object({ from: Day, to: Day, user_id: z.string().min(1).max(64).optional() })
	.refine(({ from, to }) => from <= to, "`to` is before `from`.");

/** The longest range of work days one request may ask for. */
const MAX_WORK_DAYS = 62;

/**
 * The days of the people whose time the maker may see (their own, else the
 * user asked for): each with the schedule in force that day, its start,
 * finish and break, and the minutes expected after public holidays and
 * approved leave, as the Timesheet holds them. Leave is named as the live
 * status names it, without its kind.
 */
async function listWorkDays({ caller, url }: Call) {
	const query = queryOf(url, WorkDaysQuery);
	if (!query.success) return invalid(query.error);
	const { from, to, user_id } = query.data;
	if (daysFrom(from, to).length > MAX_WORK_DAYS) {
		return problem(422, "invalid", `A range of work days is at most ${MAX_WORK_DAYS} days.`);
	}
	const asked = peopleOf(caller.access, user_id ?? caller.user.id);
	if (asked === "none" || asked === null) return json({ data: [] });
	// A person who has left keeps their leave (TS-150); only owners and admins read it.
	const people = isAdministrator(caller.access.role)
		? asked
		: (await caller.scope.memberships.select((m) => among(m.userId, asked))).map((m) => m.userId);
	if (people.length === 0) return json({ data: [] });
	const context = await leaveContext(caller.scope, people, from, to);
	const days = daysFrom(from, to);
	return json({
		data: people.flatMap((userId) => {
			const calendar = calendarOf(context, userId);
			return days.map((day) => {
				const status = dayStatus(calendar, day);
				const scheduled = calendar.timetable(day);
				return {
					user_id: userId,
					date: day,
					schedule: { id: scheduled.scheduleId, name: scheduled.scheduleName },
					kind: status.is.kind,
					half_day: status.is.kind === "leave" && status.is.halves === 1,
					start: scheduled.worked ? clockTime(scheduled.worked.start) : null,
					finish: scheduled.worked ? clockTime(scheduled.worked.finish) : null,
					break_minutes: scheduled.worked?.breakMinutes ?? null,
					scheduled_minutes: scheduled.minutes,
					expected_minutes: status.expectedMinutes,
				};
			});
		}),
	});
}

// ── Leave, expenses, invoices ────────────────────────────────────────────────

async function listLeave({ caller, url }: Call) {
	const range = queryOf(url, RangeQuery);
	const paging = queryOf(url, PageQuery);
	if (!range.success) return invalid(range.error);
	if (!paging.success) return invalid(paging.error);
	const { from, to, user_id } = range.data;
	const perPage = paging.data.per_page;
	const cursor = readDayCursor(paging.data.cursor);
	// Everyone sees that a colleague is on leave, as the live status says; the
	// kind, and requests not yet approved, only where the pages show them. A
	// person who has left keeps their leave as the organisation's record
	// (TS-150): only owners and admins read it, as on Reports › Leave.
	const leaversToo = isAdministrator(caller.access.role);
	// By the day each starts, then id; the cursor the last of the page before.
	const requests = await caller.scope.leaveRequests.select(
		(l) =>
			and(
				user_id ? eq(l.userId, user_id) : undefined,
				to ? lte(l.startsOn, to) : undefined,
				from ? gte(l.endsOn, from) : undefined,
				or(eq(l.status, "approved"), eq(l.userId, caller.user.id)),
				leaversToo
					? undefined
					: sql`${l.userId} in (select user_id from memberships where organisation_id = ${caller.scope.organisationId})`,
				cursor
					? or(gt(l.startsOn, cursor.day), and(eq(l.startsOn, cursor.day), gt(l.id, cursor.id)))
					: undefined,
			),
		{ orderBy: (l) => [asc(l.startsOn), asc(l.id)], limit: perPage + 1 },
	);
	const [people, kinds] = await Promise.all([
		namesOfPeople(requests.map((r) => r.userId)),
		caller.scope.leaveKinds.select(),
	]);
	const kindNames = new Map(kinds.map((kind) => [kind.id, kind.name]));
	const rows = requests.map((request) => ({
		id: request.id,
		user: ref(request.userId, people),
		kind: maySeeLeaveKindOf(caller.access, request.userId) ? ref(request.kindId, kindNames) : null,
		starts_on: request.startsOn,
		ends_on: request.endsOn,
		starts_half: request.startsHalf,
		ends_half: request.endsHalf,
		status: request.status,
	}));
	return json(page(rows, perPage, (row) => `${row.starts_on}_${row.id}`));
}

async function listExpenses({ caller, url }: Call) {
	const range = queryOf(url, RangeQuery);
	const paging = queryOf(url, PageQuery);
	if (!range.success) return invalid(range.error);
	if (!paging.success) return invalid(paging.error);
	const { from, to, user_id, project_id } = range.data;
	if (user_id && !maySeeExpensesOf(caller.access, user_id)) {
		return json({ data: [], next_cursor: null });
	}
	const people = peopleOf(caller.access, user_id);
	if (people === "none") return json({ data: [], next_cursor: null });
	const perPage = paging.data.per_page;
	const cursor = paging.data.cursor;
	const expenses = await caller.scope.expenses.select(
		(x) =>
			and(
				people === null ? undefined : among(x.userId, people),
				project_id ? eq(x.projectId, project_id) : undefined,
				from ? gte(x.spentOn, from) : undefined,
				to ? lte(x.spentOn, to) : undefined,
				cursor ? lt(x.id, cursor) : undefined,
			),
		{ orderBy: (x) => [desc(x.id)], limit: perPage + 1 },
	);
	const [names, projects, categories] = await Promise.all([
		namesOfPeople(expenses.map((x) => x.userId)),
		caller.scope.projects.select(),
		caller.scope.expenseCategories.select(),
	]);
	const projectById = new Map(projects.map((p) => [p.id, p]));
	const categoryNames = new Map(categories.map((c) => [c.id, c.name]));
	const describe = caller.scopes.has("descriptions:read");
	const rows = expenses
		.filter((x) => maySeeExpensesOf(caller.access, x.userId))
		.map((x) => ({
			id: x.id,
			user: ref(x.userId, names),
			project: codedRef(x.projectId, projectById),
			category: ref(x.categoryId, categoryNames),
			spent_on: x.spentOn,
			amount_minor: x.amountMinor,
			currency: x.currency,
			billable: x.billable,
			reimbursable: x.reimbursable,
			...(describe ? { notes: x.notes } : {}),
			has_receipt: x.receiptKey !== null,
			created_at: iso(x.createdAt),
		}));
	return json(page(rows, perPage, (row) => row.id));
}

async function listInvoices({ caller, url }: Call) {
	if (!mayInvoice(caller.role)) return forbidden("This token's maker does not see invoices.");
	const paging = queryOf(url, PageQuery);
	if (!paging.success) return invalid(paging.error);
	const perPage = paging.data.per_page;
	const cursor = paging.data.cursor;
	const [invoices, clients] = await Promise.all([
		caller.scope.invoices.select((i) => (cursor ? lt(i.id, cursor) : undefined), {
			orderBy: (i) => [desc(i.id)],
			limit: perPage + 1,
		}),
		caller.scope.clients.select(),
	]);
	const clientById = new Map(clients.map((c) => [c.id, c]));
	const rows = invoices.map((invoice) => ({
		id: invoice.id,
		number: invoice.number,
		client: codedRef(invoice.clientId, clientById),
		status: invoice.status,
		currency: invoice.currency,
		issued_on: invoice.issuedOn,
		due_on: invoice.dueOn,
		subject: invoice.subject,
		subtotal_minor: invoice.subtotalMinor,
		discount_minor: invoice.discountMinor,
		tax_minor: invoice.taxMinor,
		total_minor: invoice.totalMinor,
		sent_at: iso(invoice.sentAt),
		voided_at: iso(invoice.voidedAt),
		created_at: iso(invoice.createdAt),
	}));
	return json(page(rows, perPage, (row) => row.id));
}

/** The entry `id` as the API shows it to `caller`, for a webhook's delivery; null when they may not see it. */
export async function entryAsApiShows(
	caller: TokenCaller,
	id: string,
	now: number,
): Promise<Json | null> {
	const entry = await visibleEntry(caller, id);
	if (!entry) return null;
	const [shown] = await entriesOut(caller, [entry], now);
	return shown ?? null;
}
