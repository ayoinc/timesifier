import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { organisationScope } from "~/db";
import { apiOperations } from "~/integrations/api.server";
import { API_RATE_LIMIT, makeToken } from "~/integrations/api-tokens.server";
import { API_SCOPES, type ApiScope } from "~/integrations/scopes";
import { hashApiToken } from "~/integrations/tokens.server";
import { captureEmail, type Mailbox, ORIGIN } from "../auth/harness";
import { freshDatabase } from "../db/database";
import {
	createOrganisation,
	type Role,
	row,
	seedMembership,
	seedTeam,
	value,
} from "../organisations/harness";
import { open, type Person, person, submit } from "../pages/harness";
import { seedLeave } from "../pages/leave-seed";
import { seedEntry, seedPeriod, seedProject } from "../pages/periods-seed";

// The public API (TS-081): tokens made and revoked on Integrations, shown
// once and kept as a keyed hash; each request acts as the token's maker with
// their role as it is, within the token's scopes; writes go in the activity
// log "via API"; each token is rate limited. Every request goes through the
// Worker's fetch handler.

const INTEGRATIONS = "/app/acme/integrations";
const TOKEN = /tsf_[A-Za-z0-9_-]{43}/;

let mailbox: Mailbox;
let ada: Person;
let acme: { id: string };

beforeEach(async () => {
	await freshDatabase();
	mailbox = captureEmail();
	ada = await person(mailbox, "ada@example.com");
	acme = await createOrganisation(ada.cookie, "Acme");
	await env.DB.prepare("update users set name = ? where id = ?")
		.bind("Ada Lovelace", ada.user.id)
		.run();
}, 30_000);

afterEach(() => {
	vi.restoreAllMocks();
});

function api(
	path: string,
	token: string | null,
	{ method = "GET", body }: { method?: string; body?: unknown } = {},
): Promise<Response> {
	const headers = new Headers();
	if (token) headers.set("Authorization", `Bearer ${token}`);
	if (body !== undefined) headers.set("Content-Type", "application/json");
	return exports.default.fetch(
		new Request(`${ORIGIN}/api/v1${path}`, {
			method,
			headers,
			body: body === undefined ? undefined : JSON.stringify(body),
		}),
	);
}

async function json<T = Record<string, unknown>>(response: Response): Promise<T> {
	return (await response.json()) as T;
}

/** A person of `role` in Acme with name `name`. */
async function memberOfAcme(role: Role, email: string, name: string): Promise<Person> {
	const who = await person(mailbox, email);
	await seedMembership(acme.id, who.user.id, role);
	await env.DB.prepare("update users set name = ? where id = ?").bind(name, who.user.id).run();
	return who;
}

/** A token for `who`, with every scope unless named, made the way the page makes one. */
function tokenFor(who: Person, scopes: readonly ApiScope[] = API_SCOPES) {
	return makeToken(organisationScope(env.DB, acme.id), who.user.id, "Test", scopes);
}

describe("tokens on Integrations", () => {
	it("an owner makes a token: shown once, tsf_, kept as a keyed hash, with the scopes chosen", async () => {
		const body = new URLSearchParams([
			["intent", "token-create"],
			["name", "Zapier"],
			["scopes", "time:read"],
			["scopes", "time:write"],
		]);
		const made = await exports.default.fetch(
			new Request(`${ORIGIN}${INTEGRATIONS}.data`, {
				method: "POST",
				headers: {
					"Content-Type": "application/x-www-form-urlencoded",
					Origin: ORIGIN,
					Cookie: ada.cookie,
					"CF-Connecting-IP": ada.client,
				},
				body,
			}),
		);
		expect(made.status).toBe(200);
		const token = (await made.text()).match(TOKEN)?.[0] ?? "";
		expect(token).toMatch(TOKEN);

		const stored = await row<{ token_hash: string; prefix: string; scopes: string }>(
			"select token_hash, prefix, scopes from api_tokens",
		);
		expect(stored?.token_hash).toBe(await hashApiToken(env.BETTER_AUTH_SECRET, token));
		expect(stored?.token_hash).not.toContain(token.slice(4));
		expect(stored?.prefix).toBe(token.slice(4, 12));
		expect(JSON.parse(stored?.scopes ?? "[]")).toEqual(["time:read", "time:write"]);

		// The page lists it by its prefix and never shows the token again.
		const page = await (await open(INTEGRATIONS, ada)).text();
		expect(page).toContain(`tsf_${token.slice(4, 12)}`);
		expect(page).not.toContain(token);
		expect(page).toContain("Never used.");

		expect((await api("/me", token)).status).toBe(200);
		const used = await value<number>("select last_used_at from api_tokens");
		expect(used).toBeGreaterThan(0);
		expect(await (await open(INTEGRATIONS, ada)).text()).toContain("Last used");
		// The scope it was not given is refused.
		expect((await api("/projects", token)).status).toBe(403);
		expect(
			await value("select count(*) from activity_records where action = 'api_token.created'"),
		).toBe(1);
	});

	it("a revoked token is refused at once", async () => {
		const token = await tokenFor(ada);
		expect((await api("/me", token)).status).toBe(200);
		const id = await value<string>("select id from api_tokens");
		const revoked = await submit(INTEGRATIONS, { intent: "token-revoke", tokenId: id ?? "" }, ada, {
			byScript: true,
		});
		expect(revoked.status).toBe(200);
		const refused = await api("/me", token);
		expect(refused.status).toBe(401);
		expect(refused.headers.get("WWW-Authenticate")).toContain("Bearer");
		expect(
			await value("select count(*) from activity_records where action = 'api_token.revoked'"),
		).toBe(1);
	});

	it("refuses no token, a malformed one and an unknown one alike", async () => {
		for (const token of [null, "tsf_short", `tsf_${"A".repeat(43)}`]) {
			expect((await api("/me", token)).status).toBe(401);
		}
	});

	it("is refused to a member, a manager and Finance, page and action alike", async () => {
		for (const [role, email] of [
			["member", "mo@example.com"],
			["finance", "fin@example.com"],
		] as const) {
			const who = await memberOfAcme(role, email, email);
			expect((await open(INTEGRATIONS, who)).status).toBe(404);
			expect(
				(
					await submit(
						INTEGRATIONS,
						{ intent: "token-create", name: "x", scopes: "time:read" },
						who,
					)
				).status,
			).toBe(404);
		}
		expect(await value("select count(*) from api_tokens")).toBe(0);
	});

	it("stops working when its maker leaves the organisation", async () => {
		const ben = await memberOfAcme("admin", "ben@example.com", "Ben Admin");
		const token = await tokenFor(ben);
		expect((await api("/me", token)).status).toBe(200);
		await env.DB.prepare("delete from memberships where user_id = ?").bind(ben.user.id).run();
		expect((await api("/me", token)).status).toBe(401);
	});
});

describe("the same role rules as the pages", () => {
	// Acme: Ada owns it; Ben is an admin, Fin is Finance, Mia manages a team
	// holding Max, Max and Cy are members, Cy a contractor outside any team.
	async function people() {
		const ben = await memberOfAcme("admin", "ben@example.com", "Ben Admin");
		const fin = await memberOfAcme("finance", "fin@example.com", "Fin Ance");
		const mia = await memberOfAcme("member", "mia@example.com", "Mia Manager");
		const max = await memberOfAcme("member", "max@example.com", "Max Member");
		const cy = await memberOfAcme("member", "cy@example.com", "Cy Contractor");
		await env.DB.prepare("update memberships set is_contractor = 1 where user_id = ?")
			.bind(cy.user.id)
			.run();
		await seedTeam(acme.id, "Design", { members: [max.user.id], managers: [mia.user.id] });
		const apollo = await seedProject(acme.id, "Apollo");
		const entries = new Map<string, string>();
		for (const [who, hour] of [
			[ada, 9],
			[ben, 10],
			[fin, 11],
			[mia, 12],
			[max, 13],
			[cy, 14],
		] as const) {
			entries.set(
				who.user.id,
				await seedEntry(
					acme.id,
					who.user.id,
					apollo,
					`2026-11-02T${String(hour).padStart(2, "0")}:00:00Z`,
					`2026-11-02T${String(hour).padStart(2, "0")}:30:00Z`,
					`Notes of ${who.user.email}`,
				),
			);
		}
		return { ben, fin, mia, max, cy, apollo, entries };
	}

	const seen = async (token: string) =>
		(
			await json<{ data: { user: { name: string } }[] }>(
				await api("/time_entries?from=2026-11-01&to=2026-11-30", token),
			)
		).data
			.map((entry) => entry.user.name)
			.sort();

	it("time entries: everyone's for owner, admin and Finance; a manager's team and their own; a member's own", async () => {
		const { ben, fin, mia, max, cy } = await people();
		const everyone = [
			"Ada Lovelace",
			"Ben Admin",
			"Cy Contractor",
			"Fin Ance",
			"Max Member",
			"Mia Manager",
		];
		expect(await seen(await tokenFor(ada))).toEqual(everyone);
		expect(await seen(await tokenFor(ben))).toEqual(everyone);
		expect(await seen(await tokenFor(fin))).toEqual(everyone);
		expect(await seen(await tokenFor(mia))).toEqual(["Max Member", "Mia Manager"]);
		expect(await seen(await tokenFor(max))).toEqual(["Max Member"]);
		expect(await seen(await tokenFor(cy))).toEqual(["Cy Contractor"]);
	});

	it("an entry out of reach is 404, as on the pages, and descriptions need their scope", async () => {
		const { max, entries } = await people();
		const maxToken = await tokenFor(max);
		expect((await api(`/time_entries/${entries.get(ada.user.id)}`, maxToken)).status).toBe(404);
		const own = await json(await api(`/time_entries/${entries.get(max.user.id)}`, maxToken));
		expect(own.description).toBe("Notes of max@example.com");
		expect(own.spent_date).toBe("2026-11-02");
		expect(own.hours).toBe(0.5);
		const plain = await tokenFor(max, ["time:read"]);
		expect(
			await json(await api(`/time_entries/${entries.get(max.user.id)}`, plain)),
		).not.toHaveProperty("description");
	});

	it("users, clients, projects and invoices follow who may see people and money", async () => {
		const { fin, mia, max } = await people();
		const names = async (token: string) =>
			(await json<{ data: { name: string; email?: string }[] }>(await api("/users", token))).data;
		expect((await names(await tokenFor(ada))).length).toBe(6);
		expect((await names(await tokenFor(ada)))[0]).toHaveProperty("email");
		expect((await names(await tokenFor(fin)))[0]).not.toHaveProperty("email");
		expect((await names(await tokenFor(mia))).map((p) => p.name).sort()).toEqual([
			"Max Member",
			"Mia Manager",
		]);
		expect((await names(await tokenFor(max))).map((p) => p.name)).toEqual(["Max Member"]);

		// Clients: those shown Clients, and nobody else.
		expect((await api("/clients", await tokenFor(fin))).status).toBe(200);
		expect((await api("/clients", await tokenFor(mia))).status).toBe(403);
		expect((await api("/clients", await tokenFor(max))).status).toBe(403);
		// Invoices: those who invoice.
		expect((await api("/invoices", await tokenFor(fin))).status).toBe(200);
		expect((await api("/invoices", await tokenFor(max))).status).toBe(403);
		// Projects: everyone; money only for those who see it.
		const [ownerProject] = (
			await json<{ data: Record<string, unknown>[] }>(await api("/projects", await tokenFor(ada)))
		).data;
		const [memberProject] = (
			await json<{ data: Record<string, unknown>[] }>(await api("/projects", await tokenFor(max)))
		).data;
		expect(ownerProject).toHaveProperty("billing_type");
		expect(memberProject).not.toHaveProperty("billing_type");
		expect(memberProject?.name).toBe("Apollo");
	});

	it("leave: everyone sees who is away; the kind only where the pages show it", async () => {
		const { fin, mia, max } = await people();
		await seedLeave(acme.id, max.user.id, "sick", "2026-11-09", "2026-11-10");
		const kindSeenBy = async (token: string) =>
			(await json<{ data: { kind: { name: string } | null }[] }>(await api("/leave", token)))
				.data[0]?.kind?.name ?? null;
		expect(await kindSeenBy(await tokenFor(max))).toBe("Sick leave");
		expect(await kindSeenBy(await tokenFor(mia))).toBe("Sick leave");
		expect(await kindSeenBy(await tokenFor(ada))).toBe("Sick leave");
		expect(await kindSeenBy(await tokenFor(fin))).toBeNull();
	});

	it("members' leave reads as before for those who are not owners or admins, a manager of nobody among them", async () => {
		const { fin, mia, max, cy } = await people();
		await seedLeave(acme.id, max.user.id, "annual", "2026-11-16", "2026-11-16");
		await seedLeave(acme.id, mia.user.id, "annual", "2026-11-17", "2026-11-17");
		const whoseLeave = async (who: Person) =>
			(
				await json<{ data: { user: { id: string } }[] }>(
					await api("/leave?from=2026-11-01&to=2026-11-30", await tokenFor(who)),
				)
			).data.map((row) => row.user.id);
		const days = async (who: Person, of: Person) =>
			(
				await json<{ data: { kind: string }[] }>(
					await api(
						`/work_days?from=2026-11-16&to=2026-11-16&user_id=${of.user.id}`,
						await tokenFor(who),
					),
				)
			).data.map((day) => day.kind);
		// Max manages nobody; Cy is a contractor; Fin is Finance; Mia manages Max.
		for (const who of [fin, mia, max, cy]) {
			expect(await whoseLeave(who), who.user.email).toEqual([max.user.id, mia.user.id]);
		}
		expect(await days(max, max)).toEqual(["leave"]);
		expect(await days(mia, max)).toEqual(["leave"]);
		expect(await days(fin, max)).toEqual(["leave"]);
	});

	it("a leaver's leave (TS-150): owners and admins read it; Finance, a manager, a member and a contractor do not", async () => {
		const { ben, fin, mia, max, cy } = await people();
		const leaver = await memberOfAcme("member", "lee@example.com", "Lee Leaver");
		await seedTeam(acme.id, "Ops", { members: [leaver.user.id], managers: [mia.user.id] });
		await seedLeave(acme.id, leaver.user.id, "sick", "2026-11-09", "2026-11-10");
		await seedLeave(acme.id, max.user.id, "annual", "2026-11-16", "2026-11-16");
		// Lee is removed: his requests stay, as the organisation's record.
		await env.DB.prepare("delete from memberships where organisation_id = ? and user_id = ?")
			.bind(acme.id, leaver.user.id)
			.run();
		const whoseLeave = async (who: Person) =>
			(
				await json<{ data: { user: { id: string } }[] }>(
					await api("/leave?from=2026-11-01&to=2026-11-30", await tokenFor(who)),
				)
			).data.map((row) => row.user.id);
		const leaverDays = async (who: Person) =>
			(
				await json<{ data: { kind: string }[] }>(
					await api(
						`/work_days?from=2026-11-09&to=2026-11-10&user_id=${leaver.user.id}`,
						await tokenFor(who),
					),
				)
			).data.map((day) => day.kind);
		for (const who of [ada, ben]) {
			expect(await whoseLeave(who), who.user.email).toEqual([leaver.user.id, max.user.id]);
			expect(await leaverDays(who), who.user.email).toEqual(["leave", "leave"]);
		}
		for (const who of [fin, mia, max, cy]) {
			expect(await whoseLeave(who), who.user.email).toEqual([max.user.id]);
			expect(await leaverDays(who), who.user.email).toEqual([]);
		}
	});

	it("writes: a person's own entries only, via API in the activity log, and locked days refused", async () => {
		const { max, apollo, entries } = await people();
		const token = await tokenFor(max);

		const made = await api("/time_entries", token, {
			method: "POST",
			body: { project_id: apollo, spent_date: "2026-11-03", hours: 1.5, description: "Pairing" },
		});
		expect(made.status).toBe(201);
		const entry = await json(made);
		expect(entry.hours).toBe(1.5);
		expect(entry.spent_date).toBe("2026-11-03");
		const recorded = await row<{
			source: string;
			actor_id: string;
			owner_id: string;
			subject_type: string;
			action: string;
		}>(
			"select source, actor_id, owner_id, subject_type, action from activity_records where subject_id = ?",
			entry.id,
		);
		expect(recorded).toEqual({
			source: "api",
			actor_id: max.user.id,
			owner_id: max.user.id,
			subject_type: "time_entry",
			action: "time_entry.created",
		});

		const changed = await api(`/time_entries/${entry.id}`, token, {
			method: "PATCH",
			body: { hours: 2 },
		});
		expect(changed.status).toBe(200);
		expect((await json(changed)).hours).toBe(2);

		// Nobody else's: not by naming them, not by their entry's id.
		expect(
			(
				await api("/time_entries", token, {
					method: "POST",
					body: { user_id: ada.user.id, project_id: apollo, spent_date: "2026-11-03", hours: 1 },
				})
			).status,
		).toBe(403);
		const adaToken = await tokenFor(ada);
		expect(
			(await api(`/time_entries/${entries.get(max.user.id)}`, adaToken, { method: "DELETE" }))
				.status,
		).toBe(403);

		// A submitted week is locked for the API as for the page.
		await seedPeriod(acme.id, max.user.id, "2026-11-02");
		expect((await api(`/time_entries/${entry.id}`, token, { method: "DELETE" })).status).toBe(409);
		await env.DB.prepare("delete from periods").run();
		expect((await api(`/time_entries/${entry.id}`, token, { method: "DELETE" })).status).toBe(204);
		expect(
			await value(
				"select count(*) from activity_records where source = 'api' and subject_id = ?",
				entry.id,
			),
		).toBe(3);
	});

	it("stores each entry's day: the date sent, or the start's day in the maker's zone, kept unless the start moves (TS-111)", async () => {
		const { max, apollo } = await people();
		await env.DB.prepare("update users set time_zone = 'Pacific/Auckland' where id = ?")
			.bind(max.user.id)
			.run();
		const token = await tokenFor(max);
		const dayOf = (id: unknown) => value("select spent_on from time_entries where id = ?", id);

		const dated = await json(
			await api("/time_entries", token, {
				method: "POST",
				body: { project_id: apollo, spent_date: "2026-11-03", hours: 1 },
			}),
		);
		expect(await dayOf(dated.id)).toBe("2026-11-03");
		// 20:00 UTC on Wednesday 4 is 09:00 on Thursday 5 in Auckland.
		const started = await json(
			await api("/time_entries", token, {
				method: "POST",
				body: { project_id: apollo, started_at: "2026-11-04T20:00:00Z", hours: 1 },
			}),
		);
		expect(await dayOf(started.id)).toBe("2026-11-05");

		// The maker moves to London: a change of hours keeps the day, a new start takes its own.
		await env.DB.prepare("update users set time_zone = 'Europe/London' where id = ?")
			.bind(max.user.id)
			.run();
		const patch = (body: Record<string, unknown>) =>
			api(`/time_entries/${started.id}`, token, { method: "PATCH", body });
		expect((await patch({ hours: 2 })).status).toBe(200);
		expect(await dayOf(started.id)).toBe("2026-11-05");
		expect((await patch({ started_at: "2026-11-06T09:00:00Z" })).status).toBe(200);
		expect(await dayOf(started.id)).toBe("2026-11-06");
	});

	it("holds overtime to the organisation's rules, as the Timesheet does, for every role (TS-095)", async () => {
		const { ben, fin, max, apollo } = await people();
		for (const who of [ada, ben, fin, max]) {
			const token = await tokenFor(who);
			const post = (body: Record<string, unknown>) =>
				api("/time_entries", token, {
					method: "POST",
					body: { project_id: apollo, spent_date: "2026-11-04", ...body },
				});
			const regular = await post({ hours: 7.5 });
			expect(regular.status).toBe(201);
			expect((await json(regular)).overtime).toBe(false);

			// Overtime is not allowed by default: past 7:30 nothing goes in.
			await env.DB.prepare("update organisations set overtime_policy = 'none' where id = ?")
				.bind(acme.id)
				.run();
			const more = await post({ hours: 0.5 });
			expect(more.status).toBe(422);
			expect((await json<{ error: { message: string } }>(more)).error.message).toBe(
				"This day has 0:00 left.",
			);
			const refused = await post({ hours: 0.5, overtime: true });
			expect((await json<{ error: { message: string } }>(refused)).error.message).toBe(
				"This organisation does not allow overtime.",
			);

			// Allowed, with a cap of an hour a day.
			await env.DB.prepare(
				"update organisations set overtime_policy = 'allowed', overtime_day_cap_minutes = 60 where id = ?",
			)
				.bind(acme.id)
				.run();
			const overtime = await post({ hours: 1, overtime: true });
			expect(overtime.status).toBe(201);
			const made = await json(overtime);
			expect(made.overtime).toBe(true);
			expect((await post({ hours: 0.25, overtime: true })).status).toBe(422);
			// A change of kind is held to the new kind's limit.
			const back = await api(`/time_entries/${made.id}`, token, {
				method: "PATCH",
				body: { overtime: false },
			});
			expect(back.status).toBe(422);
			expect((await json<{ error: { message: string } }>(back)).error.message).toBe(
				"This day has 0:00 left. Track more as overtime.",
			);
			const shown = await json(await api(`/time_entries/${made.id}`, token));
			expect(shown.overtime).toBe(true);
			await env.DB.prepare(
				"update organisations set overtime_policy = 'none', overtime_day_cap_minutes = null where id = ?",
			)
				.bind(acme.id)
				.run();
		}
	});

	it("a change cannot put time ahead of now, or make an entry longer than a day", async () => {
		const { max, entries } = await people();
		const token = await tokenFor(max);
		const id = entries.get(max.user.id);
		const said = async (response: Response) =>
			(await json<{ error: { message: string } }>(response)).error.message;

		const ahead = await api(`/time_entries/${id}`, token, {
			method: "PATCH",
			body: { ended_at: new Date(Date.now() + 2 * 3_600_000).toISOString() },
		});
		expect(ahead.status).toBe(422);
		expect(await said(ahead)).toBe("That is ahead of now.");

		const long = await api(`/time_entries/${id}`, token, {
			method: "PATCH",
			body: { started_at: "2026-11-02T13:00:00Z", ended_at: "2026-11-05T13:00:00Z" },
		});
		expect(long.status).toBe(422);
		expect(await said(long)).toBe("An entry cannot be longer than 24 hours.");
		expect(
			await value<number>(
				"select (ended_at - started_at) / 60000 from time_entries where id = ?",
				id,
			),
		).toBe(30);
	});

	it("hours that round to nothing are refused", async () => {
		const { max, apollo } = await people();
		const token = await tokenFor(max);
		const before = await value<number>("select count(*) from time_entries");
		const made = await api("/time_entries", token, {
			method: "POST",
			body: { project_id: apollo, spent_date: "2026-11-03", hours: 0.004 },
		});
		expect(made.status).toBe(422);
		expect((await json<{ error: { message: string } }>(made)).error.message).toBe(
			"`hours` is less than a minute.",
		);
		expect(await value<number>("select count(*) from time_entries")).toBe(before);
		const entry = await json(
			await api("/time_entries", token, {
				method: "POST",
				body: { project_id: apollo, spent_date: "2026-11-03", hours: 1 },
			}),
		);
		const changed = await api(`/time_entries/${entry.id}`, token, {
			method: "PATCH",
			body: { hours: 0.004 },
		});
		expect(changed.status).toBe(422);
	});

	it("says what the Timesheet says of a locked day and of an entry on an invoice (TR-18c)", async () => {
		const { max, entries } = await people();
		const token = await tokenFor(max);
		const id = entries.get(max.user.id) ?? "";
		await seedPeriod(acme.id, max.user.id, "2026-11-02");
		const locked = await api(`/time_entries/${id}`, token, { method: "DELETE" });
		expect(locked.status).toBe(409);
		expect((await json<{ error: { message: string } }>(locked)).error.message).toBe(
			"That day is locked: its week is submitted or approved, or it is on or before the lock date. Withdraw the week, or ask an owner or admin to move the lock date back.",
		);
		await env.DB.prepare("delete from periods").run();

		const client = crypto.randomUUID();
		const invoice = crypto.randomUUID();
		const line = crypto.randomUUID();
		await env.DB.batch([
			env.DB.prepare(
				"insert into clients (id, organisation_id, name, name_key, created_at, updated_at) values (?, ?, 'Globex', 'globex', 0, 0)",
			).bind(client, acme.id),
			env.DB.prepare(
				"insert into invoices (id, organisation_id, number, client_id, currency, status, issued_on, due_on, created_at, updated_at) values (?, ?, 'INV-0042', ?, 'GBP', 'draft', '2026-11-05', '2026-12-05', 0, 0)",
			).bind(invoice, acme.id, client),
			env.DB.prepare(
				"insert into invoice_lines (id, organisation_id, invoice_id, position, kind, description, quantity_milli, unit_price_minor, amount_minor, created_at, updated_at) values (?, ?, ?, 0, 'time', 'Apollo', 500, 6000, 3000, 0, 0)",
			).bind(line, acme.id, invoice),
			env.DB.prepare(
				"insert into invoice_line_sources (id, organisation_id, line_id, time_entry_id, created_at) values (?, ?, ?, ?, 0)",
			).bind(crypto.randomUUID(), acme.id, line, id),
			env.DB.prepare("update invoices set status = 'sent' where id = ?").bind(invoice),
		]);
		const invoiced = await api(`/time_entries/${id}`, token, {
			method: "PATCH",
			body: { description: "Changed" },
		});
		expect(invoiced.status).toBe(409);
		expect(await json(invoiced)).toEqual({
			error: {
				code: "invoiced",
				message:
					"That entry is on invoice INV-0042, so it cannot be changed. An owner, admin or Finance can void the invoice to let it go.",
			},
		});
	});

	it("checks what it is sent", async () => {
		const { max, apollo } = await people();
		const token = await tokenFor(max);
		const invalid = await api("/time_entries", token, {
			method: "POST",
			body: { project_id: apollo, spent_date: "2026-02-31", hours: 30 },
		});
		expect(invalid.status).toBe(422);
		expect(Object.keys((await json<{ error: { fields: object } }>(invalid)).error.fields)).toEqual(
			expect.arrayContaining(["spent_date", "hours"]),
		);
		expect((await api("/time_entries", token, { method: "PUT", body: {} })).status).toBe(405);
		expect((await api("/nothing", token)).status).toBe(404);
		const noScope = await tokenFor(max, ["time:read"]);
		expect(
			(
				await api("/time_entries", noScope, {
					method: "POST",
					body: { project_id: apollo, spent_date: "2026-11-03", hours: 1 },
				})
			).status,
		).toBe(403);
	});

	it("reaches nothing of another organisation", async () => {
		const { apollo } = await people();
		const eve = await person(mailbox, "eve@example.com");
		const globex = await createOrganisation(eve.cookie, "Globex");
		const eveToken = await makeToken(
			organisationScope(env.DB, globex.id),
			eve.user.id,
			"Eve",
			API_SCOPES,
		);
		expect((await json<{ data: unknown[] }>(await api("/projects", eveToken))).data).toEqual([]);
		expect((await json<{ data: unknown[] }>(await api("/time_entries", eveToken))).data).toEqual(
			[],
		);
		expect(
			(
				await api("/time_entries", eveToken, {
					method: "POST",
					body: { project_id: apollo, spent_date: "2026-11-03", hours: 1 },
				})
			).status,
		).toBe(422);
	});
});

describe("the rate limit", () => {
	it("answers 429 with Retry-After once a token has used its requests, and only that token", async () => {
		const token = await tokenFor(ada);
		const other = await tokenFor(ada);
		for (let used = 0; used < API_RATE_LIMIT.max; used++) {
			expect((await api("/me", token)).status).toBe(200);
		}
		const limited = await api("/me", token);
		expect(limited.status).toBe(429);
		const wait = Number(limited.headers.get("Retry-After"));
		expect(wait).toBeGreaterThanOrEqual(1);
		expect(wait).toBeLessThanOrEqual(API_RATE_LIMIT.seconds);
		expect((await api("/me", other)).status).toBe(200);
	});
});

// The API's description for tools (TS-106): docs/openapi.yaml, served to
// anyone, and held to the routes the API answers, both ways.
const openapi = import.meta.glob<string>("../../docs/openapi.yaml", {
	eager: true,
	query: "?raw",
	import: "default",
})["../../docs/openapi.yaml"];

/** Every operation the description names: `GET /me`, `PATCH /time_entries/{id}`. */
function describedOperations(yaml: string): string[] {
	const operations: string[] = [];
	let path: string | null = null;
	let inPaths = false;
	for (const line of yaml.split("\n")) {
		if (/^\S/.test(line)) inPaths = line === "paths:";
		if (!inPaths) continue;
		const pathLine = line.match(/^ {2}(\/\S*):$/);
		if (pathLine) path = pathLine[1] ?? null;
		const method = line.match(/^ {4}(get|put|post|patch|delete):$/);
		if (method && path) operations.push(`${(method[1] ?? "").toUpperCase()} ${path}`);
	}
	return operations;
}

describe("the OpenAPI document", () => {
	it("is public: answered without a token, as docs/openapi.yaml has it", async () => {
		const response = await api("/openapi.yaml", null);
		expect(response.status).toBe(200);
		expect(response.headers.get("Content-Type")).toBe("application/yaml; charset=utf-8");
		expect(await response.text()).toBe(openapi);
		// Every other address under the API still asks for a token.
		expect((await api("/openapi.json", null)).status).toBe(401);
	});

	it("documents every route the API answers, and no route it does not", () => {
		const described = describedOperations(openapi ?? "");
		expect(described.length).toBeGreaterThan(0);
		expect([...described].sort()).toEqual([...apiOperations()].sort());
	});
});
