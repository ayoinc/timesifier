import type { Role } from "./roles";

/**
 * Whose time a member of an organisation may see, change and decide on
 * (docs/security.md, "Whose time"), and who may see money (docs/security.md,
 * "Rates and money"). The destinations a person is shown are `canSee` in
 * `app/shell/destinations.ts`; these are the rules inside them.
 *
 * - A person sees, adds and changes their own entries and expenses, and
 *   submits and withdraws their own periods.
 * - An owner or admin sees everyone's time and decides everyone's periods
 *   but their own (D5, decision 47), and alone reopens an approved period. They change
 *   nobody's entries but their own (decision 25).
 * - Finance (TS-064) sees everyone's time and expenses, every rate and every
 *   amount, and runs Bill. It decides no period unless it manages a team, and
 *   administers no people.
 * - A manager sees the time of the members of the teams they manage, and
 *   decides those members' periods but never their own (TS-047). They change
 *   nobody's entries but their own (TS-038). A manager sees no rate.
 *
 * Nothing here reads the database: `accessOf` in `access.server.ts` gathers
 * what these rules take, on every request.
 */

/** What decides whose time a person may reach in one organisation. */
export interface Access {
	userId: string;
	role: Role;
	/** The people in the teams they manage; empty for a person who manages none. */
	managed: ReadonlySet<string>;
}

/** Whether `role` is an owner or an admin: the people who look after the whole organisation. */
export function isAdministrator(role: Role): boolean {
	return role === "owner" || role === "admin";
}

/** Whether `role` is Finance. */
export function isFinance(role: Role): boolean {
	return role === "finance";
}

/**
 * Whether `role` sees money: rates, costs, amounts, invoices, estimates and
 * profitability. Owners, admins and Finance, never a manager as such (owner's
 * decision, TS-064). A page leaves the amounts out of what it sends to anyone
 * else; it does not hide them in the browser.
 */
export function maySeeRates(role: Role): boolean {
	return isAdministrator(role) || isFinance(role);
}

/** Whether `role` may set billable and cost rates, the organisation's currency and the taxes. */
export function mayManageRates(role: Role): boolean {
	return maySeeRates(role);
}

/** Whether `role` may make, send and record payments on invoices and estimates. */
export function mayInvoice(role: Role): boolean {
	return maySeeRates(role);
}

/**
 * Whether `role` may create, rename, archive and restore clients, and give a
 * project its client. Finance is shown Clients, to invoice them, and changes
 * none (docs/security.md, "Destinations by role").
 */
export function mayManageClients(role: Role): boolean {
	return isAdministrator(role);
}

/** Whether `role` may create, change and archive tasks and tags. */
export function mayManageTasks(role: Role): boolean {
	return isAdministrator(role);
}

/** Whether `role` may make API tokens, webhooks and imports, and move the lock date. */
export function mayManageIntegrations(role: Role): boolean {
	return isAdministrator(role);
}

/** Whether `access` may see the entries, totals and periods of `personId`. */
export function maySeeTimeOf(access: Access, personId: string): boolean {
	return personId === access.userId || maySeeRates(access.role) || access.managed.has(personId);
}

/** Whether `access` may see the expenses of `personId`: whoever may see their time. */
export function maySeeExpensesOf(access: Access, personId: string): boolean {
	return maySeeTimeOf(access, personId);
}

/** Whether `access` may add, change or delete expenses of `personId`: their own alone, as with time. */
export function mayChangeExpensesOf(access: Access, personId: string): boolean {
	return personId === access.userId;
}

/** Whether `access` may add, change or delete entries of `personId`: their own alone. */
export function mayChangeTimeOf(access: Access, personId: string): boolean {
	return personId === access.userId;
}

/**
 * Whether `access` may approve or return a period of `personId`: an owner or
 * admin, or a manager of a team the person is in, and never the person
 * themselves, whatever their role (D5, decision 47). A week nobody else may
 * decide is approved by the system as it is submitted.
 */
export function mayDecidePeriodOf(access: Access, personId: string): boolean {
	if (personId === access.userId) return false;
	return isAdministrator(access.role) || access.managed.has(personId);
}

/**
 * Whether `access` may approve or return a part of `personId`'s week
 * (TS-117, decision 79). The line part (`projectId` null) as a whole week:
 * `mayDecidePeriodOf`. A project part: an owner or admin, or a delivery
 * manager of that project in the week, `leads` holding the projects whose
 * delivery manager `access` is then. Never the person themselves, whatever
 * their role (D5, decision 47): a delivery manager's own time on their
 * project goes to another delivery manager of it, or to an owner or admin.
 */
export function mayDecidePartOf(
	access: Access,
	personId: string,
	projectId: string | null,
	leads: ReadonlySet<string>,
): boolean {
	if (projectId === null) return mayDecidePeriodOf(access, personId);
	if (personId === access.userId) return false;
	return isAdministrator(access.role) || leads.has(projectId);
}

/** Whether `access` may reopen an approved period: an owner or admin alone (TS-047). */
export function mayReopenPeriods(access: Access): boolean {
	return isAdministrator(access.role);
}

/**
 * Whether `access` may approve or refuse a request for leave of `personId`
 * (TS-061): an owner or admin, or a manager of a team the person is in, and
 * never the person themselves, whatever their role.
 */
export function mayDecideLeaveOf(access: Access, personId: string): boolean {
	if (personId === access.userId) return false;
	return isAdministrator(access.role) || access.managed.has(personId);
}

/**
 * Whether `access` may approve a request for days that the people
 * `refusedBy` refused before (D5, decision 47): an owner or admin may, and
 * so may the one who refused; any other manager may not, so that a request
 * refused by one manager is not asked of the next.
 */
export function mayApproveAfterRefusals(access: Access, refusedBy: readonly string[]): boolean {
	return isAdministrator(access.role) || refusedBy.every((id) => id === access.userId);
}

/**
 * Whether `access` may cancel an approved request of `personId`: an owner or
 * admin alone, and never on their own leave. When is the request's own rule:
 * leave that has begun may be cancelled while its days are open (TR-04).
 */
export function mayCancelLeaveOf(access: Access, personId: string): boolean {
	return personId !== access.userId && isAdministrator(access.role);
}

/**
 * Whether `access` may see which kind of leave `personId` is on. Everyone in
 * the organisation sees that a colleague is on leave; the person, the
 * managers of their teams, owners and admins also see the kind. Finance does
 * not: it sees everyone's time for billing, and a kind such as sick leave is
 * none of its business.
 */
export function maySeeLeaveKindOf(access: Access, personId: string): boolean {
	return personId === access.userId || isAdministrator(access.role) || access.managed.has(personId);
}

/** Whether `access` may set the working week, the kinds of leave and the public holidays. */
export function mayManageLeavePolicy(access: Access): boolean {
	return isAdministrator(access.role);
}

/**
 * Whose time a list or a report for `access` may hold: everyone's, or the
 * people named. A query passes the people to SQL; it never filters afterwards.
 */
export type TimeScope = { everyone: true } | { everyone: false; people: string[] };

export function timeScopeOf(access: Access): TimeScope {
	if (maySeeRates(access.role)) return { everyone: true };
	return { everyone: false, people: [...new Set([access.userId, ...access.managed])] };
}

/**
 * Whose records in the activity log `access` may read: everyone's for an
 * owner, admin or Finance; their own and their managed people's for a
 * manager; their own for anyone else. Organisation-level records, which are
 * about nobody's time, are read by owners, admins and Finance alone.
 */
export function activityScopeOf(access: Access): TimeScope {
	return timeScopeOf(access);
}

/**
 * Whether `access` may read `personId`'s contracts (TS-098a): their kind,
 * dates, job title, schedule, overtime method and leave days. Their own; every
 * contract, for owners, admins and Finance; the people of the teams they
 * manage, for a manager. Nobody else learns there is one.
 */
export function maySeeContractOf(access: Access, personId: string): boolean {
	return access.userId === personId || maySeeRates(access.role) || access.managed.has(personId);
}

/**
 * Whether `access` may read the pay in `personId`'s contracts: the amount, the
 * multipliers and the works number. Their own, and owners, admins and
 * Finance, as with any rate: never a manager as such.
 */
export function maySeePayOf(access: Access, personId: string): boolean {
	return access.userId === personId || maySeeRates(access.role);
}

/**
 * Whether `access` may give, change and end `personId`'s contracts: owners
 * and admins, and never their own while `others` owners or admins could
 * (contracts-model.md section 6, D5's rule for approvals). A sole owner
 * changes their own, and the page says so.
 */
export function mayChangeContractOf(access: Access, personId: string, others: number): boolean {
	return isAdministrator(access.role) && (access.userId !== personId || others === 0);
}

/**
 * Whether `access` may accept `personId`'s expenses for payroll (TS-098e):
 * Finance, owners and admins, and never their own while `others` of them
 * could, as with contracts. With nobody else, their own is accepted alone.
 */
export function mayAcceptForPayroll(access: Access, personId: string, others: number): boolean {
	return maySeeRates(access.role) && (access.userId !== personId || others === 0);
}

/**
 * Whether `access` may read `personId`'s working time (TS-152, compliance
 * §5): their findings, averages and the days whose times were not recorded.
 * Their own; everybody's, for owners and admins; the people of the teams they
 * manage, for a manager. Finance as such never: it runs payroll without it.
 */
export function maySeeWorkingTimeOf(access: Access, personId: string): boolean {
	return access.userId === personId || isAdministrator(access.role) || access.managed.has(personId);
}

/** Whose working time Team › Working time lists for `access`: everyone's, or the people of their teams. */
export function workingTimeScopeOf(access: Access): TimeScope {
	if (isAdministrator(access.role)) return { everyone: true };
	return { everyone: false, people: [...access.managed] };
}

/**
 * Whose working time `access` may read, as `maySeeWorkingTimeOf` says, for a
 * query to take to SQL: everyone's for owners and admins; their own and their
 * teams' people's for anyone else. The activity log reads working time records
 * by it (`WORKING_TIME_SUBJECT_TYPES`), so Finance as such reads only its own.
 */
export function workingTimeReadOf(access: Access): TimeScope {
	if (isAdministrator(access.role)) return { everyone: true };
	return { everyone: false, people: [...new Set([access.userId, ...access.managed])] };
}

/**
 * Whether `access` may explain or acknowledge `personId`'s finding (TS-152,
 * compliance §5): owners and admins, and a manager for the people of their
 * teams; never their own while `others` owners or admins could, as with a
 * contract. A sole owner decides their own, and its record says so.
 */
export function mayDecideFindingOf(access: Access, personId: string, others: number): boolean {
	const reaches = isAdministrator(access.role) || access.managed.has(personId);
	return reaches && (access.userId !== personId || (others === 0 && isAdministrator(access.role)));
}
