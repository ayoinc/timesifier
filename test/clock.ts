import { afterEach } from "vitest";

// With TEST_NOW set (`TEST_NOW=2026-11-22T00:30:00Z pnpm test`), every test file
// starts at that instant instead of the machine's: `Date` reads the real clock
// moved by a fixed amount, so it runs on from TEST_NOW exactly as the real one
// runs, and rows and ids made one after another still sort as they were made
// (app/db/uuidv7.ts). The time matrix runs the suite this way
// (scripts/time-matrix.sh, decision 81). Without it nothing changes.
//
// The application reads its clock through `now()` (app/time/clock.ts), which
// falls back to this `Date` here: TEST_NOW reaches the tests through
// vitest.workers.config.ts's `env`, never as a binding of the Worker.
//
// A test that fakes `Date` itself still decides its own instant. One that hands
// the clock back with `vi.useRealTimers()` is given this file's `Date` again for
// the next test: this file's `afterEach` runs after the test file's own. A test
// of the real calendar reads `vi.getRealSystemTime()` (test/trust.test.ts).
const TEST_NOW = import.meta.env.TEST_NOW;

if (TEST_NOW) {
	const instant = Date.parse(TEST_NOW);
	if (Number.isNaN(instant)) throw new Error(`TEST_NOW is not an instant: ${TEST_NOW}`);
	const RealDate = Date;
	const shift = instant - RealDate.now();
	const now = () => RealDate.now() + shift;

	// `Date` with no argument, and `Date.now()`, read TEST_NOW's clock; every other
	// use of `Date` is the real one's.
	class TestDate extends RealDate {
		constructor(...given: ConstructorParameters<DateConstructor> | []) {
			if (given.length === 0) super(now());
			else super(...(given as ConstructorParameters<DateConstructor>));
		}
		static override now() {
			return now();
		}
		// A date made before, or by the real `Date`, is still a `Date`.
		static [Symbol.hasInstance](value: unknown) {
			return value instanceof RealDate;
		}
	}
	// Called without `new`, `Date()` gives the time as text.
	const ShiftedDate = new Proxy(TestDate, {
		apply: () => new TestDate().toString(),
	}) as unknown as DateConstructor;

	globalThis.Date = ShiftedDate;
	afterEach(() => {
		// `vi.useRealTimers()` puts back the `Date` that was here when Vitest started.
		if (globalThis.Date === RealDate) globalThis.Date = ShiftedDate;
	});
}
