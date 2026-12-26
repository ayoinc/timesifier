import { env } from "cloudflare:workers";
import { and, eq, isNull, lt, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import { record } from "~/activity/activity.server";
import { organisationScope, organisations } from "~/db";
import { dpaVersion } from "~/landing/trust";
import { paymentOpen } from "~/lib/deployment";

// The data processing agreement an organisation's owner accepted (TS-105,
// docs/decisions.md entry 60). The only code that writes the three columns.
// An owner accepts it when they create the organisation (the gate in
// `app/auth/organisations.server.ts` refuses a creation that does not name this
// version), or, for an organisation that holds another version or none, once in
// Workspace settings. Nothing waits on it: work goes on either way.
//
// Which version is "this version" depends on the deployment (TS-160): the one
// that names Stripe where paying for a plan is open, and the one before it
// where it is closed. So an owner is asked to accept Stripe only once payment
// opens.

/** The date of the version in force on this deployment. */
export function dpaVersionInForce(): string {
	return dpaVersion(paymentOpen(env)).date;
}

/**
 * Whether the organisation's owners have yet to accept this version: it holds
 * none, or an older one. One that holds a newer version, accepted while
 * payment was open on a deployment that has since closed it, is not asked to
 * accept the older.
 */
export async function dpaToAccept(organisationId: string): Promise<boolean> {
	const [row] = await drizzle(env.DB)
		.select({ version: organisations.dpaVersion })
		.from(organisations)
		.where(eq(organisations.id, organisationId));
	return !row?.version || row.version < dpaVersionInForce();
}

/**
 * Records that `userId`, an owner, accepted this version for the organisation,
 * and says so in its activity log. Only while it holds an older version or
 * none: of two owners accepting at once, one is recorded. Whether this
 * acceptance was the one recorded.
 */
export async function acceptDpa(
	organisationId: string,
	userId: string,
	now: Date,
): Promise<boolean> {
	const version = dpaVersionInForce();
	const accepted = await drizzle(env.DB)
		.update(organisations)
		.set({
			dpaVersion: version,
			dpaAcceptedAt: now,
			dpaAcceptedBy: userId,
			updatedAt: now,
		})
		.where(
			and(
				eq(organisations.id, organisationId),
				// A version's date sorts as text: only none or an older one gives way.
				or(isNull(organisations.dpaVersion), lt(organisations.dpaVersion, version)),
			),
		)
		.returning({ id: organisations.id });
	if (accepted.length === 0) return false;
	await record(
		organisationScope(env.DB, organisationId),
		userId,
		"dpa.accepted",
		{ type: "organisation", id: organisationId, ownerId: null },
		{ after: { dpaVersion: version } },
	);
	return true;
}
