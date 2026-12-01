import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { organisationScope } from "~/db";
import { addHours, deleteEntry, ENTRY_FIELDS, editEntry } from "~/time/manual.server";
import { captureEmail } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { createOrganisation, row } from "../organisations/harness";
import { open, type Person, person, textOf } from "../pages/harness";
import { seedProject } from "../pages/periods-seed";

// The activity log records an entry's day (TS-151, compliance §2.2):
// `ENTRY_FIELDS` holds `spentOn`, so a correction that moves an entry to
// another day says so, and not only through its changed start.

const ZONE = "UTC";
/** The instant the writers are told it is: after the days below, whenever the tests run. */
const NOW = Date.parse("2026-11-12T12:00:00Z");

let ada: Person;
let acme: { id: string; slug: string };
let site: string;

beforeEach(async () => {
	await freshDatabase();
	ada = await person(captureEmail(), "ada@example.com");
	acme = await createOrganisation(ada.cookie, "Acme");
	site = await seedProject(acme.id, "Site");
}, 30_000);

const summaryOf = async (action: string, id: string) =>
	JSON.parse(
		(
			await row<{ summary: string }>(
				"select summary from activity_records where action = ? and subject_id = ?",
				action,
				id,
			)
		)?.summary ?? "{}",
	);

describe("an entry's day in the activity log", () => {
	it("a move to another day is recorded", async () => {
		expect(ENTRY_FIELDS).toContain("spentOn");
		const scope = organisationScope(env.DB, acme.id);
		const added = await addHours(scope, ada.user.id, {
			projectId: site,
			description: null,
			day: "2026-11-10",
			minutes: 60,
			startedAt: Date.parse("2026-11-10T09:00:00Z"),
			zone: ZONE,
			now: NOW,
		});
		if (!added.ok) throw new Error(added.reason);
		const id = added.entry?.id ?? "";
		expect((await summaryOf("time_entry.created", id)).after.spentOn).toBe("2026-11-10");

		const moved = await editEntry(
			scope,
			ada.user.id,
			ZONE,
			id,
			{
				projectId: site,
				description: null,
				startedAt: Date.parse("2026-11-11T09:00:00Z"),
				endedAt: Date.parse("2026-11-11T10:00:00Z"),
			},
			NOW,
		);
		expect(moved.ok).toBe(true);
		const update = await summaryOf("time_entry.updated", id);
		expect(update.before.spentOn).toBe("2026-11-10");
		expect(update.after.spentOn).toBe("2026-11-11");

		// The entry's history says it in words.
		const history = textOf(await (await open(`/app/${acme.slug}/history?entry=${id}`, ada)).text());
		expect(history).toMatch(/Day: [^·]*10 Nov[^·]*→[^·]*11 Nov/);

		expect((await deleteEntry(scope, ada.user.id, id)).ok).toBe(true);
		expect((await summaryOf("time_entry.deleted", id)).before.spentOn).toBe("2026-11-11");
	});

	it("a change that keeps the day records none", async () => {
		const scope = organisationScope(env.DB, acme.id);
		const added = await addHours(scope, ada.user.id, {
			projectId: site,
			description: null,
			day: "2026-11-10",
			minutes: 60,
			startedAt: Date.parse("2026-11-10T09:00:00Z"),
			zone: ZONE,
			now: NOW,
		});
		if (!added.ok) throw new Error(added.reason);
		const id = added.entry?.id ?? "";
		await editEntry(
			scope,
			ada.user.id,
			ZONE,
			id,
			{
				projectId: site,
				description: null,
				startedAt: Date.parse("2026-11-10T10:00:00Z"),
				endedAt: Date.parse("2026-11-10T11:00:00Z"),
			},
			NOW,
		);
		const update = await summaryOf("time_entry.updated", id);
		expect(update.before.spentOn).toBeUndefined();
		expect(update.after.startedAt).toBe(Date.parse("2026-11-10T10:00:00Z"));
	});
});
