import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { changesSinceReturn, type WaitingWeek } from "~/approvals/changes.server";
import { organisationScope, uuidv7 } from "~/db";
import { captureEmail } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { type Crowd, everyone, insertAll, seedCrowd, WEEK } from "../lists/crowd";

// What changed in a returned week since its return (TS-151), for every week
// Approvals lists at once: the records, the entries and the names behind them
// are each read once for all the weeks, so the statements sent to D1 are as
// many for 150 returned weeks as for 3. D1 allows 1,000 a Worker invocation.

const SUNDAY = "2026-01-11";
const TUESDAY = "2026-01-06";
const WEDNESDAY = "2026-01-07";
const REASON = "It was Wednesday's work.";

let crowd: Crowd;
let weeks: WaitingWeek[];

beforeEach(async () => {
	await freshDatabase();
	crowd = await seedCrowd(captureEmail());
	const people = everyone(crowd);
	const returnedAt = Date.parse("2026-01-12T09:00:00Z");
	const periods = people.map(() => uuidv7());
	const entries = people.map(() => uuidv7());
	await insertAll(
		"insert into periods (id, organisation_id, user_id, starts_on, ends_on, status, submitted_at, created_at, updated_at) values (?, ?, ?, ?, ?, 'submitted', ?, ?, ?)",
		people.map((id, i) => [
			periods[i],
			crowd.acme.id,
			id,
			WEEK,
			SUNDAY,
			returnedAt + 60_000,
			returnedAt,
			returnedAt,
		]),
	);
	// Each week was submitted, returned, and submitted again.
	await insertAll(
		"insert into period_events (id, organisation_id, period_id, action, actor_id, created_at) values (?, ?, ?, ?, ?, ?)",
		people.flatMap((id, i) => [
			[uuidv7(), crowd.acme.id, periods[i], "submitted", id, returnedAt - 60_000],
			[uuidv7(), crowd.acme.id, periods[i], "returned", crowd.owner.user.id, returnedAt],
			[uuidv7(), crowd.acme.id, periods[i], "submitted", id, returnedAt + 60_000],
		]),
	);
	// Each person's hour, moved from Tuesday to Wednesday after the return, with why.
	const start = Date.parse(`${WEDNESDAY}T10:00:00Z`);
	await insertAll(
		"insert into time_entries (id, organisation_id, user_id, project_id, started_at, ended_at, spent_on, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
		people.map((id, i) => [
			entries[i],
			crowd.acme.id,
			id,
			crowd.projects[i],
			start,
			start + 3_600_000,
			WEDNESDAY,
			returnedAt,
			returnedAt,
		]),
	);
	await insertAll(
		"insert into activity_records (id, organisation_id, actor_id, source, action, subject_type, subject_id, owner_id, summary, reason, created_at) values (?, ?, ?, 'web', 'time_entry.updated', 'time_entry', ?, ?, ?, ?, ?)",
		people.map((id, i) => [
			uuidv7(),
			crowd.acme.id,
			id,
			entries[i],
			id,
			JSON.stringify({ before: { spentOn: TUESDAY }, after: { spentOn: WEDNESDAY } }),
			REASON,
			returnedAt + 30_000,
		]),
	);
	weeks = people.map((userId, i) => ({
		id: periods[i] as string,
		userId,
		startsOn: WEEK,
		endsOn: SUNDAY,
	}));
}, 60_000);

describe("the changes since a return", () => {
	it("are read in as many statements for 150 returned weeks as for 3", async () => {
		const scope = organisationScope(env.DB, crowd.acme.id);
		const statementsOf = async (asked: WaitingWeek[]) => {
			const prepare = vi.spyOn(env.DB, "prepare");
			try {
				const found = await changesSinceReturn(scope, asked, "UTC");
				return { found, statements: prepare.mock.calls.length };
			} finally {
				prepare.mockRestore();
			}
		};
		const few = await statementsOf(weeks.slice(0, 3));
		const all = await statementsOf(weeks);
		expect(weeks).toHaveLength(150);
		expect(all.statements).toBe(few.statements);
		// Every week still has its own change, with its reason, and no other's.
		expect(all.found.size).toBe(150);
		for (const week of weeks) {
			expect(all.found.get(week.id)?.map((c) => c.reason)).toEqual([REASON]);
		}
	});
});
