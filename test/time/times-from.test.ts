import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type OrganisationScope, organisationScope } from "~/db";
import { makeToken } from "~/integrations/api-tokens.server";
import { API_SCOPES } from "~/integrations/scopes";
import { addDays, dayOf, isoWeekday } from "~/time/calendar";
import { startTimer, stopTimer } from "~/time/entries.server";
import { addHours, editEntry, setCellHours } from "~/time/manual.server";
import { timesFromAfter } from "~/time/times-from";
import { captureEmail, type Mailbox, ORIGIN } from "../auth/harness";
import { freshDatabase } from "../db/database";
import harvestExport from "../integrations/fixtures/harvest-time-export.csv?raw";
import { createOrganisation, value } from "../organisations/harness";
import { type Person, person, submit } from "../pages/harness";
import { seedProject } from "../pages/periods-seed";

// How an entry's times were made (TS-151, compliance §2.1, decision 87):
// each writer sets `times_from`, one case each for the timer, a calendar
// slot, the grid, an import and the API. An edit naming the times of a
// typed entry makes it `set`, and so does a cell's new length on a timer's
// entry (attendance §3.1).

const ZONE = "UTC";
const TODAY = dayOf(Date.now(), ZONE);
/**
 * Last week's Wednesday, a working day of a new organisation's schedule: from
 * the clock, so it has passed at any instant the tests run at (TS-124).
 */
const DAY = addDays(TODAY, -(isoWeekday(TODAY) - 1) - 5);
const AT = (clock: string) => Date.parse(`${DAY}T${clock}:00Z`);
const HOUR = 3_600_000;

let mailbox: Mailbox;
let ada: Person;
let acme: { id: string; slug: string };
let scope: OrganisationScope;
let site: string;

beforeEach(async () => {
	await freshDatabase();
	mailbox = captureEmail();
	ada = await person(mailbox, "ada@example.com");
	acme = await createOrganisation(ada.cookie, "Acme");
	await env.DB.prepare("update users set name = 'Ada Lovelace' where id = ?")
		.bind(ada.user.id)
		.run();
	scope = organisationScope(env.DB, acme.id);
	site = await seedProject(acme.id, "Site");
}, 30_000);

afterEach(() => {
	vi.restoreAllMocks();
});

const timesFrom = (id: string | undefined) =>
	value<string>("select times_from from time_entries where id = ?", id);

/** Ada's timer, started at 09:00 and stopped at 11:00 on `DAY`; its entry's id. */
async function timed(): Promise<string> {
	const started = await startTimer(scope, {
		userId: ada.user.id,
		projectId: site,
		description: null,
		zone: ZONE,
		now: AT("09:00"),
	});
	if (!started.ok) throw new Error(started.reason);
	expect(await timesFrom(started.started.id)).toBe("timer");
	await stopTimer(scope, ada.user.id, AT("11:00"));
	return started.started.id;
}

/** Hours typed into the grid's empty cell of Site on `DAY`; the entry's id. */
async function typed(minutes = 90): Promise<string> {
	const set = await setCellHours(scope, ada.user.id, {
		projectId: site,
		day: DAY,
		minutes,
		zone: ZONE,
		now: Date.now(),
	});
	expect(set.ok).toBe(true);
	return (await value<string>(
		"select id from time_entries where user_id = ? and spent_on = ?",
		ada.user.id,
		DAY,
	)) as string;
}

describe("each writer sets where an entry's times came from", () => {
	it("the timer: timer, started and stopped", async () => {
		const id = await timed();
		expect(await timesFrom(id)).toBe("timer");
	});

	it("a calendar slot: set, at the start chosen", async () => {
		const added = await addHours(scope, ada.user.id, {
			projectId: site,
			description: null,
			day: DAY,
			minutes: 60,
			startedAt: AT("13:00"),
			zone: ZONE,
			now: Date.now(),
		});
		if (!added.ok) throw new Error(added.reason);
		expect(added.entry?.startedAt.getTime()).toBe(AT("13:00"));
		expect(await timesFrom(added.entry?.id)).toBe("set");
	});

	it("the grid: typed, its start placed by Timesifier", async () => {
		expect(await timesFrom(await typed())).toBe("typed");
	});

	it("an import: import, its file name the reason of each row it records", async () => {
		const body = new FormData();
		body.set("intent", "upload");
		body.set("kind", "time");
		body.set("file", new File([harvestExport], "harvest.csv", { type: "text/csv" }));
		const path = `/app/${acme.slug}/integrations/import`;
		const uploaded = await exports.default.fetch(
			new Request(`${ORIGIN}${path}?kind=time`, {
				method: "POST",
				headers: { Origin: ORIGIN, Cookie: ada.cookie, "CF-Connecting-IP": ada.client },
				body,
				redirect: "manual",
			}),
		);
		const importId =
			new URL(uploaded.headers.get("Location") ?? "", ORIGIN).searchParams.get("import") ?? "";
		await submit(`${path}?kind=time`, { intent: "import", importId }, ada);

		const { results } = await env.DB.prepare(
			"select distinct times_from from time_entries where import_id = ?",
		)
			.bind(importId)
			.all<{ times_from: string }>();
		expect(results).toEqual([{ times_from: "import" }]);
		const { results: reasons } = await env.DB.prepare(
			"select distinct a.reason from activity_records a join time_entries e on e.id = a.subject_id where e.import_id = ?",
		)
			.bind(importId)
			.all<{ reason: string }>();
		expect(reasons).toEqual([{ reason: "harvest.csv" }]);
	});

	it("the API: set with started_at, typed without", async () => {
		const token = await makeToken(scope, ada.user.id, "Test", API_SCOPES);
		const post = async (body: Record<string, unknown>) => {
			const response = await exports.default.fetch(
				new Request(`${ORIGIN}/api/v1/time_entries`, {
					method: "POST",
					headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
					body: JSON.stringify({ project_id: site, hours: 1, ...body }),
				}),
			);
			expect(response.status).toBe(201);
			return (await response.json()) as { id: string; times_from: string };
		};
		const named = await post({ started_at: `${DAY}T14:00:00Z` });
		expect(named.times_from).toBe("set");
		expect(await timesFrom(named.id)).toBe("set");
		const placed = await post({ spent_date: addDays(DAY, -1) });
		expect(placed.times_from).toBe("typed");
	});
});

describe("a change of times", () => {
	it("an edit of the times of a typed entry makes it set; one that leaves them keeps it typed", async () => {
		const id = await typed();
		const entry = await value<number>("select started_at from time_entries where id = ?", id);
		const start = entry as number;
		const edit = (startedAt: number, endedAt: number, description: string) =>
			editEntry(
				scope,
				ada.user.id,
				ZONE,
				id,
				{ projectId: site, description, startedAt, endedAt },
				Date.now(),
			);

		expect((await edit(start, start + 1.5 * HOUR, "Same times")).ok).toBe(true);
		expect(await timesFrom(id)).toBe("typed");
		expect((await edit(AT("10:00"), AT("11:30"), "Named times")).ok).toBe(true);
		expect(await timesFrom(id)).toBe("set");
	});

	it("cell on a timer entry: a new length makes it set", async () => {
		const id = await timed();
		const set = await setCellHours(scope, ada.user.id, {
			projectId: site,
			day: DAY,
			minutes: 180,
			zone: ZONE,
			now: Date.now(),
		});
		expect(set.ok).toBe(true);
		expect(await value("select started_at from time_entries where id = ?", id)).toBe(AT("09:00"));
		expect(await timesFrom(id)).toBe("set");
	});

	it("a new length keeps a typed start placed, and a moved start is placed", () => {
		const length = { startMoved: false, endMoved: true, named: false };
		expect(timesFromAfter("typed", length)).toBe("typed");
		expect(timesFromAfter("timer", length)).toBe("set");
		expect(timesFromAfter("set", length)).toBe("set");
		expect(timesFromAfter("timer", { startMoved: true, endMoved: true, named: false })).toBe(
			"typed",
		);
		expect(timesFromAfter("import", { startMoved: true, endMoved: false, named: true })).toBe(
			"set",
		);
		expect(timesFromAfter("unknown", { startMoved: false, endMoved: false, named: true })).toBe(
			"unknown",
		);
	});
});
