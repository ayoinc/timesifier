import { decimalAmount } from "~/contractors/contractors";
import { KIND_LABELS } from "~/contracts/contracts";
import { csvLine } from "~/reports/csv";

import {
	type DetailLine,
	elementCell,
	hoursCell,
	PAY_ELEMENTS,
	type PayrollFormat,
	type PersonMonth,
	type Refusal,
} from "./payroll";

/**
 * The files of a payroll run (TS-098f, research/contracts-model.md section 4,
 * "Formats"): the one place elements become columns. Each file is RFC 4180,
 * lines ended by CRLF, every cell through `csvCell`, so a value a spreadsheet
 * would read as a formula starts with `'`. Hours are `hoursCell`'s six places.
 */

/** A person of a run as its files read them. */
export interface RunPerson {
	person: PersonMonth;
	detail: readonly DetailLine[];
	/** The figures that changed since the run this one replaces; null when it replaces none, or the person is new to it. */
	changes: readonly string[] | null;
}

const yesNo = (value: boolean) => (value ? "yes" : "no");

/** The summary's columns before the elements: who, and their pay basis. */
const WHO_COLUMNS: readonly { header: string; cell: (p: PersonMonth) => string }[] = [
	{ header: "works_number", cell: (p) => p.worksNumber ?? "" },
	{ header: "person", cell: (p) => p.name },
	{ header: "email", cell: (p) => p.email },
	{ header: "contract_kind", cell: (p) => (p.contract ? KIND_LABELS[p.contract.kind] : "") },
	{ header: "contract_reference", cell: (p) => p.contract?.id ?? "" },
	{ header: "job_title", cell: (p) => p.contract?.jobTitle ?? "" },
	{ header: "contract_starts_on", cell: (p) => p.contract?.startsOn ?? "" },
	{ header: "contract_ends_on", cell: (p) => p.contract?.endsOn ?? "" },
	{ header: "started_in_month", cell: (p) => yesNo(p.contract?.started ?? false) },
	{ header: "left_in_month", cell: (p) => yesNo(p.contract?.left ?? false) },
	{ header: "pay_basis", cell: (p) => p.pay?.basis ?? "" },
	{
		header: "pay_amount",
		cell: (p) => (p.pay ? decimalAmount(p.pay.amountMinor, p.pay.currency) : ""),
	},
	{ header: "pay_currency", cell: (p) => p.pay?.currency ?? "" },
];

/**
 * The summary's columns: who, then each element once for each multiplier,
 * kind or currency anybody in the run has, then how each kind of leave is
 * paid, the sick days and public holidays with their dates, the flags, and
 * what changed since the run this one replaces.
 */
function summaryColumns(people: readonly RunPerson[]) {
	const columns = WHO_COLUMNS.map(({ header, cell }) => ({
		header,
		cell: (r: RunPerson) => cell(r.person),
	}));
	for (const element of PAY_ELEMENTS) {
		const ofs = [...new Set(people.flatMap((r) => element.values(r.person).map((v) => v.of)))].sort(
			(a, b) => `${a}`.localeCompare(`${b}`),
		);
		for (const of of ofs) {
			columns.push({
				header: of === null ? element.key : `${element.key}_${of}`,
				cell: (r: RunPerson) => {
					const value = element.values(r.person).find((v) => v.of === of);
					return value ? elementCell(element.unit, value) : "";
				},
			});
		}
	}
	const kinds = [...new Set(people.flatMap((r) => r.person.leave.map((l) => l.kind)))].sort();
	for (const kind of kinds) {
		columns.push({
			header: `leave_pay_${kind}`,
			cell: (r) => r.person.leave.find((l) => l.kind === kind)?.pay ?? "",
		});
	}
	columns.push(
		{
			header: "sick_dates",
			cell: (r) => (r.person.leave.find((l) => l.kind === "sick")?.days ?? []).join(" "),
		},
		{ header: "public_holiday_dates", cell: (r) => r.person.holidays.map((h) => h.day).join(" ") },
		{ header: "flags", cell: (r) => r.person.flags.map((f) => f.words).join("; ") },
		{ header: "changed_since_last_export", cell: (r) => (r.changes ?? []).join("; ") },
	);
	return columns;
}

/** `summary.csv`: one row per person. */
export function genericSummary(people: readonly RunPerson[]): string {
	const columns = summaryColumns(people);
	return (
		csvLine(columns.map((c) => c.header)) +
		people.map((r) => csvLine(columns.map((c) => c.cell(r)))).join("")
	);
}

/** `detail.csv`'s columns, with the codes of projects-model decision 1. */
export const DETAIL_COLUMNS = [
	"works_number",
	"person",
	"day",
	"kind",
	"of",
	"pay",
	"client_code",
	"project_code",
	"work_package_code",
	"hours",
	"amount",
	"currency",
] as const;

/** `detail.csv`: one row per person, day, kind and project. */
export function genericDetail(people: readonly RunPerson[]): string {
	const rows = people.flatMap(({ person, detail }) =>
		detail.map((line) =>
			csvLine([
				person.worksNumber ?? "",
				person.name,
				line.day,
				line.kind,
				line.of ?? "",
				line.pay ?? "",
				line.clientCode ?? "",
				line.projectCode ?? "",
				line.workPackageCode ?? "",
				line.kind === "expense" ? "" : hoursCell(line.minutes),
				line.amountMinor === null ? "" : decimalAmount(line.amountMinor, line.currency ?? "GBP"),
				line.currency ?? "",
			]),
		),
	);
	return csvLine(DETAIL_COLUMNS) + rows.join("");
}

/**
 * BrightPay's hourly payments, in the column names of its single CSV
 * template ([brightpay-template], section 4's sources), each multiplier of
 * `MULTIPLIERS` in its own column. Plain time is its normal hours.
 */
export const BRIGHTPAY_HOURS: readonly { header: string; multiplierBp: number }[] = [
	{ header: "Payment 1 - Number of normal hours", multiplierBp: 10000 },
	{ header: "Payment 1 - Number of time and a half hours", multiplierBp: 15000 },
	{ header: "Payment 1 - Number of time and a third hours", multiplierBp: 13333 },
	{ header: "Payment 1 - Number of time and a quarter hours", multiplierBp: 12500 },
	{ header: "Payment 1 - Number of double time hours", multiplierBp: 20000 },
	{ header: "Payment 1 - Number of triple time hours", multiplierBp: 30000 },
	{ header: "Payment 1 - Number of quadruple time hours", multiplierBp: 40000 },
];

/** The currency BrightPay pays expenses back in, as an Addition. */
export const BRIGHTPAY_CURRENCY = "GBP";

export const BRIGHTPAY_COLUMNS = [
	"Employee first name",
	"Employee surname",
	"Employee works number",
	...BRIGHTPAY_HOURS.map((h) => h.header),
	"Addition 1 - Description",
	"Addition 1 - Amount",
	"Addition 1 - Is tax deductible",
	"Addition 1 - Is NIC deductible",
] as const;

/**
 * A person's BrightPay row. Their regular hours are normal hours only where
 * they are paid by the hour: a salary is paid by BrightPay itself. Paid
 * overtime goes in its multiplier's column. Expenses to reimburse are
 * Addition 1, neither taxed nor subject to NIC.
 */
function brightPayRow(person: PersonMonth): string[] {
	const hours = BRIGHTPAY_HOURS.map(({ multiplierBp }) => {
		const regular =
			multiplierBp === 10000 && person.pay?.basis === "hourly" ? person.hours.regular : 0;
		const overtime = person.hours.overtimePaid
			.filter((o) => o.multiplierBp === multiplierBp)
			.reduce((sum, o) => sum + o.minutes, 0);
		return regular + overtime === 0 ? "" : hoursCell(regular + overtime);
	});
	const reimburse = person.expenses
		.filter((e) => e.currency === BRIGHTPAY_CURRENCY)
		.reduce((sum, e) => sum + e.amountMinor, 0);
	const addition =
		reimburse === 0
			? ["", "", "", ""]
			: ["Expenses to reimburse", decimalAmount(reimburse, BRIGHTPAY_CURRENCY), "No", "No"];
	return [person.firstName, person.surname, person.worksNumber ?? "", ...hours, ...addition];
}

/** BrightPay's hourly payments file: one row per person. */
export function brightPayHourly(people: readonly RunPerson[]): string {
	return csvLine(BRIGHTPAY_COLUMNS) + people.map((r) => csvLine(brightPayRow(r.person))).join("");
}

/** What stops `format`'s file: what stops every format, and for BrightPay `brightPayRefusals`. */
export function refusalsFor(
	format: PayrollFormat,
	refusals: readonly Refusal[],
	people: readonly PersonMonth[],
): Refusal[] {
	return format === "brightpay" ? [...refusals, ...brightPayRefusals(people)] : [...refusals];
}

/**
 * What stops BrightPay's file for a person, besides what stops every format:
 * no works number to match on, or expenses in a currency it does not pay back.
 */
export function brightPayRefusals(people: readonly PersonMonth[]): Refusal[] {
	return people.flatMap((p): Refusal[] => {
		const refusals: Refusal[] = [];
		if (!p.worksNumber) {
			refusals.push({
				kind: "brightpay",
				userId: p.userId,
				words: `Add ${p.name}'s works number to their contract to export for BrightPay.`,
			});
		}
		const other = [
			...new Set(
				p.expenses.filter((e) => e.currency !== BRIGHTPAY_CURRENCY).map((e) => e.currency),
			),
		];
		if (other.length > 0) {
			refusals.push({
				kind: "brightpay",
				userId: p.userId,
				words: `${p.name}'s expenses in ${other.join(" and ")} can't go to BrightPay, which pays back in pounds. Export the generic CSV instead.`,
			});
		}
		return refusals;
	});
}
