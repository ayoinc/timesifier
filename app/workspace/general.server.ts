import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { changes, recordStatement } from "~/activity/activity.server";
import type { Clocking } from "~/attendance/clocking";
import { organisationScope, organisations } from "~/db";
import { parsePattern } from "~/lib/codes";
import type { ProjectTracking } from "~/projects/teams";
import { dayOf } from "~/time/calendar";
import * as clock from "~/time/clock";

import { hasClients, type WorkModel } from "./work-model";

/** What `changeGeneral` may change. A field left out stays as it is. */
export interface GeneralSettings {
	timeZone?: string;
	weekStartsOn?: number;
	/** How the organisation works (TS-115a, decision 67). */
	workModel?: WorkModel;
	/** What it calls internal work, in the plural. */
	internalTerm?: string;
	/** Whether every project must have a code (TS-115a); under Both, every client project. */
	projectCodeRequired?: boolean;
	/** Under Both, whether every work code must have a code. */
	workCodeRequired?: boolean;
	/** The pattern new projects are numbered by, already checked by `parsePattern`; null for none. */
	projectCodePattern?: string | null;
	/** The currency of money nobody gives another (TS-067). A rate keeps the one it was set in. */
	currency?: string;
	/** Whether non-billable time counts against hour budgets (TS-069). */
	budgetCountsNonBillable?: boolean;
	/** Who may track time to a project (TS-115c, decision 75). */
	projectTracking?: ProjectTracking;
	/** Whether people work at sites (TS-140). Turning it off deletes no site and clears no entry's site. */
	sites?: boolean;
	/** Whether people clock in and out (TS-143a). Changing it deletes no attendance record. */
	clocking?: Clocking;
	/** The day everyone clocks in from, `YYYY-MM-DD`. */
	clockingFrom?: string;
}

/**
 * The settings whose change is recorded: those that move people's days (TR-11),
 * How you work and the project codes' rules (TS-115a), and who tracks time to
 * a project (TS-115c), whether people work at sites (TS-140), and whether
 * they clock in and out (TS-143a).
 */
const RECORDED = [
	"timeZone",
	"weekStartsOn",
	"workModel",
	"internalTerm",
	"projectCodeRequired",
	"workCodeRequired",
	"projectCodePattern",
	"projectTracking",
	"sites",
	"clocking",
	"clockingFrom",
] as const;

/**
 * Changes the general settings of the organisation `organisationId` (TS-048).
 * The values are already checked; who may change them is the caller's to
 * decide. Changing How you work deletes nothing: under Internal work the
 * clients and the projects' clients stay, and come back with clients. A new
 * pattern numbers from its own number. A change of a recorded setting is
 * recorded as `actorId`'s, with before and after, in the batch that makes it.
 */
export async function changeGeneral(
	db: D1Database,
	organisationId: string,
	settings: GeneralSettings,
	actorId: string,
): Promise<void> {
	const orm = drizzle(db);
	const [before] = await orm
		.select({
			timeZone: organisations.timeZone,
			weekStartsOn: organisations.weekStartsOn,
			workModel: organisations.workModel,
			internalTerm: organisations.internalTerm,
			projectCodeRequired: organisations.projectCodeRequired,
			workCodeRequired: organisations.workCodeRequired,
			projectCodePattern: organisations.projectCodePattern,
			projectTracking: organisations.projectTracking,
			sites: organisations.sites,
			clocking: organisations.clocking,
			clockingFrom: organisations.clockingFrom,
		})
		.from(organisations)
		.where(eq(organisations.id, organisationId))
		.limit(1);
	const patternChanged =
		settings.projectCodePattern !== undefined &&
		settings.projectCodePattern !== before?.projectCodePattern;
	const update = orm
		.update(organisations)
		.set({
			...settings,
			// Kept beside `work_model` until a later migration takes it away (decision 67).
			...(settings.workModel ? { clientsEnabled: hasClients(settings.workModel) } : {}),
			...(patternChanged
				? {
						projectCodeNext: settings.projectCodePattern
							? (parsePattern(settings.projectCodePattern)?.start ?? null)
							: null,
					}
				: {}),
			updatedAt: new Date(clock.now()),
		})
		.where(eq(organisations.id, organisationId));
	const summary = changes(before ?? null, { ...before, ...settings }, RECORDED);
	if (!summary.after || Object.keys(summary.after).length === 0) {
		await update;
		return;
	}
	await orm.batch([
		update,
		recordStatement(
			organisationScope(db, organisationId),
			actorId,
			"organisation.settings_changed",
			{ type: "organisation", id: organisationId, ownerId: null },
			summary,
		).query,
	]);
}

/**
 * Gives a new organisation, at `slug`, the answers its creator gave to How you
 * work (TS-115a), to who tracks time to a project (TS-115c), to whether
 * people work at sites (TS-140) and to whether they clock in and out
 * (TS-143a: yes is everyone, from today in the organisation's zone), as part
 * of creating it: nothing is recorded, as nothing else of its creation is by
 * a person.
 */
export async function startWorkModel(
	db: D1Database,
	slug: string,
	workModel: WorkModel,
	projectTracking: ProjectTracking,
	sites = false,
	clocks = false,
) {
	const [zone] = clocks
		? await drizzle(db)
				.select({ timeZone: organisations.timeZone })
				.from(organisations)
				.where(eq(organisations.slug, slug))
				.limit(1)
		: [];
	const clockingFrom = zone ? dayOf(clock.now(), zone.timeZone) : null;
	await drizzle(db)
		.update(organisations)
		.set({
			workModel,
			clientsEnabled: hasClients(workModel),
			projectTracking,
			sites,
			...(clockingFrom ? { clocking: "everyone", clockingFrom } : {}),
		})
		.where(eq(organisations.slug, slug));
}

let zones: string[] | undefined;

/** Every zone a person may choose, `UTC` first, then by name. */
export function timeZones(): string[] {
	zones ??= ["UTC", ...Intl.supportedValuesOf("timeZone").filter((zone) => zone !== "UTC")];
	return zones;
}
