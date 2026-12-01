import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { now, takeTestNow } from "~/time/clock";
import { captureEmail } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { accept, createOrganisation, value } from "../organisations/harness";
import { open, person, submit } from "../pages/harness";

// The Worker's clock (TS-124, decision 81): TEST_NOW, where the Worker has it,
// is the instant every server-side read of now takes; without it, `Date`'s. The
// Worker hands it over at the start of each request (workers/app.ts).

const TESTS_OWN = Reflect.get(env, "TEST_NOW");

function setTestNow(value: string | undefined) {
	if (value === undefined) Reflect.deleteProperty(env, "TEST_NOW");
	else Reflect.set(env, "TEST_NOW", value);
	takeTestNow(env);
}

afterEach(() => {
	if (TESTS_OWN === undefined) Reflect.deleteProperty(env, "TEST_NOW");
	else Reflect.set(env, "TEST_NOW", TESTS_OWN);
	takeTestNow(env);
	vi.useRealTimers();
});

describe("now()", () => {
	it("is Date's now where the Worker has no TEST_NOW", () => {
		setTestNow(undefined);
		vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-11-22T00:30:00Z") });
		expect(now()).toBe(Date.parse("2026-11-22T00:30:00Z"));
		setTestNow("");
		expect(now()).toBe(Date.parse("2026-11-22T00:30:00Z"));
	});

	it("is TEST_NOW's instant where the Worker has it, whatever Date says", () => {
		setTestNow("2026-12-31T23:30:00Z");
		vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-11-22T00:30:00Z") });
		expect(now()).toBe(Date.parse("2026-12-31T23:30:00Z"));
		vi.setSystemTime(Date.parse("2027-06-01T12:00:00Z"));
		expect(now()).toBe(Date.parse("2026-12-31T23:30:00Z"));
	});

	it("refuses a TEST_NOW that is not an instant, rather than reading the real clock", () => {
		setTestNow("next Tuesday");
		expect(() => now()).toThrow("TEST_NOW is not an instant");
	});
});

describe("a request", () => {
	beforeEach(async () => {
		await freshDatabase();
	}, 30_000);

	it("reads the day from TEST_NOW, which the Worker takes from its own settings: the invoice export is named for its day, in the organisation's zone", async () => {
		const owner = await person(captureEmail(), "ada@example.com");
		const acme = await createOrganisation(owner.cookie, "Acme");
		await env.DB.prepare("update organisations set time_zone = 'Pacific/Auckland' where id = ?")
			.bind(acme.id)
			.run();
		// 23:30 UTC on the last day of 2026 is 12:30 on New Year's Day in Auckland.
		// Set on the Worker's settings alone: the request hands it to the clock.
		Reflect.set(env, "TEST_NOW", "2026-12-31T23:30:00Z");

		const response = await open("/app/acme/integrations/invoices-export", owner);

		expect(response.status).toBe(200);
		expect(response.headers.get("Content-Disposition")).toBe(
			'attachment; filename="acme-all-invoices-exported-2027-01-01.zip"',
		);
		await response.body?.cancel();
	});

	it("stamps an invitation's expiry and the sender's use of the cap on the real clock, which Better Auth and the cap read: one sent with TEST_NOW a month past is still taken", async () => {
		const mailbox = captureEmail();
		const owner = await person(mailbox, "ada@example.com");
		await createOrganisation(owner.cookie, "Acme");
		const invited = await person(mailbox, "grace@example.com");
		// A run of the matrix at an instant that has passed (TS-124b).
		Reflect.set(env, "TEST_NOW", new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString());

		const sent = await submit(
			"/app/acme/team/invitations",
			{ intent: "many", addresses: "grace@example.com", role: "member", teamId: "none" },
			owner,
			{ byScript: true },
		);
		expect(sent.status).toBe(200);
		const id = await value<string>("select id from invitations where email = 'grace@example.com'");
		const expiry = await value<number>("select expires_at from invitations where id = ?", id);
		expect(expiry).toBeGreaterThan(Date.now() + 6 * 24 * 60 * 60 * 1000);
		const uses = await value<number>(
			"select count(*) from verifications where identifier like 'quota:invitations:%' and expires_at > ?",
			Date.now(),
		);
		expect(uses).toBe(1);

		const taken = await accept(invited.cookie, id as string);
		expect(taken.status).toBe(200);
	});
});
