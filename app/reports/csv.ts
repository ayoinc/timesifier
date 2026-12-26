import type { Row } from "./report";

/**
 * The export of a report as CSV (TS-014b): RFC 4180, UTF-8, lines ended by
 * CRLF. Its rows are the report's rows: one for each entry that starts in the
 * range, the rows the page lists (docs/decisions.md entry 26). Times are UTC,
 * in ISO 8601 with `Z`, to the second. The duration is the entry's whole
 * minutes, in seconds, as the page counts it, so the durations add up to the
 * page's total. `overtime` is `yes` for an entry of overtime, `no` for regular
 * time (TS-095), so a spreadsheet adds up each apart. Each name has its code
 * in the column before it, empty when it has none (TS-115a); after the project
 * comes the code of its work package, empty for none (TS-115b). The headers are
 * names for a machine, the same whatever the organisation calls projects.
 * While the organisation works at sites (TS-140), two columns follow the
 * others: the code and the name of the entry's site, both empty for none. An
 * organisation that works at no site has the file it has always had.
 */

/** The columns, in their order. */
export const CSV_COLUMNS = [
	"entry_id",
	"person",
	"project_code",
	"project",
	"work_package_code",
	"client_code",
	"client",
	"description",
	"started_at",
	"ended_at",
	"duration_seconds",
	"overtime",
] as const;

/** The columns that follow the others while the organisation works at sites (TS-140). */
export const SITE_CSV_COLUMNS = ["site_code", "site"] as const;

/**
 * The byte order mark the file starts with. It is not needed to read UTF-8,
 * but without it Excel reads the file in the machine's own code page, and a
 * name with an accent comes out wrong.
 */
export const BYTE_ORDER_MARK = "\uFEFF";

/**
 * What a spreadsheet would read as the start of a formula: `=`, `+`, `-`, `@`,
 * a tab or a carriage return (OWASP, "CSV Injection").
 */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * One cell, safe to open in a spreadsheet: a value that could start a formula
 * is prefixed with `'`, which a spreadsheet shows as text; then a value with a
 * comma, a quote or a line break is quoted, its quotes doubled.
 */
export function csvCell(value: string): string {
	const text = FORMULA_START.test(value) ? `'${value}` : value;
	return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** One line of the file, with its CRLF. */
export function csvLine(cells: readonly string[]): string {
	return `${cells.map(csvCell).join(",")}\r\n`;
}

/** An instant in UTC, in ISO 8601 with `Z`, to the second: "2026-11-02T09:00:00Z". */
export function isoInstant(instant: number): string {
	return new Date(instant).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * The cells of one row, in the order of `CSV_COLUMNS`. A running entry has no
 * end. The client and its code are left empty while the organisation has no
 * clients. With `showSites`, the cells of `SITE_CSV_COLUMNS` follow.
 */
export function rowCells(row: Row, showClients: boolean, showSites = false): string[] {
	const { entry } = row;
	const client = showClients && entry.client !== null;
	return [
		entry.id,
		entry.person,
		entry.projectCode ?? "",
		entry.project,
		entry.workPackageCode ?? "",
		(client && entry.clientCode) || "",
		(client && entry.client) || "",
		entry.description ?? "",
		isoInstant(row.start),
		row.running ? "" : isoInstant(row.end),
		String(row.minutes * 60),
		entry.overtime ? "yes" : "no",
		...(showSites ? [entry.siteCode ?? "", entry.site ?? ""] : []),
	];
}
