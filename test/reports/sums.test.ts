import { env } from "cloudflare:workers";
import { and, gte, lte } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { billableMinuteMinor } from "~/billing/billable";
import { giveContract } from "~/contracts/contracts.server";
import { ContractFields } from "~/contracts/forms";
import { users } from "~/db";
import { formatMoney, roundHalfUp } from "~/money/money";
import type { Membership } from "~/organisations/membership.server";
import { pricingOf } from "~/projects/money.server";
import { priceTime } from "~/rates/price";
import { hoursAndMinutes } from "~/reports/format";
import { type ReportEntry, type Row, rowOf, totalsOf } from "~/reports/report";
import { reportRequest } from "~/reports/reports.server";
import { loader as dashboards } from "~/routes/app/dashboards";
import { loader as reports } from "~/routes/app/reports";
import { loader as reportPeople } from "~/routes/app/reports.people";
import { loader as profitability } from "~/routes/app/reports.profitability";
import { loader as utilisation } from "~/routes/app/reports.utilisation";
import { siteCosts } from "~/sites/cost";
import { siteMonthMinutes } from "~/sites/cost.server";

import { freshDatabase } from "../db/database";
import { seedMember } from "../organisations/harness";
import { seedEntry, seedProject } from "../pages/periods-seed";
import { type Company, loaded, membershipOf, NOW, namesOf, seedCompany, stable } from "./company";

// Reports add up time in SQL (TS-113, D4). Each figure of every report must
// equal what the reports showed when they read every entry and added them up
// one by one: to the minute, regular and overtime apart, billable and
// non-billable, missing rates counted as 0, each entry whole on its stored day
// whichever side of midnight it was tracked (docs/decisions.md entries 26, 33
// and 39). The snapshot beside this file was written by the code before
// TS-113, which read entries 200 at a time; the reference below adds them up
// per entry here, as that code did. Ids are named by what they are (`stable`).

let company: Company;
let names: Map<string, string>;

beforeAll(async () => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(NOW);
	await freshDatabase();
	company = await seedCompany();
	names = await namesOf(company);
}, 60_000);

afterAll(() => {
	vi.useRealTimers();
});

const MONTH = "range=custom&from=2026-10-01&to=2026-10-31";
const WEEK = "range=week&from=2026-10-05";

/** Every entry of the company whose stored day is in the range, as rows, counted entry by entry. */
async function perEntry(first: string, last: string, people?: readonly string[]): Promise<Row[]> {
	const { scope } = company;
	const [entries, projects, clients, accounts, packages] = await Promise.all([
		scope.timeEntries.select((e) => and(gte(e.spentOn, first), lte(e.spentOn, last))),
		scope.projects.select(),
		scope.clients.select(),
		drizzle(env.DB).select().from(users),
		scope.workPackages.select(),
	]);
	const project = new Map(projects.map((p) => [p.id, p]));
	const wp = new Map(packages.map((w) => [w.id, w]));
	const client = new Map(clients.map((c) => [c.id, c]));
	const name = new Map(accounts.map((a) => [a.id, a.name]));
	return entries
		.filter((e) => !people || people.includes(e.userId))
		.flatMap((e) => {
			const clientId = project.get(e.projectId)?.clientId ?? null;
			const entry: ReportEntry = {
				id: e.id,
				userId: e.userId,
				person: name.get(e.userId) ?? "",
				projectId: e.projectId,
				project: project.get(e.projectId)?.name ?? "",
				projectCode: project.get(e.projectId)?.code ?? null,
				clientId,
				client: clientId === null ? null : (client.get(clientId)?.name ?? null),
				clientCode: clientId === null ? null : (client.get(clientId)?.code ?? null),
				workPackageId: e.workPackageId,
				workPackageCode: e.workPackageId === null ? null : (wp.get(e.workPackageId)?.code ?? null),
				workPackage: e.workPackageId === null ? null : (wp.get(e.workPackageId)?.name ?? null),
				description: e.description,
				day: e.spentOn,
				startedAt: e.startedAt.getTime(),
				endedAt: e.endedAt?.getTime() ?? null,
				taskId: e.taskId,
				task: null,
				billable: e.billable,
				overtime: e.overtime,
			};
			const row = rowOf(entry, { first, last }, NOW);
			return row ? [row] : [];
		});
}

/** What the Time view shows `who` of its figures at `query`, without the frame around them. */
async function figures(who: "ada" | "hedy" | "linus", query: string) {
	const page = await loaded(
		reports,
		membershipOf(company, who, who === "hedy"),
		`/app/acme/reports?${query}`,
	);
	if (!page.report) throw new Error("no report");
	const { groups, total, expected, week, entryCount, entries, people, split } = page.report;
	return {
		// Each group's figures; its people are read when it is opened (the tests below).
		groups: groups.map(({ key, label, duration, overtime }) => ({
			key,
			label,
			duration,
			overtime,
		})),
		total,
		expected,
		week,
		entryCount,
		// Which entries are listed, each with its time; their order is the export test's.
		entries: entries
			.map((e) => [names.get(e.key) ?? e.key, e.duration, e.overtime] as const)
			.sort(([a], [b]) => (a < b ? -1 : 1)),
		people: (people ?? []).map((p) => [p.name, p.worked, p.overtime, p.expected, p.leave]),
		split,
	};
}

describe("the Time view", () => {
	it("adds up a month for an owner as the entries do, one by one", async () => {
		const rows = await perEntry("2026-10-01", "2026-10-31");
		const shown = await figures("ada", `${MONTH}&group=project`);
		const totals = totalsOf(rows, "project");
		expect(shown.total).toBe(hoursAndMinutes(totals.minutes * 60));
		expect(shown.groups.map((g) => [g.key, g.duration])).toEqual(
			totals.groups.map((g) => [g.key, hoursAndMinutes(g.minutes * 60)]),
		);
		expect(shown.entryCount).toBe(rows.length);

		// Each person's worked time and overtime.
		const worked = new Map<string, number>();
		for (const row of rows) {
			worked.set(row.entry.person, (worked.get(row.entry.person) ?? 0) + row.minutes * 60);
		}
		expect(Object.fromEntries(shown.people.map(([name, time]) => [name, time]))).toEqual(
			Object.fromEntries([...worked].map(([name, seconds]) => [name, hoursAndMinutes(seconds)])),
		);

		// Billable time, and its worth priced entry by entry; a missing rate counts 0.
		const pricing = await pricingOf(company.scope, "GBP");
		let billable = 0;
		let minuteMinor = 0;
		let missing = 0;
		for (const { entry, day, minutes } of rows) {
			if (entry.billable) billable += minutes * 60;
			const project = pricing.projects.get(entry.projectId);
			if (!project) continue;
			const amount = priceTime(project, pricing.rates, { ...entry, day, minutes });
			if (amount.kind === "missing-rate") missing += 1;
			minuteMinor += billableMinuteMinor([amount]);
		}
		expect(shown.split.billable).toBe(hoursAndMinutes(billable));
		expect(shown.split.amounts).toEqual([
			{ currency: "GBP", amount: formatMoney(roundHalfUp(minuteMinor, 60), "GBP", "en-GB") },
		]);
		expect(shown.split.missingRates).toBe(missing);
		expect(missing).toBeGreaterThan(0);

		expect(stable(shown, names)).toMatchSnapshot();
	});

	it.each([
		["ada", `${MONTH}&group=client`],
		["ada", `${MONTH}&group=day`],
		["ada", `${WEEK}&group=project`],
		["ada", `${MONTH}&group=project&tag=TAG`],
		["hedy", `${MONTH}&group=project`],
		["hedy", `${WEEK}&group=day`],
		["linus", `${MONTH}&group=project`],
		["linus", `${WEEK}&group=client`],
	] as const)("as %s, %s, shows what it showed entry by entry", async (who, query) => {
		expect(stable(await figures(who, query.replace("TAG", company.tag)), names)).toMatchSnapshot();
	});

	it("narrowed to one person, holds that person's entries alone", async () => {
		const rows = await perEntry("2026-10-01", "2026-10-31", [company.people.linus]);
		const shown = await figures("ada", `${MONTH}&group=day&person=${company.people.linus}`);
		const totals = totalsOf(rows, "day");
		expect(shown.groups.map((g) => [g.key, g.duration, g.overtime])).toEqual(
			totals.groups.map((g) => [g.key, hoursAndMinutes(g.minutes * 60), null]),
		);
	});
});

describe("Utilisation, Profitability and Dashboards", () => {
	it.each([
		["ada", MONTH],
		["hedy", MONTH],
		["ada", WEEK],
	] as const)("utilisation as %s over %s is what it was", async (who, query) => {
		const page = await loaded(
			utilisation,
			membershipOf(company, who, who === "hedy"),
			`/app/acme/reports/utilisation?${query}`,
		);
		expect(stable(page.view, names)).toMatchSnapshot();
	});

	it.each([
		["ada", MONTH],
		["grace", WEEK],
	] as const)("profitability as %s over %s is what it was", async (who, query) => {
		const page = await loaded(
			profitability,
			membershipOf(company, who),
			`/app/acme/reports/profitability?${query}`,
		);
		expect(stable(page.figures, names)).toMatchSnapshot();
	});

	it.each([
		["ada", MONTH],
		["hedy", WEEK],
	] as const)("Dashboards as %s over %s is what it was", async (who, query) => {
		const page = await loaded(
			dashboards,
			membershipOf(company, who, who === "hedy"),
			`/app/acme/dashboards?${query}`,
		);
		expect(stable(page.board, names)).toMatchSnapshot();
	});
});

describe("a group's people, read when the group is opened", () => {
	it.each([
		["ada", `${MONTH}&group=project`],
		["ada", `${MONTH}&group=client`],
		["ada", `${WEEK}&group=day`],
		["hedy", `${MONTH}&group=project`],
	] as const)("as %s, %s, add up to each group's time, person by person", async (who, query) => {
		const membership = membershipOf(company, who, who === "hedy");
		const shown = await figures(who, query);
		const [first, last] = query.startsWith("range=week")
			? ["2026-10-05", "2026-10-11"]
			: ["2026-10-01", "2026-10-31"];
		const rows = await perEntry(first, last);
		const grouping = new URLSearchParams(query).get("group");
		expect(shown.groups.length).toBeGreaterThan(0);
		for (const group of shown.groups) {
			const read = await loaded(
				reportPeople,
				membership,
				`/app/acme/reports/people?${query}&in=${encodeURIComponent(group.key)}`,
			);
			if (!("group" in read)) throw new Error("no group");
			// Each person's time in the group, entry by entry.
			const theirs = new Map<string, number>();
			for (const row of rows) {
				const key =
					grouping === "project"
						? row.entry.projectId
						: grouping === "client"
							? (row.entry.clientId ?? "")
							: row.day;
				if (key !== group.key) continue;
				const name = row.entry.person;
				theirs.set(name, (theirs.get(name) ?? 0) + row.minutes * 60);
			}
			// Whose time the viewer sees: the people of the report's People section.
			const visible = new Set(shown.people.map(([name]) => name));
			expect(
				Object.fromEntries(read.group.map((p) => [p.name, p.duration])),
				`${group.label}`,
			).toEqual(
				Object.fromEntries(
					[...theirs]
						.filter(([name, seconds]) => seconds > 0 && visible.has(name))
						.map(([name, seconds]) => [name, hoursAndMinutes(seconds)]),
				),
			);
		}
	});

	it("names the whole People section when read without a group", async () => {
		const shown = await figures("ada", `${MONTH}&group=project`);
		const read = await loaded(
			reportPeople,
			membershipOf(company, "ada"),
			`/app/acme/reports/people?${MONTH}&group=project`,
		);
		if (!("people" in read)) throw new Error("no people");
		expect(read.people.map((p) => [p.name, p.worked, p.overtime, p.expected, p.leave])).toEqual(
			shown.people,
		);
	});
});

// Sites (TS-140, attendance.md section 3.13). The company above works at no
// site, and every figure above is what it was. Here it turns sites on, and
// its week of 7 to 13 December 2026 is worked at two sites and at none.
describe("by site", () => {
	const DECEMBER_WEEK = "range=week&from=2026-12-07";
	let bea: string;
	let fitOut: string;
	let leeds: string;
	let york: string;

	/** `who`'s membership with sites on, as the layout hands it over once the organisation works at them. */
	const atSites = (who: "ada" | "grace" | "hedy" | "linus", managesTeams = false): Membership => {
		const membership = membershipOf(company, who, managesTeams);
		return { ...membership, organisation: { ...membership.organisation, sites: true } };
	};

	beforeAll(async () => {
		// Monday 14 December 2026: the week is over.
		vi.setSystemTime(Date.parse("2026-12-14T12:00:00Z"));
		const { scope, organisationId } = company;
		({ userId: bea } = await seedMember(organisationId, "member", "bea@example.com"));
		fitOut = await seedProject(organisationId, "Fit-out");
		const [leedsSite, yorkSite] = await scope.sites.insert([
			{ name: "Leeds", nameKey: "leeds", code: "LDS", codeKey: "lds" },
			{ name: "York", nameKey: "york" },
		]);
		if (!leedsSite || !yorkSite) throw new Error("seed failed");
		leeds = leedsSite.id;
		york = yorkSite.id;
		await scope.projectSites.insert([
			{ projectId: fitOut, siteId: leeds },
			{ projectId: fitOut, siteId: york },
		]);
		// Example K1: Bea costs £21.60 an hour by her contract (TS-098d), and her
		// overtime is paid at 1.5 times (TS-098c).
		const given = await giveContract(
			scope,
			company.people.ada,
			bea,
			"2026-01-05",
			ContractFields.parse({
				kind: "permanent",
				payBasis: "yearly",
				pay: "32000",
				currency: "GBP",
				overtimePay: "paid",
				overtimeMultiplier: "15000",
				restDayMultiplier: "20000",
				costRate: "21.60",
			}),
			"2026-12-14",
		);
		if (given.change !== "done") throw new Error("seed failed");

		const track = async (
			userId: string,
			day: string,
			minutes: number,
			siteId: string | null,
			overtime = false,
		) => {
			const id = await seedEntry(
				organisationId,
				userId,
				fitOut,
				Date.parse(`${day}T${overtime ? "19" : "08"}:00:00Z`),
				Date.parse(`${day}T${overtime ? "19" : "08"}:00:00Z`) + minutes * 60_000,
			);
			await env.DB.prepare("update time_entries set site_id = ?, overtime = ? where id = ?")
				.bind(siteId, overtime ? 1 : 0, id)
				.run();
		};
		// K1: 2,160 regular minutes at Leeds, and 20 paid overtime minutes.
		for (const day of ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]) {
			await track(bea, day, 540, leeds);
		}
		await track(bea, "2026-12-10", 20, leeds, true);
		// York: Hedy, who costs £35 an hour, for three hours; and Mallory, with no cost rate, for one.
		await track(company.people.hedy, "2026-12-08", 180, york);
		await track(company.people.mallory, "2026-12-09", 60, york);
		// At no site: an hour of Hedy's.
		await track(company.people.hedy, "2026-12-11", 60, null);
		// The week before, at Leeds: outside the week, and in the same month.
		await track(bea, "2026-12-01", 120, leeds);
	}, 60_000);

	afterAll(() => {
		vi.setSystemTime(NOW);
	});

	const page = async (membership: Membership, query: string) => {
		const read = await loaded(reports, membership, `/app/acme/reports?${query}`);
		if (!read.report) throw new Error("no report");
		return { ...read, report: read.report };
	};

	it("groups the week by site, the time at no site last, each group the sum of its entries", async () => {
		const { report, groupings } = await page(atSites("ada"), `${DECEMBER_WEEK}&group=site`);
		expect(groupings).toContain("site");
		expect(report.groups.map(({ key, label, duration }) => [key, label, duration])).toEqual([
			[leeds, "LDS · Leeds", "36:20"],
			[york, "York", "4:00"],
			["", "No site", "1:00"],
		]);
		expect(report.total).toBe("41:20");
	});

	it("K1: the Leeds site, 7 to 13 December, cost £788.40", async () => {
		const { report } = await page(atSites("ada"), `${DECEMBER_WEEK}&group=site`);
		const sites = Object.fromEntries(
			(report.siteCosts?.sites ?? []).map((site) => [site.label, site]),
		);
		// Regular: 2,160 × 36p = 77,760p. Overtime: 20 × 36p × 1.5 = 1,080p.
		expect(sites["LDS · Leeds"]).toMatchObject({ amount: "£788.40", missing: null });
		// York: Hedy's three hours at £35; Mallory's hour has no cost rate, and says so.
		expect(sites.York).toMatchObject({
			amount: "£105.00",
			missing: "1:00 has no cost rate and is not costed",
		});
		expect(sites["No site"]).toMatchObject({ amount: "£35.00", missing: null });
		expect(report.siteCosts?.total).toBe("£928.40");
		expect(report.siteCosts?.missing).toBe("1:00 has no cost rate and is not costed");
	});

	it("the same cost from the arithmetic alone: regular at the rate, paid overtime at the rate times its multiplier, rounded once", () => {
		const piece = (minutes: number, overtime: boolean) => ({
			entry: {
				userId: "bea",
				projectId: "p",
				project: "P",
				projectCode: null,
				clientId: null,
				client: null,
				clientCode: null,
				workPackageId: null,
				workPackageCode: null,
				workPackage: null,
				taskId: null,
				billable: false,
				overtime,
				siteId: "leeds",
			},
			day: "2026-12-10",
			minutes,
		});
		const rates = [
			{
				kind: "cost" as const,
				userId: "bea",
				projectId: null,
				taskId: null,
				amountMinor: 21_60,
				currency: "GBP",
				effectiveFrom: "2026-01-01",
			},
		];
		const paid = siteCosts([piece(2160, false), piece(20, true)], rates, "GBP", () => 15_000);
		expect(paid.sites.get("leeds")).toEqual({ costMinor: 788_40, missingSeconds: 0 });
		// Unpaid overtime, and overtime banked as time off in lieu, cost the hours at the rate.
		const unpaid = siteCosts([piece(2160, false), piece(20, true)], rates, "GBP", () => null);
		expect(unpaid.sites.get("leeds")).toEqual({ costMinor: 784_80, missingSeconds: 0 });
	});

	it("filters by a site, and by no site", async () => {
		const at = await page(atSites("ada"), `${DECEMBER_WEEK}&group=project&site=${leeds}`);
		expect(at.report.total).toBe("36:20");
		expect(at.report.entryCount).toBe(5);
		expect(at.query.site).toBe(leeds);
		const none = await page(atSites("ada"), `${DECEMBER_WEEK}&group=project&site=none`);
		expect(none.report.total).toBe("1:00");
		// The export's address carries the filter, so the file holds the rows on the page.
		expect(at.report.exportPath).toContain(`site=${leeds}`);
	});

	it("a site that is not the organisation's is 404", async () => {
		await expect(page(atSites("ada"), `${DECEMBER_WEEK}&site=no-such-site`)).rejects.toMatchObject({
			init: { status: 404 },
		});
	});

	it("gives minutes by person, site and month, regular and overtime apart, for Pay rules", async () => {
		const request = await reportRequest(
			atSites("ada"),
			new URL("https://timesifier.example/app/acme/reports?range=month&from=2026-12-01"),
			Date.now(),
		);
		if ("problem" in request) throw new Error("The month makes no report.");
		const minutes = await siteMonthMinutes(request);
		const named = (id: string | null) =>
			id === null ? "none" : id === leeds ? "Leeds" : id === york ? "York" : id;
		expect(
			minutes
				.map((m) => [names.get(m.userId) ?? "Bea", named(m.siteId), m.month, m.overtime, m.minutes])
				.sort(),
		).toEqual(
			[
				// The week's 2,160 minutes and the 120 of 1 December: one month, one line.
				["Bea", "Leeds", "2026-12", false, 2280],
				["Bea", "Leeds", "2026-12", true, 20],
				["person Hedy Lamarr", "York", "2026-12", false, 180],
				["person Hedy Lamarr", "none", "2026-12", false, 60],
				["person Mallory Mallard", "York", "2026-12", false, 60],
			].sort(),
		);
	});

	it("a group's people, read when it is opened, are those who worked at the site", async () => {
		const read = await loaded(
			reportPeople,
			atSites("ada"),
			`/app/acme/reports/people?${DECEMBER_WEEK}&group=site&in=${york}`,
		);
		if (!("group" in read)) throw new Error("no group");
		expect(read.group.map((p) => [p.name, p.duration])).toEqual([
			["Hedy Lamarr", "3:00"],
			["Mallory Mallard", "1:00"],
		]);
	});

	it("a manager and a member read the sites and the time, and no amount", async () => {
		const manager = await page(atSites("hedy", true), `${DECEMBER_WEEK}&group=site`);
		expect(manager.report.groups.map((g) => g.label)).toEqual(["York", "No site"]);
		expect(manager.report.siteCosts).toBeNull();
		const member = await page(atSites("linus"), `${DECEMBER_WEEK}&group=site`);
		expect(member.report.siteCosts).toBeNull();
		expect(JSON.stringify([manager.report, member.report])).not.toMatch(/£/);
	});

	it("with sites off, the same week is grouped by project, filtered by nothing, and reads no site", async () => {
		const prepare = vi.spyOn(env.DB, "prepare");
		const { report, groupings, sites, query } = await page(
			membershipOf(company, "ada"),
			`${DECEMBER_WEEK}&group=site&site=${leeds}`,
		);
		const sql = prepare.mock.calls.map(([statement]) => String(statement));
		prepare.mockRestore();

		expect(groupings).not.toContain("site");
		expect(sites).toEqual([]);
		expect(query).not.toHaveProperty("site");
		expect(report.groups.map((g) => g.label)).toEqual(["Fit-out"]);
		expect(report.total).toBe("41:20");
		expect(report.siteCosts).toBeNull();
		expect(sql.filter((s) => /(from|join) "(sites|project_sites|site_people)"/.test(s))).toEqual(
			[],
		);
		expect(sql.filter((s) => /site_id/.test(s) && /sum\(/.test(s))).toEqual([]);
	});
});
