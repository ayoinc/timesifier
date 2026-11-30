import * as z from "zod";

import type { Day } from "~/time/calendar";
import { formatDayWithYear, formatRange } from "~/time/format";

// The words and limits of working time findings (TS-152, compliance §2.6,
// decision 88), with nothing that reads the database, so a page may import
// them. The job that opens and clears findings is `findings.server.ts`.

/** Every check a finding can be of: one occurrence of a rest check, one episode of an average. */
export const FindingCheck = z.enum([
	"average_48",
	"night_average",
	"night_hazard_8",
	"rest_break",
	"daily_rest",
	"weekly_rest",
	"young_day",
	"young_week",
	"young_restricted",
	"young_break",
	"young_daily_rest",
	"young_weekly_rest",
	"night_assessment",
]);
export type FindingCheck = z.infer<typeof FindingCheck>;

/**
 * Where a finding stands. `open` waits for somebody to explain or acknowledge
 * it; `cleared` is one a correction made stop holding, kept as evidence.
 */
export const FindingStatus = z.enum([
	"open",
	"explained",
	"compensated",
	"acknowledged",
	"cleared",
]);
export type FindingStatus = z.infer<typeof FindingStatus>;

/** Why the law lets a breach stand (regulations 20, 21, 22, 23 and 24). */
export const FindingException = z.enum([
	"shift_change",
	"split_shift",
	"special_case",
	"agreement",
	"emergency",
	"unmeasured",
]);
export type FindingException = z.infer<typeof FindingException>;

export const EXCEPTION_LABELS: Record<FindingException, string> = {
	shift_change: "A change of shift",
	split_shift: "A split shift",
	special_case: "A special case (regulation 21)",
	agreement: "A collective or workforce agreement",
	emergency: "An emergency or unusual event",
	unmeasured: "They decide their own hours (regulation 20)",
};

/** The longest note on a finding: an administrator's statement, kept with it. */
export const FINDING_NOTE_MAX_LENGTH = 500;

/** The most compensatory rest one explanation records: a week. */
export const LONGEST_COMPENSATORY_MINUTES = 7 * 24 * 60;

/** What each check is called on the page, the order findings are listed in: the 48-hour average first. */
export const CHECK_LABELS: Record<FindingCheck, string> = {
	average_48: "48-hour average",
	night_average: "Night work average",
	night_hazard_8: "Hazardous night work",
	rest_break: "Rest break",
	daily_rest: "Daily rest",
	weekly_rest: "Weekly rest",
	young_day: "Young worker's day",
	young_week: "Young worker's week",
	young_restricted: "Young worker's night",
	young_break: "Young worker's break",
	young_daily_rest: "Young worker's daily rest",
	young_weekly_rest: "Young worker's weekly rest",
	night_assessment: "Night health assessment",
};

/** The order a page lists findings in, by their check. */
export const CHECK_ORDER: readonly FindingCheck[] = FindingCheck.options;

/** What a finding's status says on the page. */
export const STATUS_LABELS: Record<FindingStatus, string> = {
	open: "Open",
	explained: "Explained",
	compensated: "Compensatory rest given",
	acknowledged: "Acknowledged",
	cleared: "Cleared by a correction",
};

/** A finding as a page reads it. */
export interface FindingView {
	id: string;
	userId: string;
	check: FindingCheck;
	openedOn: Day;
	closedOn: Day | null;
	windowStartsOn: Day;
	windowEndsOn: Day;
	figures: Record<string, number | boolean>;
	status: FindingStatus;
	exception: FindingException | null;
	compensatoryMinutes: number | null;
	compensatedOn: Day | null;
	note: string | null;
}

/** Minutes as hours and minutes, `50:00`. */
export function hoursAndMinutes(minutes: number): string {
	const whole = Math.round(minutes);
	return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/**
 * The sentence that says what a finding found, of `name`, or of "you" when
 * null: the person reading their own. Each check's own words are its card's;
 * one whose card has not given them yet says its days.
 */
export function findingSentence(finding: FindingView, name: string | null): string {
	const { figures } = finding;
	if (finding.check === "average_48" && typeof figures.averageMinutes === "number") {
		const weeks = typeof figures.weeks === "number" ? figures.weeks : 17;
		const provisional = figures.provisional === true ? " (provisional)" : "";
		const [who, has] = name === null ? ["You", "have"] : [name, "has"];
		return `${who} ${has} averaged ${hoursAndMinutes(figures.averageMinutes)} a week over ${weeks} weeks${provisional}, and ${has} not opted out of the 48-hour week.`;
	}
	return `${CHECK_LABELS[finding.check]}: not met in ${formatRange(finding.windowStartsOn, finding.windowEndsOn)}.`;
}

/** When the finding held: since its first day, and until it stopped. */
export function findingSpan(finding: Pick<FindingView, "openedOn" | "closedOn">): string {
	return finding.closedOn
		? `From ${formatDayWithYear(finding.openedOn)} to ${formatDayWithYear(finding.closedOn)}`
		: `Since ${formatDayWithYear(finding.openedOn)}`;
}

/** What was decided about a finding, in a line; null while it is open. */
export function decisionLine(finding: FindingView): string | null {
	switch (finding.status) {
		case "open":
			return null;
		case "explained":
			return finding.exception ? `Explained: ${EXCEPTION_LABELS[finding.exception]}` : "Explained";
		case "compensated": {
			const rest = finding.compensatoryMinutes ?? 0;
			const on = finding.compensatedOn ? ` on ${formatDayWithYear(finding.compensatedOn)}` : "";
			const why = finding.exception ? `${EXCEPTION_LABELS[finding.exception]}. ` : "";
			return `${why}Compensatory rest of ${hoursAndMinutes(rest)}${on}`;
		}
		case "acknowledged":
			return "Acknowledged";
		case "cleared":
			return STATUS_LABELS.cleared;
	}
}

/** "Times not recorded on 3 days this week", or null for none. */
export function notRecordedWords(days: number, when = "this week"): string | null {
	if (days === 0) return null;
	return `Times not recorded on ${days === 1 ? "1 day" : `${days} days`} ${when}`;
}
