import { env } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import {
	among,
	keepsBillingColumn,
	type OrganisationScope,
	organisationScope,
	organisations,
	users,
} from "~/db";
import type { Access } from "~/organisations/access";
import { Role } from "~/organisations/roles";
import type { Viewer } from "~/shell/destinations";
import { hasClients, WorkModel } from "~/workspace/work-model";

/**
 * Who something that arrives without a session acts as (TS-081, TS-087,
 * TS-089): the person who made the API token, the webhook or the calendar
 * feed, with their role and teams as they are now. Each request reads them
 * again, so a token whose maker is made a member reaches what a member
 * reaches, and one whose maker has left reaches nothing.
 */
export interface Caller {
	scope: OrganisationScope;
	organisation: {
		id: string;
		name: string;
		slug: string;
		timeZone: string;
		weekStartsOn: number;
		/** How it works (TS-115a): client projects, internal work or both. */
		workModel: WorkModel;
		internalTerm: string;
		/** Whether its Invoices and Estimates are there: it has clients, or holds one (TS-115a). */
		keepsBilling: boolean;
		/** Whether its people work at sites (TS-140). */
		sites: boolean;
	};
	user: { id: string; name: string; email: string; timeZone: string | null };
	role: Role;
	managesTeams: boolean;
	/** Whether they are, or have been, a delivery manager of a project (TS-117). */
	leadsProjects: boolean;
	access: Access;
}

/** The zone a person's days are counted in: their own, or their organisation's. */
export function zoneOfCaller({
	user,
	organisation,
}: Pick<Caller, "user" | "organisation">): string {
	return user.timeZone ?? organisation.timeZone;
}

/** What decides the destinations, and so the pages, the caller may reach. */
export function viewerOfCaller({
	role,
	managesTeams,
	leadsProjects,
	organisation,
}: Caller): Viewer {
	return {
		role,
		managesTeams,
		leadsProjects,
		clientsEnabled: hasClients(organisation.workModel),
		keepsBilling: organisation.keepsBilling,
	};
}

/** `userId` in organisation `organisationId`, or null when they are not a member of it. */
export async function callerOf(organisationId: string, userId: string): Promise<Caller | null> {
	const db = drizzle(env.DB);
	const scope = organisationScope(env.DB, organisationId);
	const [[organisation], [user], [membership], managing, leading] = await Promise.all([
		db
			.select({
				id: organisations.id,
				name: organisations.name,
				slug: organisations.slug,
				timeZone: organisations.timeZone,
				weekStartsOn: organisations.weekStartsOn,
				workModel: organisations.workModel,
				internalTerm: organisations.internalTerm,
				keepsBilling: keepsBillingColumn,
				sites: organisations.sites,
			})
			.from(organisations)
			.where(eq(organisations.id, organisationId))
			.limit(1),
		db
			.select({ id: users.id, name: users.name, email: users.email, timeZone: users.timeZone })
			.from(users)
			.where(eq(users.id, userId))
			.limit(1),
		scope.memberships.select((m) => eq(m.userId, userId), { limit: 1 }),
		scope.teamMembers.select((t) => eq(t.userId, userId)),
		scope.projectMembers.select((m) => and(eq(m.userId, userId), eq(m.role, "delivery_manager")), {
			limit: 1,
		}),
	]);
	const role = Role.safeParse(membership?.role);
	if (!organisation || !user || !role.success) return null;
	const managed = managing.filter((place) => place.isManager).map((place) => place.teamId);
	const people =
		managed.length === 0 ? [] : await scope.teamMembers.select((t) => among(t.teamId, managed));
	return {
		scope,
		organisation: {
			...organisation,
			workModel: WorkModel.parse(organisation.workModel),
			keepsBilling: Boolean(organisation.keepsBilling),
		},
		user,
		role: role.data,
		managesTeams: managed.length > 0,
		leadsProjects: leading.length > 0,
		access: { userId, role: role.data, managed: new Set(people.map((place) => place.userId)) },
	};
}
