import { env } from "cloudflare:workers";

import { otherAdministrators } from "~/contracts/contracts.server";
import { balancePreview } from "~/contracts/preview.server";
import { organisationScope } from "~/db";
import { mayChangeContractOf, maySeeContractOf } from "~/organisations/access";
import { accessOf } from "~/organisations/access.server";
import { membershipContext, notFound } from "~/organisations/membership.server";
import { declined, done } from "~/organisations/outcome.server";
import { NOT_ALLOWED } from "~/organisations/problems";
import { CONTRACT_PERSON_PARAM } from "~/shell/destinations";
import { dayOf } from "~/time/calendar";
import { zoneOfMember } from "~/time/zones.server";

import type { Route } from "./+types/contract.preview";

// The Give and Change sheets' balance preview (decision 76), asked as their
// fields change: a read, so a GET of its own. Sent to the Contract page's
// action, it was a submission, and the page's reload after it, which left the
// page out, could cancel a Give's or a Change's own reload that was still on
// its way: the page then kept saying what it said before. Who may ask is who
// may give or change the contract.

export async function loader({ url, params, context }: Route.LoaderArgs) {
	const membership = context.get(membershipContext);
	const personId = params[CONTRACT_PERSON_PARAM];
	const access = await accessOf(membership);
	if (!maySeeContractOf(access, personId)) throw notFound();
	const scope = organisationScope(env.DB, membership.organisation.id);
	const others = await otherAdministrators(scope, personId);
	if (!mayChangeContractOf(access, personId, others)) return declined(NOT_ALLOWED, 403);
	const today = dayOf(Date.now(), await zoneOfMember(membership));
	const fields = Object.fromEntries(url.searchParams);
	return done(await balancePreview(scope, personId, fields, today));
}
