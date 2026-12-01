import { env } from "cloudflare:workers";

import { otherAdministrators } from "~/contracts/contracts.server";
import { balancePreview } from "~/contracts/preview.server";
import { contractsOf } from "~/contracts/read.server";
import { organisationScope } from "~/db";
import { mayChangeContractOf, maySeeContractOf } from "~/organisations/access";
import { accessOf } from "~/organisations/access.server";
import { membershipContext, notFound } from "~/organisations/membership.server";
import { done } from "~/organisations/outcome.server";
import { CONTRACT_PERSON_PARAM } from "~/shell/destinations";
import { peopleOf } from "~/teams/people.server";
import { dayOf } from "~/time/calendar";
import * as clock from "~/time/clock";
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
	const { organisation } = membership;
	const personId = params[CONTRACT_PERSON_PARAM];
	const access = await accessOf(membership);
	if (!maySeeContractOf(access, personId)) throw notFound();
	const scope = organisationScope(env.DB, organisation.id);
	// Nobody here, as on the Contract page: neither a member nor somebody who left with a contract.
	const [[member], contracts, others] = await Promise.all([
		peopleOf(scope, organisation, [personId]),
		contractsOf(scope, [personId]),
		otherAdministrators(scope, personId),
	]);
	if (!member && !contracts.get(personId)?.length) throw notFound();
	// A read like any page: whoever may not give or change the contract finds nothing here.
	if (!mayChangeContractOf(access, personId, others)) throw notFound();
	const today = dayOf(clock.now(), await zoneOfMember(membership));
	const fields = Object.fromEntries(url.searchParams);
	return done(await balancePreview(scope, personId, fields, today));
}
