import { asc, eq, gt } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import { organisations, workingTimePass } from "./schema";

// The daily pass of the working time checks across organisations (TS-152,
// decision 88): the one place that reads where it stands and lists the
// organisations after it. Each organisation is then judged through its scope.

const PASS = "checks";

/** Where the day's pass stands. */
export interface WorkingTimePass {
	/** The UTC day it judges for. */
	day: string;
	/** The last organisation it judged; null before the first. */
	lastOrganisation: string | null;
	finished: boolean;
}

/** Where the pass stands for `day`: a pass of an earlier day is a new pass, from the start. */
export async function workingTimePassOf(
	database: D1Database,
	day: string,
): Promise<WorkingTimePass> {
	const [row] = await drizzle(database)
		.select()
		.from(workingTimePass)
		.where(eq(workingTimePass.name, PASS))
		.limit(1);
	if (!row || row.day !== day) return { day, lastOrganisation: null, finished: false };
	return { day, lastOrganisation: row.lastOrganisation, finished: row.finished };
}

/** Writes where the pass stands. */
export async function keepWorkingTimePass(
	database: D1Database,
	stands: WorkingTimePass,
): Promise<void> {
	await drizzle(database)
		.insert(workingTimePass)
		.values({ name: PASS, ...stands })
		.onConflictDoUpdate({ target: workingTimePass.name, set: stands });
}

/** The organisations after `after`, in the order of their ids, with their zones. */
/** The first `limit` organisations after `after`, in the order of their ids, with their zones. */
export function organisationsAfter(database: D1Database, after: string | null, limit: number) {
	return drizzle(database)
		.select({ id: organisations.id, timeZone: organisations.timeZone })
		.from(organisations)
		.where(after === null ? undefined : gt(organisations.id, after))
		.orderBy(asc(organisations.id))
		.limit(limit);
}
