import * as z from "zod";

import type { OrganisationScope } from "~/db";
import { leavesGap } from "~/leave/entitlement";
import { annualLeaveOf, annualLeftWords } from "~/leave/leave.server";
import { leaveYear, leaveYearOf } from "~/leave/years";
import { Day } from "~/time/calendar";

import { type Previewed, previewedChange, previewedContracts } from "./contracts.server";
import { ContractFields, PriorDaysField } from "./forms";
import { contractsOf } from "./read.server";

/** What the Give sheet's preview reads of its fields. */
const GivePreview = ContractFields.extend({ startsOn: Day, priorDays: PriorDaysField });

/** What the Change sheet's preview reads of its fields: the contract and the day it changes from. */
const ChangePreview = ContractFields.extend({ contractId: z.string().min(1).max(64), from: Day });

/** Pay plays no part in leave: the sheet does not send it, and it is read as none. */
const NO_PAY = { pay: "0" };

/**
 * What the Give or Change sheet's fields, as they stand and half filled in
 * maybe, would make of `personId`'s balance this leave year (decision 76):
 * "This year: 25 days → 25 days", or nothing where there is nothing to say. It
 * saves nothing and refuses nothing. A Change says it only where it leaves a
 * gap this leave year, which gives nothing.
 */
export async function balancePreview(
	scope: OrganisationScope,
	personId: string,
	fields: Record<string, string>,
	today: Day,
): Promise<string> {
	const changing = ChangePreview.safeParse({ ...fields, ...NO_PAY });
	const giving = GivePreview.safeParse({ ...fields, ...NO_PAY });
	let planned: Previewed | null = null;
	if (changing.success) {
		// A contract named by the fields is this person's, or the preview says nothing.
		const theirs = (await contractsOf(scope, [personId])).get(personId) ?? [];
		if (!theirs.some((c) => c.id === changing.data.contractId)) return "";
		const { contractId, from } = changing.data;
		planned = await previewedChange(scope, contractId, from, changing.data, today);
	} else if (giving.success) {
		const { startsOn, priorDays } = giving.data;
		planned = await previewedContracts(scope, personId, startsOn, giving.data, today, priorDays);
	}
	if (planned?.change !== "planned") return "";
	const [now, then] = await Promise.all([
		annualLeaveOf(scope, personId),
		annualLeaveOf(scope, personId, planned),
	]);
	if (!now || !then) return "";
	const year = leaveYearOf(now.settings.leaveYearStarts, today);
	const thisYear = leaveYear(now.settings.leaveYearStarts, year);
	if (changing.success && !leavesGap(planned.contracts, thisYear)) return "";
	const before = annualLeftWords(now, year);
	const after = annualLeftWords(then, year);
	return before && after ? `This year: ${before} → ${after}` : "";
}
