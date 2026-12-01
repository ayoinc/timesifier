/**
 * The Worker's clock: the instant every server-side read of "now" takes, so a
 * test can run the application at a chosen instant (TS-124, decision 81).
 *
 * `TEST_NOW`, an ISO 8601 instant such as `2026-11-22T00:30:00Z`, fixes it.
 * Only the browser tests set it (playwright.config.ts, from `E2E_NOW`); the
 * unit tests move `Date` instead (test/clock.ts), and a deployment never has
 * it: scripts/deploy-config.ts refuses to deploy while it is set. Without it,
 * this is `Date.now()`.
 *
 * The Worker hands its `TEST_NOW` over before it handles anything
 * (`takeTestNow`, workers/app.ts), so this module reads no binding itself and
 * the schema's timestamps can come from it too: drizzle-kit loads the schema
 * in Node, where `cloudflare:workers` is not.
 *
 * Code in the browser keeps `Date.now()`, which `page.clock` sets there
 * (e2e/fixtures.ts). So do the reads that measure real time passing rather
 * than the calendar (an export's or a reminder run's time budget, a rate
 * limit's window, a sign-in code's five minutes), the ids of `uuidv7`, which
 * sort by when they were made, and the instants Better Auth reads with its own
 * clock and the comparisons with them: an invitation's expiry, which
 * `sendInvitations` stamps on the real clock too, and a session's (decision 91).
 */
let testNow: string | undefined;

/** Takes the Worker's `TEST_NOW`, or its absence, for every read of `now()` after. */
export function takeTestNow(env: object): void {
	const given: unknown = Reflect.get(env, "TEST_NOW");
	testNow = typeof given === "string" && given !== "" ? given : undefined;
}

export function now(): number {
	if (testNow === undefined) return Date.now();
	const at = Date.parse(testNow);
	if (Number.isNaN(at)) throw new Error("TEST_NOW is not an instant");
	return at;
}

/**
 * When a row is written, for the schema's `created_at` and `updated_at`:
 * TEST_NOW's instant where the Worker has it, otherwise `new Date()`, which a
 * test's spy on `Date.now` does not reach, so rows written one after another
 * keep their order there.
 */
export function writtenAt(): Date {
	return testNow === undefined ? new Date() : new Date(now());
}
