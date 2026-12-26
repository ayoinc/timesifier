/**
 * The database schema. `pnpm db:generate` turns a change here into a SQL
 * migration in `migrations/`.
 *
 * Outside `app/db/`, import from `~/db`, never from this file: tables that
 * carry an `organisation_id` are reached only through `organisationScope`.
 *
 * Ids are UUID version 7 text; timestamps are integers holding milliseconds
 * since the Unix epoch (UTC). See docs/decisions.md entry 17.
 *
 * `users`, `organisations`, `memberships` and `invitations` carry the fields of
 * Better Auth's `user`, `organization`, `member` and `invitation` models. The
 * tables below `invitations` are Better Auth's own. `app/auth/` maps each table
 * to its model. The property names are the field names Better Auth reads and
 * writes, except that its `organizationId` is our `organisationId`; renaming a
 * property breaks sign-in, and `test/auth/schema.test.ts` says so.
 */
import { sql } from "drizzle-orm";
import {
	type AnySQLiteColumn,
	check,
	foreignKey,
	index,
	integer,
	primaryKey,
	type SQLiteTableExtraConfigValue,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import * as clock from "../time/clock";
import { uuidv7 } from "./uuidv7";

const id = () => text("id").primaryKey().$defaultFn(uuidv7);

// TEST_NOW's instant where the Worker has it (app/time/clock.ts), so a time
// written and a time compared with it come from one clock; otherwise `new Date()`,
// as before, which a test's spy on `Date.now` leaves alone.
const createdAt = () =>
	integer("created_at", { mode: "timestamp_ms" })
		.notNull()
		.$defaultFn(() => clock.writtenAt());

const updatedAt = () =>
	integer("updated_at", { mode: "timestamp_ms" })
		.notNull()
		.$defaultFn(() => clock.writtenAt())
		.$onUpdateFn(() => clock.writtenAt());

export const users = sqliteTable("users", {
	id: id(),
	name: text("name").notNull(),
	email: text("email").notNull().unique(),
	emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
	image: text("image"),
	/**
	 * The person's IANA time zone, such as `Europe/London`, or null until it is
	 * set; while it is null their organisation's zone is used (decision 26).
	 */
	timeZone: text("time_zone"),
	/**
	 * Whether the person gets the newsletter (TS-099): off until they ask for it,
	 * on My account or on the sign-in page, as their account is made. Every newsletter carries a link that turns it off.
	 */
	newsletter: integer("newsletter", { mode: "boolean" }).notNull().default(false),
	/**
	 * Whether the person gets product announcements (TS-099): on for every
	 * account holder until they turn them off, from the link in any announcement or on My account.
	 */
	announcements: integer("announcements", { mode: "boolean" }).notNull().default(true),
	/**
	 * When a platform owner closed the account (TS-099), null while it is open.
	 * A closed account cannot sign in; restoring it sets this back to null.
	 */
	closedAt: integer("closed_at", { mode: "timestamp_ms" }),
	createdAt: createdAt(),
	updatedAt: updatedAt(),
});

/**
 * An organisation. The columns from `currency` on are TS-064's, for the
 * business features. Each is nullable or has a default and carries no CHECK:
 * SQLite adds such a column in place, while a CHECK or a new reference would
 * rebuild the table, and the tables that refer to it. The Worker checks their
 * values instead.
 */
export const organisations = sqliteTable("organisations", {
	id: id(),
	name: text("name").notNull(),
	slug: text("slug").notNull().unique(),
	logo: text("logo"),
	metadata: text("metadata"),
	/** The zone of a person who has not set their own: an IANA name, `UTC` until an owner or admin chooses (TS-048). */
	timeZone: text("time_zone").notNull().default("UTC"),
	/** The day a timesheet period starts on, as ISO counts it: 1 is Monday, 7 is Sunday. */
	weekStartsOn: integer("week_starts_on").notNull().default(1),
	/**
	 * Superseded by `workModel` (TS-115a, decision 67): no longer read. It is
	 * written beside `workModel` (on unless the organisation works internally),
	 * so a rollback reads the same answer; a later migration, which ships
	 * alone, takes it away.
	 */
	clientsEnabled: integer("clients_enabled", { mode: "boolean" }).notNull().default(true),
	/**
	 * How the organisation works (TS-115a, decision 67): `client_projects`,
	 * `internal` (no clients, invoices or estimates; projects are called
	 * `internalTerm`) or `both` (client projects, and work codes beside them).
	 * `app/workspace/work-model.ts` reads it.
	 */
	workModel: text("work_model").notNull().default("client_projects"),
	/** What projects are called under `internal`, and work codes under `both`, in the plural: "Work codes" unless an owner or admin names it. */
	internalTerm: text("internal_term").notNull().default("Work codes"),
	/** Whether a project must have a code (TS-115a); under `both`, a client project, as work codes have their own. */
	projectCodeRequired: integer("project_code_required", { mode: "boolean" })
		.notNull()
		.default(false),
	/**
	 * Who may track time to a project (TS-115c, decision 75): `anyone` in the
	 * organisation, or only people `assigned` to its team on the entry's day
	 * (`project_members`). Existing organisations stay at `anyone`; a new one
	 * that works on client projects starts at `assigned`.
	 * `app/projects/teams.server.ts` reads it.
	 */
	projectTracking: text("project_tracking").notNull().default("anyone"),
	/**
	 * Whether people work at sites (TS-140): off for every organisation until an
	 * owner or admin says so in How you work. While it is off no page reads
	 * `sites`, `project_sites` or `site_people`, and no entry is given a site.
	 */
	sites: integer("sites", { mode: "boolean" }).notNull().default(false),
	/**
	 * Whether people clock in and out (TS-143a, attendance.md section 3.2):
	 * `off` for every organisation until an owner or admin says otherwise in
	 * How you work, `teams` for the teams that have a `clocks_from` day, or
	 * `everyone` from `clockingFrom`. While it is `off` no page reads an
	 * attendance table. Its CHECKs are on the columns, written by hand in 0056:
	 * one of the three values, and `everyone` has its day.
	 * `app/attendance/clocking.ts` reads it.
	 */
	clocking: text("clocking").notNull().default("off"),
	/** The day from which everyone clocks, `YYYY-MM-DD`; kept when the answer changes, so it is offered again. */
	clockingFrom: text("clocking_from"),
	/** Under `both`, whether a work code must have a code (TS-115a). The pattern never numbers one: its code is typed. */
	workCodeRequired: integer("work_code_required", { mode: "boolean" }).notNull().default(false),
	/**
	 * The pattern a new project without a code is numbered by, as typed, for
	 * example `PRJ-0001`: everything before its last digits, then the next
	 * number in as many digits. Null for no pattern.
	 */
	projectCodePattern: text("project_code_pattern"),
	/** The number the pattern gives next; null while there is no pattern. Taken by one `UPDATE … RETURNING`, so two projects made at once never share one. */
	projectCodeNext: integer("project_code_next"),
	/** The currency of money nobody has given another one: ISO 4217, three upper-case letters (B5, B10). */
	currency: text("currency").notNull().default("GBP"),
	/** The lock date (B22): a local date on and before which no entry, expense or leave changes. Null when there is none. */
	lockedThrough: text("locked_through"),
	/** The timesheet deadline (B22): `none`, `weekly` or `monthly`. */
	deadlineKind: text("deadline_kind").notNull().default("none"),
	/** The deadline's day: an ISO weekday (1 Monday to 7 Sunday) when weekly; a day of the month when monthly, where 31 is the month's last day. */
	deadlineDay: integer("deadline_day"),
	/** The deadline's time of day, `HH:MM`, in the organisation's zone. */
	deadlineTime: text("deadline_time"),
	/** How many days after each deadline the lock date moves up to it (B22). Null when auto-lock is off. */
	autoLockDays: integer("auto_lock_days"),
	/** Why the lock date was last set or moved back by hand: an owner's or admin's words, at most 200 characters (TS-065). Null when it has none, or when auto-lock set it. */
	lockReason: text("lock_reason"),
	/** Whether, when the lock date moves forward, every unsubmitted period up to it is submitted by the system (B22, TS-065). */
	autoSubmitAtLock: integer("auto_submit_at_lock", { mode: "boolean" }).notNull().default(false),
	/** The deadline auto-lock last moved the lock date up to, so each deadline locks once and a date moved back stays back (TS-065). */
	autoLockedThrough: text("auto_locked_through"),
	/** Whether non-billable time counts against hour budgets (B7). */
	budgetCountsNonBillable: integer("budget_counts_non_billable", { mode: "boolean" })
		.notNull()
		.default(true),
	/**
	 * TS-090's rule for time beyond a working day's expected hours, superseded
	 * by `overtimePolicy` (TS-095) and no longer read. A later migration, which
	 * ships alone, takes it away.
	 */
	overtimeRule: text("overtime_rule").notNull().default("free"),
	/** TS-090's rule for time on a day not worked, superseded by `nonWorkingDays` (TS-095) and no longer read. */
	weekendRule: text("weekend_rule").notNull().default("free"),
	/**
	 * Time beyond a day's expected hours (TS-095): `none`, not allowed;
	 * `allowed`; `approval`, only as far as approved overtime covers the day.
	 * Every organisation began at `none`. `app/leave/rules.ts` reads it.
	 */
	overtimePolicy: text("overtime_policy").notNull().default("none"),
	/** Time on a day the working week does not work (TS-095): `overtime`, counted as overtime, or `none`, not allowed. */
	nonWorkingDays: text("non_working_days").notNull().default("overtime"),
	/** The most overtime a person records on a day, in minutes; null for no cap (TS-095). */
	overtimeDayCapMinutes: integer("overtime_day_cap_minutes"),
	/** The most overtime a person records in one of the organisation's weeks, in minutes; null for no cap (TS-095). */
	overtimeWeekCapMinutes: integer("overtime_week_cap_minutes"),
	/** Leave asked for at shorter notice than its kind's (TS-090): `with-reason`, allowed with a reason, or `refused`. */
	shortNotice: text("short_notice").notNull().default("with-reason"),
	/**
	 * The organisation's logo (TS-100): the media type of the file stored in R2
	 * under `org/<id>/brand/logo`, one of PNG, JPEG, WebP or SVG; null when it
	 * has none. `app/brand/organisation-brand.server.ts` is the only reader.
	 */
	brandLogoType: text("brand_logo_type"),
	/**
	 * Whether a PNG drawn from an SVG or WebP logo is stored beside it, under
	 * `org/<id>/brand/logo.png`, for the places that need pixels a mail program
	 * or a PDF can show (TS-100).
	 */
	brandLogoRendition: integer("brand_logo_rendition", { mode: "boolean" }).notNull().default(false),
	/** When the logo was last uploaded, in milliseconds: part of its address, so a new logo is fetched afresh. */
	brandLogoVersion: integer("brand_logo_version"),
	/** The organisation's colour, `#rrggbb`, dark enough for white type on it (TS-100); null for none. */
	brandColour: text("brand_colour"),
	/**
	 * The organisation's plan (TS-099): `free`, `team` or `business`
	 * (`app/plans/plans.ts`). A platform owner sets it, or a trial; once the
	 * organisation pays (TS-160) it is what its Stripe subscription says.
	 */
	plan: text("plan").notNull().default("free"),
	/** How many people the plan holds; null for the plan's own number. Paid for, it is the subscription's quantity. */
	seats: integer("seats"),
	/** When a trial of `plan` ends; after it the organisation is on Free. Null when the plan is not a trial. */
	trialEndsAt: integer("trial_ends_at", { mode: "timestamp_ms" }),
	/**
	 * The organisation's customer at Stripe (TS-160, decision 93), `cus_…`:
	 * made when an owner first goes to pay, and never another organisation's.
	 * The columns from here to `paymentNoticeAt` are nullable and carry no
	 * CHECK, so 0053 adds them in place. `app/db/payment.ts` is their only writer.
	 */
	stripeCustomerId: text("stripe_customer_id").unique(),
	/** Its subscription at Stripe, `sub_…`: the latest one, kept after it ends. */
	stripeSubscriptionId: text("stripe_subscription_id"),
	/** That subscription's status, in Stripe's word: `trialing`, `active`, `past_due`, `canceled`, `unpaid` and the rest. */
	subscriptionStatus: text("subscription_status"),
	/** How it is billed: `monthly` or `yearly`. */
	subscriptionInterval: text("subscription_interval"),
	/** When the period paid for ends, and the next invoice is made. */
	subscriptionRenewsAt: integer("subscription_renews_at", { mode: "timestamp_ms" }),
	/** When the subscription ends, where its owner has cancelled it; null while it renews. */
	subscriptionCancelAt: integer("subscription_cancel_at", { mode: "timestamp_ms" }),
	/**
	 * When an organisation made before payment opened was told of it: the
	 * instant 0053 ran. Null for one made since, which is told when it is made.
	 * Nothing is charged before `NOTICE_DAYS` days after (`app/plans/plans.ts`).
	 */
	paymentNoticeAt: integer("payment_notice_at", { mode: "timestamp_ms" }),
	/**
	 * When the owners of an organisation made before payment opened were told
	 * of it, in the bell and by email (TS-160, decision 94; migration 0054).
	 * Null until then, and always for one made since. It is set before they
	 * are told, so they are never told twice (`app/plans/notice.server.ts`).
	 */
	paymentNoticeSentAt: integer("payment_notice_sent_at", { mode: "timestamp_ms" }),
	/**
	 * The version of the data processing agreement an owner accepted for the
	 * organisation (TS-105, `DPA_VERSION` in `app/landing/trust.tsx`): its date.
	 * Null for an organisation made before there was one, until an owner accepts
	 * in Settings. `app/organisations/dpa.server.ts` is the only writer.
	 */
	dpaVersion: text("dpa_version"),
	/** When that owner accepted it. */
	dpaAcceptedAt: integer("dpa_accepted_at", { mode: "timestamp_ms" }),
	/** Who accepted it; null once their account is deleted. */
	dpaAcceptedBy: text("dpa_accepted_by").references(() => users.id, { onDelete: "set null" }),
	/**
	 * Who may open the organisation's pages (TS-104): `any`, anyone signed in;
	 * `company`, a session made by `signInProvider` at `signInTenant`, except
	 * for its owners (`app/organisations/sign-in-policy.ts`).
	 */
	signInPolicy: text("sign_in_policy").notNull().default("any"),
	/** The provider `company` requires: `google` or `microsoft`; null under `any`. */
	signInProvider: text("sign_in_provider"),
	/** The Google Workspace domain (`hd`) or the Microsoft tenant id (`tid`) `company` requires; null under `any`. */
	signInTenant: text("sign_in_tenant"),
	createdAt: createdAt(),
	updatedAt: updatedAt(),
	/**
	 * The day its leave year starts (TS-098b, decision 76), `MM-DD`: 1 January
	 * unless an owner or admin chooses another. Never 29 February. Balances on
	 * Time off are counted from it. A CHECK on the column, written by hand in
	 * 0041, keeps it a day of every year.
	 */
	leaveYearStarts: text("leave_year_starts").notNull().default("01-01"),
	/**
	 * How a contract that starts part way through a month counts that month
	 * (TS-098b): `days`, from its first day; `whole`, from the month's first,
	 * the one twelfth gov.uk allows "from their first day".
	 */
	starterMonth: text("starter_month").notNull().default("days"),
	/**
	 * Whether public holidays come out of annual leave from a contract (TS-098b,
	 * the owner's answer 2): each one on a working day is taken from it. Every
	 * organisation starts with them on top, as before.
	 */
	holidaysFromAllowance: integer("holidays_from_allowance", { mode: "boolean" })
		.notNull()
		.default(false),
	/**
	 * The employer's National Insurance and pension as a share of pay, in basis
	 * points (TS-098d): used only to work out a contract's cost rate from a
	 * yearly or hourly pay, and read when a version is written. Its bounds, 0 to
	 * 10 000, are a CHECK on the column, written by hand in 0046.
	 */
	employerOnCostBp: integer("employer_on_cost_bp").notNull().default(0),
});

/**
 * Stripe's events as the webhook took them (TS-160, decision 93): one row an
 * event, by Stripe's own id, so one delivered again changes nothing. It holds
 * the event's kind and nothing of what it carried.
 * `app/db/payment.ts` is the only code that reads or writes it; the daily
 * run deletes rows 30 days old, long after Stripe stops sending one again.
 */
export const stripeEvents = sqliteTable("stripe_events", {
	id: text("id").primaryKey(),
	type: text("type").notNull(),
	createdAt: createdAt(),
});

/**
 * The platform's brand (TS-100): one row, `id` always `platform`, holding what
 * every email and export says of Timesifier itself. Its text columns start at
 * today's values; an image column is null while the built-in image stands.
 * Images are PNGs as base64. `app/brand/platform-brand.server.ts` is the only
 * code that reads or writes it.
 */
export const platformBrand = sqliteTable("platform_brand", {
	id: text("id").primaryKey(),
	/** The display name every message is from. */
	senderName: text("sender_name").notNull(),
	/** Where a reply to a message goes; null for no Reply-To header. */
	replyTo: text("reply_to"),
	tagline: text("tagline").notNull(),
	/** The line at the foot of every message the platform sends in its own name. */
	emailFooter: text("email_footer").notNull(),
	/** The platform's colour, `#rrggbb`: the band at the top of its messages. */
	colour: text("colour").notNull(),
	/** The logo a message carries attached, a PNG for a light ground; null for the built-in one. */
	logo: text("logo"),
	/** The logo for a dark ground, a PNG; null for the built-in one (TS-120). */
	logoDark: text("logo_dark"),
	/** The mark for light grounds, a PNG; null for the built-in one. */
	markLight: text("mark_light"),
	/** The mark for dark grounds, a PNG; null for the built-in one. */
	markDark: text("mark_dark"),
	updatedAt: integer("updated_at"),
	/** The person who last changed it, by id; null while it holds the values it started with. */
	updatedBy: text("updated_by"),
});

export const memberships = sqliteTable(
	"memberships",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		role: text("role").notNull().default("member"),
		/**
		 * Whether the person works as a contractor rather than an employee (B15).
		 * Defaulted, without a CHECK, so the column is added in place: the table
		 * carries the last-owner triggers of migration 0004 and is not rebuilt.
		 */
		isContractor: integer("is_contractor", { mode: "boolean" }).notNull().default(false),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("memberships_organisation_id_user_id_unique").on(
			table.organisationId,
			table.userId,
		),
		index("memberships_user_id_idx").on(table.userId),
	],
);

/**
 * An offer of membership, sent to an email address. Its id is the secret in the
 * invitation link. `status` is `pending` until the invitation is accepted or
 * cancelled; a pending invitation stops working at `expiresAt`.
 */
export const invitations = sqliteTable(
	"invitations",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		email: text("email").notNull(),
		role: text("role").notNull(),
		status: text("status").notNull().default("pending"),
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
		inviterId: text("inviter_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		index("invitations_organisation_id_idx").on(table.organisationId),
		index("invitations_email_idx").on(table.email),
	],
);

/**
 * A domain an organisation says is its own (TS-104): `acme.com`, in lower
 * case. It is verified when the TXT record `_timesifier.<domain>` holds
 * `timesifier-verification=<token>`, and the daily job looks again; after 7
 * days without the record it is unverified (`app/organisations/domains.server.ts`).
 * The token is no secret: the record is public, and it proves only that whoever
 * added it controls the domain's DNS for this row's organisation.
 *
 * An organisation names a domain once. Among organisations a domain is
 * verified for one at most: an unverified claim blocks nobody, so nobody can
 * hold a domain they cannot prove (decision 63). With `selfJoin`, a person
 * whose verified address is at the domain may join as a member on their own.
 */
export const organisationDomains = sqliteTable(
	"organisation_domains",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		domain: text("domain").notNull(),
		token: text("token").notNull(),
		/** When the record was first found; null until then, and again after 7 days without it. */
		verifiedAt: integer("verified_at", { mode: "timestamp_ms" }),
		/** When a check last found the record. */
		lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }),
		selfJoin: integer("self_join", { mode: "boolean" }).notNull().default(false),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("organisation_domains_organisation_id_id_unique").on(
			table.organisationId,
			table.id,
		),
		uniqueIndex("organisation_domains_organisation_id_domain_unique").on(
			table.organisationId,
			table.domain,
		),
		uniqueIndex("organisation_domains_verified_domain_unique")
			.on(table.domain)
			.where(sql`${table.verifiedAt} is not null`),
		check("organisation_domains_domain_lower_case", sql`${table.domain} = lower(${table.domain})`),
	],
);

/**
 * Who removed whom from an organisation, and when (TS-104, the security review
 * of #89). A person removed is never offered "Join" by the organisation's
 * verified domain again, and is refused if they ask, until the organisation
 * invites them after the removal (`joinableOrganisations`). Kept with the
 * organisation; it goes with the person removed, and forgets the remover when
 * that account is deleted.
 */
export const membershipRemovals = sqliteTable(
	"membership_removals",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		removedBy: text("removed_by").references(() => users.id, { onDelete: "set null" }),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("membership_removals_organisation_id_id_unique").on(table.organisationId, table.id),
		index("membership_removals_organisation_id_user_id_idx").on(table.organisationId, table.userId),
	],
);

/**
 * What a person is told in one organisation (TS-049, decisions 68 and 69):
 * a week or a request waiting for them or decided, what the system did for
 * them, a budget alert, a reminder. The bell in the shell counts the unread
 * ones and lists them all. Its words are written once, for the person it is
 * for, from what they may see in the organisation as it is made, and its
 * link is a path below the organisation (`/approvals`), so a new slug still
 * leads there. A reminder carries its `key` ("deadline:2026-11-20"): the
 * unique index lets one through for each person and period. Its email waits
 * in `email_state` until the scheduled work sends it, or skips it for a
 * person who has turned that kind off. It goes with the person's membership,
 * and is deleted 90 days after it was made (`NOTIFICATION_RETENTION_DAYS`),
 * by the daily job.
 */
export const notifications = sqliteTable(
	"notifications",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		/** The person it is for. */
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		/** One of `NOTIFICATION_KINDS` (`app/notifications/kinds.ts`). */
		kind: text("kind").notNull(),
		/** What happened, in one sentence. */
		title: text("title").notNull(),
		/** What follows it, such as the reason a week was returned; null for nothing. */
		body: text("body"),
		/** Where it leads, below the organisation's address: `/approvals`. */
		path: text("path").notNull(),
		/** The period a reminder is for, which it is sent once in; null for an event. */
		key: text("key"),
		/** `none` for no email, `waiting` until it is sent, then `sent` or `skipped`. */
		emailState: text("email_state").notNull().default("none"),
		readAt: integer("read_at", { mode: "timestamp_ms" }),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("notifications_organisation_id_id_unique").on(table.organisationId, table.id),
		index("notifications_organisation_id_user_id_created_at_idx").on(
			table.organisationId,
			table.userId,
			table.createdAt,
		),
		uniqueIndex("notifications_key_unique")
			.on(table.organisationId, table.userId, table.key)
			.where(sql`${table.key} IS NOT NULL`),
		index("notifications_email_waiting_idx")
			.on(table.createdAt)
			.where(sql`${table.emailState} = 'waiting'`),
		index("notifications_created_at_idx").on(table.createdAt),
		foreignKey({
			name: "notifications_membership_fk",
			columns: [table.organisationId, table.userId],
			foreignColumns: [memberships.organisationId, memberships.userId],
		}).onDelete("cascade"),
		check(
			"notifications_email_state_known",
			sql`${table.emailState} IN ('none', 'waiting', 'sent', 'skipped')`,
		),
	],
);

/**
 * The kinds of notification a person has turned email off for, or back on
 * (TS-049, decision 69). A kind with no row sends email. The same in every
 * organisation the person belongs to, as their other mail choices are, and
 * written only by the person themselves, from My account.
 */
export const notificationChoices = sqliteTable(
	"notification_choices",
	{
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		/** One of `NOTIFICATION_KINDS`. */
		kind: text("kind").notNull(),
		email: integer("email", { mode: "boolean" }).notNull(),
		updatedAt: updatedAt(),
	},
	(table) => [primaryKey({ columns: [table.userId, table.kind] })],
);

/**
 * Where the reminders stand (TS-049, decision 69): one row, `reminders`. A
 * pass checks every organisation with work once, in the order of their ids,
 * the organisation's own reminders first and then each running timer in the
 * order of its id; `last_organisation` and `last_entry` are the ids of the
 * last it checked, a place in that order and not a reference (an empty
 * `last_entry`: the organisation's own, no timer yet). A pass starts
 * in each hour once the one before is finished, and each run of the scheduled
 * work goes on from where the last stopped. A run holds the row while it
 * works, by its `lease_token`, until `leased_until`: a run that dies holding
 * it holds it no longer than that, and the next run takes it.
 */
export const reminderPass = sqliteTable("reminder_pass", {
	name: text("name").primaryKey(),
	/** The hour the pass started, in milliseconds since the epoch. */
	startedAt: integer("started_at").notNull(),
	lastOrganisation: text("last_organisation"),
	lastEntry: text("last_entry"),
	/** When the pass checked its last organisation; null while it goes on. */
	finishedAt: integer("finished_at"),
	leaseToken: text("lease_token"),
	leasedUntil: integer("leased_until").notNull().default(0),
});

// The tables of the features under the navigation's headings (TS-053). Each
// carries an `organisation_id` and is reached through `organisationScope`.
// A reference from one of them to another is a pair of columns, the
// organisation and the row, so that the database itself refuses a project of
// one organisation pointing at a client of another, and so on. Each table
// therefore has a unique index on `(organisation_id, id)` for such a reference
// to name. Names are unique in an organisation by `name_key`: the name
// normalised (NFKC), trimmed and lower-cased in the Worker (`nameKey` in
// `app/lib/names.ts`), archived rows included, so a restore never clashes.

/**
 * Whom an organisation's time is for. Archived, never deleted (TS-011b).
 * `currency` (TS-064) is nullable and unchecked so that SQLite adds it in place.
 */
export const clients = sqliteTable(
	"clients",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		nameKey: text("name_key").notNull(),
		/** Null while the client is active. */
		archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
		/** The client's currency, ISO 4217 (B10). Null means the organisation's. */
		currency: text("currency"),
		/** Its code (TS-115a), for example `ACME`; null for none. Unique in the organisation by `code_key`, as a name is. */
		code: text("code"),
		codeKey: text("code_key"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("clients_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("clients_organisation_id_name_key_unique").on(table.organisationId, table.nameKey),
		uniqueIndex("clients_organisation_id_code_key_unique").on(table.organisationId, table.codeKey),
	],
);

/**
 * A client's account managers (TS-115a, decision 42): members who create
 * projects for that client. Owners and admins name them on Clients › a client.
 * The client and the member are of the row's own organisation, which the pairs
 * of columns make the database hold; a member who leaves stops being one.
 */
export const clientManagers = sqliteTable(
	"client_managers",
	{
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		clientId: text("client_id").notNull(),
		userId: text("user_id").notNull(),
		createdAt: createdAt(),
	},
	(table) => [
		primaryKey({ columns: [table.clientId, table.userId] }),
		index("client_managers_organisation_id_user_id_idx").on(table.organisationId, table.userId),
		foreignKey({
			name: "client_managers_client_fk",
			columns: [table.organisationId, table.clientId],
			foreignColumns: [clients.organisationId, clients.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "client_managers_membership_fk",
			columns: [table.organisationId, table.userId],
			foreignColumns: [memberships.organisationId, memberships.userId],
		}).onDelete("cascade"),
	],
);

/**
 * What time is tracked against. Archived, never deleted, so an entry always has
 * its project (decision 25). A project has one client or none; the client is
 * of the same organisation, which the pair of columns makes the database hold.
 *
 * The columns from `billingType` on are TS-064's: how the project bills (B5)
 * and its budget (B7). Each is nullable or has a default and carries no CHECK
 * drizzle-kit knows of, so SQLite adds it in place rather than rebuilding the
 * table, which every entry refers to. The Worker checks their values;
 * `overtime_rate_milli`'s bounds are also a CHECK on the column itself,
 * written by hand in 0025 (drizzle-kit has no notation for a column's CHECK).
 */
export const projects = sqliteTable(
	"projects",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		nameKey: text("name_key").notNull(),
		clientId: text("client_id"),
		/** Null while the project is active. */
		archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
		/** `hourly`, `fixed_fee` or `non_billable` (B5). Non-billable makes every task non-billable. */
		billingType: text("billing_type").notNull().default("hourly"),
		/** Which rate prices an hourly project's time: `project`, `person` or `task` (B5). */
		rateMode: text("rate_mode").notNull().default("project"),
		/** A fixed-fee project's fee, in minor units of the project's currency. */
		feeMinor: integer("fee_minor"),
		/**
		 * The project's first and last local day, both included, or null when not
		 * set (B6). A fixed fee is spread evenly over them for profitability.
		 */
		startsOn: text("starts_on"),
		endsOn: text("ends_on"),
		/** The project's currency, ISO 4217. Null means the client's, then the organisation's. */
		currency: text("currency"),
		/**
		 * The budget (B7): `none`, `total_hours`, `task_hours`, `person_hours`,
		 * `total_fees` or `task_fees`. A per-task or per-person budget is held in
		 * `budgetLines`.
		 */
		budgetKind: text("budget_kind").notNull().default("none"),
		/** A whole-project budget: minutes for an hours budget, minor units for a fees budget. */
		budgetAmount: integer("budget_amount"),
		/** Whether the budget starts again each calendar month in the organisation's zone. */
		budgetResetsMonthly: integer("budget_resets_monthly", { mode: "boolean" })
			.notNull()
			.default(false),
		/** The percentage of the budget at which managers are told. Null means no alert. */
		budgetAlertPercent: integer("budget_alert_percent").default(80),
		/** Whether a person tracking to the project is warned once it is over budget. */
		budgetWarnMembers: integer("budget_warn_members", { mode: "boolean" }).notNull().default(false),
		/** Whether expenses count against a fees budget. */
		budgetIncludesExpenses: integer("budget_includes_expenses", { mode: "boolean" })
			.notNull()
			.default(false),
		/**
		 * What overtime is billed at (D9, OQ4): the day's rate times this
		 * multiplier, in thousandths. 1000 (×1, the rate itself) to 10000 (×10).
		 */
		overtimeRateMilli: integer("overtime_rate_milli").notNull().default(1000),
		/** Its code (TS-115a), for example `ACME-001`; null for none. Unique in the organisation by `code_key`, as a name is. */
		code: text("code"),
		codeKey: text("code_key"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("projects_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("projects_organisation_id_code_key_unique").on(table.organisationId, table.codeKey),
		uniqueIndex("projects_organisation_id_name_key_unique").on(table.organisationId, table.nameKey),
		index("projects_organisation_id_client_id_idx").on(table.organisationId, table.clientId),
		foreignKey({
			name: "projects_client_fk",
			columns: [table.organisationId, table.clientId],
			foreignColumns: [clients.organisationId, clients.id],
		}),
	],
);

/**
 * A work package inside a project (TS-115b, docs/decisions.md entry 73), for
 * example `WP2 Build`: its code, unique within the project by `code_key` as a
 * project's is in the organisation, its name, its days, whether it is open,
 * and its budget. Time goes to a project and one of its work packages: while
 * a project has an open one, a new or changed entry names one, open and of
 * that project. A closed work package takes no new time; what it has stays.
 * Archived, never deleted, so an entry always has its work package.
 */
export const workPackages = sqliteTable(
	"work_packages",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		projectId: text("project_id").notNull(),
		/** For example `WP2`: a code (`app/lib/codes.ts`), unique in its project by `code_key`. */
		code: text("code").notNull(),
		codeKey: text("code_key").notNull(),
		name: text("name").notNull(),
		/** Its first and last local day, both included, or null when not set. */
		startsOn: text("starts_on"),
		endsOn: text("ends_on"),
		/** `open` takes time; `closed` takes no new time and keeps what it has. */
		state: text("state").notNull().default("open"),
		/** `none`, `hours` (minutes in `budget_amount`) or `fees` (minor units of the project's currency). */
		budgetKind: text("budget_kind").notNull().default("none"),
		budgetAmount: integer("budget_amount"),
		/** Whether its time is billed: an entry on it is billable only when this and its task are. */
		billable: integer("billable", { mode: "boolean" }).notNull().default(true),
		/** Null while the work package is active. */
		archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("work_packages_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("work_packages_project_id_code_key_unique").on(table.projectId, table.codeKey),
		index("work_packages_organisation_id_project_id_idx").on(table.organisationId, table.projectId),
		foreignKey({
			name: "work_packages_project_fk",
			columns: [table.organisationId, table.projectId],
			foreignColumns: [projects.organisationId, projects.id],
		}).onDelete("cascade"),
		check("work_packages_state_known", sql`${table.state} IN ('open', 'closed')`),
		check("work_packages_budget_kind_known", sql`${table.budgetKind} IN ('none', 'hours', 'fees')`),
		check(
			"work_packages_budget_amount_not_negative",
			sql`${table.budgetAmount} IS NULL OR ${table.budgetAmount} >= 0`,
		),
		check(
			"work_packages_ends_after_start",
			sql`${table.startsOn} IS NULL OR ${table.endsOn} IS NULL OR ${table.endsOn} >= ${table.startsOn}`,
		),
	],
);

/**
 * One person on a project's team from `starts_on` to `ends_on` (TS-115c,
 * decision 75), null while it runs on: a member, or a delivery manager, who
 * assigns people to the project and manages its work packages. A change is a
 * new row from its day, the row before ending the day before, so the history
 * is kept; no two rows of one person on one project share a day. Where the
 * organisation's `project_tracking` is `assigned`, time on a day goes to a
 * project only from a person with a row covering that day. `source_kind` says
 * what made it: `manual`, a person on a page or the API; `import`, the set-up
 * import named by `source_id`; or later a contract.
 */
export const projectMembers = sqliteTable(
	"project_members",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		projectId: text("project_id").notNull(),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		/** `member` or `delivery_manager`. */
		role: text("role").notNull().default("member"),
		startsOn: text("starts_on").notNull(),
		endsOn: text("ends_on"),
		/** `manual`, `import` or `contract`. */
		sourceKind: text("source_kind").notNull().default("manual"),
		sourceId: text("source_id"),
		createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("project_members_organisation_id_id_unique").on(table.organisationId, table.id),
		index("project_members_project_user_starts_on_index").on(
			table.organisationId,
			table.projectId,
			table.userId,
			table.startsOn,
		),
		index("project_members_user_index").on(table.organisationId, table.userId),
		foreignKey({
			name: "project_members_project_fk",
			columns: [table.organisationId, table.projectId],
			foreignColumns: [projects.organisationId, projects.id],
		}).onDelete("cascade"),
		check("project_members_role_known", sql`${table.role} IN ('member', 'delivery_manager')`),
		check("project_members_starts_on_is_a_day", sql`date(${table.startsOn}) IS ${table.startsOn}`),
		check(
			"project_members_ends_on_is_a_day",
			sql`${table.endsOn} IS NULL OR (date(${table.endsOn}) IS ${table.endsOn} AND ${table.endsOn} >= ${table.startsOn})`,
		),
		check(
			"project_members_source_kind_known",
			sql`${table.sourceKind} IN ('manual', 'import', 'contract')`,
		),
	],
);

/**
 * A person's time share of a project (TS-116, decision 78): from `starts_on`
 * to `ends_on`, null while it runs on, so much of their week planned on the
 * project, or on one of its work packages. `amount` is in hundredths of its
 * `unit`: `days` and `hours` a week, or `percent` of the person's schedule;
 * 250 is 2.5 days a week, 2250 is 22.5 hours a week, 5000 is 50 %. What it
 * plans on a day is read from the person's schedule on that day (TS-097), less
 * their leave and the public holidays, so nothing here goes stale when a
 * schedule changes. No two shares of one person on one project, or on one of
 * its work packages, share a day; a change from a day is a new row.
 */
export const allocations = sqliteTable(
	"allocations",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		projectId: text("project_id").notNull(),
		/** Null for the whole project. */
		workPackageId: text("work_package_id"),
		startsOn: text("starts_on").notNull(),
		endsOn: text("ends_on"),
		/** Hundredths of `unit`. */
		amount: integer("amount").notNull(),
		/** `days` or `hours` a week, or `percent` of the person's schedule. */
		unit: text("unit").notNull(),
		createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("allocations_organisation_id_id_unique").on(table.organisationId, table.id),
		index("allocations_user_starts_on_index").on(
			table.organisationId,
			table.userId,
			table.startsOn,
		),
		index("allocations_project_index").on(table.organisationId, table.projectId),
		foreignKey({
			name: "allocations_project_fk",
			columns: [table.organisationId, table.projectId],
			foreignColumns: [projects.organisationId, projects.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "allocations_work_package_fk",
			columns: [table.organisationId, table.workPackageId],
			foreignColumns: [workPackages.organisationId, workPackages.id],
		}).onDelete("cascade"),
		check("allocations_unit_known", sql`${table.unit} IN ('days', 'hours', 'percent')`),
		check(
			"allocations_amount_in_range",
			sql`${table.amount} > 0 AND ${table.amount} <= CASE ${table.unit} WHEN 'days' THEN 700 WHEN 'hours' THEN 16800 ELSE 10000 END`,
		),
		check("allocations_starts_on_is_a_day", sql`date(${table.startsOn}) IS ${table.startsOn}`),
		check(
			"allocations_ends_on_is_a_day",
			sql`${table.endsOn} IS NULL OR (date(${table.endsOn}) IS ${table.endsOn} AND ${table.endsOn} >= ${table.startsOn})`,
		),
	],
);

/**
 * A stretch of one person's time on one project. `endedAt` is null while the
 * timer runs, and a person has at most one running entry in an organisation:
 * the partial unique index holds it (decision 25). `userId` does not cascade:
 * a deleted account's entries still add up in the organisation's reports.
 *
 * TS-064 adds the entry's task (B4), whether it is billable (B4, B5) and the
 * import that brought it (B19). The new references are pairs of columns, so
 * the table is rebuilt by migration 0008. An entry is invoiced while an
 * `invoiceLineSources` row names it.
 */
export const timeEntries = sqliteTable(
	"time_entries",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id),
		projectId: text("project_id").notNull(),
		/** What the time was for, at most 500 characters; null when none was given. */
		description: text("description"),
		startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
		endedAt: integer("ended_at", { mode: "timestamp_ms" }),
		/**
		 * The local date, `YYYY-MM-DD`, the entry belongs to: the day it starts on
		 * in its person's zone when it is tracked (TS-111, amending decision 26).
		 * Written once by every writer and never worked out again on reading, so a
		 * change of zone moves nothing already tracked (decision 39). Migration
		 * 0022 added it with an empty default; 0023 filled every entry tracked
		 * before TS-111b, and its triggers refuse a row without a real date.
		 */
		spentOn: text("spent_on").notNull(),
		/**
		 * The task, one of the project's (B4). Null for an entry made before tasks.
		 * `taskId`, `billable` and `importId` (TS-064) are added in place, with no
		 * reference of their own: a reference would make SQLite rebuild the table,
		 * which drops and renames it, and a migration that does so ships alone
		 * (`.github/workflows/ci.yml`, "migration check"). The Worker reads the
		 * task and the import through the organisation's scope before writing them.
		 */
		taskId: text("task_id"),
		/** Whether the time is billed (B4, B5), copied from the project's task when recorded. */
		billable: integer("billable", { mode: "boolean" }).notNull().default(false),
		/** The CSV import that created the entry (B19), so reverting it removes exactly its entries. */
		importId: text("import_id"),
		/**
		 * Whether the time is overtime: past the day's expected hours, as the
		 * organisation's rule allows (TS-095). Added in place, defaulted, so an
		 * entry made before it is regular time.
		 */
		overtime: integer("overtime", { mode: "boolean" }).notNull().default(false),
		/**
		 * The work package of the entry's own project it goes to (TS-115b), or null.
		 * Added in place with no reference, as `taskId` is: a reference would
		 * rebuild the table. Migration 0038's triggers refuse a work package of
		 * another project or organisation, and the Worker checks it first.
		 */
		workPackageId: text("work_package_id"),
		/**
		 * The site the time was worked at (TS-140, attendance.md section 3.13), or
		 * null: "No site". Added in place with no reference and no index, as
		 * `taskId` was; migration 0055's triggers refuse a site of another
		 * organisation. Written by `entrySite` alone (`app/sites/entry-site.server.ts`).
		 */
		siteId: text("site_id"),
		/**
		 * The attendance record the entry was written inside (TS-143a,
		 * attendance.md section 2.1), or null for time that was not clocked. Added
		 * in place with no reference and no index, as `siteId` was; migration
		 * 0056's triggers refuse a record of another organisation or person. Only
		 * `app/attendance/clock.server.ts` writes it.
		 */
		attendanceId: text("attendance_id"),
		/**
		 * How the entry's start and end were made (TS-151, attendance.md section
		 * 3.1): `timer` and `set` are real instants; `typed`, `import` and
		 * `unknown` are placed, and only their lengths are facts. Every entry made
		 * before the column is `unknown`. `app/time/times-from.ts` names them.
		 */
		timesFrom: text("times_from").notNull().default("unknown"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		check(
			"time_entries_times_from_known",
			sql`${table.timesFrom} IN ('timer', 'set', 'typed', 'import', 'unknown')`,
		),
		uniqueIndex("time_entries_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("time_entries_one_running_per_person")
			.on(table.organisationId, table.userId)
			.where(sql`${table.endedAt} IS NULL`),
		index("time_entries_organisation_id_user_id_started_at_idx").on(
			table.organisationId,
			table.userId,
			table.startedAt,
		),
		// Every reader bounds and groups entries by their day (TS-111). The wider
		// index below serves the same ranges; this one goes in TS-113b, a migration
		// that ships alone (decision 58).
		index("time_entries_organisation_id_spent_on_idx").on(table.organisationId, table.spentOn),
		// The report's export and list page through the day in the order of day,
		// start and id (TS-113).
		index("time_entries_organisation_id_spent_on_started_at_id_idx").on(
			table.organisationId,
			table.spentOn,
			table.startedAt,
			table.id,
		),
		// The API's list and the all-time export page through everyone's entries by
		// their start (TS-113, D7).
		index("time_entries_organisation_id_started_at_id_idx").on(
			table.organisationId,
			table.startedAt,
			table.id,
		),
		index("time_entries_organisation_id_user_id_spent_on_idx").on(
			table.organisationId,
			table.userId,
			table.spentOn,
		),
		index("time_entries_organisation_id_project_id_started_at_idx").on(
			table.organisationId,
			table.projectId,
			table.startedAt,
		),
		index("time_entries_organisation_id_task_id_idx").on(table.organisationId, table.taskId),
		index("time_entries_organisation_id_import_id_idx").on(table.organisationId, table.importId),
		index("time_entries_organisation_id_work_package_id_idx").on(
			table.organisationId,
			table.workPackageId,
		),
		foreignKey({
			name: "time_entries_project_fk",
			columns: [table.organisationId, table.projectId],
			foreignColumns: [projects.organisationId, projects.id],
		}),
		check(
			"time_entries_ends_after_start",
			sql`${table.endedAt} IS NULL OR ${table.endedAt} >= ${table.startedAt}`,
		),
	],
);

/**
 * One person's timesheet period once it has been submitted: its days are
 * local dates (`YYYY-MM-DD`) in the person's time zone, both included. Before
 * a first submission a period has no row. `status` is where it stands now;
 * `periodEvents` holds every step that brought it there. A submitted or
 * approved period locks the entries that start on its days (`app/periods/`).
 */
export const periods = sqliteTable(
	"periods",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id),
		startsOn: text("starts_on").notNull(),
		endsOn: text("ends_on").notNull(),
		/** `submitted`, `withdrawn`, `approved` or `returned`. */
		status: text("status").notNull(),
		submittedAt: integer("submitted_at", { mode: "timestamp_ms" }).notNull(),
		/** Who approved or returned it, and when; null until somebody has. */
		decidedBy: text("decided_by").references(() => users.id),
		decidedAt: integer("decided_at", { mode: "timestamp_ms" }),
		/** The reason given with the last return or reopening, at most 500 characters. */
		comment: text("comment"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("periods_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("periods_organisation_id_user_id_starts_on_unique").on(
			table.organisationId,
			table.userId,
			table.startsOn,
		),
		index("periods_organisation_id_status_starts_on_idx").on(
			table.organisationId,
			table.status,
			table.startsOn,
		),
		// The organisations with a week waiting, read across all of them by the
		// hourly reminders (TS-049): it holds the submitted weeks alone.
		index("periods_submitted_idx")
			.on(table.organisationId)
			.where(sql`${table.status} = 'submitted'`),
		check(
			"periods_status_known",
			sql`${table.status} IN ('submitted', 'withdrawn', 'approved', 'returned')`,
		),
		check("periods_ends_on_or_after_start", sql`${table.endsOn} >= ${table.startsOn}`),
	],
);

/**
 * Each step in a period's life, with who took it and when: submitted,
 * withdrawn, approved, returned, or reopened by an owner or admin (TS-046,
 * TS-047). Rows are only ever added. `actorId` is null for a period the
 * system submitted when the lock date moved up past it (TS-065).
 */
export const periodEvents = sqliteTable(
	"period_events",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		periodId: text("period_id").notNull(),
		/** `submitted`, `withdrawn`, `approved`, `returned` or `reopened`. */
		action: text("action").notNull(),
		actorId: text("actor_id").references(() => users.id),
		/** The comment given with a return or a reopening, at most 500 characters. */
		comment: text("comment"),
		/**
		 * What the step was taken on (TS-117, decision 79): `week`, the period
		 * as a whole; `line`, its line part; or `project`, the part of the
		 * project `projectId`.
		 */
		part: text("part").notNull().default("week"),
		projectId: text("project_id"),
		createdAt: createdAt(),
	},
	(table) => [
		index("period_events_organisation_id_period_id_idx").on(table.organisationId, table.periodId),
		foreignKey({
			name: "period_events_period_fk",
			columns: [table.organisationId, table.periodId],
			foreignColumns: [periods.organisationId, periods.id],
		}).onDelete("cascade"),
		check(
			"period_events_action_known",
			sql`${table.action} IN ('submitted', 'withdrawn', 'approved', 'returned', 'reopened')`,
		),
	],
);

/**
 * The parts of a submitted week (TS-117, decision 79), each decided apart: a
 * project part, the time on one client project that has a delivery manager
 * in the week, decided by its delivery managers; and the line part,
 * `projectId` null, everything else (internal time, work codes, leave,
 * projects without a delivery manager, and expenses), decided by the
 * person's line manager. A week with no project part has no rows here and is
 * decided whole, as before. Its period's `status` follows its parts:
 * approved once every part is, returned while any is, submitted otherwise.
 */
export const periodParts = sqliteTable(
	"period_parts",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		periodId: text("period_id").notNull(),
		/** The project of a project part; null for the line part. */
		projectId: text("project_id"),
		/** `submitted`, `approved` or `returned`. */
		status: text("status").notNull(),
		/** Who approved or returned it, and when; null until somebody has, and for one the system approved. */
		decidedBy: text("decided_by").references(() => users.id, { onDelete: "set null" }),
		decidedAt: integer("decided_at", { mode: "timestamp_ms" }),
		/** The reason given with its last return, at most 500 characters. */
		comment: text("comment"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("period_parts_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("period_parts_period_id_project_id_unique")
			.on(table.periodId, table.projectId)
			.where(sql`${table.projectId} IS NOT NULL`),
		uniqueIndex("period_parts_period_id_line_unique")
			.on(table.periodId)
			.where(sql`${table.projectId} IS NULL`),
		index("period_parts_organisation_id_period_id_idx").on(table.organisationId, table.periodId),
		// The project parts waiting, read by Approvals and the number on its link.
		index("period_parts_waiting_idx")
			.on(table.organisationId, table.projectId)
			.where(sql`${table.status} = 'submitted'`),
		foreignKey({
			name: "period_parts_period_fk",
			columns: [table.organisationId, table.periodId],
			foreignColumns: [periods.organisationId, periods.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "period_parts_project_fk",
			columns: [table.organisationId, table.projectId],
			foreignColumns: [projects.organisationId, projects.id],
		}).onDelete("cascade"),
		check(
			"period_parts_status_known",
			sql`${table.status} IN ('submitted', 'approved', 'returned')`,
		),
	],
);

/** A group of an organisation's members, which managers look after (TS-038, decision 29). */
export const teams = sqliteTable(
	"teams",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		nameKey: text("name_key").notNull(),
		/**
		 * The day from which the team's people clock in and out (TS-143a),
		 * `YYYY-MM-DD`, read while the organisation's `clocking` is `teams`; null
		 * for a team that does not clock.
		 */
		clocksFrom: text("clocks_from"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("teams_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("teams_organisation_id_name_key_unique").on(table.organisationId, table.nameKey),
	],
);

/**
 * A member of the organisation in one of its teams. `isManager` makes them the
 * team's manager: a role held for that team alone (TS-038). The person must be
 * a member of the organisation, which the reference to `memberships` holds;
 * when they leave it, their places in its teams go with their membership.
 */
export const teamMembers = sqliteTable(
	"team_members",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		teamId: text("team_id").notNull(),
		userId: text("user_id").notNull(),
		isManager: integer("is_manager", { mode: "boolean" }).notNull().default(false),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("team_members_team_id_user_id_unique").on(table.teamId, table.userId),
		index("team_members_organisation_id_user_id_idx").on(table.organisationId, table.userId),
		foreignKey({
			name: "team_members_team_fk",
			columns: [table.organisationId, table.teamId],
			foreignColumns: [teams.organisationId, teams.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "team_members_membership_fk",
			columns: [table.organisationId, table.userId],
			foreignColumns: [memberships.organisationId, memberships.userId],
		}).onDelete("cascade"),
	],
);

// Leave (TS-061). The kinds of leave, the requests for it, the organisation's
// public holidays and its working week. A new organisation is given the six
// kinds and a week of Monday to Friday, 7.5 hours a day, by the trigger
// `organisations_leave_defaults` in `migrations/0007_leave.sql`, which drizzle-kit
// cannot write; the same migration gave every organisation that already existed
// the same rows.

/**
 * A kind of leave in one organisation: one row for each of the keys
 * (`app/leave/kinds.ts`). Owners and admins rename a kind, switch it off, set
 * its yearly allowance and whether its requests wait for a decision; they never
 * add or delete one. The allowance is in half days; null is no allowance, so
 * nothing is counted against it. `toil`, time off in lieu (TS-098c), is allowed
 * by `0045_leave_kind_toil`, which rebuilt the table and the two that refer to
 * it, ahead of the code that gives organisations the kind.
 */
export const leaveKinds = sqliteTable(
	"leave_kinds",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		/** `annual`, `sick`, `study`, `parental`, `unpaid`, `toil` or `holiday`. Never changes. */
		key: text("key").notNull(),
		name: text("name").notNull(),
		enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
		needsApproval: integer("needs_approval", { mode: "boolean" }).notNull().default(true),
		/** Half days a year, or null for none. */
		allowanceHalfDays: integer("allowance_half_days"),
		/**
		 * Days of notice a request should give (TS-090): from the day it is made
		 * to its first day. 0 asks for none; sick leave and public holidays are
		 * never held to it. The migration sets each kind's start.
		 */
		noticeDays: integer("notice_days").notNull().default(0),
		/**
		 * How the payroll software pays a day of it (TS-098): `paid`, `unpaid`, or
		 * `statutory`, paid by rules the payroll software applies. Annual, study,
		 * holiday and toil are paid; unpaid unpaid; sick and parental statutory.
		 */
		pay: text("pay").notNull().default("paid"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("leave_kinds_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("leave_kinds_organisation_id_key_unique").on(table.organisationId, table.key),
		check(
			"leave_kinds_key_known",
			sql`${table.key} IN ('annual', 'sick', 'study', 'parental', 'unpaid', 'toil', 'holiday')`,
		),
		check(
			"leave_kinds_allowance_in_range",
			sql`${table.allowanceHalfDays} IS NULL OR ${table.allowanceHalfDays} BETWEEN 0 AND 730`,
		),
		check("leave_kinds_pay_known", sql`${table.pay} IN ('paid', 'unpaid', 'statutory')`),
	],
);

/**
 * One person's request for leave: from a first to a last local day, both
 * included, in their time zone. `startsHalf` makes the first day a half day and
 * `endsHalf` the last; a request of one day is a half day by `startsHalf`
 * alone. The kind is of the same organisation, which the pair of columns makes
 * the database hold. The person is referred to by their account, not their
 * membership, so their requests stay when they leave the organisation, as the
 * holiday and absence records an employer keeps (TS-150, decision 86).
 *
 * `status` is `pending` until it is decided or withdrawn; a request that needs
 * no decision is `approved` when it is made. `decidedBy` and `decidedAt` are who
 * approved, refused or cancelled it and when; `comment` is what they said, and
 * the reason given with a cancellation. `note` is the person's own.
 */
export const leaveRequests = sqliteTable(
	"leave_requests",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		kindId: text("kind_id").notNull(),
		startsOn: text("starts_on").notNull(),
		endsOn: text("ends_on").notNull(),
		startsHalf: integer("starts_half", { mode: "boolean" }).notNull().default(false),
		endsHalf: integer("ends_half", { mode: "boolean" }).notNull().default(false),
		/** `pending`, `approved`, `refused`, `withdrawn` or `cancelled`. */
		status: text("status").notNull(),
		note: text("note"),
		decidedBy: text("decided_by").references(() => users.id),
		decidedAt: integer("decided_at", { mode: "timestamp_ms" }),
		comment: text("comment"),
		/** Days from the day it was made, in the person's zone, to its first day (TS-090); negative for leave already begun. */
		noticeDays: integer("notice_days").notNull().default(0),
		/** Whether it gave less notice than its kind asked for when it was made (TS-090). */
		shortNotice: integer("short_notice", { mode: "boolean" }).notNull().default(false),
		/** Why it was asked for at short notice: one line, the person's own. */
		noticeReason: text("notice_reason"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("leave_requests_organisation_id_id_unique").on(table.organisationId, table.id),
		index("leave_requests_organisation_id_user_id_starts_on_idx").on(
			table.organisationId,
			table.userId,
			table.startsOn,
		),
		index("leave_requests_organisation_id_status_starts_on_idx").on(
			table.organisationId,
			table.status,
			table.startsOn,
		),
		foreignKey({
			name: "leave_requests_kind_fk",
			columns: [table.organisationId, table.kindId],
			foreignColumns: [leaveKinds.organisationId, leaveKinds.id],
		}).onDelete("cascade"),
		check(
			"leave_requests_status_known",
			sql`${table.status} IN ('pending', 'approved', 'refused', 'withdrawn', 'cancelled')`,
		),
		check("leave_requests_ends_on_or_after_start", sql`${table.endsOn} >= ${table.startsOn}`),
		check(
			"leave_requests_one_half_on_one_day",
			sql`${table.endsOn} > ${table.startsOn} OR NOT ${table.endsHalf}`,
		),
	],
);

/** A day off for everyone in the organisation, such as a bank holiday. One a day. */
export const publicHolidays = sqliteTable(
	"public_holidays",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		/** The local date, `YYYY-MM-DD`: the same day in every person's zone. */
		day: text("day").notNull(),
		name: text("name").notNull(),
		/**
		 * The people who had already tracked time on the day when it was made a
		 * public holiday, and whose time was confirmed to stand (TR-10): for them
		 * the day stays a working day. Null for nobody.
		 */
		workedBy: text("worked_by", { mode: "json" }).$type<string[]>(),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("public_holidays_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("public_holidays_organisation_id_day_unique").on(table.organisationId, table.day),
	],
);

/**
 * The organisation's working week: for each day of the week as ISO counts it
 * (1 is Monday), the minutes a person is expected to work; 0 is not a working
 * day. Seven rows an organisation. Replaced by work schedules (TS-097) and no
 * longer read: migration `0019_work_schedules` made each organisation's week
 * its default schedule. A later migration, which ships alone, takes it away.
 */
export const workingDays = sqliteTable(
	"working_days",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		weekday: integer("weekday").notNull(),
		minutes: integer("minutes").notNull(),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("working_days_organisation_id_weekday_unique").on(
			table.organisationId,
			table.weekday,
		),
		check("working_days_weekday_in_range", sql`${table.weekday} BETWEEN 1 AND 7`),
		check("working_days_minutes_in_range", sql`${table.minutes} BETWEEN 0 AND 1440`),
	],
);

// Work schedules (TS-097). An organisation's named schedules, each a run of
// dated versions: from its day, a version holds the weekdays worked, with a
// start, a finish and an unpaid break each, and its own overtime and weekend
// rules or none, when the organisation's apply. An assignment gives a
// schedule, from its day, to a person, a team, a role or the organisation;
// the most specific wins (`app/schedules/schedules.ts`). Every organisation is
// given "Standard" and "Long", Standard its default, by the trigger
// `organisations_schedule_defaults` in `migrations/0019_work_schedules.sql`.

/** A named work schedule. Archived, it is no longer offered; it is never deleted, as past days keep it. */
export const workSchedules = sqliteTable(
	"work_schedules",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		/** The name folded for comparison: two schedules of an organisation never share one. */
		nameKey: text("name_key").notNull(),
		archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("work_schedules_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("work_schedules_organisation_id_name_key_unique").on(
			table.organisationId,
			table.nameKey,
		),
	],
);

/**
 * A schedule as it is from `effective_from`, a local date, until its next
 * version. The first version of every schedule is from `0001-01-01`. Its
 * overtime rule, with its caps, applies when `overtime_policy` is set, else
 * the organisation's; likewise `non_working_days`.
 */
export const workScheduleVersions = sqliteTable(
	"work_schedule_versions",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		scheduleId: text("schedule_id").notNull(),
		effectiveFrom: text("effective_from").notNull(),
		overtimePolicy: text("overtime_policy"),
		overtimeDayCapMinutes: integer("overtime_day_cap_minutes"),
		overtimeWeekCapMinutes: integer("overtime_week_cap_minutes"),
		nonWorkingDays: text("non_working_days"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("work_schedule_versions_organisation_id_id_unique").on(
			table.organisationId,
			table.id,
		),
		uniqueIndex("work_schedule_versions_schedule_id_effective_from_unique").on(
			table.scheduleId,
			table.effectiveFrom,
		),
		foreignKey({
			name: "work_schedule_versions_schedule_fk",
			columns: [table.organisationId, table.scheduleId],
			foreignColumns: [workSchedules.organisationId, workSchedules.id],
		}).onDelete("cascade"),
		check(
			"work_schedule_versions_overtime_policy_known",
			sql`${table.overtimePolicy} IS NULL OR ${table.overtimePolicy} IN ('none', 'allowed', 'approval')`,
		),
		check(
			"work_schedule_versions_non_working_days_known",
			sql`${table.nonWorkingDays} IS NULL OR ${table.nonWorkingDays} IN ('overtime', 'none')`,
		),
	],
);

/** A weekday a version works: from `start_minute` to `finish_minute` after midnight, less an unpaid break. A weekday without a row is not worked. */
export const workScheduleDays = sqliteTable(
	"work_schedule_days",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		versionId: text("version_id").notNull(),
		weekday: integer("weekday").notNull(),
		startMinute: integer("start_minute").notNull(),
		finishMinute: integer("finish_minute").notNull(),
		breakMinutes: integer("break_minutes").notNull().default(0),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("work_schedule_days_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("work_schedule_days_version_id_weekday_unique").on(table.versionId, table.weekday),
		foreignKey({
			name: "work_schedule_days_version_fk",
			columns: [table.organisationId, table.versionId],
			foreignColumns: [workScheduleVersions.organisationId, workScheduleVersions.id],
		}).onDelete("cascade"),
		check("work_schedule_days_weekday_in_range", sql`${table.weekday} BETWEEN 1 AND 7`),
		check(
			"work_schedule_days_times_in_range",
			sql`${table.startMinute} >= 0 AND ${table.finishMinute} <= 1440 AND ${table.finishMinute} > ${table.startMinute}`,
		),
		check(
			"work_schedule_days_break_fits",
			sql`${table.breakMinutes} >= 0 AND ${table.breakMinutes} < ${table.finishMinute} - ${table.startMinute}`,
		),
	],
);

/**
 * A schedule given from `effective_from` to a person (`target_id` their user
 * id), a team (its id), a role (`owner`, `admin`, `finance`, `member`,
 * `manager` or `contractor`) or the organisation (`target_id` empty). A later
 * assignment to the same target replaces it from its day; one with no
 * schedule takes the target's away, so the next level applies. `source_kind`
 * says what made it: `manual`, an owner or admin, or later a contract
 * (TS-098), named by `source_id`.
 */
export const scheduleAssignments = sqliteTable(
	"schedule_assignments",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		scheduleId: text("schedule_id"),
		targetKind: text("target_kind").notNull(),
		targetId: text("target_id").notNull(),
		effectiveFrom: text("effective_from").notNull(),
		sourceKind: text("source_kind").notNull().default("manual"),
		sourceId: text("source_id"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("schedule_assignments_organisation_id_id_unique").on(
			table.organisationId,
			table.id,
		),
		uniqueIndex("schedule_assignments_target_effective_from_unique").on(
			table.organisationId,
			table.targetKind,
			table.targetId,
			table.effectiveFrom,
		),
		foreignKey({
			name: "schedule_assignments_schedule_fk",
			columns: [table.organisationId, table.scheduleId],
			foreignColumns: [workSchedules.organisationId, workSchedules.id],
		}),
		check(
			"schedule_assignments_target_kind_known",
			sql`${table.targetKind} IN ('person', 'team', 'role', 'organisation')`,
		),
		check(
			"schedule_assignments_organisation_has_schedule",
			sql`${table.targetKind} <> 'organisation' OR ${table.scheduleId} IS NOT NULL`,
		),
		check(
			"schedule_assignments_source_kind_known",
			sql`${table.sourceKind} IN ('manual', 'contract')`,
		),
	],
);

// The tables of the business features (TS-064): tasks, rates, budgets,
// expenses, invoices, estimates, the activity log and integrations. TS-064
// lays them down; the cards that follow it (named here by their numbers in
// `docs/research/harvest-b2b.md`, B4 to B22) fill them. They keep the rules of
// the TS-053 tables above: each row carries its `organisation_id`, has a unique
// index on `(organisation_id, id)`, and refers to another organisation-owned
// row through the pair of columns, so the database refuses a reference across
// organisations. A pair with a null in it is not checked, which is how an
// optional reference is left empty.
//
// Money is an integer count of the currency's minor units, beside an ISO 4217
// code on the row that owns it; a document's lines take the document's.
// Percentages are basis points (2000 is 20%), quantities thousandths
// (`quantityMilli`, 1500 is 1.5), local dates `YYYY-MM-DD` text, and hour
// budgets minutes. Totals are computed in `app/money/`, never by the database.

/** A CHECK that a column holds an ISO 4217 code: three upper-case letters. */
const isCurrencyCode = (column: AnySQLiteColumn) => sql`${column} GLOB '[A-Z][A-Z][A-Z]'`;

/**
 * A kind of work, from the organisation's list (B4). Archived, never deleted.
 * A `common` task is added to each new project; `billableByDefault` is what a
 * project that adds the task starts with.
 */
export const tasks = sqliteTable(
	"tasks",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		nameKey: text("name_key").notNull(),
		billableByDefault: integer("billable_by_default", { mode: "boolean" }).notNull().default(true),
		common: integer("common", { mode: "boolean" }).notNull().default(false),
		/** Null while the task is active. */
		archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("tasks_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("tasks_organisation_id_name_key_unique").on(table.organisationId, table.nameKey),
	],
);

/**
 * A task on one project's list, billable or not on that project (B4). The
 * task's rate on the project is a `rates` row naming both.
 */
export const projectTasks = sqliteTable(
	"project_tasks",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		projectId: text("project_id").notNull(),
		taskId: text("task_id").notNull(),
		billable: integer("billable", { mode: "boolean" }).notNull(),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("project_tasks_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("project_tasks_project_id_task_id_unique").on(table.projectId, table.taskId),
		index("project_tasks_organisation_id_task_id_idx").on(table.organisationId, table.taskId),
		foreignKey({
			name: "project_tasks_project_fk",
			columns: [table.organisationId, table.projectId],
			foreignColumns: [projects.organisationId, projects.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "project_tasks_task_fk",
			columns: [table.organisationId, table.taskId],
			foreignColumns: [tasks.organisationId, tasks.id],
		}).onDelete("cascade"),
	],
);

/**
 * A label for entries, projects and expenses, from the organisation's list
 * (seen in Harvest's project details and bulk actions, §16 of the research).
 * Archived, never deleted.
 */
export const tags = sqliteTable(
	"tags",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		nameKey: text("name_key").notNull(),
		/** Null while the tag is active. */
		archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("tags_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("tags_organisation_id_name_key_unique").on(table.organisationId, table.nameKey),
	],
);

/** A tag on a time entry. It goes with the entry or the tag. */
export const entryTags = sqliteTable(
	"entry_tags",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		timeEntryId: text("time_entry_id").notNull(),
		tagId: text("tag_id").notNull(),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("entry_tags_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("entry_tags_time_entry_id_tag_id_unique").on(table.timeEntryId, table.tagId),
		index("entry_tags_organisation_id_tag_id_idx").on(table.organisationId, table.tagId),
		foreignKey({
			name: "entry_tags_time_entry_fk",
			columns: [table.organisationId, table.timeEntryId],
			foreignColumns: [timeEntries.organisationId, timeEntries.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "entry_tags_tag_fk",
			columns: [table.organisationId, table.tagId],
			foreignColumns: [tags.organisationId, tags.id],
		}).onDelete("cascade"),
	],
);

/** A tag on a project. It goes with the project or the tag. */
export const projectTags = sqliteTable(
	"project_tags",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		projectId: text("project_id").notNull(),
		tagId: text("tag_id").notNull(),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("project_tags_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("project_tags_project_id_tag_id_unique").on(table.projectId, table.tagId),
		index("project_tags_organisation_id_tag_id_idx").on(table.organisationId, table.tagId),
		foreignKey({
			name: "project_tags_project_fk",
			columns: [table.organisationId, table.projectId],
			foreignColumns: [projects.organisationId, projects.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "project_tags_tag_fk",
			columns: [table.organisationId, table.tagId],
			foreignColumns: [tags.organisationId, tags.id],
		}).onDelete("cascade"),
	],
);

/** A tag on an expense. It goes with the expense or the tag. */
export const expenseTags = sqliteTable(
	"expense_tags",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		expenseId: text("expense_id").notNull(),
		tagId: text("tag_id").notNull(),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("expense_tags_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("expense_tags_expense_id_tag_id_unique").on(table.expenseId, table.tagId),
		index("expense_tags_organisation_id_tag_id_idx").on(table.organisationId, table.tagId),
		foreignKey({
			name: "expense_tags_expense_fk",
			columns: [table.organisationId, table.expenseId],
			foreignColumns: [expenses.organisationId, expenses.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "expense_tags_tag_fk",
			columns: [table.organisationId, table.tagId],
			foreignColumns: [tags.organisationId, tags.id],
		}).onDelete("cascade"),
	],
);

/**
 * An hourly rate in force from a local date: `billable` (B5) or `cost` (B6).
 * Which ids are set gives its level: none is the organisation's default; a
 * person; a project; a person on a project; a task; a task on a project. A
 * person and a task are never set together (Harvest has no person-on-task
 * rate either). An entry is priced at the latest rate of its level whose
 * `effectiveFrom` is on or before the entry's own date (`app/rates/`), so a new
 * rate never re-prices earlier time. Rows are added, not changed.
 */
export const rates = sqliteTable(
	"rates",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		/** `billable` or `cost`. */
		kind: text("kind").notNull(),
		userId: text("user_id").references(() => users.id),
		projectId: text("project_id"),
		taskId: text("task_id"),
		/** Per hour, in minor units of `currency`. */
		amountMinor: integer("amount_minor").notNull(),
		currency: text("currency").notNull(),
		effectiveFrom: text("effective_from").notNull(),
		/**
		 * `manual`, set on Rates, or `contract`: a person's default cost rate a
		 * contract version writes from its day (TS-098d), named by `source_id`,
		 * the version's id. Rates shows a contract's to read only. The CHECK on
		 * the column is written by hand in 0046, so the table is not rebuilt.
		 */
		sourceKind: text("source_kind").notNull().default("manual"),
		sourceId: text("source_id"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("rates_organisation_id_id_unique").on(table.organisationId, table.id),
		// One rate per level and date: an index for each level, holding only
		// that level's rows, since a unique index treats every null as different
		// from every other (and drizzle-kit cannot write an index on an expression).
		uniqueIndex("rates_organisation_default_unique")
			.on(table.organisationId, table.kind, table.effectiveFrom)
			.where(
				sql`${table.userId} IS NULL AND ${table.projectId} IS NULL AND ${table.taskId} IS NULL`,
			),
		uniqueIndex("rates_person_unique")
			.on(table.organisationId, table.kind, table.userId, table.effectiveFrom)
			.where(sql`${table.projectId} IS NULL AND ${table.taskId} IS NULL`),
		uniqueIndex("rates_project_unique")
			.on(table.organisationId, table.kind, table.projectId, table.effectiveFrom)
			.where(sql`${table.userId} IS NULL AND ${table.taskId} IS NULL`),
		uniqueIndex("rates_project_person_unique")
			.on(table.organisationId, table.kind, table.projectId, table.userId, table.effectiveFrom)
			.where(sql`${table.taskId} IS NULL`),
		uniqueIndex("rates_task_unique")
			.on(table.organisationId, table.kind, table.taskId, table.effectiveFrom)
			.where(sql`${table.userId} IS NULL AND ${table.projectId} IS NULL`),
		uniqueIndex("rates_project_task_unique")
			.on(table.organisationId, table.kind, table.projectId, table.taskId, table.effectiveFrom)
			.where(sql`${table.userId} IS NULL`),
		index("rates_organisation_id_project_id_idx").on(table.organisationId, table.projectId),
		foreignKey({
			name: "rates_project_fk",
			columns: [table.organisationId, table.projectId],
			foreignColumns: [projects.organisationId, projects.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "rates_task_fk",
			columns: [table.organisationId, table.taskId],
			foreignColumns: [tasks.organisationId, tasks.id],
		}).onDelete("cascade"),
		check("rates_kind_known", sql`${table.kind} IN ('billable', 'cost')`),
		check("rates_not_person_and_task", sql`${table.userId} IS NULL OR ${table.taskId} IS NULL`),
		check("rates_amount_not_negative", sql`${table.amountMinor} >= 0`),
		check("rates_currency_code", isCurrencyCode(table.currency)),
	],
);

/**
 * A project's budget for one task or one person (B7), for a project whose
 * `budgetKind` is per task or per person: minutes for hours, minor units of
 * the project's currency for fees. Exactly one of the task and the person.
 */
export const budgetLines = sqliteTable(
	"budget_lines",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		projectId: text("project_id").notNull(),
		taskId: text("task_id"),
		userId: text("user_id").references(() => users.id),
		amount: integer("amount").notNull(),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("budget_lines_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("budget_lines_project_id_task_id_unique").on(table.projectId, table.taskId),
		uniqueIndex("budget_lines_project_id_user_id_unique").on(table.projectId, table.userId),
		index("budget_lines_organisation_id_project_id_idx").on(table.organisationId, table.projectId),
		foreignKey({
			name: "budget_lines_project_fk",
			columns: [table.organisationId, table.projectId],
			foreignColumns: [projects.organisationId, projects.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "budget_lines_task_fk",
			columns: [table.organisationId, table.taskId],
			foreignColumns: [tasks.organisationId, tasks.id],
		}).onDelete("cascade"),
		check(
			"budget_lines_task_or_person",
			sql`(${table.taskId} IS NULL) <> (${table.userId} IS NULL)`,
		),
		check("budget_lines_amount_not_negative", sql`${table.amount} >= 0`),
	],
);

/**
 * That a project's spending crossed a threshold in one budget period (B7).
 * The unique index makes the alert go out once per period and threshold, even
 * when two writes cross it at once.
 */
export const budgetAlerts = sqliteTable(
	"budget_alerts",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		projectId: text("project_id").notNull(),
		/** The local date the budget period starts on; the project's first day for a budget that never resets. */
		periodStartsOn: text("period_starts_on").notNull(),
		thresholdPercent: integer("threshold_percent").notNull(),
		sentAt: integer("sent_at", { mode: "timestamp_ms" }).notNull(),
	},
	(table) => [
		uniqueIndex("budget_alerts_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("budget_alerts_project_id_period_threshold_unique").on(
			table.projectId,
			table.periodStartsOn,
			table.thresholdPercent,
		),
		foreignKey({
			name: "budget_alerts_project_fk",
			columns: [table.organisationId, table.projectId],
			foreignColumns: [projects.organisationId, projects.id],
		}).onDelete("cascade"),
		check("budget_alerts_threshold_positive", sql`${table.thresholdPercent} > 0`),
	],
);

/**
 * A kind of expense, from the organisation's list (B9). Archived, never
 * deleted. A unit-priced category, such as mileage, has both a unit and a
 * price per unit, and its expenses are entered as a quantity.
 */
export const expenseCategories = sqliteTable(
	"expense_categories",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		nameKey: text("name_key").notNull(),
		/** What one unit is called, such as "mile". */
		unitName: text("unit_name"),
		/** The price of one unit, in minor units of the organisation's currency. */
		unitPriceMinor: integer("unit_price_minor"),
		/** Null while the category is active. */
		archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("expense_categories_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("expense_categories_organisation_id_name_key_unique").on(
			table.organisationId,
			table.nameKey,
		),
		check(
			"expense_categories_unit_with_price",
			sql`(${table.unitName} IS NULL) = (${table.unitPriceMinor} IS NULL)`,
		),
		check(
			"expense_categories_unit_price_not_negative",
			sql`${table.unitPriceMinor} IS NULL OR ${table.unitPriceMinor} >= 0`,
		),
	],
);

/**
 * The unit price of a unit-priced expense category from a local date on
 * (TS-070, B9). An expense takes the price in force on its `spent_on`: the
 * row with the latest `effective_from` on or before it, or the earliest row
 * for a day before them all. A price change is a new row, so expenses dated
 * before it keep the old price. The category's own `unit_price_minor` is the
 * price most recently set, for showing.
 */
export const expenseCategoryPrices = sqliteTable(
	"expense_category_prices",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		categoryId: text("category_id").notNull(),
		effectiveFrom: text("effective_from").notNull(),
		/** In minor units of the organisation's currency. */
		unitPriceMinor: integer("unit_price_minor").notNull(),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("expense_category_prices_organisation_id_id_unique").on(
			table.organisationId,
			table.id,
		),
		uniqueIndex("expense_category_prices_category_id_effective_from_unique").on(
			table.organisationId,
			table.categoryId,
			table.effectiveFrom,
		),
		foreignKey({
			name: "expense_category_prices_category_fk",
			columns: [table.organisationId, table.categoryId],
			foreignColumns: [expenseCategories.organisationId, expenseCategories.id],
		}).onDelete("cascade"),
		check("expense_category_prices_not_negative", sql`${table.unitPriceMinor} >= 0`),
	],
);

/**
 * Money one person spent on a project (B9). A unit-priced expense keeps its
 * quantity and the unit price copied from the category when it was recorded,
 * so a later price change leaves it alone. The receipt is a file in R2 under
 * `org/<organisationId>/receipts/<expenseId>`. Whether an expense is locked is
 * derived, never stored: by the person's submitted or approved period, by the
 * organisation's `lockedThrough`, and by an `invoiceLineSources` row naming it.
 * `userId` does not cascade, as for entries.
 */
export const expenses = sqliteTable(
	"expenses",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id),
		projectId: text("project_id").notNull(),
		categoryId: text("category_id").notNull(),
		spentOn: text("spent_on").notNull(),
		amountMinor: integer("amount_minor").notNull(),
		currency: text("currency").notNull(),
		/** The quantity of a unit-priced expense, in thousandths; null otherwise. */
		quantityMilli: integer("quantity_milli"),
		unitPriceMinor: integer("unit_price_minor"),
		billable: integer("billable", { mode: "boolean" }).notNull().default(false),
		/** Whether the person asks to be paid back. */
		reimbursable: integer("reimbursable", { mode: "boolean" }).notNull().default(false),
		/** At most 500 characters. */
		notes: text("notes"),
		receiptKey: text("receipt_key"),
		/** The receipt's file name as uploaded. */
		receiptName: text("receipt_name"),
		/** The receipt's media type: `application/pdf`, `image/png` or `image/jpeg`. */
		receiptType: text("receipt_type"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
		/**
		 * When Finance, an owner or an admin accepted it for payroll (TS-098e),
		 * under a contract whose expense check is `finance`; null while it waits,
		 * or where nothing waits. Any change to the expense takes it away.
		 */
		acceptedAt: integer("accepted_at", { mode: "timestamp_ms" }),
		acceptedBy: text("accepted_by").references(() => users.id, { onDelete: "set null" }),
	},
	(table) => [
		uniqueIndex("expenses_organisation_id_id_unique").on(table.organisationId, table.id),
		index("expenses_organisation_id_user_id_spent_on_idx").on(
			table.organisationId,
			table.userId,
			table.spentOn,
		),
		index("expenses_organisation_id_project_id_spent_on_idx").on(
			table.organisationId,
			table.projectId,
			table.spentOn,
		),
		// Everyone's expenses over a range of days: Profitability and the Expenses
		// report, and its export a page at a time (TS-113, D7).
		index("expenses_organisation_id_spent_on_id_idx").on(
			table.organisationId,
			table.spentOn,
			table.id,
		),
		index("expenses_organisation_id_category_id_idx").on(table.organisationId, table.categoryId),
		foreignKey({
			name: "expenses_project_fk",
			columns: [table.organisationId, table.projectId],
			foreignColumns: [projects.organisationId, projects.id],
		}),
		foreignKey({
			name: "expenses_category_fk",
			columns: [table.organisationId, table.categoryId],
			foreignColumns: [expenseCategories.organisationId, expenseCategories.id],
		}),
		check("expenses_amount_not_negative", sql`${table.amountMinor} >= 0`),
		check("expenses_currency_code", isCurrencyCode(table.currency)),
		check(
			"expenses_quantity_with_unit_price",
			sql`(${table.quantityMilli} IS NULL) = (${table.unitPriceMinor} IS NULL)`,
		),
		check(
			"expenses_quantity_positive",
			sql`${table.quantityMilli} IS NULL OR ${table.quantityMilli} > 0`,
		),
		check(
			"expenses_unit_price_not_negative",
			sql`${table.unitPriceMinor} IS NULL OR ${table.unitPriceMinor} >= 0`,
		),
		check("expenses_notes_length", sql`${table.notes} IS NULL OR length(${table.notes}) <= 500`),
		check(
			"expenses_receipt_whole",
			sql`(${table.receiptKey} IS NULL) = (${table.receiptName} IS NULL) AND (${table.receiptKey} IS NULL) = (${table.receiptType} IS NULL)`,
		),
		check(
			"expenses_receipt_type_known",
			sql`${table.receiptType} IS NULL OR ${table.receiptType} IN ('application/pdf', 'image/png', 'image/jpeg')`,
		),
	],
);

/**
 * A tax an invoice line can carry (B11), such as UK VAT at 2000 basis points.
 * A compound tax is charged on the amount with the line's first tax added.
 * Archived, never deleted, since issued invoices name it.
 */
export const taxes = sqliteTable(
	"taxes",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		rateBasisPoints: integer("rate_basis_points").notNull(),
		compound: integer("compound", { mode: "boolean" }).notNull().default(false),
		/** Null while the tax is active. */
		archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("taxes_organisation_id_id_unique").on(table.organisationId, table.id),
		check(
			"taxes_rate_in_range",
			sql`${table.rateBasisPoints} >= 0 AND ${table.rateBasisPoints} <= 10000`,
		),
	],
);

/**
 * The organisation's invoicing details (B10, B11): one row per organisation,
 * made when an owner, admin or Finance first saves them. `nextInvoiceNumber`
 * and `nextEstimateNumber` are the sequences: a number is taken by raising
 * them in the same batch that writes the document, so it is never reused.
 */
export const invoiceSettings = sqliteTable(
	"invoice_settings",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		legalName: text("legal_name"),
		address: text("address"),
		/** A tax registration number, such as a VAT number. */
		taxNumber: text("tax_number"),
		paymentTermsDays: integer("payment_terms_days").notNull().default(30),
		defaultNotes: text("default_notes"),
		nextInvoiceNumber: integer("next_invoice_number").notNull().default(1),
		nextEstimateNumber: integer("next_estimate_number").notNull().default(1),
		/** Days after the due date of the first late reminder (B11). Null when reminders are off. */
		lateReminderAfterDays: integer("late_reminder_after_days"),
		/** Days between later reminders. Null for a single reminder. */
		lateReminderEveryDays: integer("late_reminder_every_days"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("invoice_settings_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("invoice_settings_organisation_id_unique").on(table.organisationId),
		check("invoice_settings_payment_terms_not_negative", sql`${table.paymentTermsDays} >= 0`),
		check(
			"invoice_settings_numbers_positive",
			sql`${table.nextInvoiceNumber} >= 1 AND ${table.nextEstimateNumber} >= 1`,
		),
		check(
			"invoice_settings_reminders_positive",
			sql`(${table.lateReminderAfterDays} IS NULL OR ${table.lateReminderAfterDays} >= 0) AND (${table.lateReminderEveryDays} IS NULL OR ${table.lateReminderEveryDays} >= 1)`,
		),
	],
);

/**
 * Who receives a client's invoices and estimates (B11, B12): its billing
 * contacts, each an address and, when given, a name. An address is held once
 * per client, compared without case. Removing a contact removes only the row.
 */
export const clientContacts = sqliteTable(
	"client_contacts",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		clientId: text("client_id").notNull(),
		/** The person's name, at most 120 characters; null when only the address is known. */
		name: text("name"),
		email: text("email").notNull(),
		/** The address in lower case, for the uniqueness check. */
		emailKey: text("email_key").notNull(),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("client_contacts_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("client_contacts_client_email_unique").on(
			table.organisationId,
			table.clientId,
			table.emailKey,
		),
		foreignKey({
			name: "client_contacts_client_fk",
			columns: [table.organisationId, table.clientId],
			foreignColumns: [clients.organisationId, clients.id],
		}).onDelete("cascade"),
		check("client_contacts_email_length", sql`length(${table.email}) <= 254`),
		check(
			"client_contacts_name_length",
			sql`${table.name} IS NULL OR length(${table.name}) <= 120`,
		),
	],
);

/**
 * A bill to a client, in one currency (B10, B11). `number` is unique in the
 * organisation and never reused. A draft's lines change freely; once sent, an
 * invoice is only paid, written off or voided. The totals are written by
 * `app/money/` whenever the lines change: subtotal − discount + tax = total.
 * It may be a retainer's funds invoice, made from a recurring invoice, or
 * made from an accepted estimate.
 */
export const invoices = sqliteTable(
	"invoices",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		number: text("number").notNull(),
		clientId: text("client_id").notNull(),
		/** `draft`, `sent`, `partially_paid`, `paid` or `void`. */
		status: text("status").notNull().default("draft"),
		currency: text("currency").notNull(),
		issuedOn: text("issued_on").notNull(),
		dueOn: text("due_on").notNull(),
		poNumber: text("po_number"),
		subject: text("subject"),
		notes: text("notes"),
		discountBasisPoints: integer("discount_basis_points").notNull().default(0),
		subtotalMinor: integer("subtotal_minor").notNull().default(0),
		discountMinor: integer("discount_minor").notNull().default(0),
		taxMinor: integer("tax_minor").notNull().default(0),
		totalMinor: integer("total_minor").notNull().default(0),
		sentAt: integer("sent_at", { mode: "timestamp_ms" }),
		voidedAt: integer("voided_at", { mode: "timestamp_ms" }),
		retainerId: text("retainer_id"),
		recurringInvoiceId: text("recurring_invoice_id"),
		estimateId: text("estimate_id"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("invoices_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("invoices_organisation_id_number_unique").on(table.organisationId, table.number),
		index("invoices_organisation_id_client_id_issued_on_idx").on(
			table.organisationId,
			table.clientId,
			table.issuedOn,
		),
		index("invoices_organisation_id_status_due_on_idx").on(
			table.organisationId,
			table.status,
			table.dueOn,
		),
		foreignKey({
			name: "invoices_client_fk",
			columns: [table.organisationId, table.clientId],
			foreignColumns: [clients.organisationId, clients.id],
		}),
		foreignKey({
			name: "invoices_retainer_fk",
			columns: [table.organisationId, table.retainerId],
			foreignColumns: [retainers.organisationId, retainers.id],
		}),
		foreignKey({
			name: "invoices_recurring_invoice_fk",
			columns: [table.organisationId, table.recurringInvoiceId],
			foreignColumns: [recurringInvoices.organisationId, recurringInvoices.id],
		}),
		foreignKey({
			name: "invoices_estimate_fk",
			columns: [table.organisationId, table.estimateId],
			foreignColumns: [estimates.organisationId, estimates.id],
		}),
		check(
			"invoices_status_known",
			sql`${table.status} IN ('draft', 'sent', 'partially_paid', 'paid', 'void')`,
		),
		check("invoices_currency_code", isCurrencyCode(table.currency)),
		check("invoices_due_on_or_after_issue", sql`${table.dueOn} >= ${table.issuedOn}`),
		check(
			"invoices_discount_in_range",
			sql`${table.discountBasisPoints} >= 0 AND ${table.discountBasisPoints} <= 10000 AND ${table.discountMinor} >= 0`,
		),
	],
);

/**
 * One line of an invoice (B10): hours, an expense, a fixed fee, or a line
 * typed by hand. Its money is in the invoice's currency. A line may be
 * negative, as a credit, so its amounts carry no sign CHECK. The entries and
 * expenses it bills are its `invoiceLineSources`; deleting the line, or its
 * draft, releases them.
 */
export const invoiceLines = sqliteTable(
	"invoice_lines",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		invoiceId: text("invoice_id").notNull(),
		/** The line's place on the invoice, from 0. */
		position: integer("position").notNull(),
		/** `time`, `expense`, `fixed` or `manual`. */
		kind: text("kind").notNull(),
		description: text("description").notNull(),
		projectId: text("project_id"),
		quantityMilli: integer("quantity_milli").notNull(),
		unitPriceMinor: integer("unit_price_minor").notNull(),
		amountMinor: integer("amount_minor").notNull(),
		taxId: text("tax_id"),
		secondTaxId: text("second_tax_id"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("invoice_lines_organisation_id_id_unique").on(table.organisationId, table.id),
		index("invoice_lines_organisation_id_invoice_id_position_idx").on(
			table.organisationId,
			table.invoiceId,
			table.position,
		),
		foreignKey({
			name: "invoice_lines_invoice_fk",
			columns: [table.organisationId, table.invoiceId],
			foreignColumns: [invoices.organisationId, invoices.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "invoice_lines_project_fk",
			columns: [table.organisationId, table.projectId],
			foreignColumns: [projects.organisationId, projects.id],
		}),
		foreignKey({
			name: "invoice_lines_tax_fk",
			columns: [table.organisationId, table.taxId],
			foreignColumns: [taxes.organisationId, taxes.id],
		}),
		foreignKey({
			name: "invoice_lines_second_tax_fk",
			columns: [table.organisationId, table.secondTaxId],
			foreignColumns: [taxes.organisationId, taxes.id],
		}),
		check("invoice_lines_kind_known", sql`${table.kind} IN ('time', 'expense', 'fixed', 'manual')`),
		check("invoice_lines_position_not_negative", sql`${table.position} >= 0`),
		check(
			"invoice_lines_second_tax_after_first",
			sql`${table.secondTaxId} IS NULL OR (${table.taxId} IS NOT NULL AND ${table.secondTaxId} <> ${table.taxId})`,
		),
	],
);

/**
 * A time entry or an expense billed by an invoice line (B10): exactly one of
 * the two. The unique indexes put an entry or expense on one line at most; a
 * row here makes it invoiced, and locked until the row goes. The row goes with
 * its line. An invoiced entry or expense cannot be deleted, since nothing
 * cascades from it.
 */
export const invoiceLineSources = sqliteTable(
	"invoice_line_sources",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		lineId: text("line_id").notNull(),
		timeEntryId: text("time_entry_id"),
		expenseId: text("expense_id"),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("invoice_line_sources_organisation_id_id_unique").on(
			table.organisationId,
			table.id,
		),
		uniqueIndex("invoice_line_sources_organisation_id_time_entry_id_unique").on(
			table.organisationId,
			table.timeEntryId,
		),
		uniqueIndex("invoice_line_sources_organisation_id_expense_id_unique").on(
			table.organisationId,
			table.expenseId,
		),
		index("invoice_line_sources_organisation_id_line_id_idx").on(
			table.organisationId,
			table.lineId,
		),
		foreignKey({
			name: "invoice_line_sources_line_fk",
			columns: [table.organisationId, table.lineId],
			foreignColumns: [invoiceLines.organisationId, invoiceLines.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "invoice_line_sources_time_entry_fk",
			columns: [table.organisationId, table.timeEntryId],
			foreignColumns: [timeEntries.organisationId, timeEntries.id],
		}),
		foreignKey({
			name: "invoice_line_sources_expense_fk",
			columns: [table.organisationId, table.expenseId],
			foreignColumns: [expenses.organisationId, expenses.id],
		}),
		check(
			"invoice_line_sources_entry_or_expense",
			sql`(${table.timeEntryId} IS NULL) <> (${table.expenseId} IS NULL)`,
		),
	],
);

/**
 * Money received against an invoice, or a part of it written off (B11), in the
 * invoice's currency. A write-off has no method. Payments do not go with their
 * invoice: an invoice with payments is voided, never deleted.
 */
export const payments = sqliteTable(
	"payments",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		invoiceId: text("invoice_id").notNull(),
		/** `payment` or `write_off`. */
		kind: text("kind").notNull(),
		amountMinor: integer("amount_minor").notNull(),
		paidOn: text("paid_on").notNull(),
		/** `bank_transfer`, `card`, `cash`, `cheque` or `other`; null for a write-off. */
		method: text("method"),
		note: text("note"),
		recordedBy: text("recorded_by")
			.notNull()
			.references(() => users.id),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("payments_organisation_id_id_unique").on(table.organisationId, table.id),
		index("payments_organisation_id_invoice_id_idx").on(table.organisationId, table.invoiceId),
		index("payments_organisation_id_paid_on_idx").on(table.organisationId, table.paidOn),
		foreignKey({
			name: "payments_invoice_fk",
			columns: [table.organisationId, table.invoiceId],
			foreignColumns: [invoices.organisationId, invoices.id],
		}),
		check("payments_kind_known", sql`${table.kind} IN ('payment', 'write_off')`),
		check("payments_amount_positive", sql`${table.amountMinor} > 0`),
		check(
			"payments_method_known",
			sql`${table.method} IS NULL OR (${table.kind} = 'payment' AND ${table.method} IN ('bank_transfer', 'card', 'cash', 'cheque', 'other'))`,
		),
	],
);

/**
 * A priced offer to a client (B12), numbered in the organisation's own
 * sequence. The client accepts or declines it; an accepted estimate becomes a
 * draft invoice, which `invoiceId` names. Its arithmetic is the invoice's.
 */
export const estimates = sqliteTable(
	"estimates",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		number: text("number").notNull(),
		clientId: text("client_id").notNull(),
		/** `draft`, `sent`, `accepted` or `declined`. */
		status: text("status").notNull().default("draft"),
		currency: text("currency").notNull(),
		issuedOn: text("issued_on").notNull(),
		poNumber: text("po_number"),
		subject: text("subject"),
		notes: text("notes"),
		discountBasisPoints: integer("discount_basis_points").notNull().default(0),
		subtotalMinor: integer("subtotal_minor").notNull().default(0),
		discountMinor: integer("discount_minor").notNull().default(0),
		taxMinor: integer("tax_minor").notNull().default(0),
		totalMinor: integer("total_minor").notNull().default(0),
		sentAt: integer("sent_at", { mode: "timestamp_ms" }),
		/** When the client accepted or declined it. */
		decidedAt: integer("decided_at", { mode: "timestamp_ms" }),
		invoiceId: text("invoice_id"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	// The return type is written out because `invoices` and `estimates` name
	// each other; without it TypeScript would infer each table from the other.
	(table): SQLiteTableExtraConfigValue[] => [
		uniqueIndex("estimates_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("estimates_organisation_id_number_unique").on(table.organisationId, table.number),
		index("estimates_organisation_id_client_id_issued_on_idx").on(
			table.organisationId,
			table.clientId,
			table.issuedOn,
		),
		foreignKey({
			name: "estimates_client_fk",
			columns: [table.organisationId, table.clientId],
			foreignColumns: [clients.organisationId, clients.id],
		}),
		foreignKey({
			name: "estimates_invoice_fk",
			columns: [table.organisationId, table.invoiceId],
			foreignColumns: [invoices.organisationId, invoices.id],
		}),
		check(
			"estimates_status_known",
			sql`${table.status} IN ('draft', 'sent', 'accepted', 'declined')`,
		),
		check("estimates_currency_code", isCurrencyCode(table.currency)),
		check(
			"estimates_discount_in_range",
			sql`${table.discountBasisPoints} >= 0 AND ${table.discountBasisPoints} <= 10000 AND ${table.discountMinor} >= 0`,
		),
	],
);

/** One line of an estimate (B12), in the estimate's currency. It goes with its estimate. */
export const estimateLines = sqliteTable(
	"estimate_lines",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		estimateId: text("estimate_id").notNull(),
		/** The line's place on the estimate, from 0. */
		position: integer("position").notNull(),
		description: text("description").notNull(),
		quantityMilli: integer("quantity_milli").notNull(),
		unitPriceMinor: integer("unit_price_minor").notNull(),
		amountMinor: integer("amount_minor").notNull(),
		taxId: text("tax_id"),
		secondTaxId: text("second_tax_id"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("estimate_lines_organisation_id_id_unique").on(table.organisationId, table.id),
		index("estimate_lines_organisation_id_estimate_id_position_idx").on(
			table.organisationId,
			table.estimateId,
			table.position,
		),
		foreignKey({
			name: "estimate_lines_estimate_fk",
			columns: [table.organisationId, table.estimateId],
			foreignColumns: [estimates.organisationId, estimates.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "estimate_lines_tax_fk",
			columns: [table.organisationId, table.taxId],
			foreignColumns: [taxes.organisationId, taxes.id],
		}),
		foreignKey({
			name: "estimate_lines_second_tax_fk",
			columns: [table.organisationId, table.secondTaxId],
			foreignColumns: [taxes.organisationId, taxes.id],
		}),
		check("estimate_lines_position_not_negative", sql`${table.position} >= 0`),
		check(
			"estimate_lines_second_tax_after_first",
			sql`${table.secondTaxId} IS NULL OR (${table.taxId} IS NOT NULL AND ${table.secondTaxId} <> ${table.taxId})`,
		),
	],
);

/**
 * A template that makes an invoice for a client on a schedule (B13): monthly,
 * quarterly or yearly from `startsOn`, until `endsOn` or until it is stopped.
 * A day past the end of a short month becomes that month's last day. It makes
 * a draft, or sends the invoice when `sendAutomatically` is on.
 */
export const recurringInvoices = sqliteTable(
	"recurring_invoices",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		clientId: text("client_id").notNull(),
		/** `monthly`, `quarterly` or `yearly`. */
		frequency: text("frequency").notNull(),
		startsOn: text("starts_on").notNull(),
		/** The last day an invoice may be made on; null for no end. */
		endsOn: text("ends_on"),
		nextIssueOn: text("next_issue_on").notNull(),
		sendAutomatically: integer("send_automatically", { mode: "boolean" }).notNull().default(false),
		/** Whether each invoice also bills the client's uninvoiced time. */
		includeUninvoicedTime: integer("include_uninvoiced_time", { mode: "boolean" })
			.notNull()
			.default(false),
		currency: text("currency").notNull(),
		paymentTermsDays: integer("payment_terms_days").notNull().default(30),
		subject: text("subject"),
		notes: text("notes"),
		/** Null while the schedule runs. */
		stoppedAt: integer("stopped_at", { mode: "timestamp_ms" }),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("recurring_invoices_organisation_id_id_unique").on(table.organisationId, table.id),
		// Read across organisations by the scheduled job that issues the day's invoices.
		index("recurring_invoices_next_issue_on_idx").on(table.nextIssueOn),
		index("recurring_invoices_organisation_id_client_id_idx").on(
			table.organisationId,
			table.clientId,
		),
		foreignKey({
			name: "recurring_invoices_client_fk",
			columns: [table.organisationId, table.clientId],
			foreignColumns: [clients.organisationId, clients.id],
		}),
		check(
			"recurring_invoices_frequency_known",
			sql`${table.frequency} IN ('monthly', 'quarterly', 'yearly')`,
		),
		check(
			"recurring_invoices_ends_on_or_after_start",
			sql`${table.endsOn} IS NULL OR ${table.endsOn} >= ${table.startsOn}`,
		),
		check("recurring_invoices_currency_code", isCurrencyCode(table.currency)),
		check("recurring_invoices_payment_terms_not_negative", sql`${table.paymentTermsDays} >= 0`),
	],
);

/** One line of a recurring invoice's template (B13). It goes with its template. */
export const recurringInvoiceLines = sqliteTable(
	"recurring_invoice_lines",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		recurringInvoiceId: text("recurring_invoice_id").notNull(),
		/** The line's place on the invoice, from 0. */
		position: integer("position").notNull(),
		description: text("description").notNull(),
		quantityMilli: integer("quantity_milli").notNull(),
		unitPriceMinor: integer("unit_price_minor").notNull(),
		taxId: text("tax_id"),
		secondTaxId: text("second_tax_id"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("recurring_invoice_lines_organisation_id_id_unique").on(
			table.organisationId,
			table.id,
		),
		index("recurring_invoice_lines_organisation_id_recurring_invoice_id_idx").on(
			table.organisationId,
			table.recurringInvoiceId,
			table.position,
		),
		foreignKey({
			name: "recurring_invoice_lines_recurring_invoice_fk",
			columns: [table.organisationId, table.recurringInvoiceId],
			foreignColumns: [recurringInvoices.organisationId, recurringInvoices.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "recurring_invoice_lines_tax_fk",
			columns: [table.organisationId, table.taxId],
			foreignColumns: [taxes.organisationId, taxes.id],
		}),
		foreignKey({
			name: "recurring_invoice_lines_second_tax_fk",
			columns: [table.organisationId, table.secondTaxId],
			foreignColumns: [taxes.organisationId, taxes.id],
		}),
		check("recurring_invoice_lines_position_not_negative", sql`${table.position} >= 0`),
		check(
			"recurring_invoice_lines_second_tax_after_first",
			sql`${table.secondTaxId} IS NULL OR (${table.taxId} IS NOT NULL AND ${table.secondTaxId} <> ${table.taxId})`,
		),
	],
);

/**
 * Money a client pays in advance (B13), for the client or for one of its
 * projects. A paid funds invoice adds to the balance and a time invoice may
 * draw on it; the balance never goes below 0. `retainerMovements` holds every
 * change.
 */
export const retainers = sqliteTable(
	"retainers",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		clientId: text("client_id").notNull(),
		projectId: text("project_id"),
		currency: text("currency").notNull(),
		balanceMinor: integer("balance_minor").notNull().default(0),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("retainers_organisation_id_id_unique").on(table.organisationId, table.id),
		// One retainer per client, or per client and project: one index for
		// each, as a unique index treats every null as different from every other.
		uniqueIndex("retainers_client_unique")
			.on(table.organisationId, table.clientId)
			.where(sql`${table.projectId} IS NULL`),
		uniqueIndex("retainers_client_project_unique").on(
			table.organisationId,
			table.clientId,
			table.projectId,
		),
		foreignKey({
			name: "retainers_client_fk",
			columns: [table.organisationId, table.clientId],
			foreignColumns: [clients.organisationId, clients.id],
		}),
		foreignKey({
			name: "retainers_project_fk",
			columns: [table.organisationId, table.projectId],
			foreignColumns: [projects.organisationId, projects.id],
		}),
		check("retainers_currency_code", isCurrencyCode(table.currency)),
		check("retainers_balance_not_negative", sql`${table.balanceMinor} >= 0`),
	],
);

/** A deposit into a retainer or a draw from it (B13), with the invoice that made it. Rows are only ever added. */
export const retainerMovements = sqliteTable(
	"retainer_movements",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		retainerId: text("retainer_id").notNull(),
		/** `deposit` or `draw`. */
		kind: text("kind").notNull(),
		amountMinor: integer("amount_minor").notNull(),
		invoiceId: text("invoice_id"),
		occurredOn: text("occurred_on").notNull(),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("retainer_movements_organisation_id_id_unique").on(table.organisationId, table.id),
		index("retainer_movements_organisation_id_retainer_id_occurred_on_idx").on(
			table.organisationId,
			table.retainerId,
			table.occurredOn,
		),
		foreignKey({
			name: "retainer_movements_retainer_fk",
			columns: [table.organisationId, table.retainerId],
			foreignColumns: [retainers.organisationId, retainers.id],
		}),
		foreignKey({
			name: "retainer_movements_invoice_fk",
			columns: [table.organisationId, table.invoiceId],
			foreignColumns: [invoices.organisationId, invoices.id],
		}),
		check("retainer_movements_kind_known", sql`${table.kind} IN ('deposit', 'draw')`),
		check("retainer_movements_amount_positive", sql`${table.amountMinor} > 0`),
	],
);

/** A value an activity record keeps for a field: never free text a person wrote (B17). */
export type ActivityValue = string | number | boolean | null;

/**
 * What an activity record says changed: the fields' values before and after.
 * A created record has only `after`, a deleted one only `before`. A changed
 * description is recorded as a marker, such as `{ description: "changed" }`,
 * never its text.
 */
export interface ActivitySummary {
	before?: Record<string, ActivityValue>;
	after?: Record<string, ActivityValue>;
}

/**
 * One thing that happened in the organisation (B17): who did it (`actorId`,
 * null for the system), from where (`source`), what (`action`, such as
 * `time_entry.created`), to which row (`subjectType`, `subjectId`), and whose
 * record that row is (`ownerId`, such as the entry's person; null for
 * organisation-level things), which is what a manager's and a member's view of
 * the log is limited by. Kept 730 days. Rows are only ever added: migration
 * 0008 adds a trigger refusing an UPDATE, so `actorId` is not set to null when
 * an account goes. `subjectId` and `ownerId` are not references, so a record
 * outlives what it is about.
 */
export const activityRecords = sqliteTable(
	"activity_records",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		actorId: text("actor_id").references(() => users.id),
		/** `web`, `api`, `import` or `system`. */
		source: text("source").notNull().default("web"),
		action: text("action").notNull(),
		subjectType: text("subject_type").notNull(),
		subjectId: text("subject_id").notNull(),
		ownerId: text("owner_id"),
		summary: text("summary", { mode: "json" }).$type<ActivitySummary>().notNull(),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("activity_records_organisation_id_id_unique").on(table.organisationId, table.id),
		index("activity_records_organisation_id_created_at_idx").on(
			table.organisationId,
			table.createdAt,
		),
		index("activity_records_organisation_id_subject_idx").on(
			table.organisationId,
			table.subjectType,
			table.subjectId,
		),
		index("activity_records_organisation_id_owner_id_created_at_idx").on(
			table.organisationId,
			table.ownerId,
			table.createdAt,
		),
		check(
			"activity_records_source_known",
			sql`${table.source} IN ('web', 'api', 'import', 'system')`,
		),
	],
);

/**
 * A report view saved under a name by one member (B18): `query` is the
 * report's search string, rerun against the day's data when it is opened. It
 * goes with its owner's membership. A shared report is shown to the people in
 * `savedReportShares`, each seeing only the rows their own role allows.
 */
export const savedReports = sqliteTable(
	"saved_reports",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		ownerId: text("owner_id").notNull(),
		name: text("name").notNull(),
		query: text("query").notNull(),
		shared: integer("shared", { mode: "boolean" }).notNull().default(false),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("saved_reports_organisation_id_id_unique").on(table.organisationId, table.id),
		index("saved_reports_organisation_id_owner_id_idx").on(table.organisationId, table.ownerId),
		foreignKey({
			name: "saved_reports_owner_membership_fk",
			columns: [table.organisationId, table.ownerId],
			foreignColumns: [memberships.organisationId, memberships.userId],
		}).onDelete("cascade"),
	],
);

/** A member a saved report is shared with, to view or to edit (B18). It goes with the report or the membership. */
export const savedReportShares = sqliteTable(
	"saved_report_shares",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		reportId: text("report_id").notNull(),
		userId: text("user_id").notNull(),
		canEdit: integer("can_edit", { mode: "boolean" }).notNull().default(false),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("saved_report_shares_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("saved_report_shares_report_id_user_id_unique").on(table.reportId, table.userId),
		index("saved_report_shares_organisation_id_user_id_idx").on(table.organisationId, table.userId),
		foreignKey({
			name: "saved_report_shares_report_fk",
			columns: [table.organisationId, table.reportId],
			foreignColumns: [savedReports.organisationId, savedReports.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "saved_report_shares_membership_fk",
			columns: [table.organisationId, table.userId],
			foreignColumns: [memberships.organisationId, memberships.userId],
		}).onDelete("cascade"),
	],
);

/**
 * A project or a person one member pinned to the top of their own lists
 * (TS-122, S2-09; docs/decisions.md entry 65): Projects and Track time's
 * picker for a project, Team for a person. Each row is one of the two, never
 * both. It is the pinner's alone, and goes with their membership, the
 * project, or the pinned person's membership.
 */
export const pins = sqliteTable(
	"pins",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		userId: text("user_id").notNull(),
		projectId: text("project_id"),
		personId: text("person_id"),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("pins_organisation_id_user_id_project_id_unique").on(
			table.organisationId,
			table.userId,
			table.projectId,
		),
		uniqueIndex("pins_organisation_id_user_id_person_id_unique").on(
			table.organisationId,
			table.userId,
			table.personId,
		),
		index("pins_organisation_id_project_id_idx").on(table.organisationId, table.projectId),
		index("pins_organisation_id_person_id_idx").on(table.organisationId, table.personId),
		foreignKey({
			name: "pins_membership_fk",
			columns: [table.organisationId, table.userId],
			foreignColumns: [memberships.organisationId, memberships.userId],
		}).onDelete("cascade"),
		foreignKey({
			name: "pins_project_fk",
			columns: [table.organisationId, table.projectId],
			foreignColumns: [projects.organisationId, projects.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "pins_person_fk",
			columns: [table.organisationId, table.personId],
			foreignColumns: [memberships.organisationId, memberships.userId],
		}).onDelete("cascade"),
		check("pins_one_of", sql`(${table.projectId} IS NULL) <> (${table.personId} IS NULL)`),
	],
);

/**
 * A token for the public API (B20). The token is shown once; only its keyed
 * hash is kept (`app/integrations/tokens.server.ts`), with its first eight
 * characters as `prefix` so a list can tell tokens apart. `scopes` is what it
 * may do.
 */
export const apiTokens = sqliteTable(
	"api_tokens",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		tokenHash: text("token_hash").notNull(),
		prefix: text("prefix").notNull(),
		scopes: text("scopes", { mode: "json" }).$type<string[]>().notNull(),
		createdBy: text("created_by")
			.notNull()
			.references(() => users.id),
		lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
		/** Null for a token that does not expire. */
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
		/** Null until the token is revoked. */
		revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("api_tokens_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("api_tokens_token_hash_unique").on(table.tokenHash),
		check("api_tokens_prefix_length", sql`length(${table.prefix}) = 8`),
	],
);

/**
 * An address told about events in the organisation (B20), such as
 * `time_entry.created`. Its signing secret is never stored: it is derived from
 * the Worker's key, the webhook's id and `secretVersion`, and only its hash is
 * kept. `failures` counts the deliveries that failed in a row.
 */
export const webhooks = sqliteTable(
	"webhooks",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		url: text("url").notNull(),
		events: text("events", { mode: "json" }).$type<string[]>().notNull(),
		secretHash: text("secret_hash").notNull(),
		secretVersion: integer("secret_version").notNull().default(1),
		createdBy: text("created_by")
			.notNull()
			.references(() => users.id),
		active: integer("active", { mode: "boolean" }).notNull().default(true),
		lastDeliveredAt: integer("last_delivered_at", { mode: "timestamp_ms" }),
		/** The HTTP status of the last delivery. */
		lastStatus: integer("last_status"),
		failures: integer("failures").notNull().default(0),
		/**
		 * Whether a delivery about an entry carries its description (TS-087). Off
		 * unless chosen when the webhook is added: a description is a person's own
		 * words.
		 */
		includeDescriptions: integer("include_descriptions", { mode: "boolean" })
			.notNull()
			.default(false),
		/**
		 * The id of the last activity record the webhook was considered for
		 * (TS-087). Records are UUIDv7, so a later one has a greater id; the
		 * dispatcher reads those after it.
		 */
		cursor: text("cursor"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("webhooks_organisation_id_id_unique").on(table.organisationId, table.id),
		check("webhooks_secret_version_positive", sql`${table.secretVersion} >= 1`),
		check("webhooks_failures_not_negative", sql`${table.failures} >= 0`),
	],
);

/**
 * One event sent, or to be sent, to a webhook (TS-087): the body exactly as it
 * is posted, how many times it was tried, when it is tried next and what the
 * receiver last answered. `pending` until a 2xx answer makes it `delivered`;
 * `failed` once every attempt has been used. One per webhook and activity
 * record, so a dispatcher that runs twice sends nothing twice.
 */
export const webhookDeliveries = sqliteTable(
	"webhook_deliveries",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		webhookId: text("webhook_id").notNull(),
		/** The event, such as `time_entry.created`, or `ping` for a test delivery. */
		event: text("event").notNull(),
		/** The activity record it reports; null for a test delivery. */
		activityId: text("activity_id"),
		payload: text("payload").notNull(),
		/** `pending`, `delivered` or `failed`. */
		status: text("status").notNull().default("pending"),
		attempts: integer("attempts").notNull().default(0),
		/** When it is tried next; null once delivered or failed. */
		nextAttemptAt: integer("next_attempt_at", { mode: "timestamp_ms" }),
		/** The receiver's HTTP status at the last attempt; null when none answered. */
		lastStatus: integer("last_status"),
		/** Why the last attempt failed without a status: `timeout` or `network`. */
		lastError: text("last_error"),
		deliveredAt: integer("delivered_at", { mode: "timestamp_ms" }),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("webhook_deliveries_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("webhook_deliveries_webhook_id_activity_id_unique").on(
			table.webhookId,
			table.activityId,
		),
		index("webhook_deliveries_status_next_attempt_at_idx").on(table.status, table.nextAttemptAt),
		index("webhook_deliveries_organisation_id_webhook_id_created_at_idx").on(
			table.organisationId,
			table.webhookId,
			table.createdAt,
		),
		foreignKey({
			name: "webhook_deliveries_webhook_fk",
			columns: [table.organisationId, table.webhookId],
			foreignColumns: [webhooks.organisationId, webhooks.id],
		}).onDelete("cascade"),
		check(
			"webhook_deliveries_status_known",
			sql`${table.status} IN ('pending', 'delivered', 'failed')`,
		),
		check("webhook_deliveries_attempts_not_negative", sql`${table.attempts} >= 0`),
	],
);

/**
 * One CSV import (B19): previewed first, then imported, and perhaps reverted,
 * which deletes exactly the entries whose `importId` names it.
 */
export const importJobs = sqliteTable(
	"import_jobs",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		/** `time`, `clients`, `projects` or `expenses`. */
		kind: text("kind").notNull(),
		/** `previewed`, `imported`, `reverted` or `failed`. */
		status: text("status").notNull().default("previewed"),
		fileName: text("file_name").notNull(),
		rowCount: integer("row_count").notNull().default(0),
		importedCount: integer("imported_count").notNull().default(0),
		skippedCount: integer("skipped_count").notNull().default(0),
		/**
		 * The uploaded file's text while the import is previewed (TS-076), so the
		 * mapping and the preview are worked out from the one file. Emptied once
		 * it is imported: the entries hold what it said.
		 */
		source: text("source"),
		/** Which column of the file holds each field, by the field's name. */
		mapping: text("mapping", { mode: "json" }).$type<Record<string, string>>(),
		/** The rows that were not imported, by line, with why; never their notes. */
		skipped: text("skipped", { mode: "json" }).$type<{ line: number; reason: string }[]>(),
		createdBy: text("created_by")
			.notNull()
			.references(() => users.id),
		importedAt: integer("imported_at", { mode: "timestamp_ms" }),
		revertedAt: integer("reverted_at", { mode: "timestamp_ms" }),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("import_jobs_organisation_id_id_unique").on(table.organisationId, table.id),
		index("import_jobs_organisation_id_created_at_idx").on(table.organisationId, table.createdAt),
		check(
			"import_jobs_kind_known",
			sql`${table.kind} IN ('time', 'clients', 'projects', 'expenses')`,
		),
		check(
			"import_jobs_status_known",
			sql`${table.status} IN ('previewed', 'imported', 'reverted', 'failed')`,
		),
		check(
			"import_jobs_counts_not_negative",
			sql`${table.rowCount} >= 0 AND ${table.importedCount} >= 0 AND ${table.skippedCount} >= 0`,
		),
	],
);

/**
 * One CSV import of people (TS-108, docs/decisions.md entry 72): a dry run
 * first, then imported, and perhaps reverted, which withdraws the invitations
 * it sent that are still waiting and what was to happen when they were
 * accepted. People who joined stay. A table of its own, not `import_jobs`:
 * that table's kind check names the time import's kinds, and changing it
 * would mean making the live table again.
 */
export const peopleImports = sqliteTable(
	"people_imports",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		/** `previewed`, `imported` or `reverted`. */
		status: text("status").notNull().default("previewed"),
		fileName: text("file_name").notNull(),
		rowCount: integer("row_count").notNull().default(0),
		importedCount: integer("imported_count").notNull().default(0),
		skippedCount: integer("skipped_count").notNull().default(0),
		/** The uploaded file's text while it is a dry run; emptied once it is imported. */
		source: text("source"),
		/** Which column of the file holds each field, by the field's name. */
		mapping: text("mapping", { mode: "json" }).$type<Record<string, string>>(),
		/** The rows that were not sent, by line, with why. */
		skipped: text("skipped", { mode: "json" }).$type<{ line: number; reason: string }[]>(),
		createdBy: text("created_by")
			.notNull()
			.references(() => users.id),
		importedAt: integer("imported_at", { mode: "timestamp_ms" }),
		revertedAt: integer("reverted_at", { mode: "timestamp_ms" }),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("people_imports_organisation_id_id_unique").on(table.organisationId, table.id),
		index("people_imports_organisation_id_created_at_idx").on(
			table.organisationId,
			table.createdAt,
		),
		check(
			"people_imports_status_known",
			sql`${table.status} IN ('previewed', 'imported', 'reverted')`,
		),
		check(
			"people_imports_counts_not_negative",
			sql`${table.rowCount} >= 0 AND ${table.importedCount} >= 0 AND ${table.skippedCount} >= 0`,
		),
	],
);

/**
 * One CSV set-up import (TS-115c, decision 75): projects, work packages and
 * people's assignments to project teams, matched by code. A dry run first,
 * then imported, and perhaps reverted, which takes away the assignments it
 * made (`project_members.source_id`) and the work packages and projects it
 * made, unless time has been tracked to them since. A table of its own, as
 * `people_imports` is, for `import_jobs`' kind check.
 */
export const setupImports = sqliteTable(
	"setup_imports",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		/** `previewed`, `imported` or `reverted`. */
		status: text("status").notNull().default("previewed"),
		fileName: text("file_name").notNull(),
		rowCount: integer("row_count").notNull().default(0),
		importedCount: integer("imported_count").notNull().default(0),
		skippedCount: integer("skipped_count").notNull().default(0),
		/** The uploaded file's text while it is a dry run; emptied once it is imported. */
		source: text("source"),
		/** Which column of the file holds each field, by the field's name. */
		mapping: text("mapping", { mode: "json" }).$type<Record<string, string>>(),
		/** The rows that were not imported, by line, with why. */
		skipped: text("skipped", { mode: "json" }).$type<{ line: number; reason: string }[]>(),
		/** The ids of the projects and work packages it made, which a revert takes away. */
		created: text("created", { mode: "json" }).$type<{
			projects: string[];
			workPackages: string[];
		}>(),
		createdBy: text("created_by")
			.notNull()
			.references(() => users.id),
		importedAt: integer("imported_at", { mode: "timestamp_ms" }),
		revertedAt: integer("reverted_at", { mode: "timestamp_ms" }),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("setup_imports_organisation_id_id_unique").on(table.organisationId, table.id),
		index("setup_imports_organisation_id_created_at_idx").on(table.organisationId, table.createdAt),
		check(
			"setup_imports_status_known",
			sql`${table.status} IN ('previewed', 'imported', 'reverted')`,
		),
		check(
			"setup_imports_counts_not_negative",
			sql`${table.rowCount} >= 0 AND ${table.importedCount} >= 0 AND ${table.skippedCount} >= 0`,
		),
	],
);

/**
 * What is to happen when an invitation sent with others is accepted (TS-108,
 * docs/decisions.md entry 72): an invitation from "Invite many" or from a
 * people import, one row each. The person joins `teamId`; the member at
 * `managerEmail` then manages that team; and `scheduleId` is theirs from
 * `startsOn`, or from the day they join if that is later. `name` is the name
 * the import gave, which becomes the person's own when they join if their
 * account has none. The team and the schedule are looked for again when the
 * person joins, so one deleted since is simply not applied.
 *
 * The invitation's email waits here (`mailState`) and the scheduled work sends
 * it a few a minute, within the day's cap on mail (`app/platform/limits.ts`).
 * The row goes with its invitation, and with its import.
 */
export const invitationPlans = sqliteTable(
	"invitation_plans",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		invitationId: text("invitation_id")
			.notNull()
			.references(() => invitations.id, { onDelete: "cascade" }),
		/** The people import that sent it; null for "Invite many". */
		importId: text("import_id"),
		name: text("name"),
		teamId: text("team_id"),
		/** The address of the person who is to manage `teamId`, in lower case. */
		managerEmail: text("manager_email"),
		scheduleId: text("schedule_id"),
		/** The day `scheduleId` starts for them, `YYYY-MM-DD`. */
		startsOn: text("starts_on"),
		/** Who sent it: the person the changes made when it is accepted are recorded as. */
		createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
		/** `waiting`, `sending`, `sent`, or `withdrawn` when it was cancelled before it went. */
		mailState: text("mail_state").notNull().default("waiting"),
		/** When the email was taken to be sent, then when it was sent. */
		mailedAt: integer("mailed_at", { mode: "timestamp_ms" }),
		/** When it was accepted and the plan applied. */
		appliedAt: integer("applied_at", { mode: "timestamp_ms" }),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("invitation_plans_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("invitation_plans_invitation_id_unique").on(table.invitationId),
		index("invitation_plans_organisation_id_import_id_idx").on(
			table.organisationId,
			table.importId,
		),
		index("invitation_plans_mail_state_mailed_at_idx").on(table.mailState, table.mailedAt),
		foreignKey({
			name: "invitation_plans_import_fk",
			columns: [table.organisationId, table.importId],
			foreignColumns: [peopleImports.organisationId, peopleImports.id],
		}).onDelete("cascade"),
		check(
			"invitation_plans_mail_state_known",
			sql`${table.mailState} IN ('waiting', 'sending', 'sent', 'withdrawn')`,
		),
	],
);

/**
 * An assignment a set-up import (TS-115d, docs/decisions.md entry 77) made for
 * a person who is invited and has not joined yet: they are to be on
 * `projectId`'s team as `role` from `startsOn` to `endsOn` once they accept
 * `invitationId`. A person with no account has no `users` row, so the
 * assignment cannot be a `project_members` row yet. When the invitation is
 * accepted each row becomes one (`source_kind` `import`, `source_id` the
 * import) and is deleted; one that now overlaps or whose project is archived
 * is skipped and recorded instead. It goes with its invitation, its project or
 * its import; a revert deletes it.
 */
export const invitationAssignments = sqliteTable(
	"invitation_assignments",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		invitationId: text("invitation_id")
			.notNull()
			.references(() => invitations.id, { onDelete: "cascade" }),
		projectId: text("project_id").notNull(),
		/** `member` or `delivery_manager`. */
		role: text("role").notNull().default("member"),
		startsOn: text("starts_on").notNull(),
		endsOn: text("ends_on"),
		setupImportId: text("setup_import_id").notNull(),
		/** Who imported it: the person the assignment is recorded as made by when it is applied. */
		createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("invitation_assignments_organisation_id_id_unique").on(
			table.organisationId,
			table.id,
		),
		index("invitation_assignments_invitation_id_idx").on(table.invitationId),
		index("invitation_assignments_organisation_id_setup_import_id_idx").on(
			table.organisationId,
			table.setupImportId,
		),
		foreignKey({
			name: "invitation_assignments_project_fk",
			columns: [table.organisationId, table.projectId],
			foreignColumns: [projects.organisationId, projects.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "invitation_assignments_setup_import_fk",
			columns: [table.organisationId, table.setupImportId],
			foreignColumns: [setupImports.organisationId, setupImports.id],
		}).onDelete("cascade"),
		check(
			"invitation_assignments_role_known",
			sql`${table.role} IN ('member', 'delivery_manager')`,
		),
		check(
			"invitation_assignments_starts_on_is_a_day",
			sql`date(${table.startsOn}) IS ${table.startsOn}`,
		),
		check(
			"invitation_assignments_ends_on_is_a_day",
			sql`${table.endsOn} IS NULL OR (date(${table.endsOn}) IS ${table.endsOn} AND ${table.endsOn} >= ${table.startsOn})`,
		),
	],
);

/**
 * A secret calendar (ICS) address listing approved leave (B3): a person's
 * own, or a team's for its manager. Only the token's hash is kept; revoking it
 * makes the address answer 404. It goes with the membership or the team.
 */
export const calendarFeeds = sqliteTable(
	"calendar_feeds",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		userId: text("user_id").notNull(),
		/** `person` or `team`. */
		kind: text("kind").notNull(),
		teamId: text("team_id"),
		/** Whether a person's own feed carries their entries as well as their approved leave (TS-089). */
		includeEntries: integer("include_entries", { mode: "boolean" }).notNull().default(false),
		tokenHash: text("token_hash").notNull(),
		revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("calendar_feeds_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("calendar_feeds_token_hash_unique").on(table.tokenHash),
		index("calendar_feeds_organisation_id_user_id_idx").on(table.organisationId, table.userId),
		foreignKey({
			name: "calendar_feeds_membership_fk",
			columns: [table.organisationId, table.userId],
			foreignColumns: [memberships.organisationId, memberships.userId],
		}).onDelete("cascade"),
		foreignKey({
			name: "calendar_feeds_team_fk",
			columns: [table.organisationId, table.teamId],
			foreignColumns: [teams.organisationId, teams.id],
		}).onDelete("cascade"),
		check("calendar_feeds_kind_known", sql`${table.kind} IN ('person', 'team')`),
		check(
			"calendar_feeds_team_for_team_kind",
			sql`(${table.kind} = 'team') = (${table.teamId} IS NOT NULL)`,
		),
	],
);

/**
 * A request to work beyond what the organisation allows freely (TS-090):
 * `overtime`, more than a working day's expected hours, or `weekend`, time on
 * a day the working week does not work. It covers a first to a last local
 * day, both included, at up to `minutesPerDay` on each day it applies to. It
 * is decided as leave is: `status` and the columns of the decision mean what
 * they mean on `leave_requests`. The person is referred to by their account,
 * not their membership, so a request stays when they leave, as a record of
 * overtime approved (TS-150, decision 86).
 */
export const workRequests = sqliteTable(
	"work_requests",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		/** `overtime`, `weekend`, or `holiday`: work on a public holiday (decision 52). */
		kind: text("kind").notNull(),
		startsOn: text("starts_on").notNull(),
		endsOn: text("ends_on").notNull(),
		minutesPerDay: integer("minutes_per_day").notNull(),
		/** Why, in the person's words. */
		reason: text("reason"),
		/** `pending`, `approved`, `refused`, `withdrawn` or `cancelled`. */
		status: text("status").notNull(),
		decidedBy: text("decided_by").references(() => users.id),
		decidedAt: integer("decided_at", { mode: "timestamp_ms" }),
		comment: text("comment"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("work_requests_organisation_id_id_unique").on(table.organisationId, table.id),
		index("work_requests_organisation_id_user_id_starts_on_idx").on(
			table.organisationId,
			table.userId,
			table.startsOn,
		),
		index("work_requests_organisation_id_status_starts_on_idx").on(
			table.organisationId,
			table.status,
			table.startsOn,
		),
		check("work_requests_kind_known", sql`${table.kind} IN ('overtime', 'weekend', 'holiday')`),
		check(
			"work_requests_status_known",
			sql`${table.status} IN ('pending', 'approved', 'refused', 'withdrawn', 'cancelled')`,
		),
		check("work_requests_ends_on_or_after_start", sql`${table.endsOn} >= ${table.startsOn}`),
		check("work_requests_minutes_in_range", sql`${table.minutesPerDay} BETWEEN 1 AND 1440`),
	],
);

/**
 * The organisation's timesheet rules for days from `effective_from`, a local
 * date, until its next version (TR-10, decision 53): a change of the rules
 * applies from the day it names, never to the days before it. A day before
 * the first version takes the rules the organisation's own columns hold.
 */
export const timesheetRuleVersions = sqliteTable(
	"timesheet_rule_versions",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		effectiveFrom: text("effective_from").notNull(),
		overtimePolicy: text("overtime_policy").notNull(),
		nonWorkingDays: text("non_working_days").notNull(),
		overtimeDayCapMinutes: integer("overtime_day_cap_minutes"),
		overtimeWeekCapMinutes: integer("overtime_week_cap_minutes"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("timesheet_rule_versions_organisation_id_id_unique").on(
			table.organisationId,
			table.id,
		),
		uniqueIndex("timesheet_rule_versions_organisation_id_effective_from_unique").on(
			table.organisationId,
			table.effectiveFrom,
		),
		check(
			"timesheet_rule_versions_overtime_policy_known",
			sql`${table.overtimePolicy} IN ('none', 'allowed', 'approval')`,
		),
		check(
			"timesheet_rule_versions_non_working_days_known",
			sql`${table.nonWorkingDays} IN ('overtime', 'none')`,
		),
	],
);

// The platform console (TS-099): the layer above every organisation, open to
// the addresses in `PLATFORM_OWNERS` after a fresh emailed code. Its own
// tables hold no organisation's data; `support_grants` is the organisation's,
// and reached through `organisationScope`.

/**
 * A platform owner's step-up for one session: the code emailed to them, kept as
 * a keyed hash, and when it was proved. It goes with the session, so each new
 * session asks for a new code.
 */
export const platformStepUps = sqliteTable("platform_step_ups", {
	sessionId: text("session_id")
		.primaryKey()
		.references(() => sessions.id, { onDelete: "cascade" }),
	userId: text("user_id")
		.notNull()
		.references(() => users.id, { onDelete: "cascade" }),
	/** The waiting code, as a keyed hash; null once it is used or before one is sent. */
	codeHash: text("code_hash"),
	codeExpiresAt: integer("code_expires_at", { mode: "timestamp_ms" }),
	/** Wrong codes tried against the waiting code. */
	attempts: integer("attempts").notNull().default(0),
	/** Codes sent for this session. */
	sent: integer("sent").notNull().default(0),
	verifiedAt: integer("verified_at", { mode: "timestamp_ms" }),
	createdAt: createdAt(),
	updatedAt: updatedAt(),
});

/**
 * The platform's own log: every step a platform owner takes in the console,
 * with the reason they gave, and every use of support access. Never changed or
 * deleted by the application.
 */
export const platformEvents = sqliteTable(
	"platform_events",
	{
		id: id(),
		/** Who: a platform owner, or null for the system. */
		actorId: text("actor_id").references(() => users.id),
		action: text("action").notNull(),
		/** `account`, `organisation`, `mailing` or `console`. */
		subjectType: text("subject_type").notNull(),
		subjectId: text("subject_id"),
		reason: text("reason"),
		/** What the step was about, in a few named values: never an organisation's data. */
		detail: text("detail", { mode: "json" })
			.$type<Record<string, string | number | boolean | null>>()
			.notNull()
			.default(sql`'{}'`),
		createdAt: createdAt(),
	},
	(table) => [
		index("platform_events_created_at_idx").on(table.createdAt),
		index("platform_events_subject_idx").on(table.subjectType, table.subjectId),
	],
);

/**
 * Support access an organisation's owner granted the platform (TS-099): until
 * `expires_at`, or until revoked, a platform owner may read the organisation's
 * own data, and change nothing.
 */
export const supportGrants = sqliteTable(
	"support_grants",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		grantedBy: text("granted_by")
			.notNull()
			.references(() => users.id),
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
		revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
		revokedBy: text("revoked_by").references(() => users.id),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("support_grants_organisation_id_id_unique").on(table.organisationId, table.id),
		index("support_grants_organisation_id_expires_at_idx").on(
			table.organisationId,
			table.expiresAt,
		),
	],
);

/**
 * An export of everything the organisation holds (TS-126, docs/decisions.md
 * entry 71): one ZIP, made a step at a time by `app/exports/job.server.ts`
 * into an R2 multipart upload, and deleted with its row 7 days after it is
 * ready. `progress` is where the next step starts, as JSON; `parts` the parts
 * uploaded so far, which completing the upload names. A step holds the row by
 * `lease_until`, so two never run at once. An owner asks for it; deleting
 * their account empties `requested_by` and keeps the export.
 */
export const organisationExports = sqliteTable(
	"organisation_exports",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		requestedBy: text("requested_by").references(() => users.id, { onDelete: "set null" }),
		status: text("status", { enum: ["running", "ready", "failed"] })
			.notNull()
			.default("running"),
		progress: text("progress", { mode: "json" }).notNull(),
		uploadId: text("upload_id"),
		parts: text("parts", { mode: "json" })
			.$type<{ partNumber: number; etag: string }[]>()
			.notNull()
			.default(sql`'[]'`),
		size: integer("size"),
		failures: integer("failures").notNull().default(0),
		leaseUntil: integer("lease_until", { mode: "timestamp_ms" }),
		finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("organisation_exports_organisation_id_id_unique").on(
			table.organisationId,
			table.id,
		),
		index("organisation_exports_status_expires_at_idx").on(table.status, table.expiresAt),
		// One export at a time is made for an organisation: a second request while one runs fails here.
		uniqueIndex("organisation_exports_running_unique")
			.on(table.organisationId)
			.where(sql`status = 'running'`),
		check("organisation_exports_status", sql`${table.status} in ('running', 'ready', 'failed')`),
	],
);

/** One sign-in: when, and the browser's kind in two words. Kept for 90 days. */
export const signIns = sqliteTable(
	"sign_ins",
	{
		id: id(),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		/** Such as "Chrome on macOS"; never the address it came from. */
		device: text("device").notNull(),
		/** How the session was made (TS-104): `code`, `google` or `microsoft`; null before 0030. */
		method: text("method"),
		createdAt: createdAt(),
	},
	(table) => [
		index("sign_ins_user_id_created_at_idx").on(table.userId, table.createdAt),
		index("sign_ins_created_at_idx").on(table.createdAt),
	],
);

/**
 * A message to account holders (TS-099): a product announcement, to everyone
 * who has not turned them off, or the newsletter, to those who asked for it.
 */
export const mailings = sqliteTable(
	"mailings",
	{
		id: id(),
		/** `announcement` or `newsletter`. */
		kind: text("kind").notNull(),
		subject: text("subject").notNull(),
		body: text("body").notNull(),
		sentBy: text("sent_by").references(() => users.id),
		/** How many people it was addressed to when it was sent. */
		recipients: integer("recipients").notNull(),
		createdAt: createdAt(),
	},
	(table) => [
		check("mailings_kind_known", sql`${table.kind} IN ('announcement', 'newsletter')`),
		index("mailings_created_at_idx").on(table.createdAt),
	],
);

/**
 * One person's copy of a mailing, waiting until `sent_at`. The scheduled work
 * sends them a few at a time, within the day's cap.
 */
export const mailingDeliveries = sqliteTable(
	"mailing_deliveries",
	{
		mailingId: text("mailing_id")
			.notNull()
			.references(() => mailings.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		/** When it was sent, or skipped because the person had turned the mail off; null while waiting. */
		sentAt: integer("sent_at", { mode: "timestamp_ms" }),
		/** `sent` or `skipped`; null while waiting. */
		outcome: text("outcome"),
	},
	(table) => [
		primaryKey({ columns: [table.mailingId, table.userId] }),
		index("mailing_deliveries_sent_at_idx").on(table.sentAt),
	],
);

/**
 * A signed-in browser. The token is the value the session cookie carries, signed.
 *
 * `activeOrganisationId` is a field Better Auth's organization plugin requires
 * and writes when a person creates or joins an organisation. Nothing reads it:
 * the organisation of a request always comes from the request itself
 * (docs/decisions.md entry 20). It is not a foreign key, so a value left behind
 * by a deleted organisation never stands in the way of the deletion.
 */
export const sessions = sqliteTable(
	"sessions",
	{
		id: id(),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		token: text("token").notNull().unique(),
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
		ipAddress: text("ip_address"),
		userAgent: text("user_agent"),
		activeOrganisationId: text("active_organisation_id"),
		/** How the session was made (TS-104): `code`, `google` or `microsoft`; null before 0030. */
		signInMethod: text("sign_in_method"),
		/** For `google`, the Workspace domain (`hd`), null for a personal account; for `microsoft`, the tenant id (`tid`). */
		signInTenant: text("sign_in_tenant"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [index("sessions_user_id_idx").on(table.userId)],
);

/**
 * A way of signing in that belongs to a user at an identity provider. Better
 * Auth requires the table; signing in with an emailed code writes nothing to it.
 */
export const accounts = sqliteTable(
	"accounts",
	{
		id: id(),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		accountId: text("account_id").notNull(),
		providerId: text("provider_id").notNull(),
		accessToken: text("access_token"),
		refreshToken: text("refresh_token"),
		idToken: text("id_token"),
		accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp_ms" }),
		refreshTokenExpiresAt: integer("refresh_token_expires_at", { mode: "timestamp_ms" }),
		scope: text("scope"),
		password: text("password"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [index("accounts_user_id_idx").on(table.userId)],
);

/**
 * Short-lived proofs: the hash of an emailed sign-in code with its attempt
 * count.
 */
export const verifications = sqliteTable(
	"verifications",
	{
		id: id(),
		identifier: text("identifier").notNull(),
		value: text("value").notNull(),
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [index("verifications_identifier_idx").on(table.identifier)],
);

/**
 * One counter per client address and sign-in path, for the rate limit.
 * `lastRequest` is a plain number of milliseconds since the Unix epoch, not a
 * date: Better Auth compares it with `Date.now()` inside its SQL statements.
 */
export const rateLimits = sqliteTable("rate_limits", {
	id: id(),
	key: text("key").notNull().unique(),
	count: integer("count").notNull(),
	lastRequest: integer("last_request").notNull(),
});

/**
 * A person's contract with the organisation (TS-098a): what kind of worker
 * they are, from `starts_on` until `ends_on` (null while open, required for a
 * fixed term). It names the user, not the membership, so it stays after the
 * person leaves (docs/security.md, "Contracts"). Two contracts of one person
 * never overlap: the server says so first, and the triggers
 * `contracts_no_overlap_*` of `0039_contracts` refuse what a race lets
 * through. Its terms are its versions.
 */
export const contracts = sqliteTable(
	"contracts",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		/** `permanent`, `fixed_term`, `contractor`, or `irregular` (zero hours, not offered yet). */
		kind: text("kind").notNull(),
		startsOn: text("starts_on").notNull(),
		endsOn: text("ends_on"),
		/** Why it ended: `resigned`, `dismissed`, `end_of_term`, or `replaced` by the next. */
		endReason: text("end_reason"),
		/** The person's number in the payroll software, which an export matches on. */
		worksNumber: text("works_number"),
		/**
		 * Whether the days of a leave year before this, a person's first contract,
		 * count at the annual kind's allowance (TS-098b, decision 76): asked when
		 * it is given to someone who was a member before it starts. False counts
		 * them nothing, as for a starter.
		 */
		priorDaysAtAllowance: integer("prior_days_at_allowance", { mode: "boolean" })
			.notNull()
			.default(false),
		createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("contracts_organisation_id_id_unique").on(table.organisationId, table.id),
		index("contracts_organisation_id_user_id_starts_on_index").on(
			table.organisationId,
			table.userId,
			table.startsOn,
		),
		check(
			"contracts_kind_known",
			sql`${table.kind} IN ('permanent', 'fixed_term', 'contractor', 'irregular')`,
		),
		check("contracts_starts_on_is_a_day", sql`date(${table.startsOn}) IS ${table.startsOn}`),
		check(
			"contracts_ends_on_is_a_day",
			sql`${table.endsOn} IS NULL OR (date(${table.endsOn}) IS ${table.endsOn} AND ${table.endsOn} >= ${table.startsOn})`,
		),
		check(
			"contracts_fixed_term_ends",
			sql`${table.kind} <> 'fixed_term' OR ${table.endsOn} IS NOT NULL`,
		),
		check(
			"contracts_end_reason_known",
			sql`${table.endReason} IS NULL OR ${table.endReason} IN ('resigned', 'dismissed', 'end_of_term', 'replaced')`,
		),
		check(
			"contracts_works_number_length",
			sql`${table.worksNumber} IS NULL OR length(${table.worksNumber}) BETWEEN 1 AND 35`,
		),
	],
);

/**
 * A contract's terms from `effective_from` until its next version (TS-098a):
 * a change is a version from a day, and days before keep the terms they had.
 * The first is from the contract's first day. A schedule gives the person that
 * schedule from this day (a person assignment of `source_kind` `contract`);
 * none leaves their team's, role's or the organisation's. Pay is minor units
 * of `currency`; multipliers are basis points, 15000 for time and a half.
 * The carry-over columns' bounds (TS-098b), and those of time off in lieu
 * and the 48-hour opt-out (TS-098c), are CHECKs on the columns
 * themselves, written by hand in 0041 and 0047, so the table is not rebuilt.
 */
export const contractVersions = sqliteTable(
	"contract_versions",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		contractId: text("contract_id").notNull(),
		effectiveFrom: text("effective_from").notNull(),
		jobTitle: text("job_title"),
		scheduleId: text("schedule_id"),
		/** `yearly`, `hourly` or `daily`. */
		payBasis: text("pay_basis").notNull(),
		payMinor: integer("pay_minor").notNull(),
		currency: text("currency").notNull(),
		/** What recorded overtime earns: `unpaid`, `paid`, or `toil`, time off in lieu. */
		overtimePay: text("overtime_pay").notNull().default("unpaid"),
		overtimeMultiplierBp: integer("overtime_multiplier_bp"),
		/** On a day not worked or a public holiday; null means the overtime multiplier. */
		restDayMultiplierBp: integer("rest_day_multiplier_bp"),
		/** Annual leave a year for a five-day week, before pro rata; null means the kind's allowance. */
		leaveDays: integer("leave_days"),
		/**
		 * Days of annual leave left at the end of a leave year that carry into the
		 * next (TS-098b), in the person's average day; 0 carries none, as before.
		 * Read from the version in force on the year's last day it covers.
		 */
		carryOverDays: integer("carry_over_days").notNull().default(0),
		/** Days into the next leave year that carried leave lasts; null lasts to that year's end. */
		carryOverExpiresAfterDays: integer("carry_over_expires_after_days"),
		/**
		 * The cost rate an hour this version sets, in minor units of `currency`
		 * (TS-098d); null works it out from the pay. Its CHECK is the column's own, from 0046.
		 */
		costRateMinor: integer("cost_rate_minor"),
		/**
		 * Days after the day it was earned that time off in lieu expires (TS-098c,
		 * decision 83); null is the default, 90 (the owner's answer 3). Read from
		 * the version in force on the day the overtime was worked.
		 */
		toilExpiresAfterDays: integer("toil_expires_after_days"),
		/** The most time off in lieu a person may hold, in minutes; null is one week of their scheduled hours. */
		toilCapMinutes: integer("toil_cap_minutes"),
		/** The day the person signed an opt-out of the 48-hour week, or null when they have not. */
		optedOutOf48On: text("opted_out_of_48_on"),
		/**
		 * The price of a mile of this person's mileage from this day (TS-098e),
		 * in minor units of the organisation's currency; null means the mileage
		 * category's own price. Its bound is a CHECK on the column, written by hand in 0049.
		 */
		mileagePence: integer("mileage_pence"),
		/**
		 * Who checks a reimbursable expense before payroll (TS-098e): `with_week`,
		 * the week's approver alone, or `finance`, and then Finance, an owner or an
		 * admin accepts it for payroll. A CHECK on the column, written by hand in 0049.
		 */
		expenseCheck: text("expense_check").notNull().default("with_week"),
		createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("contract_versions_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("contract_versions_contract_id_effective_from_unique").on(
			table.organisationId,
			table.contractId,
			table.effectiveFrom,
		),
		foreignKey({
			name: "contract_versions_contract_fk",
			columns: [table.organisationId, table.contractId],
			foreignColumns: [contracts.organisationId, contracts.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "contract_versions_schedule_fk",
			columns: [table.organisationId, table.scheduleId],
			foreignColumns: [workSchedules.organisationId, workSchedules.id],
		}),
		check(
			"contract_versions_effective_from_is_a_day",
			sql`date(${table.effectiveFrom}) IS ${table.effectiveFrom}`,
		),
		check(
			"contract_versions_job_title_length",
			sql`${table.jobTitle} IS NULL OR length(${table.jobTitle}) BETWEEN 1 AND 100`,
		),
		check(
			"contract_versions_pay_basis_known",
			sql`${table.payBasis} IN ('yearly', 'hourly', 'daily')`,
		),
		check("contract_versions_pay_not_negative", sql`${table.payMinor} >= 0`),
		check("contract_versions_currency_is_a_code", isCurrencyCode(table.currency)),
		check(
			"contract_versions_overtime_pay_known",
			sql`${table.overtimePay} IN ('unpaid', 'paid', 'toil')`,
		),
		check(
			"contract_versions_overtime_multiplier_known",
			sql`${table.overtimeMultiplierBp} IS NULL OR ${table.overtimeMultiplierBp} IN (10000, 12500, 13333, 15000, 20000, 30000, 40000)`,
		),
		check(
			"contract_versions_rest_day_multiplier_known",
			sql`${table.restDayMultiplierBp} IS NULL OR ${table.restDayMultiplierBp} IN (10000, 12500, 13333, 15000, 20000, 30000, 40000)`,
		),
		check(
			"contract_versions_leave_days_in_range",
			sql`${table.leaveDays} IS NULL OR ${table.leaveDays} BETWEEN 0 AND 366`,
		),
	],
);

/**
 * A limit of a contract version on one expense category (TS-098e): a claim
 * over `claim_max_minor`, or a calendar month's claims over
 * `month_max_minor`, both in minor units of the organisation's currency, is
 * flagged and never refused. Null sets no limit of that kind. It goes with
 * its version: a change from a day writes the version and its limits again.
 */
export const contractExpenseLimits = sqliteTable(
	"contract_expense_limits",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		contractVersionId: text("contract_version_id").notNull(),
		categoryId: text("category_id").notNull(),
		claimMaxMinor: integer("claim_max_minor"),
		monthMaxMinor: integer("month_max_minor"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("contract_expense_limits_organisation_id_id_unique").on(
			table.organisationId,
			table.id,
		),
		uniqueIndex("contract_expense_limits_version_category_unique").on(
			table.organisationId,
			table.contractVersionId,
			table.categoryId,
		),
		index("contract_expense_limits_organisation_id_category_id_index").on(
			table.organisationId,
			table.categoryId,
		),
		foreignKey({
			name: "contract_expense_limits_version_fk",
			columns: [table.organisationId, table.contractVersionId],
			foreignColumns: [contractVersions.organisationId, contractVersions.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "contract_expense_limits_category_fk",
			columns: [table.organisationId, table.categoryId],
			foreignColumns: [expenseCategories.organisationId, expenseCategories.id],
		}).onDelete("cascade"),
		check(
			"contract_expense_limits_not_negative",
			sql`(${table.claimMaxMinor} IS NULL OR ${table.claimMaxMinor} >= 0) AND (${table.monthMaxMinor} IS NULL OR ${table.monthMaxMinor} >= 0)`,
		),
		check(
			"contract_expense_limits_some_limit",
			sql`${table.claimMaxMinor} IS NOT NULL OR ${table.monthMaxMinor} IS NOT NULL`,
		),
	],
);

/**
 * A change to a person's balance of a kind of leave in one leave year
 * (TS-098b): an opening balance, carry-over the law gives after sickness or
 * family leave, or a correction. Minutes, more or less; an owner or admin adds
 * one with a reason, and none is changed afterwards: a correction is another.
 * `leave_year` is the calendar year the leave year starts in. It stays when
 * the person leaves, as their contracts do, and goes with the last of them.
 */
export const leaveAdjustments = sqliteTable(
	"leave_adjustments",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		kindId: text("kind_id").notNull(),
		leaveYear: integer("leave_year").notNull(),
		minutes: integer("minutes").notNull(),
		reason: text("reason").notNull(),
		createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("leave_adjustments_organisation_id_id_unique").on(table.organisationId, table.id),
		index("leave_adjustments_organisation_id_user_id_leave_year_index").on(
			table.organisationId,
			table.userId,
			table.leaveYear,
		),
		foreignKey({
			name: "leave_adjustments_kind_fk",
			columns: [table.organisationId, table.kindId],
			foreignColumns: [leaveKinds.organisationId, leaveKinds.id],
		}).onDelete("cascade"),
		check("leave_adjustments_year_in_range", sql`${table.leaveYear} BETWEEN 2000 AND 2200`),
		check(
			"leave_adjustments_minutes_in_range",
			sql`${table.minutes} <> 0 AND ${table.minutes} BETWEEN -527040 AND 527040`,
		),
		check("leave_adjustments_reason_length", sql`length(trim(${table.reason})) BETWEEN 1 AND 200`),
	],
);

/**
 * A hold on one person's records (TS-150, decision 86): while it is open
 * (`lifted_at` null), no retention job deletes anything of theirs in the
 * organisation, whatever its age; for example during a tribunal claim. An
 * owner or admin places it with a reason, and lifts it; a person has at most
 * one open hold. It refers to `users`, not `memberships`, so it outlives the
 * membership, as the records it holds do.
 */
export const recordHolds = sqliteTable(
	"record_holds",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		/** Why it is held, at most 500 characters: an administrator's statement, kept as written. */
		reason: text("reason").notNull(),
		placedBy: text("placed_by").references(() => users.id, { onDelete: "set null" }),
		placedAt: integer("placed_at", { mode: "timestamp_ms" }).notNull(),
		liftedBy: text("lifted_by").references(() => users.id, { onDelete: "set null" }),
		liftedAt: integer("lifted_at", { mode: "timestamp_ms" }),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("record_holds_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("record_holds_one_open_per_person")
			.on(table.organisationId, table.userId)
			.where(sql`${table.liftedAt} IS NULL`),
		check("record_holds_reason_length", sql`length(trim(${table.reason})) BETWEEN 1 AND 500`),
		check(
			"record_holds_lifted_after_placed",
			sql`${table.liftedAt} IS NULL OR ${table.liftedAt} >= ${table.placedAt}`,
		),
	],
);

/**
 * A place an organisation's people work at (TS-140, attendance.md section
 * 2.2): a shop, a ward, a building site. Archived, never deleted, so an entry
 * always has its site. `timeZone` null means the organisation's. The
 * position and the fence are TS-145's: they are here from the start so that
 * card adds no column, and nothing reads or writes them until then.
 */
export const sites = sqliteTable(
	"sites",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		nameKey: text("name_key").notNull(),
		/** Its code, for example `LDS`; null for none. Unique in the organisation by `code_key`, as a name is. */
		code: text("code"),
		codeKey: text("code_key"),
		/** Where it is, as written on a letter, at most 300 characters; null for none. */
		address: text("address"),
		postcode: text("postcode"),
		/** An IANA zone; null means the organisation's. */
		timeZone: text("time_zone"),
		/** Its position in degrees times ten million (TS-145); both or neither. */
		latitudeE7: integer("latitude_e7"),
		longitudeE7: integer("longitude_e7"),
		/** The radius, in metres, a clock-in is checked against (TS-145); null for no check. */
		geofenceM: integer("geofence_m"),
		/** Null while the site is active. */
		archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("sites_organisation_id_id_unique").on(table.organisationId, table.id),
		uniqueIndex("sites_organisation_id_name_key_unique").on(table.organisationId, table.nameKey),
		uniqueIndex("sites_organisation_id_code_key_unique").on(table.organisationId, table.codeKey),
		check("sites_address_length", sql`${table.address} IS NULL OR length(${table.address}) <= 300`),
		check(
			"sites_latitude_in_range",
			sql`${table.latitudeE7} IS NULL OR ${table.latitudeE7} BETWEEN -900000000 AND 900000000`,
		),
		check(
			"sites_longitude_in_range",
			sql`${table.longitudeE7} IS NULL OR ${table.longitudeE7} BETWEEN -1800000000 AND 1800000000`,
		),
		check(
			"sites_position_whole",
			sql`(${table.latitudeE7} IS NULL) = (${table.longitudeE7} IS NULL)`,
		),
		check(
			"sites_geofence_in_range",
			sql`${table.geofenceM} IS NULL OR (${table.latitudeE7} IS NOT NULL AND ${table.geofenceM} BETWEEN 50 AND 2000)`,
		),
	],
);

/**
 * The sites a project is worked at (TS-140): none, one or several. An entry
 * of a project with one site is at it; with several, the person says which.
 * The project and the site are of the row's own organisation, which the pairs
 * of columns make the database hold.
 */
export const projectSites = sqliteTable(
	"project_sites",
	{
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		projectId: text("project_id").notNull(),
		siteId: text("site_id").notNull(),
		createdAt: createdAt(),
	},
	(table) => [
		primaryKey({ columns: [table.projectId, table.siteId] }),
		index("project_sites_organisation_id_site_id_idx").on(table.organisationId, table.siteId),
		foreignKey({
			name: "project_sites_project_fk",
			columns: [table.organisationId, table.projectId],
			foreignColumns: [projects.organisationId, projects.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "project_sites_site_fk",
			columns: [table.organisationId, table.siteId],
			foreignColumns: [sites.organisationId, sites.id],
		}).onDelete("cascade"),
	],
);

/**
 * A person's home sites (TS-140): where they usually work. Later cards read
 * them to decide whom a kiosk lists and who is offered a site's open shifts.
 * A member who leaves stops having one.
 */
export const sitePeople = sqliteTable(
	"site_people",
	{
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		siteId: text("site_id").notNull(),
		userId: text("user_id").notNull(),
		createdAt: createdAt(),
	},
	(table) => [
		primaryKey({ columns: [table.siteId, table.userId] }),
		index("site_people_organisation_id_user_id_idx").on(table.organisationId, table.userId),
		foreignKey({
			name: "site_people_site_fk",
			columns: [table.organisationId, table.siteId],
			foreignColumns: [sites.organisationId, sites.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "site_people_membership_fk",
			columns: [table.organisationId, table.userId],
			foreignColumns: [memberships.organisationId, memberships.userId],
		}).onDelete("cascade"),
	],
);

/**
 * One stretch of a person being at work, from clocking in to clocking out
 * (TS-143a, attendance.md sections 2.1 and 2.2): the fact of when, where and
 * captured how. The time entries written inside it carry its id and tile it
 * less its breaks. `inAt` and `outAt` are the effective instants, which only
 * a correction (TS-144) moves; `inCapturedAt` and `outCapturedAt` are the
 * server's clock as it was and never change. `spentOn` is the day of the
 * clock-in in the person's zone, written once (decision 39). `via` describes
 * the device and nothing more. The location results are TS-145's: every
 * record is `not-asked` until then. A record outlives its person's
 * membership, as their entries do. TS-143b adds `shift_id` and TS-146
 * `kiosk_id`.
 */
export const attendanceRecords = sqliteTable(
	"attendance_records",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id),
		/** The site the person clocked in at, or null: the organisation works at none, or has none yet. */
		siteId: text("site_id"),
		spentOn: text("spent_on").notNull(),
		inAt: integer("in_at", { mode: "timestamp_ms" }).notNull(),
		/** Null while the person is clocked in. */
		outAt: integer("out_at", { mode: "timestamp_ms" }),
		inCapturedAt: integer("in_captured_at", { mode: "timestamp_ms" }).notNull(),
		outCapturedAt: integer("out_captured_at", { mode: "timestamp_ms" }),
		inVia: text("in_via").notNull(),
		outVia: text("out_via"),
		inLocation: text("in_location").notNull().default("not-asked"),
		outLocation: text("out_location").notNull().default("not-asked"),
		/** Whether the system closed it, 16 hours after a clock-in nobody clocked out of. */
		closedBySystem: integer("closed_by_system", { mode: "boolean" }).notNull().default(false),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("attendance_records_organisation_id_id_unique").on(table.organisationId, table.id),
		// A person is clocked in once at most in an organisation.
		uniqueIndex("attendance_records_one_open_per_person")
			.on(table.organisationId, table.userId)
			.where(sql`${table.outAt} IS NULL`),
		index("attendance_records_organisation_id_user_id_spent_on_idx").on(
			table.organisationId,
			table.userId,
			table.spentOn,
		),
		index("attendance_records_organisation_id_spent_on_site_id_idx").on(
			table.organisationId,
			table.spentOn,
			table.siteId,
		),
		// The minute pass, and "On site now", read only the records still open.
		index("attendance_records_open_idx")
			.on(table.organisationId, table.inAt)
			.where(sql`${table.outAt} IS NULL`),
		foreignKey({
			name: "attendance_records_site_fk",
			columns: [table.organisationId, table.siteId],
			foreignColumns: [sites.organisationId, sites.id],
		}),
		check(
			"attendance_records_in_via_known",
			sql`${table.inVia} IN ('web', 'phone', 'kiosk', 'manager', 'system')`,
		),
		check(
			"attendance_records_out_via_known",
			sql`${table.outVia} IS NULL OR ${table.outVia} IN ('web', 'phone', 'kiosk', 'manager', 'system')`,
		),
		check(
			"attendance_records_in_location_known",
			sql`${table.inLocation} IN ('inside', 'outside', 'rough', 'refused', 'unavailable', 'not-asked')`,
		),
		check(
			"attendance_records_out_location_known",
			sql`${table.outLocation} IN ('inside', 'outside', 'rough', 'refused', 'unavailable', 'not-asked')`,
		),
		check(
			"attendance_records_out_after_in",
			sql`${table.outAt} IS NULL OR ${table.outAt} > ${table.inAt}`,
		),
		check(
			"attendance_records_a_day_at_most",
			sql`${table.outAt} IS NULL OR ${table.outAt} - ${table.inAt} <= 86400000`,
		),
		check(
			"attendance_records_out_whole",
			sql`(${table.outAt} IS NULL) = (${table.outVia} IS NULL)`,
		),
	],
);

/**
 * A break a person clocked inside an attendance record (TS-143a, attendance.md
 * section 3.8), as two instants of the server's clock; `endedAt` is null
 * while it is being taken. Only a break that was clocked is here: none is
 * ever invented, and so none that was not taken is ever deducted.
 */
export const attendanceBreaks = sqliteTable(
	"attendance_breaks",
	{
		id: id(),
		organisationId: text("organisation_id")
			.notNull()
			.references(() => organisations.id, { onDelete: "cascade" }),
		attendanceId: text("attendance_id").notNull(),
		startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
		endedAt: integer("ended_at", { mode: "timestamp_ms" }),
		via: text("via").notNull(),
		createdAt: createdAt(),
	},
	(table) => [
		uniqueIndex("attendance_breaks_organisation_id_id_unique").on(table.organisationId, table.id),
		// One break is taken at a time.
		uniqueIndex("attendance_breaks_one_open_per_record")
			.on(table.attendanceId)
			.where(sql`${table.endedAt} IS NULL`),
		index("attendance_breaks_organisation_id_attendance_id_idx").on(
			table.organisationId,
			table.attendanceId,
		),
		foreignKey({
			name: "attendance_breaks_record_fk",
			columns: [table.organisationId, table.attendanceId],
			foreignColumns: [attendanceRecords.organisationId, attendanceRecords.id],
		}).onDelete("cascade"),
		check(
			"attendance_breaks_ends_after_start",
			sql`${table.endedAt} IS NULL OR ${table.endedAt} > ${table.startedAt}`,
		),
		check(
			"attendance_breaks_via_known",
			sql`${table.via} IN ('web', 'phone', 'kiosk', 'manager', 'system')`,
		),
	],
);
