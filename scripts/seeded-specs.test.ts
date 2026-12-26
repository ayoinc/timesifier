import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// A browser spec that writes to the local database with `wrangler d1 execute`
// can hold its lock while the server writes for another test, which then gets
// a 500. playwright.config.ts runs those specs after the others, one at a
// time, by name. This keeps the list complete. The specs of paying for a plan
// (TS-160) write to the second server's database, and have a project of their
// own that runs the same way: `NEEDS_PAYMENT`.

const repository = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(join(repository, path), "utf8");

describe("browser specs that write to the database themselves", () => {
	it("all run in the seeded project, or in the payment project against the second server", () => {
		const config = read("playwright.config.ts");
		const [seeded, payment] = ["SEEDS_THE_DATABASE", "NEEDS_PAYMENT"].map((name) => {
			const match = config.match(new RegExp(`const ${name} =\\s*(\\/.+\\/);`));
			expect(match, `${name} in playwright.config.ts`).not.toBeNull();
			return new RegExp((match?.[1] ?? "").slice(1, -1));
		}) as [RegExp, RegExp];
		// Each of the two projects runs one test at a time.
		expect(
			config.match(/testMatch: (?:SEEDS_THE_DATABASE|NEEDS_PAYMENT),[^}]*?workers: 1,/g),
		).toHaveLength(2);

		const writers = readdirSync(join(repository, "e2e"))
			.filter((file) => file.endsWith(".spec.ts"))
			.filter((file) => /"d1",\s*"execute"/.test(read(join("e2e", file))));

		expect(writers.length).toBeGreaterThan(0);
		for (const file of writers) {
			const path = `/${file}`;
			// One that seeds the second server's database names where that server keeps it.
			const second = read(join("e2e", file)).includes('"--persist-to"');
			expect(path, file).toMatch(second ? payment : seeded);
		}
	});
});
