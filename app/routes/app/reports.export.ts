import { data } from "react-router";
import { bodyOf } from "~/lib/background.server";
import { exportFilename } from "~/organisations/export-filename";
import { membershipContext } from "~/organisations/membership.server";
import { BYTE_ORDER_MARK, CSV_COLUMNS, csvLine, rowCells, SITE_CSV_COLUMNS } from "~/reports/csv";
import { rowOf } from "~/reports/report";
import { entryPages, type ReportRequest, reportRequest } from "~/reports/reports.server";
import { dayOf } from "~/time/calendar";
import * as clock from "~/time/clock";

import type { Route } from "./+types/reports.export";

// The export of a report as CSV (TS-014b), at the address of the report's page
// with `/export` after it and the same query, so it holds the same rows. It
// sits below Reports, so the organisation layout's checks cover it: a person
// who is not a member gets the same 404 as anywhere in the organisation.
//
// The file is streamed: each page of entries is read, written and sent before
// the next is read, and nothing is stored.

/** The file, a chunk at a time: its first line names the columns, then one chunk for each page of entries. */
async function* csvChunks(report: ReportRequest): AsyncGenerator<string> {
	// The site's columns are there only while the organisation works at sites (TS-140).
	const showSites = Boolean(report.sites);
	yield BYTE_ORDER_MARK + csvLine(showSites ? [...CSV_COLUMNS, ...SITE_CSV_COLUMNS] : CSV_COLUMNS);
	for await (const page of entryPages(report)) {
		let chunk = "";
		for (const entry of page) {
			const row = rowOf(entry, report.days, report.now);
			if (row) chunk += csvLine(rowCells(row, report.showClients, showSites));
		}
		if (chunk) yield chunk;
	}
}

export async function loader({ request, context }: Route.LoaderArgs) {
	const membership = context.get(membershipContext);
	const report = await reportRequest(membership, new URL(request.url), clock.now());
	// A custom range the page would refuse with a field error is no file.
	if ("problem" in report) throw data("Bad Request", { status: 400 });
	const body = bodyOf(csvChunks(report)).pipeThrough(new TextEncoderStream());
	const { organisation } = membership;
	const filename = exportFilename(
		organisation.name,
		`time-${report.days.first}-to-${report.days.last}`,
		dayOf(clock.now(), organisation.timeZone),
		"csv",
	);
	return new Response(body, {
		headers: {
			"Content-Type": "text/csv; charset=utf-8; header=present",
			"Content-Disposition": `attachment; filename="${filename}"`,
			"Cache-Control": "no-store",
		},
	});
}
