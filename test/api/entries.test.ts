import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { organisationScope } from "~/db";
import { makeToken } from "~/integrations/api-tokens.server";
import { API_SCOPES } from "~/integrations/scopes";
import { captureEmail, type Mailbox, ORIGIN } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { createOrganisation, row, seedMembership, value } from "../organisations/harness";
import { type Person, person, submit } from "../pages/harness";
import { seedProject } from "../pages/periods-seed";

// The API's PATCH and DELETE of an entry in a week that was ever submitted
// (TS-151, compliance §3.11, decision 87): without a reason they answer 422
// `reason_required` and change nothing; with one, the reason is kept with the
// change's row in the activity log. A week never submitted needs none.

const MONDAY = "2026-11-09";
const TUESDAY = "2026-11-10";

let mailbox: Mailbox;
let ada: Person;
let max: Person;
let acme: { id: string; slug: string };
let site: string;
let token: string;

beforeEach(async () => {
	await freshDatabase();
	mailbox = captureEmail();
	ada = await person(mailbox, "ada@example.com");
	acme = await createOrganisation(ada.cookie, "Acme");
	max = await person(mailbox, "max@example.com");
	await seedMembership(acme.id, max.user.id, "member");
	site = await seedProject(acme.id, "Site");
	token = await makeToken(organisationScope(env.DB, acme.id), max.user.id, "Test", API_SCOPES);
}, 30_000);

afterEach(() => {
	vi.restoreAllMocks();
});

function api(path: string, method = "GET", body?: unknown): Promise<Response> {
	const headers = new Headers({ Authorization: `Bearer ${token}` });
	if (body !== undefined) headers.set("Content-Type", "application/json");
	return exports.default.fetch(
		new Request(`${ORIGIN}/api/v1${path}`, {
			method,
			headers,
			body: body === undefined ? undefined : JSON.stringify(body),
		}),
	);
}

/** Max's hour on Tuesday through the API; its id. */
async function anHour(): Promise<string> {
	const made = await api("/time_entries", "POST", {
		project_id: site,
		spent_date: TUESDAY,
		hours: 1,
	});
	expect(made.status).toBe(201);
	return ((await made.json()) as { id: string }).id;
}

/** Max submits the week on the Timesheet, and Ada returns it on Approvals. */
async function submittedAndReturned() {
	const sheet = `/app/${acme.slug}?index`;
	expect(
		(await submit(sheet, { intent: "submit", startsOn: MONDAY }, max, { byScript: true })).status,
	).toBe(200);
	const period = await value<string>("select id from periods where user_id = ?", max.user.id);
	expect(
		(
			await submit(
				`/app/${acme.slug}/approvals`,
				{ intent: "return", periodId: period as string, comment: "Tuesday is wrong" },
				ada,
				{ byScript: true },
			)
		).status,
	).toBe(200);
}

const records = (id: string) =>
	value<number>("select count(*) from activity_records where subject_id = ?", id);

describe("an entry in a week that was ever submitted", () => {
	it("PATCH needs a reason", async () => {
		const id = await anHour();
		await submittedAndReturned();
		const before = await records(id);

		const refused = await api(`/time_entries/${id}`, "PATCH", { hours: 2 });
		expect(refused.status).toBe(422);
		const problem = (await refused.json()) as { error: { code: string; message: string } };
		expect(problem.error.code).toBe("reason_required");
		expect(problem.error.message).toBe(
			"This entry's week was submitted before, so say why you're changing it.",
		);
		// Nothing changed: not the entry, not the log.
		const shown = (await (await api(`/time_entries/${id}`)).json()) as { hours: number };
		expect(shown.hours).toBe(1);
		expect(await records(id)).toBe(before);

		// A reason of spaces is none.
		expect((await api(`/time_entries/${id}`, "PATCH", { hours: 2, reason: "  " })).status).toBe(
			422,
		);
		// One longer than the log keeps is refused as it is.
		expect(
			(await api(`/time_entries/${id}`, "PATCH", { hours: 2, reason: "x".repeat(501) })).status,
		).toBe(422);

		const changed = await api(`/time_entries/${id}`, "PATCH", {
			hours: 2,
			reason: "Forgot the second hour",
		});
		expect(changed.status).toBe(200);
		expect(((await changed.json()) as { hours: number }).hours).toBe(2);
		expect(
			await row(
				"select source, reason from activity_records where subject_id = ? and action = 'time_entry.updated'",
				id,
			),
		).toEqual({ source: "api", reason: "Forgot the second hour" });
	});

	it("DELETE needs a reason, given in the query", async () => {
		const id = await anHour();
		await submittedAndReturned();

		const refused = await api(`/time_entries/${id}`, "DELETE");
		expect(refused.status).toBe(422);
		expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
			"reason_required",
		);
		expect(await value("select count(*) from time_entries where id = ?", id)).toBe(1);

		const deleted = await api(
			`/time_entries/${id}?reason=${encodeURIComponent("Logged twice")}`,
			"DELETE",
		);
		expect(deleted.status).toBe(204);
		expect(await value("select count(*) from time_entries where id = ?", id)).toBe(0);
		expect(
			await value(
				"select reason from activity_records where subject_id = ? and action = 'time_entry.deleted'",
				id,
			),
		).toBe("Logged twice");
	});

	it("a week never submitted needs none", async () => {
		const id = await anHour();
		expect((await api(`/time_entries/${id}`, "PATCH", { hours: 2 })).status).toBe(200);
		expect(
			await value(
				"select reason from activity_records where subject_id = ? and action = 'time_entry.updated'",
				id,
			),
		).toBeNull();
		expect((await api(`/time_entries/${id}`, "DELETE")).status).toBe(204);
	});
});
