import { env } from "cloudflare:workers";
import { asc, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { among, type OrganisationScope, organisationScope, users } from "~/db";
import { bodyOf } from "~/lib/background.server";
import { exportFilename } from "~/organisations/export-filename";
import { membershipContext } from "~/organisations/membership.server";
import { BYTE_ORDER_MARK, csvLine } from "~/reports/csv";
import { dayOf } from "~/time/calendar";
import * as clock from "~/time/clock";

import type { Route } from "./+types/integrations.export";

// Every entry of the organisation as a CSV (TS-014b amended by TS-076), below
// Integrations, so only its owners and admins reach it. The columns are
// Harvest's import columns and an email, so the file can be imported again,
// here or in Harvest. It is streamed a page at a time and nothing is stored.
// Overtime (TS-095) is a last column of its own, Yes or No; an import here
// reads each row's kind from the day's limits again, and Harvest ignores it.
// Each row's date is the entry's stored day (decision 39). The client and the
// project each have their code in a column just before their name (TS-115a),
// empty when they have none; an import reads the names and passes over the
// codes, as Harvest does any column it does not know.

/**
 * The columns, in their order: Harvest's eight, each name after its code,
 * then the person's email and whether it is overtime.
 */
export const EXPORT_COLUMNS = [
	"Date",
	"Client code",
	"Client",
	"Project code",
	"Project",
	"Task",
	"Notes",
	"Hours",
	"First name",
	"Last name",
	"Email",
	"Overtime",
] as const;

/**
 * Entries a page. Each page is one statement that starts after the last row
 * of the one before, through the index on `(organisation_id, started_at, id)`
 * (TS-113, decision 58), so a year of a 300-person organisation is about a
 * hundred statements and nothing is held but the page being written.
 */
export const EXPORT_PAGE = 2_000;

/** What the rows name, by id. */
interface Names {
	project: Map<string, { name: string; code: string | null; clientId: string | null }>;
	client: Map<string, { name: string; code: string | null }>;
	task: Map<string, string>;
	person: Map<string, { name: string; email: string }>;
}

/** Names by id, read before the file starts, so a file that is never read reads nothing more. */
async function namesOf(scope: OrganisationScope): Promise<Names> {
	const [projects, clients, tasks, memberships] = await Promise.all([
		scope.projects.select(),
		scope.clients.select(),
		scope.tasks.select(),
		scope.memberships.select(),
	]);
	const people = memberships.length
		? await drizzle(env.DB)
				.select({ id: users.id, name: users.name, email: users.email })
				.from(users)
				.where(
					among(
						users.id,
						memberships.map((m) => m.userId),
					),
				)
		: [];
	return {
		project: new Map(projects.map((p) => [p.id, p])),
		client: new Map(clients.map((c) => [c.id, c])),
		task: new Map(tasks.map((t) => [t.id, t.name])),
		person: new Map(people.map((p) => [p.id, p])),
	};
}

async function* chunks(
	scope: OrganisationScope,
	{ project, client, task, person }: Names,
	now: number,
) {
	yield BYTE_ORDER_MARK + csvLine(EXPORT_COLUMNS);
	// Oldest first, a page at a time: each page starts after the last row of the one before.
	let after: { at: Date; id: string } | null = null;
	for (;;) {
		const last = after;
		const entries = await scope.timeEntries.select(
			(e) =>
				last ? sql`(${e.startedAt}, ${e.id}) > (${last.at.getTime()}, ${last.id})` : undefined,
			{ orderBy: (e) => [asc(e.startedAt), asc(e.id)], limit: EXPORT_PAGE },
		);
		if (entries.length === 0) return;
		let chunk = "";
		for (const entry of entries) {
			const who = person.get(entry.userId);
			const [first = "", ...rest] = (who?.name ?? "").split(" ");
			const of = project.get(entry.projectId);
			const by = of?.clientId ? client.get(of.clientId) : undefined;
			const minutes = ((entry.endedAt?.getTime() ?? now) - entry.startedAt.getTime()) / 60_000;
			chunk += csvLine([
				entry.spentOn,
				by?.code ?? "",
				by?.name ?? "",
				of?.code ?? "",
				of?.name ?? "",
				entry.taskId ? (task.get(entry.taskId) ?? "") : "",
				entry.description ?? "",
				(Math.round((minutes / 60) * 100) / 100).toFixed(2),
				first,
				rest.join(" "),
				who?.email ?? "",
				entry.overtime ? "Yes" : "No",
			]);
		}
		yield chunk;
		const end = entries.at(-1);
		if (end) after = { at: end.startedAt, id: end.id };
		if (entries.length < EXPORT_PAGE) return;
	}
}

export async function loader({ context }: Route.LoaderArgs) {
	const { organisation } = context.get(membershipContext);
	const scope = organisationScope(env.DB, organisation.id);
	const body = bodyOf(chunks(scope, await namesOf(scope), clock.now())).pipeThrough(
		new TextEncoderStream(),
	);
	return new Response(body, {
		headers: {
			"Content-Type": "text/csv; charset=utf-8; header=present",
			"Content-Disposition": `attachment; filename="${exportFilename(organisation.name, "all-time", dayOf(clock.now(), organisation.timeZone), "csv")}"`,
			"Cache-Control": "no-store",
		},
	});
}
