import { defineConfig } from "vitest/config";

// Checks that need Node itself, which the Workers runtime cannot give them:
// reading files, starting processes, drizzle-kit's schema comparison.
export default defineConfig({
	resolve: { tsconfigPaths: true },
	test: {
		name: "node",
		environment: "node",
		include: ["test/node/**/*.test.ts", "scripts/**/*.test.ts"],
		// The machine's zone is not the tests' (S5, TS-124): they run in UTC, as the
		// Workers runtime does, wherever they run. A test of another zone sets its own
		// (test/node/date-parity.test.ts).
		env: { TZ: "UTC" },
	},
});
