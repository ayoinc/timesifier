import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { clocksOn } from "~/attendance/clocking";
import { organisationScope } from "~/db";
import { codedName } from "~/lib/codes";
import type { Membership } from "~/organisations/membership.server";
import { dayOf } from "~/time/calendar";
import * as clock from "~/time/clock";
import { runningEntry } from "~/time/entries.server";
import { ownZoneOf } from "~/time/zones.server";

/** What the timer's control in the navigation shows (TS-051). */
export interface NavigationTimerData {
	/** The person's running entry: its project's code and name, and when it started. Null when nothing runs. */
	running: { projectName: string; startedAt: number } | null;
	/** Whether the person has chosen a zone, or had one set from their browser (TS-012a). */
	hasTimeZone: boolean;
	/** The time of the request: what the server draws the elapsed time at. */
	now: number;
	/**
	 * Present, and true, for a person who clocks in and out today, or whose
	 * running entry is the clock's (TS-143a): the control leads to Clock, and
	 * offers neither Track time nor Stop. Absent for everybody else.
	 */
	clock?: true;
}

/**
 * What the timer's control shows on every page of an organisation, read by
 * the organisation layout's loader: the person's running entry, or null, and
 * whether they have a zone of their own yet. Until they do, the control sets
 * it from the browser's.
 */
export async function navigationTimer(membership: Membership): Promise<NavigationTimerData> {
	const scope = organisationScope(env.DB, membership.organisation.id);
	const [entry, ownZone] = await Promise.all([
		runningEntry(scope, membership.user.id),
		ownZoneOf(membership),
	]);
	let running: NavigationTimerData["running"] = null;
	if (entry) {
		const [project] = await scope.projects.select((p) => eq(p.id, entry.projectId), { limit: 1 });
		running = {
			projectName: project ? codedName(project.code, project.name) : "",
			startedAt: entry.startedAt.getTime(),
		};
	}
	const now = clock.now();
	const { organisation } = membership;
	// Read from the membership alone: nothing more is asked of the database.
	const clocks =
		Boolean(entry?.attendanceId) ||
		(organisation.clocking !== "off" &&
			clocksOn(organisation, dayOf(now, ownZone ?? organisation.timeZone)));
	return { running, hasTimeZone: ownZone !== null, now, ...(clocks ? { clock: true } : {}) };
}
