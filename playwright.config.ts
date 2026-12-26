import { defineConfig, devices } from "@playwright/test";

import { SIGNED_IN } from "./e2e/auth-state";
import { E2E_NOW, E2E_TZ } from "./e2e/clock";
import { PLATFORM_OWNERS } from "./e2e/platform-owners";

// Browser tests run against a production build served by `vite preview`, so they
// see real server rendering, hydration and the Content Security Policy that ships.
// The build is made with DESIGN_ROUTE=1: it is the only build that has /design.
// It is written to build/ like any other, so e2e/remove-build.ts deletes it when
// the tests end: a build with the gallery in it must never be the one deployed.
// The port is this one place. Two checkouts running the tests at once need two
// ports: `E2E_PORT=5386 pnpm test:e2e`.
const PORT = Number(process.env.E2E_PORT) || 5385;
const ORIGIN = `http://localhost:${PORT}`;
// The second server, which offers Google and Microsoft (see PROVIDERS below),
// on a port of its own a thousand above the first.
const PROVIDERS_PORT = PORT + 1000;
const PROVIDERS_ORIGIN = `http://localhost:${PROVIDERS_PORT}`;

// React Aria locks page scrolling differently on iOS; these tests run in WebKit
// only. So does the test that WebKit applies React Aria's own <style> (W19).
const IOS_ONLY = /(?:overlays-ios|react-aria-style)\.spec\.ts/;
// The component tests run in Chromium and again in WebKit: the two have styled
// the same page differently (docs/design-system.md, "State from another
// element"). So do the tests of the public pages, which are plain HTML and CSS
// that anybody may arrive on, in any browser. These are the tests that need no
// session; see the project below.
const IN_WEBKIT_TOO =
	/[\\/](?:accessibility|components|design|field-label|reduced-motion|landing|fonts|documents|public-links|identity|react-aria-style)\.spec\.ts$/;
// Signs one person up and saves their session; every Chromium test starts with it.
const SETUP = /auth\.setup\.ts/;
// These write to the local database with `wrangler d1 execute` while the server
// runs. A write from outside can hold the database's lock while the server
// writes for another test, which then fails with a 500. They run after every
// other Chromium test, one at a time.
const SEEDS_THE_DATABASE =
	/[\\/](?:capacity|dpa-acceptance|export-everything|ledger-row|onboarding|payment-closed|people|projects-search|reports|retention|sweep-rest|team-calendar|time-share|usual-and-owed|zz-component-shots|zz-fixes-shots)\.spec\.ts$/;
// The tests of company sign-in (TS-104): the pages as they are where the
// deployment has a client at Google and at Microsoft. They run against a server
// of their own that has both, so "Sign in with Google" and "Sign in with
// Microsoft" stand on its sign-in page and on no other server's.
const NEEDS_PROVIDERS = /[\\/]company-sign-in\.spec\.ts$/;
// The tests of paying for a plan (TS-160): Workspace settings as they are where
// the deployment has opened payment (`PAYMENT_OPEN`, docs/operations.md). The
// first server is a deployment as every one starts, with payment closed, and
// e2e/payment-closed.spec.ts holds what an owner sees there; these run against
// the second server, which has it open. They write to that server's database
// from outside, so they run one at a time and never beside the tests of
// company sign-in: after them in one pass, and in the seeding pass of a shard.
const NEEDS_PAYMENT = /[\\/]plan-payment\.spec\.ts$/;
// Neither server is given a key of Stripe's, and the build copies none from a
// checkout's `.dev.vars` (only the secrets wrangler.jsonc declares), so no
// browser test can reach Stripe: e2e/plan-payment.spec.ts holds that.
// What the server under test is given. None of it is a secret: the first signs
// cookies for this run only, the second is Cloudflare's published Turnstile
// test secret, which passes every check, and the third makes the addresses of
// e2e/platform-owners.ts the platform console's owners (TS-099).
// https://developers.cloudflare.com/turnstile/troubleshooting/testing/
// Where the checkout has a `.dev.vars`, Wrangler reads the secrets from it
// instead; it must hold the same Turnstile secret, as `.dev.vars.example` says.
const SERVER_ENV = {
	DESIGN_ROUTE: "1",
	BETTER_AUTH_SECRET: "browser-tests-only-m4Qx8Zr2Lk7Vt1Nc5Hd9Wb3Yp6Sg0Jf",
	TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
	PLATFORM_OWNERS: PLATFORM_OWNERS.join(","),
};
// With E2E_NOW, the instant the server's clock reads (app/time/clock.ts,
// e2e/clock.ts), written into the build's configuration below.
const TEST_NOW = E2E_NOW === undefined ? undefined : new Date(E2E_NOW).toISOString();

// The steps that bring the server up, in order:
// 1. build, which copies the secrets above into build/server/.dev.vars and the
//    `vars` of wrangler.jsonc into the build's own configuration. Those are a
//    developer's machine's: an ENVIRONMENT of `development`, so authentication
//    trusts localhost and nothing else, and Turnstile's published test site key;
// 2. name the console's owner in that .dev.vars. The build copies only the
//    declared secrets there, and PLATFORM_OWNERS is a variable locally
//    (wrangler.jsonc), which a line of .dev.vars replaces. With E2E_NOW, write
//    TEST_NOW into the build's own configuration as a variable: neither
//    declared as a secret nor among wrangler.jsonc's variables, a line of
//    .dev.vars for it never reaches the Worker;
// 3. create the local D1 database from the migrations, where it does not exist;
// 4. serve. Wrangler's local EMAIL binding sends nothing: it writes each message
//    under .wrangler/tmp/email/, where e2e/auth.ts reads the sign-in codes.
// The second pass of a shard (below) skips 1 and 2: it serves the build its first
// pass left.
const BUILD = [
	"pnpm exec react-router build",
	`printf 'PLATFORM_OWNERS=%s\\n' "${SERVER_ENV.PLATFORM_OWNERS}" >> build/server/.dev.vars`,
	...(TEST_NOW
		? [
				`node -e 'const fs = require("node:fs"); const file = "build/server/wrangler.json"; const config = JSON.parse(fs.readFileSync(file, "utf8")); config.vars = { ...config.vars, TEST_NOW: process.argv[1] }; fs.writeFileSync(file, JSON.stringify(config))' "${TEST_NOW}"`,
			]
		: []),
];
const SERVE = ["pnpm db:migrate:local", `pnpm exec vite preview --port ${PORT} --strictPort`];

// The pipeline splits the tests into shards, each a job with its own server and
// database, and runs each shard in two passes (.github/workflows/ci.yml, "browser
// shard"). One pass could not keep the tests that seed the database after the
// others: Playwright leaves a project's dependencies out of the split and runs
// them whole in every shard that needs them, so the seeding tests' dependency on
// "chromium" would bring every Chromium test into each shard. So E2E_PASS=first
// runs everything but the seeding tests, and keeps its build; E2E_PASS=seeded then
// runs the seeding tests alone, one at a time, after a setup of their own, and
// removes the build. Without E2E_PASS, as on a developer's machine, everything
// runs in one pass, the seeding tests after every other Chromium test. The tests
// of paying for a plan seed the second server's database, and go the same way.
const PASS = process.env.E2E_PASS;
if (PASS !== undefined && PASS !== "first" && PASS !== "seeded") {
	throw new Error(`E2E_PASS is "first", "seeded" or unset, not "${PASS}".`);
}
const SEEDED_PROJECT = "chromium-seeded";
const PAYMENT_PROJECT = "payment";
/** Whether a project runs in this pass. The setup runs in both. */
function inThisPass(project: string): boolean {
	if (PASS === undefined || project === "setup") return true;
	return (project === SEEDED_PROJECT || project === PAYMENT_PROJECT) === (PASS === "seeded");
}

// Clients at Google and Microsoft that exist nowhere (TS-104). No test follows
// a button to the provider; a press would leave for a sign-in that cannot work.
const PROVIDER_CLIENTS = {
	GOOGLE_CLIENT_ID: "000000000000-browsertestsonly.apps.googleusercontent.com",
	GOOGLE_CLIENT_SECRET: "browser-tests-only-google",
	MICROSOFT_CLIENT_ID: "00000000-0000-4000-8000-000000000000",
	MICROSOFT_CLIENT_SECRET: "browser-tests-only-microsoft",
};
// Its database, apart from the first server's: two servers writing one local
// D1 would hold each other's lock.
const PROVIDERS_STATE = ".wrangler/state-providers";

// The second server serves the first's build once the first is up (Playwright
// starts the servers in order, each when the one before answers), with
// Wrangler rather than `vite preview`, which reads its variables from the one
// build/server/.dev.vars both would share. `--var` sets the clients for this
// server alone, and opens paying for a plan on it (TS-160); the .dev.vars it
// also reads holds none of them.
const START_PROVIDERS_SERVER = [
	`pnpm exec wrangler d1 migrations apply DB --local --persist-to ${PROVIDERS_STATE}`,
	[
		"pnpm exec wrangler dev --config build/server/wrangler.json",
		`--ip localhost --port ${PROVIDERS_PORT} --persist-to ${PROVIDERS_STATE}`,
		"--show-interactive-dev-session=false --log-level warn",
		...Object.entries({ ...PROVIDER_CLIENTS, PAYMENT_OPEN: "true" }).map(
			([name, value]) => `--var ${name}:${value}`,
		),
	].join(" "),
].join(" && ");

export default defineConfig({
	testDir: "./e2e",
	...(PASS === "first" ? {} : { globalTeardown: "./e2e/remove-build.ts" }),
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	retries: 0,
	// In the pipeline each pass of each shard writes a blob, and the `browser tests`
	// job merges them into one HTML report.
	reporter: process.env.CI ? [["github"], ["blob"]] : "list",
	use: {
		baseURL: ORIGIN,
		trace: "retain-on-failure",
		// The browser's zone, where E2E_TZ names one (e2e/clock.ts); a test that
		// needs its own sets it with `test.use`.
		...(E2E_TZ && { timezoneId: E2E_TZ }),
	},
	projects: [
		{
			name: "setup",
			testMatch: SETUP,
			use: { ...devices["Desktop Chrome"] },
		},
		{
			// Everything under /app needs a session, so these tests start signed in.
			// A test of signing in starts without one: `SIGNED_OUT` in e2e/auth.ts.
			// The session cookie is `Secure`; Chromium keeps one on http://localhost.
			name: "chromium",
			testIgnore: [IOS_ONLY, SEEDS_THE_DATABASE, NEEDS_PROVIDERS, NEEDS_PAYMENT],
			dependencies: ["setup"],
			use: { ...devices["Desktop Chrome"], storageState: SIGNED_IN },
		},
		{
			name: SEEDED_PROJECT,
			testMatch: SEEDS_THE_DATABASE,
			// In their own pass the other Chromium tests have already run.
			dependencies: [PASS === "seeded" ? "setup" : "chromium"],
			workers: 1,
			use: { ...devices["Desktop Chrome"], storageState: SIGNED_IN },
		},
		{
			// Company sign-in (TS-104), against the server that offers Google and
			// Microsoft. Each test signs its own people in.
			name: "providers",
			testMatch: NEEDS_PROVIDERS,
			use: { ...devices["Desktop Chrome"], baseURL: PROVIDERS_ORIGIN },
		},
		{
			// Paying for a plan (TS-160), against the same server, which has payment
			// open. Each test signs its own people in, and seeds that server's
			// database from outside: one at a time, once nothing else is using it.
			// In the seeding pass the tests of company sign-in have already run.
			name: PAYMENT_PROJECT,
			testMatch: NEEDS_PAYMENT,
			dependencies: PASS === "seeded" ? [] : ["providers"],
			workers: 1,
			use: { ...devices["Desktop Chrome"], baseURL: PROVIDERS_ORIGIN },
		},
		{
			// React Aria locks page scrolling differently on iOS. Only the tests that
			// open an overlay run here, in WebKit with an iPhone's screen and user agent.
			// They open the component gallery, which needs no session: WebKit does not
			// keep a `Secure` cookie on http://localhost, so it cannot be signed in here.
			name: "ios-webkit",
			testMatch: IOS_ONLY,
			use: { ...devices["iPhone 15"] },
		},
		{
			// Safari's engine at a desktop's size, for the component tests: every
			// component by keyboard, the gallery, its accessibility scans, reduced
			// motion and the fields' labels. They need no session, which WebKit could
			// not keep here (see the project before this one).
			name: "webkit",
			testMatch: IN_WEBKIT_TOO,
			use: { ...devices["Desktop Safari"] },
		},
	].filter((project) => inThisPass(project.name)),
	webServer: [
		{
			command: [...(PASS === "seeded" ? [] : BUILD), ...SERVE].join(" && "),
			url: ORIGIN,
			env: SERVER_ENV,
			reuseExistingServer: false,
			timeout: 180_000,
			// In the pipeline the server's own lines go to the job's log, so a 500 seen
			// by a test can be read beside it; locally they would drown the results.
			stdout: process.env.CI ? "pipe" : "ignore",
			stderr: "pipe",
		},
		// Both passes use it: the first for company sign-in, the seeding pass for
		// paying for a plan.
		{
			command: START_PROVIDERS_SERVER,
			url: PROVIDERS_ORIGIN,
			reuseExistingServer: false,
			timeout: 120_000,
			stdout: process.env.CI ? "pipe" : "ignore",
			stderr: "pipe",
		},
	],
});
