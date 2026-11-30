import { versionOn } from "~/schedules/schedules";
import { addDays, type Day } from "~/time/calendar";
import { formatDuration } from "~/time/format";

import type { Contract } from "./contracts";
import { spanOn } from "./spans";

/**
 * The 48-hour week (TS-098c, research/contracts-model.md section 3): a worker
 * may not work more than 48 hours a week on average, over 17 weeks, unless
 * they have opted out in writing. Team and Approvals flag a person whose
 * tracked time over the 17 whole weeks before the current one averages more;
 * they refuse nothing. Leave is not working time: only tracked entries count,
 * regular and overtime alike. Nothing here reads the database:
 * `working-time.server.ts` does.
 */

/** The weeks the average is taken over. */
export const REFERENCE_WEEKS = 17;

/** The most a week may hold on average, in whole minutes: 48 hours. */
export const AVERAGE_WEEK_LIMIT_MINUTES = 48 * 60;

/** The days the average is taken over: the 17 whole weeks before the week that starts on `currentStartsOn`. */
export function referenceDays(currentStartsOn: Day): { startsOn: Day; endsOn: Day } {
	return {
		startsOn: addDays(currentStartsOn, -7 * REFERENCE_WEEKS),
		endsOn: addDays(currentStartsOn, -1),
	};
}

/**
 * A week's average of `trackedSeconds` over the reference weeks, in whole
 * minutes, as the flag says it: a week that comes to 48:00 and some seconds is
 * 48:00, within the limit.
 */
export function averageWeekMinutes(trackedSeconds: number): number {
	return Math.floor(trackedSeconds / REFERENCE_WEEKS / 60);
}

/**
 * Whether the 48-hour week holds `today` for a person with `contracts`, and
 * `markedContractor` the mark on their membership: a worker who has not opted
 * out. The contract that covers today says whether they are a contractor,
 * who is not a worker under the regulations, and its version in force today
 * whether they opted out; with none, the mark says, and a person who is not
 * marked a contractor is a worker with no opt-out recorded.
 */
export function heldTo48Hours(
	contracts: readonly Contract[],
	markedContractor: boolean,
	today: Day,
): boolean {
	const contract = spanOn(contracts, today);
	if (!contract) return !markedContractor;
	if (contract.kind === "contractor") return false;
	return versionOn(contract, today).optedOutOf48On === null;
}

/**
 * The flag for a person who tracked `trackedSeconds` over the reference
 * weeks, held to the 48-hour week: null when their average is within it.
 * "Bea has averaged 49:10 a week over 17 weeks, and has not opted out of the
 * 48-hour week."
 */
export function workingTimeFlag(name: string, trackedSeconds: number): string | null {
	const average = averageWeekMinutes(trackedSeconds);
	if (average <= AVERAGE_WEEK_LIMIT_MINUTES) return null;
	return `${name} has averaged ${formatDuration(average * 60)} a week over ${REFERENCE_WEEKS} weeks, and has not opted out of the 48-hour week.`;
}
