import { env } from "cloudflare:workers";

import { organisationScope } from "~/db";

/**
 * A working time finding of `userId`, open, as the daily job would store it
 * (TS-152): a 48-hour average of 50:00 from `openedOn`. Its id.
 */
export async function seedFinding(
	organisationId: string,
	userId: string,
	openedOn = "2026-10-05",
	figures: Record<string, number | boolean> = { averageMinutes: 3000, weeks: 17 },
): Promise<string> {
	const [row] = await organisationScope(env.DB, organisationId).complianceFindings.insert({
		userId,
		check: "average_48",
		openedOn,
		windowStartsOn: openedOn,
		windowEndsOn: openedOn,
		figures,
		raisedAt: new Date(`${openedOn}T03:17:00Z`),
	});
	if (!row) throw new Error("seed failed");
	return row.id;
}
