import { env } from "cloudflare:workers";
import { and, eq, isNull, ne, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import { record } from "~/activity/activity.server";
import { organisationScope, organisations } from "~/db";
import { TERMS_VERSION } from "~/landing/trust";

// The terms an organisation's owner accepted (TS-162, docs/decisions.md entry
// 95), kept as the data processing agreement is (`dpa.server.ts`, entry 60).
// The only code that writes the three columns. An owner accepts them when they
// create the organisation (the gate in `app/auth/organisations.server.ts`
// refuses a creation that does not name this version), or, for an organisation
// that holds another version or none, once in Workspace settings.

/** Whether the organisation's owners have yet to accept this version. */
export async function termsToAccept(organisationId: string): Promise<boolean> {
	const [row] = await drizzle(env.DB)
		.select({ version: organisations.termsVersion })
		.from(organisations)
		.where(eq(organisations.id, organisationId));
	return row?.version !== TERMS_VERSION.date;
}

/**
 * Records that `userId`, an owner, accepted this version for the organisation,
 * and says so in its activity log. Only while it holds another version or
 * none: of two owners accepting at once, one is recorded. Whether this
 * acceptance was the one recorded.
 */
export async function acceptTerms(
	organisationId: string,
	userId: string,
	now: Date,
): Promise<boolean> {
	const accepted = await drizzle(env.DB)
		.update(organisations)
		.set({
			termsVersion: TERMS_VERSION.date,
			termsAcceptedAt: now,
			termsAcceptedBy: userId,
			updatedAt: now,
		})
		.where(
			and(
				eq(organisations.id, organisationId),
				or(isNull(organisations.termsVersion), ne(organisations.termsVersion, TERMS_VERSION.date)),
			),
		)
		.returning({ id: organisations.id });
	if (accepted.length === 0) return false;
	await record(
		organisationScope(env.DB, organisationId),
		userId,
		"terms.accepted",
		{ type: "organisation", id: organisationId, ownerId: null },
		{ after: { termsVersion: TERMS_VERSION.date } },
	);
	return true;
}
