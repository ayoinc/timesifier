import { env } from "cloudflare:workers";

import { organisationScope } from "~/db";
import { zip } from "~/lib/zip";
import { mayRunPayroll } from "~/organisations/access";
import { exportFilename } from "~/organisations/export-filename";
import { membershipContext, notFound } from "~/organisations/membership.server";
import { brightPayHourly, genericDetail, genericSummary } from "~/payroll/formats";
import { runOf } from "~/payroll/payroll.server";
import { BYTE_ORDER_MARK } from "~/reports/csv";

import type { Route } from "./+types/reports.payroll-run";

// The file of a payroll run (TS-098f, decision 90), made again from the
// figures the run kept, so a run downloads the same whenever it is asked
// for: the generic format's `summary.csv` and `detail.csv` in one ZIP, or
// BrightPay's hourly payments CSV. Owners, admins and Finance only; anybody
// else, and a run the organisation does not have, gets the organisation's 404.

export const middleware: Route.MiddlewareFunction[] = [
	({ context }) => {
		if (!mayRunPayroll(context.get(membershipContext).role)) throw notFound();
	},
];

const encoder = new TextEncoder();
/** The generic files start with the byte order mark, so Excel reads their names right. */
const csvBytes = (text: string) => encoder.encode(BYTE_ORDER_MARK + text);

export async function loader({ params, context }: Route.LoaderArgs) {
	const { organisation } = context.get(membershipContext);
	const found = await runOf(organisationScope(env.DB, organisation.id), params.run);
	if (!found) throw notFound();
	const { run, people } = found;
	// Named and commented from the run as stored, so a renamed organisation or a new zone changes no byte.
	if (run.format === "brightpay") {
		const filename = exportFilename(
			run.organisationName,
			`payroll-${run.month}-brightpay`,
			run.exportedOn,
			"csv",
		);
		// No byte order mark: BrightPay's own template is plain ASCII with CRLF, and its
		// documentation names no encoding; it matches people by works number (decision 90).
		return new Response(encoder.encode(brightPayHourly(people)), {
			headers: {
				"Content-Type": "text/csv; charset=utf-8; header=present",
				"Content-Disposition": `attachment; filename="${filename}"`,
				"Cache-Control": "no-store",
			},
		});
	}
	const modified = new Date(run.createdAt);
	async function* files() {
		yield { name: "summary.csv", bytes: csvBytes(genericSummary(people)), modified };
		yield { name: "detail.csv", bytes: csvBytes(genericDetail(people)), modified };
	}
	const filename = exportFilename(
		run.organisationName,
		`payroll-${run.month}`,
		run.exportedOn,
		"zip",
	);
	return new Response(zip(files(), `${run.organisationName}: payroll of ${run.month}.`), {
		headers: {
			"Content-Type": "application/zip",
			"Content-Disposition": `attachment; filename="${filename}"`,
			"Cache-Control": "no-store",
		},
	});
}
