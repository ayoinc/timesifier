import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { type Browser, expect, type Page, test } from "@playwright/test";

import { COLOR_SCHEME_COOKIE } from "../app/shell/color-scheme.server";
import { accountPath, destinationPath, invitationsPath } from "../app/shell/destinations";
import { newPerson, ownAddress, setName, signIn } from "./auth";
import { SIGNED_OUT } from "./auth-state";
import { createOrganisation } from "./organisation";
import { FILLED_FROM, FILLED_TO, FILLED_WEEK, filledSeed } from "./zz-filled-seed";

// The screenshots and measurements of the component finish audit: the gallery,
// every signed-in destination and the public pages, at 390px and 1280px, in
// the light and the dark scheme. Not a test of the product. It runs only when
// asked, once on `main` (before) and once on the fixes (after):
//
//   SHOT_PHASE=before|after SHOT_DIR=/somewhere CI=1 E2E_PORT=5440 pnpm exec playwright test \
//     --project=setup --project=chromium --project=chromium-seeded e2e/zz-component-shots.spec.ts
//
// It writes to the local D1 with `wrangler d1 execute`, as zz-fixes-shots.spec.ts
// does, so it is in the seeded project. It imports `test` from Playwright, not
// ./fixtures, and stands in for Turnstile itself: a console error on a page it
// photographs is a finding, not a failure. Beside each light picture it writes
// what it measured on the page (`<page>-<size>.json`): controls under 44px,
// clipped text, tables and their columns, and whether the page scrolls sideways.
// In both schemes it writes what axe finds for contrast and target size
// (`<page>-<size>-<scheme>.axe.json`), where it finds anything.

const PHASE = process.env.SHOT_PHASE;
/**
 * `SHOT_SET=filled` photographs the tables and lists of an organisation with
 * weeks of work in it (zz-filled-seed.ts), into `before2` and `after2`.
 */
/**
 * `SHOT_SET=destructive` opens, in the same organisation, each control that
 * starts an action which cannot be undone and the sheet that asks first, at
 * 1280px in both schemes, into `after3`. Nothing is confirmed.
 */
const DESTRUCTIVE = process.env.SHOT_SET === "destructive";
const FILLED = process.env.SHOT_SET === "filled" || DESTRUCTIVE;
const OUT = join(
	process.env.SHOT_DIR ?? join(tmpdir(), "timesifier-component-shots"),
	`${PHASE ?? ""}${DESTRUCTIVE ? "3" : FILLED ? "2" : ""}`,
);
/** Only the pages whose name matches, where given: `SHOT_ONLY='^(projects|team)'`. */
const ONLY = process.env.SHOT_ONLY ? new RegExp(process.env.SHOT_ONLY) : null;

test.skip(
	PHASE !== "before" && PHASE !== "after",
	"Set SHOT_PHASE=before|after to take the component audit's shots.",
);
test.describe.configure({ mode: "default" });

type Size = "d" | "m";
type Scheme = "light" | "dark";
const VIEWPORTS: Record<Size, { width: number; height: number }> = {
	d: { width: 1280, height: 800 },
	m: { width: 390, height: 844 },
};

/** Monday 2 to Sunday 8 November 2026: a week that has passed, with entries on it. */
const WEEK = "2026-11-02";
const WEEK_END = "2026-11-08";
const DAY = "2026-11-04";

const SESSION = join(tmpdir(), `timesifier-component-shots-${randomUUID()}.json`);
let slug = "";
/** The filled set's invoice and estimate with lines, its draft invoice and a project with a team. */
let invoice = "";
let estimate = "";
let draft = "";
let project = "";
let recurring = "";

const TURNSTILE_SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const TURNSTILE_STAND_IN = `{
	const widgets = new Map();
	const pass = (id) => setTimeout(() => widgets.get(id)?.callback?.("XXXX.DUMMY.TOKEN.XXXX"));
	window.turnstile = {
		render(container, options) {
			const id = "stand-in-" + (widgets.size + 1);
			widgets.set(id, options);
			pass(id);
			return id;
		},
		reset: pass,
		remove: (id) => widgets.delete(id),
	};
}`;

function execute(sql: string) {
	try {
		execFileSync(
			"pnpm",
			["exec", "wrangler", "d1", "execute", "DB", "--local", "--json", "--command", sql],
			{ stdio: "pipe", encoding: "utf8" },
		);
	} catch (error) {
		// What D1 said, and not the whole command, which is what Node reports.
		const said = error instanceof Error && "stdout" in error ? String(error.stdout) : "";
		throw new Error(`The seed was refused: ${said.slice(0, 600)}`);
	}
}

test.beforeAll(async ({ browser, baseURL }) => {
	if (PHASE !== "before" && PHASE !== "after") return;
	test.setTimeout(180_000);
	mkdirSync(OUT, { recursive: true });

	const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT });
	await context.route(TURNSTILE_SCRIPT, (route) =>
		route.fulfill({ contentType: "text/javascript", body: TURNSTILE_STAND_IN }),
	);
	await ownAddress(context, baseURL);
	const page = await context.newPage();
	const { email } = newPerson();
	await signIn(page, email);
	({ slug } = await createOrganisation(page, `Northline Studio ${randomUUID().slice(0, 4)}`));
	await setName(page, "Ada Lovelace").catch(() => undefined);
	await context.storageState({ path: SESSION });
	await context.close();

	const org = `(select id from organisations where slug = '${slug}')`;
	const user = `(select id from users where email = '${email}')`;
	if (FILLED) {
		const seed = filledSeed(org, user);
		({ invoice, estimate, draft, project, recurring } = seed);
		// In parts: a command line holds only so much.
		for (let at = 0; at < seed.statements.length; at += 150) {
			execute(seed.statements.slice(at, at + 150).join(" "));
		}
		return;
	}
	const clients = [
		"Harbour and Vale",
		"Kestrel Rail",
		"The Very Long Named Company of Northern European Timetable Printers",
	].map((name) => ({ id: randomUUID(), name }));
	const projects = [
		"Website rebuild",
		"Timetable redesign and print production for the winter season of 2026 to 2027",
		"Internal",
		"Brand guidelines",
		"Signage audit",
		"Platform clocks",
		"Annual report",
		"Wayfinding",
		"Ticket hall",
		"Research",
		"Retainer",
		"Support",
	].map((name, index) => ({ id: randomUUID(), name, client: clients[index % 4]?.id ?? null }));
	const entry = (project: string, description: string, from: string, to: string) =>
		`insert into time_entries (id, organisation_id, user_id, project_id, description, started_at, spent_on, ended_at, created_at, updated_at) values ('${randomUUID()}', ${org}, ${user}, '${project}', '${description}', ${Date.parse(from)}, '${new Date(from).toLocaleDateString("en-CA")}', ${Date.parse(to)}, 0, 0);`;
	const id = (index: number) => projects[index]?.id ?? "";
	execute(
		[
			...clients.map(
				({ id, name }) =>
					`insert into clients (id, organisation_id, name, name_key, created_at, updated_at) values ('${id}', ${org}, '${name}', '${name.toLowerCase()}', 0, 0);`,
			),
			...projects.map(
				({ id, name, client }) =>
					`insert into projects (id, organisation_id, name, name_key, client_id, created_at, updated_at) values ('${id}', ${org}, '${name}', '${name.toLowerCase()}', ${client ? `'${client}'` : "null"}, 0, 0);`,
			),
			entry(id(0), "Design review", "2026-11-02T09:00:00Z", "2026-11-02T11:30:00Z"),
			entry(id(1), "Proofs", "2026-11-02T13:00:00Z", "2026-11-02T17:15:00Z"),
			entry(id(2), "Planning", "2026-11-03T09:10:00Z", "2026-11-03T10:00:00Z"),
			entry(id(0), "Build the navigation", "2026-11-03T10:15:00Z", "2026-11-03T16:45:00Z"),
			entry(id(0), "Inbox and invoices", "2026-11-04T08:45:00Z", "2026-11-04T09:30:00Z"),
			entry(
				id(1),
				"A long note about checking every column of the winter timetable against the operator sheets before it goes to print",
				"2026-11-04T09:30:00Z",
				"2026-11-04T12:05:00Z",
			),
			entry(id(3), "Type specimens", "2026-11-04T13:00:00Z", "2026-11-04T15:40:00Z"),
			entry(id(4), "Site visit", "2026-11-05T09:00:00Z", "2026-11-05T12:00:00Z"),
			entry(id(5), "Clock faces", "2026-11-06T10:00:00Z", "2026-11-06T18:20:00Z"),
		].join(" "),
	);
});

const report = (view: string, group = "project") =>
	`${destinationPath(slug, "reports")}${view}?range=custom&group=${group}&from=${FILLED_FROM}&to=${FILLED_TO}`;

/** The filled set: every table and list, with rows in it. */
const FILLED_PAGES: [string, () => string][] = [
	["expenses", () => `${destinationPath(slug, "expenses")}?week=${FILLED_WEEK}`],
	["time-off", () => destinationPath(slug, "time-off")],
	["time-off-requests", () => `${destinationPath(slug, "time-off")}?show=requests`],
	["tasks", () => destinationPath(slug, "tasks")],
	["clients", () => destinationPath(slug, "clients")],
	["projects", () => destinationPath(slug, "projects")],
	["projects-filtered-empty", () => `${destinationPath(slug, "projects")}?q=zzzz`],
	["team", () => `${destinationPath(slug, "team")}?week=${FILLED_WEEK}`],
	["members", () => `/app/${slug}/team/members`],
	["invoices", () => destinationPath(slug, "invoices")],
	["invoices-uninvoiced", () => `${destinationPath(slug, "invoices")}/uninvoiced`],
	["invoices-recurring", () => `${destinationPath(slug, "invoices")}/recurring`],
	["invoices-retainers", () => `${destinationPath(slug, "invoices")}/retainers`],
	["invoices-reports", () => `${destinationPath(slug, "invoices")}/reports?report=receivables`],
	[
		"invoices-reports-invoiced",
		() => `${destinationPath(slug, "invoices")}/reports?report=invoiced`,
	],
	["invoice", () => `${destinationPath(slug, "invoices")}/${invoice}`],
	["estimates", () => destinationPath(slug, "estimates")],
	["estimate", () => `${destinationPath(slug, "estimates")}/${estimate}`],
	["approvals", () => `${destinationPath(slug, "approvals")}?week=${FILLED_WEEK}`],
	["reports", () => report("")],
	["reports-client", () => report("", "client")],
	["reports-day", () => report("", "day")],
	["dashboards", () => destinationPath(slug, "dashboards")],
	["activity", () => destinationPath(slug, "activity")],
	["timesheet-week", () => `/app/${slug}?view=week&start=${FILLED_WEEK}`],
	["timesheet-calendar", () => `/app/${slug}?view=calendar&date=2026-12-09`],
	["timesheet-calendar-month", () => `/app/${slug}?view=calendar&scale=month&date=2026-12-09`],
];

/** Every page photographed: its name, and its address once the organisation is known. */
const PAGES: [string, () => string][] = FILLED
	? FILLED_PAGES
	: [
			["gallery", () => "/design"],
			["home", () => "/"],
			["pricing", () => "/pricing"],
			["sign-in", () => "/sign-in"],
			["timesheet-day", () => `/app/${slug}?day=${DAY}`],
			["timesheet-week", () => `/app/${slug}?view=week&start=${WEEK}`],
			["timesheet-calendar", () => `/app/${slug}?view=calendar&date=${DAY}`],
			["timesheet-history", () => `/app/${slug}?view=history`],
			["time-off", () => destinationPath(slug, "time-off")],
			["expenses", () => destinationPath(slug, "expenses")],
			["team", () => `${destinationPath(slug, "team")}?week=${WEEK}`],
			["invitations", () => invitationsPath(slug)],
			["clients", () => destinationPath(slug, "clients")],
			["projects", () => destinationPath(slug, "projects")],
			["tasks", () => destinationPath(slug, "tasks")],
			["invoices", () => destinationPath(slug, "invoices")],
			["estimates", () => destinationPath(slug, "estimates")],
			["approvals", () => `${destinationPath(slug, "approvals")}?week=${WEEK}`],
			[
				"reports",
				() =>
					`${destinationPath(slug, "reports")}?range=custom&group=project&from=${WEEK}&to=${WEEK_END}`,
			],
			["dashboards", () => destinationPath(slug, "dashboards")],
			["activity", () => destinationPath(slug, "activity")],
			["integrations", () => destinationPath(slug, "integrations")],
			["settings", () => destinationPath(slug, "settings")],
			["account", () => accountPath(slug)],
		];

/** What is opened over a page before one more picture: a sheet, a dialog or a menu. */
const OVERLAYS: [string, () => string, (page: Page) => Promise<void>][] = FILLED
	? []
	: [
			[
				"sheet-track-time",
				() => `/app/${slug}?day=${DAY}`,
				async (page) => {
					await page
						.getByRole("main")
						.getByRole("button", { name: /Track time/ })
						.first()
						.click();
					await expect(page.getByRole("dialog")).toBeVisible();
				},
			],
			[
				"sheet-create-project",
				() => destinationPath(slug, "projects"),
				async (page) => {
					await page
						.getByRole("button", { name: /Create (a )?project/ })
						.first()
						.click();
					await expect(page.getByRole("dialog")).toBeVisible();
				},
			],
			[
				"sheet-invite",
				() => invitationsPath(slug),
				async (page) => {
					await page.getByRole("button", { name: "Invite a person" }).first().click();
					await expect(page.getByRole("dialog")).toBeVisible();
				},
			],
			[
				"dialog-delete-organisation",
				() => destinationPath(slug, "settings"),
				async (page) => {
					await page.getByRole("button", { name: "Delete organisation" }).first().click();
					await expect(page.getByRole("dialog")).toBeVisible();
				},
			],
			[
				"gallery-menu",
				() => "/design",
				async (page) => {
					await page
						.getByRole("button", { name: /menu|More|Actions/i })
						.first()
						.click();
					await expect(page.getByRole("menu")).toBeVisible();
				},
			],
		];

async function withPage(
	browser: Browser,
	baseURL: string | undefined,
	size: Size,
	scheme: Scheme,
	use: (page: Page) => Promise<void>,
) {
	const context = await browser.newContext({
		baseURL,
		storageState: SESSION,
		viewport: VIEWPORTS[size],
		deviceScaleFactor: size === "m" ? 2 : 1,
		isMobile: size === "m",
		hasTouch: size === "m",
		locale: "en-GB",
		timezoneId: "Europe/London",
		colorScheme: scheme,
	});
	await context.route(TURNSTILE_SCRIPT, (route) =>
		route.fulfill({ contentType: "text/javascript", body: TURNSTILE_STAND_IN }),
	);
	await ownAddress(context, baseURL);
	await context.addCookies([
		{
			name: COLOR_SCHEME_COOKIE,
			value: scheme,
			domain: new URL(baseURL ?? "http://localhost").hostname,
			path: "/",
			secure: true,
			sameSite: "Lax",
		},
	]);
	try {
		await use(await context.newPage());
	} finally {
		await context.close();
	}
}

async function settle(page: Page) {
	await page.waitForLoadState("networkidle").catch(() => undefined);
	await page
		.waitForFunction(
			() => {
				const link = document.querySelector("body a");
				return link !== null && Object.keys(link).some((key) => key.startsWith("__reactFiber"));
			},
			undefined,
			{ timeout: 10_000 },
		)
		.catch(() => undefined);
	await page.evaluate(() => document.fonts.ready.then(() => undefined));
	await page.waitForTimeout(500);
}

/** What the audit's checklist can read off a page without a person looking. */
function measure(page: Page) {
	return page.evaluate(() => {
		const visible = (element: Element) => {
			const box = element.getBoundingClientRect();
			const style = getComputedStyle(element);
			return (
				box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none"
			);
		};
		const words = (element: Element) =>
			(element.getAttribute("aria-label") ?? element.textContent ?? "")
				.replace(/\s+/g, " ")
				.trim()
				.slice(0, 50);
		const where = (element: Element) => {
			const box = element.getBoundingClientRect();
			return `${Math.round(box.left)},${Math.round(box.top + window.scrollY)}`;
		};

		// Controls under 44px. A link inside a sentence reaches 44px through its
		// `::before`, and a link whose row is its target through an `::after`
		// that covers the row; each is measured with it.
		const small: string[] = [];
		const controls = document.querySelectorAll<HTMLElement>(
			"a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=link], [role=radio], [role=checkbox], [role=switch], [role=menuitem]",
		);
		const heights: { top: number; height: number; parent: Element | null; name: string }[] = [];
		for (const control of controls) {
			if (!visible(control)) continue;
			const box = control.getBoundingClientRect();
			let { width, height } = box;
			for (const pseudo of ["::before", "::after"]) {
				const drawn = getComputedStyle(control, pseudo);
				if (drawn.position !== "absolute" || drawn.content === "none") continue;
				width = Math.max(width, Number.parseFloat(drawn.width) || 0);
				height = Math.max(height, Number.parseFloat(drawn.height) || 0);
			}
			// A hidden input under a drawn control (a checkbox, a radio, a switch) is its label's.
			const label = control.closest("label");
			if (label) {
				const around = label.getBoundingClientRect();
				width = Math.max(width, around.width);
				height = Math.max(height, around.height);
			}
			if (Math.min(width, height) < 43.5) {
				small.push(
					`${Math.round(width)}x${Math.round(height)} ${control.tagName.toLowerCase()} "${words(control)}" @${where(control)}`,
				);
			}
			if (control.matches("button, a[href], input, [role=button]") && box.height >= 24) {
				heights.push({
					top: box.top + box.height / 2,
					height: Math.round(box.height),
					parent: control.parentElement,
					name: words(control),
				});
			}
		}

		// Controls on one row, in one parent, of different heights.
		const uneven: string[] = [];
		const seen = new Set<Element>();
		for (const each of heights) {
			if (!each.parent || seen.has(each.parent)) continue;
			seen.add(each.parent);
			const row = heights.filter(
				(other) => other.parent === each.parent && Math.abs(other.top - each.top) < 12,
			);
			const distinct = [...new Set(row.map((other) => other.height))];
			if (row.length > 1 && distinct.length > 1) {
				uneven.push(row.map((other) => `${other.height}px "${other.name}"`).join(" | "));
			}
		}

		// Text cut short, and whether the whole of it can be read some other way.
		const clipped: string[] = [];
		for (const element of document.querySelectorAll<HTMLElement>("body *")) {
			if (!visible(element) || element.children.length > 3) continue;
			const style = getComputedStyle(element);
			if (style.overflowX === "visible" || element.scrollWidth <= element.clientWidth + 1) continue;
			if (style.overflowX === "auto" || style.overflowX === "scroll") continue;
			if (!element.textContent?.trim()) continue;
			const readable = element.closest("[title]") !== null;
			clipped.push(
				`${style.textOverflow === "ellipsis" ? "ellipsis" : "cut"}${readable ? " (title)" : ""} ${element.tagName.toLowerCase()} "${words(element)}" @${where(element)}`,
			);
		}

		// Tables: each column's heading against its cells, figures, and how a wide one is held.
		const tables = [...document.querySelectorAll("table")].filter(visible).map((table) => {
			const box = table.getBoundingClientRect();
			let scroller: Element | null = table.parentElement;
			while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowX)) {
				scroller = scroller.parentElement;
			}
			const head = [...table.querySelectorAll("thead tr:last-child > *")];
			const first = [...(table.querySelector("tbody tr")?.children ?? [])];
			const columns = head.map((cell, index) => {
				const below = first[index];
				const align = getComputedStyle(cell).textAlign;
				const cellAlign = below ? getComputedStyle(below).textAlign : "";
				const figure = below ? /^[\d\s:.,–-]+$/.test(below.textContent?.trim() ?? "x") : false;
				const tabular = below
					? getComputedStyle(below).fontVariantNumeric.includes("tabular-nums")
					: false;
				return `${words(cell) || "(none)"}: head ${align}, cell ${cellAlign}${figure ? `, figure${tabular ? " tabular" : " NOT TABULAR"}` : ""}`;
			});
			return {
				label: table.getAttribute("aria-label") ?? words(table.querySelector("caption") ?? table),
				width: Math.round(box.width),
				viewport: window.innerWidth,
				scrolls: scroller !== null && scroller !== document.documentElement,
				stickyHead:
					getComputedStyle(table.querySelector("thead") ?? table).position === "sticky" ||
					head.some((cell) => getComputedStyle(cell).position === "sticky"),
				rows: table.querySelectorAll("tbody tr").length,
				rowHeights: [
					...new Set(
						[...table.querySelectorAll("tbody tr")].map((row) =>
							Math.round(row.getBoundingClientRect().height),
						),
					),
				],
				columns,
			};
		});

		// Icons: the sizes drawn.
		const icons: Record<string, number> = {};
		for (const icon of document.querySelectorAll("svg")) {
			if (!visible(icon)) continue;
			const box = icon.getBoundingClientRect();
			const key = `${Math.round(box.width)}x${Math.round(box.height)}`;
			icons[key] = (icons[key] ?? 0) + 1;
		}

		// Type smaller than the scale's smallest step.
		const tiny: string[] = [];
		for (const element of document.querySelectorAll<HTMLElement>("body *")) {
			if (!visible(element) || element.children.length > 0 || !element.textContent?.trim())
				continue;
			const size = Number.parseFloat(getComputedStyle(element).fontSize);
			if (size < 11) tiny.push(`${size}px "${words(element)}"`);
		}

		return {
			scrollsSideways: document.documentElement.scrollWidth > window.innerWidth + 1,
			documentWidth: document.documentElement.scrollWidth,
			small,
			uneven,
			clipped,
			tables,
			icons,
			tiny,
		};
	});
}

/** What axe says of contrast and target size, in this scheme: nothing written where it is content. */
async function scan(page: Page, file: string) {
	const { violations } = await new AxeBuilder({ page })
		.withRules(["color-contrast", "target-size", "link-in-text-block"])
		.analyze();
	const found = violations.flatMap((violation) =>
		violation.nodes.map((node) => ({
			rule: violation.id,
			target: node.target.join(" "),
			html: node.html.slice(0, 160),
			why: node.any[0]?.message ?? node.failureSummary,
		})),
	);
	if (found.length > 0) writeFileSync(file, JSON.stringify(found, null, "\t"));
}

async function attempt(what: string, run: () => Promise<void>) {
	try {
		await run();
	} catch (error) {
		expect.soft(String(error).split("\n")[0], `${what} could not be captured`).toBe("");
	}
}

interface Destroyer {
	name: string;
	to: () => string;
	/** The button of the menu that holds it, where it is a menu's item. */
	menu?: RegExp;
	/** The control itself: a button's or a menu item's accessible name. */
	opener: RegExp;
}

const DESTROYERS: Destroyer[] = [
	{
		name: "expense-delete",
		to: () => `${destinationPath(slug, "expenses")}?week=${FILLED_WEEK}`,
		opener: /^Delete /,
	},
	{
		name: "invoice-payment-delete",
		to: () => `${destinationPath(slug, "invoices")}/${invoice}`,
		opener: /^Delete .+ of /,
	},
	{
		name: "invoice-void",
		to: () => `${destinationPath(slug, "invoices")}/${invoice}`,
		menu: /^More actions for invoice/,
		opener: /^Void$/,
	},
	{
		name: "draft-delete",
		to: () => `${destinationPath(slug, "invoices")}/${draft}`,
		menu: /^More actions for invoice/,
		opener: /^Delete draft$/,
	},
	{
		name: "draft-line-remove",
		to: () => `${destinationPath(slug, "invoices")}/${draft}`,
		menu: /^Actions for Licence/,
		opener: /^Remove$/,
	},
	{
		name: "member-remove",
		to: () => `/app/${slug}/team/members`,
		menu: /^Actions for Alan Turing/,
		opener: /^Remove from organisation$/,
	},
	{
		name: "team-delete",
		to: () => `${destinationPath(slug, "team")}?show=teams`,
		opener: /^Delete Studio/,
	},
	{ name: "account-leave", to: () => accountPath(slug), opener: /^Leave organisation$/ },
	{
		name: "saved-report-delete",
		to: () => `${destinationPath(slug, "reports")}/saved`,
		menu: /^Actions for Kestrel Rail/,
		opener: /^Delete$/,
	},
	{
		name: "token-revoke",
		to: () => destinationPath(slug, "integrations"),
		opener: /^Revoke Payroll export$/,
	},
	{
		name: "webhook-delete",
		to: () => destinationPath(slug, "integrations"),
		menu: /^Actions for https:\/\/hooks/,
		opener: /^Delete$/,
	},
	{ name: "feed-revoke", to: () => `${accountPath(slug)}/calendar`, opener: /^Revoke my feed/ },
	{
		name: "domain-remove",
		to: () => `${destinationPath(slug, "settings")}/sign-in`,
		opener: /^Remove northline-/,
	},
	{
		name: "holiday-remove",
		to: () => destinationPath(slug, "settings"),
		opener: /^Remove New Year's Day/,
	},
	{
		name: "project-team-remove",
		to: () => `${destinationPath(slug, "projects")}/${project}?tab=team`,
		menu: /^Actions for Grace Hopper/,
		opener: /^Remove$/,
	},
	{
		name: "estimate-line-remove",
		to: () => `${destinationPath(slug, "estimates")}/${estimate}`,
		opener: /^Remove Design/,
	},
	{
		name: "estimate-delete",
		to: () => `${destinationPath(slug, "estimates")}/${estimate}`,
		opener: /^Delete estimate$/,
	},
	{
		name: "recurring-line-remove",
		to: () => `${destinationPath(slug, "invoices")}/recurring/${recurring}`,
		opener: /^Remove Monthly retainer/,
	},
	{
		name: "recurring-stop",
		to: () => `${destinationPath(slug, "invoices")}/recurring/${recurring}`,
		opener: /^Stop recurring invoice$/,
	},
];

for (const scheme of DESTRUCTIVE ? (["light", "dark"] as const) : []) {
	test(`destructive actions ask first, ${scheme}`, async ({ browser, baseURL }) => {
		test.setTimeout(600_000);
		await withPage(browser, baseURL, "d", scheme, async (page) => {
			// With SHOT_ONLY, what the other steps saw before is kept.
			const kept = join(OUT, `seen-${scheme}.json`);
			const seen: Record<string, unknown> =
				ONLY && existsSync(kept) ? JSON.parse(readFileSync(kept, "utf8")) : {};
			// A control that is not there is a finding in seconds, not at the test's end.
			page.setDefaultTimeout(8000);
			for (const each of DESTROYERS) {
				if (ONLY && !ONLY.test(each.name)) continue;
				await attempt(`${each.name} ${scheme}`, async () => {
					await page.goto(each.to());
					await settle(page);
					if (each.menu) {
						const trigger = page.getByRole("button", { name: each.menu }).first();
						await trigger.scrollIntoViewIfNeeded();
						await trigger.click();
						await expect(page.getByRole("menu")).toBeVisible();
					}
					const opener = each.menu
						? page.getByRole("menuitem", { name: each.opener })
						: page.getByRole("button", { name: each.opener }).first();
					await opener.scrollIntoViewIfNeeded();
					// The pointer rests away from it: a hovered control is drawn under a state layer.
					await page.mouse.move(0, 0);
					await page.waitForTimeout(600);
					const colour = await opener.evaluate((element) => getComputedStyle(element).color);
					await page.screenshot({ path: join(OUT, `${each.name}-1-opener-${scheme}.png`) });
					await opener.click();
					const sheet = page.getByRole("dialog");
					await expect(sheet).toBeVisible();
					await page.mouse.move(0, 0);
					await page.waitForTimeout(1200);
					const confirm = sheet.locator('button[type="submit"]');
					seen[each.name] = {
						opener: colour,
						asks: true,
						title: await sheet.getByRole("heading").first().textContent(),
						says: (await sheet.locator("form p").first().textContent())?.trim(),
						confirm: await confirm.textContent(),
						confirmFill: await confirm.evaluate(
							(element) => getComputedStyle(element).backgroundColor,
						),
						cancel: await sheet
							.locator('button[slot="close"], button:not([type="submit"])')
							.first()
							.textContent(),
					};
					await page.screenshot({ path: join(OUT, `${each.name}-2-sheet-${scheme}.png`) });
					// Given up, never confirmed: the sheet goes and the page is as it was.
					await page.keyboard.press("Escape");
					await expect(sheet).toHaveCount(0);
				});
			}
			writeFileSync(kept, JSON.stringify(seen, null, "\t"));
		});
	});
}

for (const size of DESTRUCTIVE ? [] : (["d", "m"] as const)) {
	for (const scheme of ["light", "dark"] as const) {
		test(`pages at ${size} ${scheme}`, async ({ browser, baseURL }) => {
			test.setTimeout(600_000);
			await withPage(browser, baseURL, size, scheme, async (page) => {
				const console_: string[] = [];
				page.on("console", (message) => {
					if (message.type() === "error") console_.push(`${page.url()}: ${message.text()}`);
				});
				for (const [name, to] of PAGES) {
					if (ONLY && !ONLY.test(name)) continue;
					await attempt(`${name} ${size} ${scheme}`, async () => {
						const answer = await page.goto(to());
						if (answer && answer.status() >= 400) throw new Error(`${to()}: ${answer.status()}`);
						await settle(page);
						await page.screenshot({
							path: join(OUT, `${name}-${size}-${scheme}.png`),
							fullPage: true,
						});
						await scan(page, join(OUT, `${name}-${size}-${scheme}.axe.json`));
						if (scheme === "light") {
							writeFileSync(
								join(OUT, `${name}-${size}.json`),
								JSON.stringify(await measure(page), null, "\t"),
							);
						}
					});
				}
				for (const [name, to, open] of OVERLAYS) {
					if (ONLY && !ONLY.test(name)) continue;
					await attempt(`${name} ${size} ${scheme}`, async () => {
						await page.goto(to());
						await settle(page);
						await open(page);
						await page.waitForTimeout(1500);
						await page.screenshot({ path: join(OUT, `${name}-${size}-${scheme}.png`) });
						await scan(page, join(OUT, `${name}-${size}-${scheme}.axe.json`));
						if (scheme === "light") {
							writeFileSync(
								join(OUT, `${name}-${size}.json`),
								JSON.stringify(await measure(page), null, "\t"),
							);
						}
					});
				}
				if (console_.length > 0) {
					writeFileSync(join(OUT, `console-${size}-${scheme}.txt`), console_.join("\n"));
				}
			});
		});
	}
}
