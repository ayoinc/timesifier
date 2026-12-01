// The instant and zone the browser tests run at (TS-124, decision 81).
//
//   E2E_NOW=2026-11-22T00:30:00Z E2E_TZ=Pacific/Auckland pnpm test:e2e --grep @clock
//
// E2E_NOW fixes the clock everywhere a test reads it: the server's, as TEST_NOW
// (app/time/clock.ts, through playwright.config.ts); the page's, through
// `page.clock` (e2e/fixtures.ts); and the test's own, through `testNow()`.
// E2E_TZ is the browser's zone, where a test does not choose its own.
// Without them the tests run on the real clock, in the runner's zone.
// scripts/time-matrix.sh runs the `@clock` tests over the instants and zones
// that have broken them.

function instantOf(value: string | undefined): number | undefined {
	if (value === undefined || value === "") return undefined;
	const at = Date.parse(value);
	if (Number.isNaN(at)) throw new Error(`E2E_NOW is not an instant: ${value}`);
	return at;
}

/** The instant E2E_NOW fixes, or undefined where the tests run on the real clock. */
export const E2E_NOW: number | undefined = instantOf(process.env.E2E_NOW);

/** The browser's zone E2E_TZ names, or undefined for the runner's. */
export const E2E_TZ: string | undefined = process.env.E2E_TZ || undefined;

/** Now, as the server and the page are told it: E2E_NOW's instant, or the real clock's. */
export function testNow(): number {
	return E2E_NOW ?? Date.now();
}
