import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vitest/config";
import { outbound } from "./test/siteverify";

// Tests run inside the Workers runtime against the bindings in wrangler.jsonc.
// That file is a developer's machine's; the tests check what ships, so they are
// given the settings of a deployment of their own. None reaches anything: the
// hosts are only ever the address of a `Request` handed to the Worker, and what
// the Worker asks of the internet is answered in Node (test/siteverify.ts).
export default defineConfig({
	plugins: [
		cloudflareTest(async () => ({
			wrangler: { configPath: "./wrangler.jsonc" },
			miniflare: {
				outboundService: outbound,
				bindings: {
					// The committed SQL migrations, read here in Node and handed to the
					// runtime as a test-only binding; test/db/database.ts applies them
					// to the local D1 before each test.
					TEST_MIGRATIONS: await readD1Migrations("./migrations"),
					// Not a secret: a throwaway value that signs cookies in tests only.
					BETTER_AUTH_SECRET: "tests-only-Zk3vQ8mT1xW6bN4rY9cH2jL7pD5sF0gA",
					// Not secrets: Turnstile's published test keys, which pass every check.
					// https://developers.cloudflare.com/turnstile/troubleshooting/testing/
					TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
					TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
					// Not secrets: made-up values in the shape of a sandbox key and a
					// webhook's secret (TS-160), kept too short to be either. Stripe is
					// never reached: the tests answer for it at `fetch`
					// (test/plans/stripe.ts).
					STRIPE_SECRET_KEY: "sk_test_tests",
					STRIPE_WEBHOOK_SECRET: "whsec_tests",
					// Paying for a plan is open in the deployment under test, so every
					// test of payment and of the pages that speak of it sees it as it
					// is once opened. `test/plans/payment-closed.test.ts` closes it and
					// holds what a deployment is like until then.
					PAYMENT_OPEN: "true",
					// The deployment under test: production, on the first host. Tests that
					// set ENVIRONMENT to `preview` use the suffix. app/auth/hosts.ts.
					ENVIRONMENT: "production",
					APP_HOST: "timesifier.example",
					PREVIEW_HOST_SUFFIX: "-timesifier.acme.workers.dev",
					EMAIL_FROM: "no-reply@mail.timesifier.example",
					// The company that runs it, which is nobody's. app/landing/operator.tsx.
					OPERATOR_NAME: "Example Timekeeping Limited",
					OPERATOR_COMPANY_NUMBER: "00000001",
					OPERATOR_REGISTERED_IN: "Scotland",
					OPERATOR_REGISTERED_OFFICE: "1 Example Row, Exampleton, EX1 1EX",
					// Optional (TS-105): with it the notices name the ICO's register; a
					// test removes it to see that they then say nothing of the ICO.
					OPERATOR_ICO_REFERENCE: "ZA000000",
				},
			},
		})),
		// Supplies the server build, so tests can drive the Worker's real fetch handler.
		reactRouter(),
	],
	resolve: { tsconfigPaths: true },
	test: {
		name: "workers",
		// Vitest reports development mode by default. Tests check the browser policy
		// that ships, so they run with the production values of these two flags.
		// TEST_NOW, where it is set, is the instant every test file starts at
		// (test/clock.ts, decision 81).
		env: { DEV: "", PROD: "1", ...(process.env.TEST_NOW && { TEST_NOW: process.env.TEST_NOW }) },
		include: ["test/**/*.test.ts", "app/**/*.test.ts"],
		exclude: ["test/node/**"],
		// Each test waits for the work its requests left running, and no test can
		// reach Email Service's binding (test/setup.ts). With TEST_NOW, each file's
		// clock starts there (test/clock.ts).
		setupFiles: ["./test/setup.ts", "./test/clock.ts"],
		// Vite transforms the whole application before the first file starts, so no
		// file's first request waits on that (test/warm-up.ts).
		globalSetup: ["./test/warm-up.ts"],
		// The first request in a test file loads the whole application, Better Auth
		// included, one module at a time. With every file loading at once that can
		// take several seconds, so the default of five is too close.
		testTimeout: 20_000,
	},
});
