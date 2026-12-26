import * as z from "zod";

import type { Day } from "~/time/calendar";

/**
 * Who clocks in and out (TS-143a, attendance.md section 3.2). An organisation
 * answers "Do people clock in and out?" in How you work: No, which is the
 * answer of every organisation until it says otherwise; Chosen teams, each
 * with the day it clocks in from; or Everyone, from a chosen day. Nothing
 * here reads the database.
 *
 * While the answer is No, no page shows the clock or a control for it and no
 * statement reads an attendance table.
 */

export const CLOCKINGS = ["off", "teams", "everyone"] as const;
export const Clocking = z.enum(CLOCKINGS);
export type Clocking = z.infer<typeof Clocking>;

/** The question, as How you work and `/app/new` ask it. */
export const CLOCKING_QUESTION = "Do people clock in and out?";

/** Its answers, the default first: the field's value, its label and what it means. */
export const CLOCKING_ANSWERS = [
	{
		value: "off",
		label: "No",
		hint: "People fill in their timesheets. Nothing about clocking is shown anywhere.",
	},
	{
		value: "teams",
		label: "Chosen teams",
		hint: "The people of each team you choose clock in and out from a day you set. Everyone else fills in a timesheet.",
	},
	{
		value: "everyone",
		label: "Everyone",
		hint: "Everyone clocks in and out from a day you choose. Their time comes from the clock.",
	},
] as const satisfies readonly { value: Clocking; label: string; hint: string }[];

/** The answer's label: "No", "Chosen teams", "Everyone". */
export function clockingLabel(clocking: Clocking): string {
	return CLOCKING_ANSWERS.find((answer) => answer.value === clocking)?.label ?? "No";
}

/** The two answers `/app/new` offers: a new organisation has no teams to choose yet. */
export const START_CLOCKING_ANSWERS = [
	{ value: "no", label: "No", hint: CLOCKING_ANSWERS[0].hint },
	{
		value: "yes",
		label: "Yes",
		hint: "Everyone clocks in and out from today. You can choose teams instead, or another day, in Workspace settings.",
	},
] as const;

/** Where a person stands for clocking: the organisation's answer, and the days their teams clock in from. */
export interface ClockingPlace {
	clocking: Clocking;
	/** The day everyone clocks in from; read under `everyone`. */
	clockingFrom: Day | null;
	/** The "Clocks in from" day of each team the person is in, null for a team that does not clock; read under `teams`. */
	teamsClockFrom: readonly (Day | null)[];
}

/**
 * Whether the person clocks on `day`: the answer is Everyone and the day is
 * on or after the organisation's day, or it is Chosen teams and a team of
 * theirs clocks in from a day on or before it.
 */
export function clocksOn(place: ClockingPlace, day: Day): boolean {
	switch (place.clocking) {
		case "off":
			return false;
		case "everyone":
			return place.clockingFrom !== null && place.clockingFrom <= day;
		case "teams":
			return place.teamsClockFrom.some((from) => from !== null && from <= day);
	}
}

/**
 * What every writer of time tells a person who clocks, when a change would
 * put time outside their attendance (attendance.md section 3.2, rule 2).
 */
export const CLOCKER_REFUSAL =
	"You clock in and out here. Time comes from your clock; ask for a correction.";
