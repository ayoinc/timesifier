import { index, layout, type RouteConfig, route } from "@react-router/dev/routes";
import { ACTIVITY_EXPORT_SEGMENT, HISTORY_SEGMENT } from "./activity/paths";
import { LOGO_SEGMENT } from "./brand/paths";
import { RECORDS_SEGMENT } from "./compliance/paths";
import { CONTRACTORS_EXPORT_SEGMENT } from "./contractors/paths";
import { EXPENSE_REPORT_EXPORT_SEGMENT, RECEIPT_SEGMENT } from "./expenses/paths";
import { EVERYTHING_DOWNLOAD_SEGMENT, EVERYTHING_EXPORT_SEGMENT } from "./exports/paths";
import {
	API_PATH,
	CALENDAR_FEEDS_SEGMENT,
	EXPORT_SEGMENT,
	FEED_PATH,
	IMPORT_SEGMENT,
	INVOICES_EXPORT_SEGMENT,
	OPENAPI_PATH,
} from "./integrations/paths";
import { BILLING_SEGMENTS, ESTIMATE_LINK_SEGMENT } from "./invoices/paths";
import { NOTIFICATIONS_SEGMENT } from "./notifications/paths";
import { STRIPE_WEBHOOK_PATH } from "./plans/paths";
import {
	ACCOUNT_ID_PARAM,
	ACCOUNTS_PATH,
	MAIL_PATH,
	ORGANISATION_ID_PARAM,
	ORGANISATIONS_PATH,
	PERSONAL_DATA_SEGMENT,
	PLATFORM_ACTIVITY_PATH,
	PLATFORM_BRAND_PATH,
	PLATFORM_PATH,
	SUPPORT_ACCESS_SEGMENT,
	SUPPORT_VIEW_SEGMENT,
	UNSUBSCRIBE_PATTERN,
	VERIFY_PATH,
	WELLBEING_SEGMENT,
} from "./platform/paths";
import { DEFAULT_RATES_SEGMENT, PROJECT_PARAM } from "./projects/projects";
import { REPORT_EXPORT_SEGMENT, REPORT_PEOPLE_SEGMENT } from "./reports/paths";
import { LEAVE_EXPORT_SEGMENT, REPORT_VIEW_ROUTES } from "./reports/views";
import { SETUP_IMPORT_SEGMENT } from "./setup-import/paths";
import {
	ACCOUNT_SEGMENT,
	ALLOCATION_SEGMENT,
	APP_PATH,
	CLOCK_SEGMENT,
	CONTRACT_PREVIEW_SEGMENT,
	CONTRACT_SEGMENT,
	destination,
	destinations,
	INVITATIONS_SEGMENT,
	MEMBERS_SEGMENT,
	MOVED,
	NEW_ORGANISATION_SEGMENT,
	ORGANISATION_PARAM,
	PEOPLE_IMPORT_SEGMENT,
	SCHEDULES_SEGMENT,
	SIGN_IN_SETTINGS_SEGMENT,
	SITES_SEGMENT,
	TEAM_CALENDAR_SEGMENT,
} from "./shell/destinations";
import { MENU_SEGMENT } from "./shell/menu";
import { PICKER_MONTH_SEGMENT, TRACK_DAY_SEGMENT } from "./timesheet/views";

// This file runs in Node when the routes are built, but is type-checked with the
// Worker's settings, which have no Node globals.
declare const process: { env: Record<string, string | undefined> };

// The component gallery is a development tool. It is registered when the dev
// server runs, and in a build made with DESIGN_ROUTE=1 (what `pnpm test:e2e`
// builds). A normal `pnpm build` leaves it out, so production answers 404 and
// ships none of its code.
const designRoute = import.meta.env.MODE === "development" || process.env.DESIGN_ROUTE === "1";

// One organisation's pages: its destinations, in the order of the one list that
// names them, the pages below a destination, My account, the addresses that
// have moved, and a 404 for every other address. The layout in front of them
// answers 404 to a person who is not a member, and to a member at a destination
// their role is not shown (docs/security.md, "Organisations and roles"), so a
// route added here is covered by being here.
const organisation = route(`:${ORGANISATION_PARAM}`, "routes/app/organisation.tsx", [
	...destinations.map(({ id, segment }) => {
		const file = `routes/app/${id}.tsx`;
		return segment ? route(segment, file) : index(file);
	}),
	route(MEMBERS_SEGMENT, "routes/app/members.tsx"),
	route(INVITATIONS_SEGMENT, "routes/app/invitations.tsx"),
	route(ALLOCATION_SEGMENT, "routes/app/allocation.tsx"),
	route(TEAM_CALENDAR_SEGMENT, "routes/app/team.calendar.tsx"),
	route(PEOPLE_IMPORT_SEGMENT, "routes/app/invitations.import.tsx"),
	route(CONTRACT_SEGMENT, "routes/app/contract.tsx"),
	route(CONTRACT_PREVIEW_SEGMENT, "routes/app/contract.preview.ts"),
	route(SCHEDULES_SEGMENT, "routes/app/schedules.tsx"),
	route(SITES_SEGMENT, "routes/app/sites.tsx"),
	route(CLOCK_SEGMENT, "routes/app/clock.tsx"),
	route(SIGN_IN_SETTINGS_SEGMENT, "routes/app/sign-in-settings.tsx"),
	route(REPORT_EXPORT_SEGMENT, "routes/app/reports.export.ts"),
	route(REPORT_PEOPLE_SEGMENT, "routes/app/reports.people.ts"),
	route(IMPORT_SEGMENT, "routes/app/integrations.import.tsx"),
	route(EXPORT_SEGMENT, "routes/app/integrations.export.ts"),
	route(INVOICES_EXPORT_SEGMENT, "routes/app/integrations.invoices-export.ts"),
	route(EXPENSE_REPORT_EXPORT_SEGMENT, "routes/app/reports.expenses.export.ts"),
	route(RECEIPT_SEGMENT, "routes/app/expenses.receipt.ts"),
	route(LOGO_SEGMENT, "routes/app/logo.ts"),
	route(CONTRACTORS_EXPORT_SEGMENT, "routes/app/contractors.export.ts"),
	route(ACTIVITY_EXPORT_SEGMENT, "routes/app/activity.export.ts"),
	route(HISTORY_SEGMENT, "routes/app/history.tsx"),
	route(TRACK_DAY_SEGMENT, "routes/app/timesheet.day.ts"),
	route(PICKER_MONTH_SEGMENT, "routes/app/timesheet.month.ts"),
	route(`${destination("projects").segment}/${DEFAULT_RATES_SEGMENT}`, "routes/app/rates.tsx"),
	route(SETUP_IMPORT_SEGMENT, "routes/app/projects.import.tsx"),
	route(`${destination("projects").segment}/:${PROJECT_PARAM}`, "routes/app/project.tsx"),
	...REPORT_VIEW_ROUTES.map(({ path, file }) => route(path, file)),
	route(LEAVE_EXPORT_SEGMENT, "routes/app/reports.leave.export.ts"),
	// Invoices and Estimates (TS-073 to TS-078, TS-088): pages below the destinations.
	route(BILLING_SEGMENTS.newInvoice, "routes/app/invoices.new.tsx"),
	route(BILLING_SEGMENTS.uninvoiced, "routes/app/invoices.uninvoiced.tsx"),
	route(BILLING_SEGMENTS.reports, "routes/app/invoices.reports.tsx"),
	route(BILLING_SEGMENTS.reportsExport, "routes/app/invoices.reports.export.ts"),
	route(BILLING_SEGMENTS.xero, "routes/app/invoices.xero.ts"),
	route(BILLING_SEGMENTS.recurring, "routes/app/invoices.recurring.tsx"),
	route(BILLING_SEGMENTS.recurringOne, "routes/app/invoices.recurring.$recurring.tsx"),
	route(BILLING_SEGMENTS.retainers, "routes/app/invoices.retainers.tsx"),
	route(BILLING_SEGMENTS.settings, "routes/app/invoices.settings.tsx"),
	route(BILLING_SEGMENTS.invoice, "routes/app/invoices.$invoice.tsx"),
	route(BILLING_SEGMENTS.invoicePdf, "routes/app/invoices.$invoice.pdf.ts"),
	route(BILLING_SEGMENTS.estimate, "routes/app/estimates.$estimate.tsx"),
	route(BILLING_SEGMENTS.estimatePdf, "routes/app/estimates.$estimate.pdf.ts"),
	route(ACCOUNT_SEGMENT, "routes/app/account.tsx"),
	// TS-099: the person's own data, support access and the wellbeing signals.
	route(PERSONAL_DATA_SEGMENT, "routes/app/account.data.ts"),
	route(SUPPORT_ACCESS_SEGMENT, "routes/app/support-access.tsx"),
	// TS-150: how long records are kept, and holds on a person's records.
	route(RECORDS_SEGMENT, "routes/app/records.tsx"),
	route(WELLBEING_SEGMENT, "routes/app/wellbeing.tsx"),
	// TS-126: the export of everything, and its ZIP.
	route(EVERYTHING_EXPORT_SEGMENT, "routes/app/export-everything.tsx"),
	route(EVERYTHING_DOWNLOAD_SEGMENT, "routes/app/export-everything.download.ts"),
	route(CALENDAR_FEEDS_SEGMENT, "routes/app/calendar-feeds.tsx"),
	route(MENU_SEGMENT, "routes/app/menu.ts"),
	// TS-049: the bell's list, and marking it read.
	route(NOTIFICATIONS_SEGMENT, "routes/app/notifications.ts"),
	...Object.keys(MOVED).map((segment) =>
		route(segment, "routes/app/moved.tsx", { id: `routes/app/moved/${segment}` }),
	),
	// Any other address under the organisation: a 404 drawn inside the shell.
	route("*", "routes/app/not-found.tsx"),
]);

// Everything that needs a session. The layout holds the guard and the shell.
// `/app` itself sends a person to their organisation, and `new` creates one.
const app = route(APP_PATH, "routes/app/layout.tsx", [
	index("routes/app/index.tsx"),
	route(NEW_ORGANISATION_SEGMENT, "routes/app/new.tsx"),
	organisation,
]);

/** A console address as a path below `/platform`. */
const belowPlatform = (path: string) => path.slice(PLATFORM_PATH.length + 1);
const ORGANISATION_IN_CONSOLE = `${belowPlatform(ORGANISATIONS_PATH)}/:${ORGANISATION_ID_PARAM}`;

// The platform console (TS-099, docs/decisions.md entry 36). The layout's
// middleware answers 404 to anybody who is not a platform owner, and sends a
// request without a session to sign in; every page but the code's sits under
// the step-up's layout too. A route added under either is covered by being
// there; the catch-all puts every other address under `/platform` behind both.
const platform = route(PLATFORM_PATH, "routes/platform/layout.tsx", [
	route(belowPlatform(VERIFY_PATH), "routes/platform/verify.tsx"),
	layout("routes/platform/console.tsx", [
		index("routes/platform/health.tsx"),
		route(belowPlatform(ORGANISATIONS_PATH), "routes/platform/organisations.tsx"),
		route(ORGANISATION_IN_CONSOLE, "routes/platform/organisation.tsx"),
		route(`${ORGANISATION_IN_CONSOLE}/${SUPPORT_VIEW_SEGMENT}`, "routes/platform/support.tsx"),
		route(belowPlatform(ACCOUNTS_PATH), "routes/platform/accounts.tsx"),
		route(`${belowPlatform(ACCOUNTS_PATH)}/:${ACCOUNT_ID_PARAM}`, "routes/platform/account.tsx"),
		route(belowPlatform(MAIL_PATH), "routes/platform/mail.tsx"),
		route(belowPlatform(PLATFORM_ACTIVITY_PATH), "routes/platform/log.tsx"),
		route(belowPlatform(PLATFORM_BRAND_PATH), "routes/platform/brand.tsx"),
		route("*", "routes/platform/not-found.tsx"),
	]),
]);

// The privacy notice, the terms, the data processing agreement, the security
// page and the accessibility statement have their addresses in landing/Site.tsx.
// The one page a person uses without a session has its address in
// routes/auth/paths.ts as well, which the guard and the pages read. An
// invitation's page is outside `/app`: the person it is for is not a member yet.
export default [
	index("routes/home.tsx"),
	route("sign-in", "routes/sign-in.tsx"),
	route("privacy", "routes/privacy.tsx"),
	route("terms", "routes/terms.tsx"),
	route("dpa", "routes/dpa.tsx"),
	route("security", "routes/security.tsx"),
	route("accessibility", "routes/accessibility.tsx"),
	// What a buyer reads before signing in (TS-106).
	route("features", "routes/features.tsx"),
	route("pricing", "routes/pricing.tsx"),
	route("integrations", "routes/integrations.tsx"),
	route("developers/api", "routes/developers.api.tsx"),
	route("contact", "routes/contact.tsx"),
	// Help (TS-165): the topics, and a page for each.
	route("help", "routes/help.tsx"),
	route("help/:topic", "routes/help.$topic.tsx"),
	// For search engines: robots.txt names the sitemap, which lists the pages above.
	route("robots.txt", "routes/robots.ts"),
	route("sitemap.xml", "routes/sitemap.ts"),
	// For whoever finds a vulnerability: RFC 9116 (TS-105).
	route(".well-known/security.txt", "routes/security-txt.ts"),
	// For the monitors outside the application (TS-107): whether it can reach its
	// database and its files, and what went wrong in a browser.
	route("health", "routes/health.ts"),
	route("browser-errors", "routes/browser-errors.ts"),
	app,
	platform,
	// A mailing's unsubscribe link (TS-099): its signature, not a session, says whose it is.
	route(UNSUBSCRIBE_PATTERN, "routes/unsubscribe.tsx"),
	// An estimate's link, opened by the client without signing in (TS-077).
	route(`${ESTIMATE_LINK_SEGMENT}/:id/:token`, "routes/estimate.$id.$token.tsx"),
	route(`${ESTIMATE_LINK_SEGMENT}/:id/:token/logo`, "routes/estimate.$id.$token.logo.ts"),
	route("invitations/:id", "routes/invitations.$id.tsx"),
	route("api/auth/*", "routes/api.auth.$.ts"),
	// Stripe's events (TS-160): the signature, not a session, says they are Stripe's.
	route(STRIPE_WEBHOOK_PATH.slice(1), "routes/api.stripe.webhook.ts"),
	// The public API (TS-081) and calendar feeds (TS-089): a token, not a
	// session, says whose they are, so they sit outside `/app`. The API's
	// description is the one address under it anyone may read (TS-106).
	route(OPENAPI_PATH.slice(1), "routes/api.v1.openapi.ts"),
	route(`${API_PATH.slice(1)}/*`, "routes/api.v1.$.ts"),
	route(`${FEED_PATH.slice(1)}/:token`, "routes/calendar.$token.ts"),
	...(designRoute ? [route("design", "routes/design.tsx")] : []),
] satisfies RouteConfig;
