// How an entry's start and end were made (TS-151, compliance §2.1, decision
// 87): `time_entries.times_from`. `timer` and `set` are real instants, read by
// the rest and break checks and by Pay rules' night bands; `typed`, `import`
// and `unknown` are placed, and only their lengths are facts.

export const TIMES_FROM = ["timer", "set", "typed", "import", "unknown"] as const;
export type TimesFrom = (typeof TIMES_FROM)[number];

/** A stored `times_from` as one of the known values; anything else is `unknown`. */
export function timesFromOf(value: string): TimesFrom {
	return (TIMES_FROM as readonly string[]).includes(value) ? (value as TimesFrom) : "unknown";
}

/** The values whose start and end are real instants, which the working time checks of instants read (TS-152). */
export const REAL_TIMES = ["timer", "set"] as const satisfies readonly TimesFrom[];

/** Whether an entry's times are real instants. */
export function hasRealTimes(timesFrom: string): boolean {
	return (REAL_TIMES as readonly string[]).includes(timesFrom);
}

/** How a change moved an entry's times. */
export interface TimesChange {
	/** Whether its start moved. */
	startMoved: boolean;
	/** Whether its end moved. */
	endMoved: boolean;
	/** Whether the person named the times: an edit with a start and an end, the API's `started_at` or `ended_at`. */
	named: boolean;
}

/**
 * What an entry's times come from after a change, from what they came from
 * before. Times the person named are `set`. A new length alone keeps the
 * start: a timer's real start with a stated length is `set` (attendance
 * §3.1, rule 3), and any other entry keeps what it had. A start Timesifier
 * moved to fit the day (`placeOnDay`) is placed, so `typed`. A change that
 * moves neither keeps it.
 */
export function timesFromAfter(was: TimesFrom, change: TimesChange): TimesFrom {
	if (!change.startMoved && !change.endMoved) return was;
	if (change.named) return "set";
	if (change.startMoved) return "typed";
	return was === "timer" ? "set" : was;
}
