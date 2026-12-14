import type { OrganisationScope } from "~/db";
import type { Day } from "~/time/calendar";

import type { FindingCheck, FindingStatus } from "./findings";

// How a run of the daily job turns what a check judged into findings
// (TS-152, decision 88), with nothing that reads the database.

/** One breach a check judged: an occurrence, or an episode of an average. */
export interface Breach {
	/** The first day it held. A finding is known by its person, check and this day. */
	openedOn: Day;
	/** The first day it no longer held; null while it still holds. */
	closedOn: Day | null;
	/** The days it was judged on. */
	windowStartsOn: Day;
	windowEndsOn: Day;
	/** The minutes and counts its sentence shows. */
	figures: Record<string, number | boolean>;
}

/** A finding as it is stored, as far as the job reads it. */
export interface StoredFinding extends Breach {
	id: string;
	status: FindingStatus;
}

/** What one person's run of one check writes. */
export interface Reconciled {
	/** Breaches no finding holds yet. */
	opened: Breach[];
	/** Findings whose days or figures moved, or that hold again after a correction cleared them. */
	changed: { id: string; changes: Partial<Breach> & { status?: FindingStatus } }[];
	/** Findings a correction made stop holding: kept, marked `cleared`. */
	cleared: string[];
}

const sameFigures = (a: Breach["figures"], b: Breach["figures"]) => {
	const keys = Object.keys(a);
	return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
};

/** What of `judged` differs from `stored`, as changes to write; empty when nothing does. */
function differences(stored: Breach, judged: Breach): Partial<Breach> {
	const changes: Partial<Breach> = {};
	if (stored.closedOn !== judged.closedOn) changes.closedOn = judged.closedOn;
	if (stored.windowStartsOn !== judged.windowStartsOn)
		changes.windowStartsOn = judged.windowStartsOn;
	if (stored.windowEndsOn !== judged.windowEndsOn) changes.windowEndsOn = judged.windowEndsOn;
	if (!sameFigures(stored.figures, judged.figures)) changes.figures = judged.figures;
	return changes;
}

/**
 * One person's findings of one check after a run that judged the days `from`
 * to `to`, given the findings stored that reach those days and what the check
 * judged there.
 *
 * - A breach no finding holds opens one; the unique key on its first day
 *   keeps a second run from opening it twice.
 * - A finding whose breach is judged again takes its days and figures, and
 *   one that a correction had cleared holds again, `open`.
 * - A breach that starts on `from` continues a finding opened before it and
 *   not yet closed; one opened before `from` that is not judged to continue
 *   closed on `from` at the latest.
 * - An `open` finding of these days no breach holds any longer is `cleared`,
 *   and kept. A decided one (explained, compensated or acknowledged) keeps
 *   its decision, its note and who made it: it is only closed, on the day it
 *   opened, as it now holds on none (compliance §3.11, decision 88).
 * - `untouchable` is a finding the run may neither change nor clear: one
 *   reaching a day whose times were not recorded, for a check of instants
 *   (compliance §3.1, owner's answer C6).
 */
export function reconcile(
	stored: readonly StoredFinding[],
	judged: readonly Breach[],
	from: Day,
	to: Day,
	untouchable: (finding: StoredFinding) => boolean = () => false,
): Reconciled {
	const result: Reconciled = { opened: [], changed: [], cleared: [] };
	const byFirstDay = new Map(stored.map((f) => [f.openedOn, f]));
	// The finding of an episode that began before these days and was still running at their start.
	const carried = stored
		.filter((f) => f.openedOn < from && (f.closedOn === null || f.closedOn > from))
		.sort((a, b) => (a.openedOn < b.openedOn ? 1 : -1))[0];
	const matched = new Set<string>();
	for (const breach of judged) {
		const own =
			byFirstDay.get(breach.openedOn) ??
			(breach.openedOn === from && carried ? carried : undefined);
		if (!own) {
			result.opened.push(breach);
			continue;
		}
		matched.add(own.id);
		if (untouchable(own)) continue;
		const changes: Partial<Breach> & { status?: FindingStatus } = differences(own, {
			...breach,
			openedOn: own.openedOn,
		});
		if (own.status === "cleared") changes.status = "open";
		if (Object.keys(changes).length > 0) result.changed.push({ id: own.id, changes });
	}
	if (carried && !matched.has(carried.id) && !untouchable(carried)) {
		result.changed.push({ id: carried.id, changes: { closedOn: from } });
	}
	for (const finding of stored) {
		if (matched.has(finding.id) || finding.status === "cleared") continue;
		if (finding.openedOn < from || finding.openedOn > to) continue;
		if (untouchable(finding)) continue;
		if (finding.status === "open") result.cleared.push(finding.id);
		else if (finding.closedOn !== finding.openedOn) {
			result.changed.push({ id: finding.id, changes: { closedOn: finding.openedOn } });
		}
	}
	return result;
}

/** The days, of `days`, a finding's window reaches. */
export function reaches(
	finding: Pick<Breach, "windowStartsOn" | "windowEndsOn">,
	days: ReadonlySet<Day>,
): boolean {
	for (const day of days) {
		if (day >= finding.windowStartsOn && day <= finding.windowEndsOn) return true;
	}
	return false;
}

/** A check the daily job runs. */
export interface CheckOf<Data> {
	check: FindingCheck;
	/**
	 * Whether it reads instants (rest, break and night checks): a day whose
	 * times were not recorded is not judged by it, and never opens or clears
	 * its finding. Totals (the averages) read every day's hours.
	 */
	readsInstants: boolean;
	/** The first day a run judges, for a run whose last day is `last`: as far back as a correction can move a finding. */
	firstDay(last: Day): Day;
	/** What it reads of `people` to judge `from` to `to`. */
	read(context: ReadContext, from: Day, to: Day): Promise<Map<string, Data>>;
	/** The breaches of one person from `from` to `to`, each window ending on a day of them. */
	judge(data: Data, from: Day, to: Day): Breach[];
}

/** What a check's reading is given. */
export interface ReadContext {
	/** The organisation's scope. */
	scope: OrganisationScope;
	/** The people judged: members held to the checks. */
	people: readonly HeldPerson[];
	/** The days whose times were not recorded, by person, from `from` to `to`. */
	notRecorded: ReadonlyMap<string, ReadonlySet<Day>>;
}

/** A member the checks hold, and the days they hold them on. */
export interface HeldPerson {
	userId: string;
	/** Whether they are held on `day`: not a contractor then. */
	heldOn(day: Day): boolean;
}
