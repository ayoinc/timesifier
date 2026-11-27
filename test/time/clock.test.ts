import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { now, takeTestNow } from "~/time/clock";
import { captureEmail } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { createOrganisation } from "../organisations/harness";
import { open, person } from "../pages/harness";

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
});
