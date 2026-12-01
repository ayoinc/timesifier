import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { recordSundayObjection, sundayObjectionTakesEffectOn } from "~/compliance/registers.server";
import { organisationScope } from "~/db";

import { freshDatabase } from "../db/database";
import { seedMember, seedOrganisation, value } from "../organisations/harness";

// Sunday objections (TS-153, compliance §2.10; Employment Rights Act 1996
// sections 40, 41 and 42): a register, worked out from the notice given.

describe("the day a Sunday objection takes effect", () => {
	it("is one month after notice for a large shop", () => {
		expect(sundayObjectionTakesEffectOn("2026-11-30", true, true)).toBe("2026-12-30");
	});

	it("is three months after notice otherwise", () => {
		expect(sundayObjectionTakesEffectOn("2026-11-30", false, true)).toBe("2027-02-28");
	});

	it("is one month after notice where the explanatory statement was never given", () => {
		expect(sundayObjectionTakesEffectOn("2026-11-30", false, false)).toBe("2026-12-30");
	});
});

describe("recording one", () => {
	beforeEach(async () => {
		await freshDatabase();
	}, 60_000);

	it("stores it with its day, refers to the person's account, and logs it", async () => {
		const acme = await seedOrganisation("Acme", "acme");
		const ada = await seedMember(acme.id, "owner", "ada@example.com");
		const sue = await seedMember(acme.id, "member", "sue@example.com");
		const scope = organisationScope(env.DB, acme.id);

		const on = await recordSundayObjection(scope, ada.userId, sue.userId, {
			noticeGivenOn: "2026-11-30",
			largeShop: false,
			statementGiven: true,
		});

		expect(on).toBe("2027-02-28");
		expect(await scope.sundayObjections.select()).toMatchObject([
			{ userId: sue.userId, takesEffectOn: "2027-02-28", recordedBy: ada.userId },
		]);
		expect(
			await value(
				"select count(*) from activity_records where action = 'sunday_objection.recorded' and owner_id = ?",
				sue.userId,
			),
		).toBe(1);
		await expect(
			scope.sundayObjections.insert({
				userId: sue.userId,
				noticeGivenOn: "2026-11-30",
				takesEffectOn: "2026-11-29",
			}),
		).rejects.toThrow();
	});
});
