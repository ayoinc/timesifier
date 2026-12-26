import { env } from "cloudflare:workers";
import type { ReactNode } from "react";
import { INVITATION_LIFETIME_SECONDS } from "~/auth/invitation-email";
import { configuredProviders, PROVIDER_NAMES, type Provider } from "~/auth/providers";
import { CODE_LIFETIME_SECONDS } from "~/auth/sign-in-code-email";
import { browserErrorNotice } from "~/browser-errors/report";
import {
	ABSENCE_KEEP_YEARS,
	ACTIVITY_KEEP_YEARS,
	PAY_CLASS_KEEP_YEARS,
} from "~/compliance/keeping";
import { PROCESSED_FOR_ORGANISATIONS, STORED, type StoredTerm } from "~/db/personal-data";
import { EXPORT_KEEP_DAYS } from "~/exports/paths";
import { ENTRY_DAYS_BACK, LEAVE_DAYS_BACK } from "~/integrations/feeds.server";
import { EVENT_LABELS } from "~/integrations/scopes";
import { SWITCH_OFF_AFTER } from "~/integrations/webhooks.server";
import { DOCUMENT_EMAILS } from "~/invoices/mail.server";
import { Document, DocumentSection, Row, Rows } from "~/landing/Document";
import { deploymentOperator, icoReference, OperatorDetails } from "~/landing/operator";
import {
	DPA_PATH,
	HELLO_EMAIL,
	LINK,
	MAIL_DOMAIN,
	PRIVACY_EMAIL,
	PRIVACY_PATH,
	pageMeta,
	rootOrigin,
	SECURITY_EMAIL,
	TERMS_PATH,
} from "~/landing/Site";
import { IcoRegistration, R2_HOLDS, TIME_TRAVEL_DAYS } from "~/landing/trust";
import { WhoSeesWhat } from "~/landing/WhoSees";
import { paymentOpen, setting } from "~/lib/deployment";
import { NOTIFICATION_RETENTION_DAYS } from "~/notifications/kinds";
import { UNVERIFY_AFTER_DAYS, WARN_AFTER_DAYS } from "~/organisations/domains.server";
import { CHARGES_VAT, STRIPE_EVENT_KEEP_DAYS } from "~/plans/plans";
import { DAILY_MAIL_CAP, MAIL_BATCH, SIGN_IN_DAYS } from "~/platform/limits";

import type { Route } from "./+types/privacy";

// The privacy notice. Every statement on it is something the application does.
// What is stored is drawn from `app/db/personal-data.ts`, which names every
// table of the schema under one of the rows below; who sees what is
// `app/organisations/access.ts`; how long things are kept is the schema's
// foreign keys and the daily job in `workers/scheduled.ts`. The numbers come
// from the code through the loader. A change to any of these changes this page
// in the same pull request, and `test/claims.test.ts` fails until it does.

export function meta({ matches }: Route.MetaArgs) {
	return pageMeta({
		origin: rootOrigin(matches),
		path: PRIVACY_PATH,
		title: "Privacy notice · Timesifier",
		description:
			"What Timesifier stores about you and your organisation's work, who can see it, how long it is kept, who else handles it, and how to have it exported or deleted.",
	});
}

/**
 * What the notice says of this deployment comes from the deployment: the host
 * the page was asked for on, the company that runs it, and the address its
 * mail is sent from, which is `null` where none is set. The numbers it states
 * come from the modules that act on them, which are the server's.
 */
export function loader({ request }: Route.LoaderArgs) {
	return {
		host: new URL(request.url).host,
		operator: deploymentOperator(env),
		ico: icoReference(env),
		sender: setting(env, "EMAIL_FROM") ?? null,
		/** The providers this deployment offers to sign in with; none on a preview. */
		providers: configuredProviders(env),
		/** Whether paying for a plan is open here: the notice speaks of Stripe only where it is. */
		paymentOpen: paymentOpen(env),
		facts: {
			notificationDays: NOTIFICATION_RETENTION_DAYS,
			webhookSwitchOff: SWITCH_OFF_AFTER,
			documentEmails: DOCUMENT_EMAILS.max,
			feedLeaveDays: LEAVE_DAYS_BACK,
			feedEntryDays: ENTRY_DAYS_BACK,
			domainWarnDays: WARN_AFTER_DAYS,
			domainUnverifyDays: UNVERIFY_AFTER_DAYS,
		},
	};
}

/** This version of the notice, which speaks of payment and Stripe (TS-160): the one in force where paying for a plan is open. */
const VERSION = { date: "2026-12-25", inWords: "25 December 2026" };

/** The version before it, in force where paying for a plan is closed. */
const VERSION_BEFORE_PAYMENT = { date: "2026-11-30", inWords: "30 November 2026" };

/** The row of "What is stored" that is only there where paying for a plan is open. */
const PAYMENT_TERM: StoredTerm = "Payment for a plan";

const INVITATION_DAYS = INVITATION_LIFETIME_SECONDS / (24 * 60 * 60);

/**
 * What each provider learns, and tells Timesifier, when a person chooses it on
 * the sign-in page (TS-104): the claims `app/auth/social.server.ts` reads.
 */
const SIGN_IN_PROVIDER_WORDS: Record<Provider, string> = {
	google:
		"If you choose Sign in with Google, Google learns that you are signing in to Timesifier, and tells Timesifier your name, your email address, whether Google has verified it, and the Google Workspace domain of the account, if it has one. Google LLC is a company in the United States.",
	microsoft:
		"If you choose Sign in with Microsoft, with a work or school account, Microsoft learns that you are signing in to Timesifier, and tells Timesifier your name, your email address, whether Microsoft has verified its domain, and your organisation's Microsoft tenant ID. Microsoft Corporation is a company in the United States.",
};

/** The kinds of event a webhook can be sent, as Integrations names them, in a sentence. */
const EVENTS = Object.values(EVENT_LABELS)
	.map((label, index, all) =>
		index === 0
			? label.toLowerCase()
			: `${index === all.length - 1 ? " and " : ", "}${label.toLowerCase()}`,
	)
	.join("");

export default function Privacy({
	loaderData: { host, operator, ico, sender, providers, facts, paymentOpen: open },
}: Route.ComponentProps) {
	/** What each row of "What is stored" says. Every row of `STORED` has its words here. */
	const stored: Record<StoredTerm, ReactNode> = {
		"Your account": (
			<>
				Your name, your email address, whether a sign-in code, Google or Microsoft has proved the
				address is yours, your time zone once it is set, whether you take Timesifier's product
				announcements and its newsletter, which kinds of notification you have turned the email of
				off, and when your account was closed, if it was. If you sign in with Google or Microsoft:
				which, and your account's identifier there. No token from either is kept, so Timesifier
				cannot act for you at Google or Microsoft.
			</>
		),
		"Your sign-ins": (
			<>
				When you signed in, whether it was with a code, Google or Microsoft, and the kind of browser
				in a few words, such as "Chrome on macOS": never the internet address it came from.
			</>
		),
		"Mail from Timesifier": (
			<>
				Each product announcement and newsletter Timesifier sends: its subject and words, who sent
				it and to how many people. For each person it is addressed to, when it was sent, or that it
				was skipped because they had turned that mail off.
			</>
		),
		"Your sessions": (
			<>
				For each browser you are signed in on: a session token, when it expires, the internet
				address and the browser description the session was started from, and how it was signed in:
				with a code, with Google and the Google Workspace domain of the account, if it has one, or
				with Microsoft and the Microsoft tenant ID of the work or school account.
			</>
		),
		"Sign-in codes": (
			<>
				A keyed hash of each code sent to you, never the code itself, with a count of the attempts
				made on it. A count of the codes sent to your address in the last hour, kept under a keyed
				hash of the address. While you sign in with Google or Microsoft, the random values that tie
				their answer to your browser and the page to come back to: they stop working after ten
				minutes, and are removed when you come back.
			</>
		),
		"Limits on requests": (
			<>
				A count of the requests each internet address makes to sign in and to manage an
				organisation, minute by minute. Each count is deleted about a minute after it is made.
			</>
		),
		"The organisation and its people": (
			<>
				The organisation's name, the name in its address on {host}, its settings, among them whether
				it requires company sign-in, its plan with its seats and when a trial of it ends, and the
				logo and colour its invoices and estimates carry, the logo kept in Cloudflare R2. Which
				version of the data processing agreement an owner accepted for it, who and when. Who belongs
				to it, each person's role, and whether they work as a contractor. Its teams, who is in each
				and who manages it. Each invitation: the email address invited, the role offered, who sent
				it, when it expires and what became of it. For an invitation sent with others, from Invite
				many or a CSV import of people: the name the import gave the person, the team they are to
				join, the address of the member who is to manage it, the work schedule they are to follow
				and from which day, whether its email has gone, and when it was applied. It is deleted with
				the invitation, and when its import is reverted before the person joins.
			</>
		),
		"Time and approvals": (
			<>
				Each time entry: whose it is, its project, work package and task, its start and its end, its
				description and tags, whether it is billable or overtime, and the import that brought it, if
				one did. Each timesheet period once it is submitted, with every step it took (submitted,
				withdrawn, approved, returned or reopened), who took it, when, and the comment given; where
				it has time on a project with a delivery manager, its parts, each project's time and the
				rest of the week, each with where it stands, who decided it, when and the reason given. Each
				request to work overtime or on a day off: its days, the hours asked for, the reason, and who
				decided it, when and what they said.
			</>
		),
		Leave: (
			<>
				Each request for leave: whose it is, the kind of leave (sick leave is one, and is data about
				health), its days and half days, the note given with it, how much notice it gave and the
				reason given when that was short, and who decided or cancelled it, when and what they said.
				The organisation's kinds of leave with their allowances, its public holidays, and the
				working week it kept before its work schedules.
			</>
		),
		"Work schedules": (
			<>
				The organisation's work schedules: each one's name and, from each day it changed, the
				weekdays it works with their start, finish and unpaid break, and its rules for overtime and
				for days not worked. Who each schedule is given to (a person, a team, a role or the whole
				organisation) and from which day.
			</>
		),
		"Contracts and pay": (
			<>
				Each person's contracts and their changes, each from its day: the kind (permanent, fixed
				term or contractor), its first and last days and why it ended, the job title, the work
				schedule that gives its hours, the pay and how it is stated, whether overtime is paid,
				banked as time off in lieu or not paid and at what multiplier, how long time off in lieu
				lasts and the most of it a person may hold, the day the person opted out of the 48-hour week
				if they did, the days of annual leave, how many carry over and for how long, whether the
				days before a first contract count at the usual allowance, and the person's works number in
				the organisation's payroll. Who made each change and when. A person's time off in lieu is
				not stored: it is worked out from their approved overtime and their requests each time it is
				shown, and what expired unused is recorded in the activity log. Adjustments an owner or
				admin makes to a person's annual leave in a leave year: how much more or less, the reason
				they give, who made it and when. Whoever reads the contract reads its adjustments, and the
				person reads their own on Time off.
			</>
		),
		"Holds on records": (
			<>
				A hold an owner or admin places on one person's records, for example while a tribunal claim
				is open, so that nothing of theirs is deleted for its age: whose records, the reason given,
				who placed it and when, and who lifted it and when.
			</>
		),
		"Projects, tasks and budgets": (
			<>
				The organisation's projects, tasks and tags, how each project bills, and its budgets,
				including a budget for one person on a project. Each project's work packages: their codes,
				names, days, whether they are open, billable or archived, and their budgets. Each project's
				team: who is on it, as a member or its delivery manager, from which day to which, and who
				put them there, by hand, by an import or by adding themselves. Each person's time share of a
				project or of one of its work packages: so many days or hours a week, or a part of their
				schedule, from which day to which, and who set it. Whether anyone in the organisation tracks
				time to any project, or only a project's team on their days on it. A record of each budget
				alert sent.
			</>
		),
		"Clients and their contacts": (
			<>
				The organisation's clients, each with its code if it has one, and each client's billing
				contacts: an email address and, when one is given, a name. These are people outside the
				organisation, whose addresses an owner, admin or Finance enters so that invoices and
				estimates can be sent to them. Which members are each client's account managers, as an owner
				or admin names them.
			</>
		),
		"Rates, invoices and estimates": (
			<>
				Billable and cost rates, including a rate for one person. The organisation's invoicing
				details: its legal name, its address and its tax number. Invoices, estimates, recurring
				invoices and retainers, with their lines, notes and totals; payments and write-offs, with
				who recorded them. An invoice's line names a person, or carries an entry's description, when
				the person invoicing groups its time that way.
			</>
		),
		"Expenses and receipts": (
			<>
				Each expense: whose it is, its day, project, category, amount, notes and tags, whether it is
				billable and whether it is to be paid back. A receipt, a PDF or an image, is kept as a file
				in Cloudflare R2, with its file name and type in the database. The organisation's expense
				categories and their prices.
			</>
		),
		"Saved reports": (
			<>A report a member saves: its name, what it shows, and who it is shared with.</>
		),
		"Pinned projects and people": (
			<>The projects and people a member pins to the top of their own lists, which only they see.</>
		),
		"API tokens": (
			<>
				Each token's name, what it may do, who made it, when it was last used, when it expires and
				whether it was revoked. Of the token itself only a keyed hash and its first eight characters
				are kept.
			</>
		),
		Sites: (
			<>
				Where an organisation's people work at sites: each site's name, code, address, postcode and
				time zone, the projects worked at it, the people whose home site it is, and the site each
				time entry was worked at. A site's position on a map is not collected.
			</>
		),
		"Clocking in and out": (
			<>
				Where an organisation's people clock in and out, one record for each stretch at work: whose
				it is, its day, the instants of clocking in and out by our server's clock, the site, whether
				it was made on a phone or another browser, each break as the instants it started and ended,
				and whether Timesifier closed it because nobody clocked out. A record holds no position: the
				place a person was when they clocked is not collected.
			</>
		),
		Webhooks: (
			<>
				The address an owner or admin gives each webhook, the kinds of event it is sent, whether it
				includes descriptions, who added it, and how its last deliveries went. Each delivery is kept
				exactly as it was sent: what it holds is under "Who else handles it". Of its signing secret
				only a hash is kept.
			</>
		),
		Imports: (
			<>
				Each CSV import, of time, of people, or of projects, work packages and project teams: its
				file's name, what it imported, who made it, and how many rows it took or skipped, with why.
				The file's text, which for an import of people holds their names and email addresses and for
				a set-up import their email addresses, is kept while the import waits to be confirmed, and
				emptied once it is imported or deleted if it is discarded. A set-up import's assignment of a
				person who is invited and has not joined yet is kept with their invitation, as which
				project's team, in which role and on which days, until they join or the import is reverted.
				It is deleted as soon as the invitation is cancelled or turned down, and within a day of the
				invitation running out.
			</>
		),
		"Calendar feeds": (
			<>
				Each calendar address a person makes: whose it is, whether it is their own or a team's,
				whether it lists their time entries, and whether it was revoked. Of the address's secret
				only a keyed hash is kept.
			</>
		),
		"The activity log": (
			<>
				A record of each change made in the organisation, by a person, through the API, by an import
				or by Timesifier itself: who made it, how, what was changed, whose record it was, and the
				values before and after. Words a person typed, such as a description, a note or a comment,
				are never copied into it: the log says only that they changed.
			</>
		),
		"Timesifier's brand": (
			<>
				The name, reply address, tagline, footer line, colour, logo and marks that Timesifier's own
				emails and exports carry, and which person at Timesifier last changed them.
			</>
		),
		"The platform console": (
			<>
				Each step a platform owner takes in the console, with the reason they gave, and each use of
				support access. For each session that opens the console, a keyed hash of the code emailed to
				open it, never the code itself, and when it was proved.
			</>
		),
		"Payment for a plan": (
			<>
				For an organisation whose owner has gone to pay for a plan: the identifiers Stripe gives its
				customer and its subscription, how that subscription stands, how often it is billed, and
				when it renews or ends, all kept with the organisation. No card number, bank detail or
				billing address reaches Timesifier: an owner gives those to Stripe on Stripe's own pages.
				And the identifier and kind of each event Stripe sends about a subscription, so that one
				sent twice is acted on once: nothing else of the event, and each is deleted after{" "}
				{STRIPE_EVENT_KEEP_DAYS} days.
			</>
		),
		"Support access": (
			<>
				Each time an owner of the organisation grants Timesifier support access: who granted it,
				until when, and who ended it early, if anyone did.
			</>
		),
		"Exports of everything": (
			<>
				Each export of everything an owner asks for: who asked, when, how far it has been made, and
				when it was made and is deleted. The ZIP itself is kept in R2 beside the receipts, under the
				organisation's own prefix.
			</>
		),
		"Verified domains": (
			<>
				Each domain an owner adds, such as acme.com: the random value its TXT record must hold, when
				it was verified, when the record was last found, and whether people with a verified address
				at it may join the organisation on their own. And who removed whom from the organisation,
				and when, so that a person removed cannot join again by the domain until they are invited.
			</>
		),
		Notifications: (
			<>
				Each notification shown in a person's bell: whom it is for, its kind, its words, the page it
				opens, when it was made and read, and whether its email waits, was sent or was skipped.
				Where a person gave a reason, such as a manager returning a week or deciding a request, the
				notification holds it, as the record it is about does. A notification only tells a person
				what they may already see in the organisation. And how far the reminders have got: the last
				organisation and running timer they checked, by their numbers alone.
			</>
		),
	};

	return (
		<Document
			path={PRIVACY_PATH}
			title="Privacy notice"
			version={open ? VERSION : VERSION_BEFORE_PAYMENT}
			lead="What Timesifier stores about you and your organisation's work, who can see it, where and how long it is kept, who else handles it, and how to have it exported or deleted. It changes as the product does, and its date with it."
			operator={operator}
		>
			<DocumentSection id="who-we-are" title="Who is responsible">
				<p>
					<OperatorDetails operator={operator} />
				</p>
				<p>
					Each organisation is the controller of its people's work data: everything under{" "}
					{PROCESSED_FOR_ORGANISATIONS.map((heading) => `"${heading}"`)
						.join(", ")
						.replace(/, ([^,]*)$/, " and $1")}{" "}
					below. It decides what is done with it, and the company processes it for the organisation,
					as its processor, under{" "}
					<a href={DPA_PATH} className={LINK}>
						the data processing agreement
					</a>
					. Ask your organisation how it uses your work data; the company helps it answer.
				</p>
				<p>
					The company remains the controller of your account, your sessions and sign-ins, the mail
					Timesifier sends you, and Timesifier's own records: it decides what of them is stored, and
					answers for it.
				</p>
				{ico && (
					<p>
						<IcoRegistration reference={ico} />
					</p>
				)}
			</DocumentSection>

			<DocumentSection id="stored" title="What is stored">
				<p>
					What you and the people in your organisation put into Timesifier, and what it needs to
					sign you in. Everything except your account, your sign-ins, the mail Timesifier sends and
					Timesifier's own records belongs to one organisation.
				</p>
				{STORED.map(({ heading, rows }) => (
					<div key={heading} className="flex flex-col gap-4">
						<h3 className="mt-4 text-title-large">{heading}</h3>
						<Rows>
							{rows
								.filter(({ term }) => open || term !== PAYMENT_TERM)
								.map(({ term }) => (
									<Row key={term} term={term}>
										{stored[term]}
									</Row>
								))}
						</Rows>
					</div>
				))}
			</DocumentSection>

			<DocumentSection id="who-sees" title="Who sees what">
				<WhoSeesWhat leaving={<>Each is under "Who else handles it".</>} />
			</DocumentSection>

			<DocumentSection id="where" title="Where it is kept">
				<p>
					In one database, Cloudflare D1, restricted to the European Union: it runs and stores its
					data only inside the EU. Cloudflare R2 holds the {R2_HOLDS}, in buckets restricted to the
					EU, whose files are stored only inside the EU.
				</p>
				<p>
					The application runs on Cloudflare Workers in Frankfurt, near the database. Your request
					reaches Cloudflare at the data centre nearest to you, which may be outside the EU, and is
					passed to Frankfurt, where it is handled and the database is read. The files a page loads
					(its scripts, styles and fonts) are sent from the data centre nearest to you.
				</p>
				<p>
					Cloudflare’s log of requests, its record of each email sent, and what Turnstile and Web
					Analytics collect are not restricted to the EU.
				</p>
			</DocumentSection>

			<DocumentSection id="who" title="Who else handles it">
				<p>
					Cloudflare, for everything the application does. Every service Timesifier runs on is
					Cloudflare’s. Cloudflare, Inc. is a company in the United States.
				</p>
				{open && (
					<p>
						Stripe, for payment, and only for an organisation whose owner goes to pay for a plan.
						Timesifier gives Stripe the organisation's name and its identifier here, the plan chosen
						and the number of people paid for. The owner gives Stripe, on Stripe's own pages, their
						name, their email address, their card and their billing address
						{CHARGES_VAT ? ", and any VAT number" : ""}; Timesifier never receives the card or the
						billing address. Stripe takes the payment{CHARGES_VAT ? " and works out the VAT" : ""}{" "}
						under its data processing agreement with the company. Stripe Payments Europe, Limited is
						a company in Ireland and Stripe Payments UK Ltd one in the United Kingdom; their group
						may handle what they are given in the United States.
					</p>
				)}
				<p>
					Mail sent to {PRIVACY_EMAIL}, {SECURITY_EMAIL}, {HELLO_EMAIL} or any other address at{" "}
					{MAIL_DOMAIN} is received by Cloudflare, which forwards it to the company's mailbox at
					Google. Google hosts that mailbox in Gmail under its consumer terms, with no processing
					agreement. Google LLC is a company in the United States.
				</p>
				<Rows>
					<Row term="Hosting, the database and files">
						Cloudflare Workers answers every request, Cloudflare D1 holds the database and
						Cloudflare R2 holds the {R2_HOLDS}.
					</Row>
					<Row term="Email">
						<p>
							Every email is sent through Cloudflare's email service
							{sender ? `, from ${sender}` : ""}. Timesifier sends these and no others:
						</p>
						<ul className="mt-2 list-disc ps-6">
							<li>a sign-in code, to the address entered on the sign-in page;</li>
							<li>
								an invitation, to the address an owner or admin invites, with the address of the
								person who invited them, the organisation's name and the role offered;
							</li>
							<li>
								an invitation sent with others, from Invite many or a CSV import of people, to each
								address an owner or admin invites, with the same content, at most {MAIL_BATCH} a
								minute;
							</li>
							<li>
								an invoice or an estimate, as a PDF, to the billing contacts of a client, when an
								owner, admin or Finance sends it, or when a recurring invoice is set to send itself;
								an estimate's email holds a link with which anyone who has it can read the estimate
								and accept or decline it, without an account;
							</li>
							<li>
								a reminder of an overdue invoice, with its PDF, to the client's billing contacts,
								when the organisation has reminders on;
							</li>
							<li>
								a notification, to the person it is for, unless they turned that kind's email off on
								My account: a timesheet or a request waiting for their decision, their own timesheet
								or request decided, their week submitted or their timer stopped by Timesifier, a
								reminder of a running timer, of the timesheet deadline or of timesheets still
								waiting, a budget alert, to the organisation's owners and admins and, for a budget
								in hours, to the managers of the teams of the people who tracked time to the
								project, and a notice that an export of everything is ready, or could not be made,
								to the owner who asked for it; each with a link that turns its kind off;
							</li>
							<li>a notice that a webhook was switched off, to the person who added it;</li>
							<li>
								a notice that a verified domain's DNS record is missing, to the organisation's
								owners, once each time it has been missing for {facts.domainWarnDays} days; after{" "}
								{facts.domainUnverifyDays} days the domain stops being verified;
							</li>
							<li>
								a product announcement, to every account that has not turned them off, and the
								newsletter, to those who asked for it, each with a link that stops it;
							</li>
							<li>
								a code that opens the platform console, to the platform owner who asked for it;
							</li>
							<li>a test of Timesifier's brand, to the platform owner who asked for it;</li>
							<li>
								a link to download your data, when you ask Timesifier for it, to your account's
								address;
							</li>
							<li>
								an invitation sent again by a platform owner, at your request, to the address it was
								for.
							</li>
						</ul>
						<p className="mt-2">
							An organisation sends at most {facts.documentEmails} invoice and estimate emails in 24
							hours. Invitations sent with others share one cap with product announcements and the
							newsletter: at most {DAILY_MAIL_CAP} of them a day across Timesifier, the rest waiting
							for the next day. Every image in an email is attached to the message: the Timesifier
							logo or, on an organisation's invoice, reminder or estimate, its logo if it has one
							and the Timesifier mark. Nothing is fetched when an email is opened, and nothing tells
							Timesifier it was. The email with a code holds no link.
						</p>
					</Row>
					<Row term="Webhooks">
						An owner or admin can give Timesifier an address to tell about {EVENTS}. For each such
						event that the person who added the webhook may see, Timesifier posts to that address,
						signed: the event, when and how it happened, who made it (their identifier and name),
						the fields that changed, and the record as the API shows it. For a time entry that is
						whose it is, its project, client, task, day, start, end and hours, and whether it is
						billable or overtime; its description only if the webhook includes descriptions. Whoever
						runs the address receives all of it. A delivery that fails is tried again; after{" "}
						{facts.webhookSwitchOff} failures in a row the webhook is switched off.
					</Row>
					<Row term="API tokens">
						An owner or admin can make a token for Timesifier's API. It works as the person who made
						it, with their role at the time of each request, limited to what the token may do:
						reading time entries, their descriptions, projects, people and their leave, expenses or
						invoices, and adding, changing and deleting the maker's own time entries. Whoever holds
						the token can do with it what it allows.
					</Row>
					<Row term="Calendar feeds">
						A person can make a calendar address of their own approved leave, from the last{" "}
						{facts.feedLeaveDays} days on and, if they choose, of their time entries of the last{" "}
						{facts.feedEntryDays} days, by project and task; a manager, one of a team's approved
						leave. Anyone with the address, such as the calendar it is added to, can read it without
						an account, until it is revoked.
					</Row>
					<Row term="The check that you are a person">
						Before a sign-in code is sent, the page that asks for it runs Cloudflare Turnstile,
						which loads from challenges.cloudflare.com. No other page loads it. Turnstile receives
						your internet address and details of your browser, and Cloudflare also uses them to
						improve Turnstile.
					</Row>
					{providers.map((provider) => (
						<Row key={provider} term={`Signing in with ${PROVIDER_NAMES[provider]}`}>
							{SIGN_IN_PROVIDER_WORDS[provider]} Timesifier asks for nothing else and keeps no token
							from {PROVIDER_NAMES[provider]}. You or your organisation choose to use it, so it is
							not one of Timesifier's processors.
						</Row>
					))}
					<Row term="Checking a domain">
						When an owner checks a domain, and once a day for every domain added, Timesifier asks
						Cloudflare's DNS resolver at cloudflare-dns.com for the domain's TXT record. Only the
						name looked up is sent.
					</Row>
					<Row term="Analytics">
						Cloudflare adds its Web Analytics script to each page. It loads from
						static.cloudflareinsights.com and sends what it measures of the page to Cloudflare.
					</Row>
					<Row term="Logs">
						Cloudflare keeps a log of each request the application answers. A line holds the address
						of the page asked for, which for a calendar feed or an estimate's link includes its
						secret, and details of the request, and Cloudflare keeps it for at most seven days. For
						one request in ten Cloudflare also keeps a trace for seven days: how long each step
						took, the addresses the request was for and posted to, and the text of each database
						statement, whose values are sent apart from it. The lines Timesifier itself writes never
						hold an email address, a sign-in code, a cookie or a session token.{" "}
						{browserErrorNotice(host)}
					</Row>
					<Row term="Reports of failed connections">
						Cloudflare asks your browser to tell it when the browser cannot reach {host}. Such a
						report goes from your browser to a.nel.cloudflare.com, with your internet address.
					</Row>
				</Rows>
				<p>Timesifier carries no advertising.</p>
			</DocumentSection>

			<DocumentSection id="cookies" title="Cookies">
				<p>
					Timesifier sets six cookies and no others. Each is sent only to {host}, and only over
					HTTPS. None is for advertising or for following you from site to site.
				</p>
				<Rows>
					<Row term="__Host-timesifier.session_token">
						Keeps you signed in. It is set when you sign in and lasts seven days, renewed while you
						use Timesifier. Script on the page cannot read it.
					</Row>
					<Row term="__Host-timesifier.sign_in_code">
						Shows that this browser asked for the sign-in code you are about to type. It holds no
						email address and is kept for one hour.
					</Row>
					<Row term="__Host-timesifier.state">
						Set only when you choose Sign in with Google or Sign in with Microsoft. It shows that
						the answer coming back from Google or Microsoft is for this browser. It holds a random
						value, signed, and nothing about you, and is kept for five minutes or until you come
						back. Script on the page cannot read it.
					</Row>
					<Row term="__Host-timesifier.known_browser">
						Shows that this browser has signed in as your address before, so that somebody else
						asking for codes for your address cannot use up yours. It holds a keyed hash of up to
						five addresses, never an address, and is kept for one year. Signing out does not remove
						it. Script on the page cannot read it.
					</Row>
					<Row term="__Host-color-scheme">
						The word light, dark or system, once you choose a colour scheme in Settings. It is kept
						for one year. Until you choose, it is not set and the pages are light.
					</Row>
					<Row term="__Host-timesifier.getting_started">
						Shows that you have opened the Week view of your timesheet, and that you put its
						getting-started list away, so that the list ticks that step or stays hidden. It holds
						your account's identifier beside each of these marks, for the last people to use
						Timesifier in this browser, and is kept for one year. Script on the page cannot read it.
					</Row>
				</Rows>
				<p>
					Two things are kept in your browser that are not cookies, both in the tab you are using
					and nowhere else. The first is how far down each page you had scrolled, so that going back
					returns you to the same place. The second is kept when you ask for a sign-in code: your
					email address and the time, for {CODE_LIFETIME_SECONDS / 60} minutes, so that you can
					leave for your mail, come back and type the code. Neither is sent to {host} or anywhere
					else. The second is removed when you sign in, and when the {CODE_LIFETIME_SECONDS / 60}{" "}
					minutes have passed.
				</p>
			</DocumentSection>

			<DocumentSection id="how-long" title="How long it is kept">
				<Rows>
					<Row term="Your account">
						Until it is deleted at your request: see "Export and deletion". Leaving an organisation,
						or its deletion, does not delete your account.
					</Row>
					<Row term="A session">
						It works for seven days from when it was last renewed, and ends at once when you sign
						out or end all your sessions. The record of an expired session, with its internet
						address and browser description, is removed the next time that browser visits; until
						then it is kept.
					</Row>
					<Row term="A sign-in code">
						A code works for five minutes, and its hash is deleted soon after. The email that
						carried it stays in your mailbox, and Cloudflare keeps its record of sending it for up
						to 30 days. The counts of codes sent to an address stop counting after one hour.
					</Row>
					<Row term="Your sign-ins">
						Each is deleted {SIGN_IN_DAYS} days after it was made, by a job that runs every day.
					</Row>
					<Row term="A notification">
						Each is deleted {facts.notificationDays} days after it was made, by a job that runs
						every day. Its email is sent within a day of it, or not at all.
					</Row>
					<Row term="An invitation">
						It can be accepted for {INVITATION_DAYS} days. Its record stays with the organisation.
					</Row>
					<Row term="An export of everything">
						An owner's export of everything the organisation holds is kept for {EXPORT_KEEP_DAYS}{" "}
						days from when it is made, then its file and its record are deleted by a job that runs
						every hour. Asking for another deletes the one before. It is a copy as it stood when it
						was made, so something deleted since, such as the receipts of a deleted account, stays
						in it until it is deleted.
					</Row>
					<Row term="Your organisation's work">
						<p>
							Until it is deleted in Timesifier, or the organisation is. Nothing in it is deleted
							for its age, except the activity log, notifications, the exports of everything,
							contracts, leave and requests for work, as below.
						</p>
						<ul className="mt-2 list-disc ps-6">
							<li>
								When a person leaves an organisation or is removed from it, their time entries and
								expenses stay with it, so that its totals still add up, and so do their contracts,
								which are payroll records, and their requests for leave and for overtime, which are
								holiday and pay records; owners and admins still read their leave in Reports. Their
								places in teams, their saved reports and their calendar feeds are deleted with their
								membership.
							</li>
							<li>
								A contract that has ended is kept, with its changes, until 5 April{" "}
								{PAY_CLASS_KEEP_YEARS} years after the end of the tax year in which it ended, as an
								employer's pay, holiday and minimum wage records must be, and then deleted by a job
								that runs every day. A contract with no end is kept until it has one. Adjustments to
								a person's leave stay after they leave, as their contracts do, and each is deleted
								on 5 April {PAY_CLASS_KEEP_YEARS} years after the end of the tax year its leave year
								ends in.
							</li>
							<li>
								A request for leave is deleted on 5 April {PAY_CLASS_KEEP_YEARS} years after the end
								of the tax year of its last day, and a request for sick or parental leave{" "}
								{ABSENCE_KEEP_YEARS} years after, as HMRC asks of absence records. A request for
								overtime, weekend or holiday work is deleted {PAY_CLASS_KEEP_YEARS} years after, as
								leave is. Each by a job that runs every day.
							</li>
							<li>
								An owner or admin can hold a person's records, saying why, for example while a
								tribunal claim is open. While the hold is open, nothing of that person's is deleted
								for its age.
							</li>
							<li>
								A person can delete their own time entry or expense while it is not locked by an
								approved or submitted timesheet, the organisation's lock date, or an invoice.
								Deleting an expense, or its receipt, deletes the receipt's file.
							</li>
							<li>
								Clients, projects, tasks, tags, expense categories and taxes are archived, never
								deleted. An invoice that has been sent is never deleted, only voided, and keeps its
								payments.
							</li>
							<li>
								A webhook's deliveries are kept until the webhook is deleted. A revoked API token or
								calendar feed keeps its record.
							</li>
						</ul>
					</Row>
					<Row term="The activity log">
						A record about time, leave, requests for work, contracts, expenses, invoices, payments,
						members or holds is deleted on 5 April {PAY_CLASS_KEEP_YEARS} years after the end of the
						tax year it was made in; any other record {ACTIVITY_KEEP_YEARS} years after it was made.
						Each by a job that runs every day, and none about a person whose records are held.
					</Row>
					<Row term="Deleting an organisation">
						An owner can delete an organisation. Everything in it goes at once: its memberships,
						invitations and all its work, and first its receipts, its logo and its exports of
						everything. If any of those files cannot be deleted, the organisation is not deleted,
						and the owner is asked to try again. The accounts of the people in it are not deleted.
					</Row>
					<Row term="Copies">
						Cloudflare keeps the means to restore the database to any minute of the last{" "}
						{TIME_TRAVEL_DAYS} days, so what is deleted from the database is gone for good{" "}
						{TIME_TRAVEL_DAYS} days later. Timesifier keeps no other copy of the database, a receipt
						or a logo, besides the export of everything an owner asks for, which is deleted{" "}
						{EXPORT_KEEP_DAYS} days after it is made.
					</Row>
				</Rows>
			</DocumentSection>

			<DocumentSection id="rights" title="Your rights">
				<p>
					Where the General Data Protection Regulation of the European Union or of the United
					Kingdom applies to you, you may ask for a copy of what is stored about you, have it
					corrected or deleted, ask for its use to be limited or object to it, and receive it in a
					form another service can read.
				</p>
				<p>
					To use any of them, write to the address below. You may also complain to the data
					protection authority of the country you live in.
				</p>
			</DocumentSection>

			<DocumentSection id="your-data" title="Export and deletion">
				<Rows>
					<Row term="A copy">
						Anyone in an organisation can download from Reports, as CSV, the time, expenses and
						leave they may see, their own at least, and from the Activity log the records they may
						read. Owners and admins can download every time entry of the organisation as CSV and
						every invoice as a PDF in one ZIP, from Integrations. Owners, admins and Finance can
						download the reports of invoices, the Contractors report and a file for Xero, as CSV.
						Anyone can download everything Timesifier holds about them, as one ZIP of JSON and CSV
						files, from My account. An owner, and nobody else, can export everything the
						organisation holds, as one ZIP of every table as CSV, every receipt and the logo, from
						Workspace settings; it is kept for {EXPORT_KEEP_DAYS} days, and each export and each
						download is written in the activity log.
					</Row>
					<Row term="Corrections">
						You can change your name and your time zone in My account, and your own time entries and
						expenses while they are not locked. Your email address cannot be changed in Timesifier.
					</Row>
					<Row term="Deletion">
						You can leave an organisation from My account, and an owner can delete one in Workspace
						settings: "How long it is kept" says what goes with each. There is no control in
						Timesifier to delete your account: write to the address below, and Timesifier deletes
						it. Your name, address, sessions, sign-ins and mail choices go, with your memberships
						and the invitations you sent, and an organisation you are alone in goes with you. The
						organisations' time entries and expenses stay, under "Deleted person", so their totals
						still add up, and so do your requests for leave and for work, which are their holiday
						and pay records, without the notes and reasons you wrote in them; the receipts of your
						expenses are deleted unless an issued invoice holds them. An only owner of an
						organisation with other members makes another member an owner first.
					</Row>
				</Rows>
				<p>
					For anything else, a copy of what is stored about you, a correction, or your account
					deleted, write to{" "}
					<a href={`mailto:${PRIVACY_EMAIL}`} className={LINK}>
						{PRIVACY_EMAIL}
					</a>{" "}
					from the address of your account, and say what you want.
				</p>
				<p>
					The{" "}
					<a href={TERMS_PATH} className={LINK}>
						terms
					</a>{" "}
					say what Timesifier is today and what using it involves.
				</p>
			</DocumentSection>
		</Document>
	);
}
