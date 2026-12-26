import { Link } from "react-router";

import { Ledger, LedgerRow, LedgerRows, LedgerTotal } from "~/components/Ledger";
import { useTerms } from "~/routes/app/useOrganisation";
import { finishRunningTransition } from "~/shell/transitions";
import type { Day } from "~/time/calendar";
import { LOCALE } from "~/time/format";

import { monthOf } from "./calendar-sheets";
import { formatDuration } from "./durations";
import { useEntryName } from "./entry-names";
import type { ProjectName } from "./timesheet.server";
import { calendarPath } from "./views";
import type { ProjectTotal, YearSheet } from "./year-sheet";

/**
 * The year view of Timesheet's calendar (TS-039): one calendar year as two
 * sheets, the twelve months each with its total, and the projects each with
 * theirs, under the year's total in the calendar's header row. A month's row
 * opens that month's calendar. The month that holds today says "This month";
 * it is not amber, which stays for today's column and what runs. The figures
 * are the server's last answer, and nothing here changes anything.
 */

const monthNames = new Intl.DateTimeFormat(LOCALE, { month: "long", timeZone: "UTC" });

export function CalendarYear({
	sheet,
	slug,
	today,
	projects,
}: {
	sheet: YearSheet;
	slug: string;
	today: Day;
	projects: readonly ProjectName[];
}) {
	const year = sheet.year.slice(0, 4);
	const thisMonth = monthOf(today);
	return (
		<div className="mt-6 flex max-w-200 flex-col gap-10">
			<Ledger heading="Months" note={year}>
				<LedgerRows label={`Months of ${year}`}>
					{sheet.months.map(({ month, total }) => {
						const isCurrent = month === thisMonth;
						return (
							<LedgerRow
								key={month}
								// The row is the link's target: its `after:` covers the row.
								className="relative"
								title={
									<Link
										to={calendarPath(slug, { scale: "month", date: month })}
										onClick={finishRunningTransition}
										aria-current={isCurrent ? "date" : undefined}
										className="rounded-extra-small underline-offset-4 outline-none after:absolute after:inset-0 hover:underline focus-visible:focus-indicator"
									>
										{monthNames.format(new Date(`${month}T00:00:00Z`))}
										<span className="sr-only">{` ${year}, ${formatDuration(total)}`}</span>
									</Link>
								}
								detail={isCurrent ? "This month" : undefined}
								value={<span aria-hidden="true">{formatDuration(total)}</span>}
							/>
						);
					})}
				</LedgerRows>
				<LedgerTotal label="Year total" value={formatDuration(sheet.total)} />
			</Ledger>
			<ByProject
				totals={sheet.projects}
				total={sheet.total}
				totalLabel="Year total"
				period={year}
				projects={projects}
			/>
		</div>
	);
}

/**
 * The "By project" sheet under the month's grid and in the year view: a row
 * for each project with an entry on the days added up, the most time first,
 * and their total. With no entry it says what will be listed; the calendar
 * above it and the navigation's Track time are how the first row is made.
 * "Project" is the organisation's own word: under internal work the sheet
 * reads "By work code" (TS-115a).
 */
export function ByProject({
	totals,
	total,
	totalLabel,
	period,
	projects,
}: {
	totals: readonly ProjectTotal[];
	/** The sum of `totals`: the month's or the year's own total. */
	total: number;
	/** What the total line reads: "Month total", "Year total". */
	totalLabel: string;
	/** The days added up, as the empty sheet names them: "November 2026", "2026". */
	period: string;
	projects: readonly ProjectName[];
}) {
	const projectName = useEntryName(projects);
	const terms = useTerms();
	const count = totals.length;
	return (
		<Ledger
			heading={`By ${terms.project}`}
			note={
				count === 0
					? `No ${terms.projects}`
					: count === 1
						? `1 ${terms.project}`
						: `${count} ${terms.projects}`
			}
		>
			{count === 0 ? (
				<p className="px-4 pb-4 text-body-large text-on-surface-variant @sm:px-5">
					{`The ${terms.projects} you track time to in ${period} are listed here, each with its total.`}
				</p>
			) : (
				<LedgerRows label={`${terms.Projects} in ${period}, most time first`}>
					{totals.map((each) => (
						<LedgerRow
							key={each.projectId}
							title={projectName(each.projectId)}
							value={formatDuration(each.total)}
						/>
					))}
				</LedgerRows>
			)}
			<LedgerTotal label={totalLabel} value={formatDuration(total)} />
		</Ledger>
	);
}
