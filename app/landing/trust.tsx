import { EXPORT_KEEP_DAYS } from "~/exports/paths";

import { Row, Rows } from "./Document";
import {
	HELLO_EMAIL,
	LINK,
	MAIL_DOMAIN,
	OUTSIDE_LINKS,
	type OutsideLink,
	PRIVACY_EMAIL,
	SECURITY_EMAIL,
} from "./Site";

// What the privacy notice, the security page and the data processing agreement
// state about Timesifier's hosting, each fact once (TS-105). Every number here
// is a provider's, quoted beside it, or the agreement's own; test/claims.test.ts
// ties each page to these constants.

/**
 * This version of the data processing agreement (`/dpa`), by the date it was
 * written. An organisation keeps the version an owner accepted
 * (`organisations.dpa_version`); while it is not this one, its owners are asked
 * in Settings. A new version is a new date here: every organisation is then
 * asked again (docs/decisions.md, entry 60).
 */
export const DPA_VERSION = { date: "2026-12-25", inWords: "25 December 2026" } as const;

/**
 * The version before it, which does not name Stripe. It is the one in force
 * on a deployment where paying for a plan is closed (`paymentOpen` in
 * `app/lib/deployment.ts`): there no owner is asked to accept `DPA_VERSION`,
 * and `/dpa` and `/security` list no Stripe.
 */
export const DPA_VERSION_BEFORE_PAYMENT = {
	date: "2026-11-30",
	inWords: "30 November 2026",
} as const;

/** The version of the agreement in force on a deployment, by whether paying for a plan is open on it. */
export function dpaVersion(paymentOpen: boolean): { date: string; inWords: string } {
	return paymentOpen ? DPA_VERSION : DPA_VERSION_BEFORE_PAYMENT;
}

/** How soon after becoming aware of a personal data breach the company tells an organisation's owners, at the latest (owner's answer 2, 23 November 2026). */
export const BREACH_NOTICE_HOURS = 48;

/** How many days before a new sub-processor starts the company tells every organisation's owners (owner's answer 2, 23 November 2026). */
export const SUB_PROCESSOR_NOTICE_DAYS = 30;

/**
 * The version of the agreement that first names Stripe (TS-160, decision
 * 94). For an organisation that was there before payment opened, Stripe is
 * given nothing until `SUB_PROCESSOR_NOTICE_DAYS` days after its owners were
 * told by email (`stripeWaits` in `app/plans/payment.server.ts`). One made
 * since accepted that version as it was made.
 */
export const STRIPE_ADDED = { date: "2026-12-25", inWords: "25 December 2026" } as const;

/**
 * How far back the database can be restored. D1's Time Travel "can restore a
 * database to any minute within the last 7 days on the Workers Free plan or 30
 * days on the Workers Paid plan"; it is always on.
 * https://developers.cloudflare.com/d1/reference/time-travel/
 * Timesifier is on Workers Paid (docs/architecture.md, "Plan and budget"). On
 * 23 November 2026 `wrangler d1 time-travel info timesifier` gave a bookmark
 * for 11 days back, as far as the database then existed, and refused one 40
 * days back: "Please provide a timestamp within the last 30 days". No restore
 * has been rehearsed (TS-022a), and no page says one has.
 */
export const TIME_TRAVEL_DAYS = 30;

/**
 * How long Cloudflare keeps the Worker's logs and traces. Workers Logs on
 * Workers Paid: "Maximum log retention period | 7 Days"; traces: "Workers
 * traces have seven-day retention".
 * https://developers.cloudflare.com/workers/observability/logs/workers-logs/
 * https://developers.cloudflare.com/workers/observability/traces/
 */
export const WORKERS_LOGS_DAYS = 7;

/**
 * What Cloudflare R2 holds, in the buckets `RECEIPTS` and `BRAND`: receipts
 * (TS-070), logos (TS-100) and the exports of everything (TS-126), each of
 * which the hourly trigger deletes `EXPORT_KEEP_DAYS` after it is made. The
 * same words on /privacy, /security and /dpa.
 */
export const R2_HOLDS = `receipts, organisations' logos and the exports of everything owners ask for, each export for ${EXPORT_KEEP_DAYS} days`;

/** The parts of wrangler.jsonc that send data to a provider. Each is one sub-processor's. */
export type Binding = "d1_databases" | "r2_buckets" | "send_email" | "observability" | "ratelimits";

/**
 * The terms a sub-processor handles the data on. `processing`: its data
 * processing agreement binds it. `none`: there is no processing agreement; it
 * runs `service` under the terms it offers everyone, and the page says so
 * beside them and its privacy policy.
 */
export type Agreement =
	| { kind: "processing"; dpa: OutsideLink }
	| { kind: "none"; service: string; terms: OutsideLink; privacy: OutsideLink };

export interface SubProcessor {
	/** The anchor of its row on /security. */
	id: string;
	/** The company, as the privacy notice names it. */
	name: string;
	/** Where the company is. */
	based: string;
	/** What it receives, each a phrase that completes "It receives". */
	receives: readonly string[];
	/** The parts of wrangler.jsonc whose data it handles. */
	bindings: readonly Binding[];
	/** What binds it, if anything does. */
	agreement: Agreement;
	/** Its own list of sub-processors, where it publishes one. */
	list?: OutsideLink;
	/** For one added after the first version: the sentence that says since when, and from when it starts. */
	since?: string;
}

/**
 * Everyone who processes personal data for Timesifier, from the code and the
 * configuration. Not here: an organisation's webhook receivers and its clients'
 * billing contacts, whom the organisation itself sends data to.
 */
export const SUB_PROCESSORS: readonly SubProcessor[] = [
	{
		id: "cloudflare",
		name: "Cloudflare",
		based: "Cloudflare, Inc., in the United States",
		receives: [
			"every request, through Cloudflare Workers, which runs the application",
			"the database, in Cloudflare D1, restricted to the EU",
			`${R2_HOLDS}, in Cloudflare R2, restricted to the EU`,
			"every email Timesifier sends, with its recipient, through Cloudflare's Email Service",
			`mail sent to ${PRIVACY_EMAIL}, ${SECURITY_EMAIL}, ${HELLO_EMAIL} or any other address at ${MAIL_DOMAIN}, through Cloudflare Email Routing, which forwards it to the company's mailbox`,
			"the check that a person is not a robot before a sign-in code is sent, through Cloudflare Turnstile",
			"what Cloudflare Web Analytics measures of each page",
			`a log line of every request, and a trace of one in ten, kept ${WORKERS_LOGS_DAYS} days`,
		],
		// ratelimits: Cloudflare counts browser error reports by client address (TS-107d).
		// Email Routing is set on the zone, not in wrangler.jsonc: it is no binding.
		bindings: ["d1_databases", "r2_buckets", "send_email", "observability", "ratelimits"],
		agreement: { kind: "processing", dpa: OUTSIDE_LINKS.cloudflareDpa },
		list: OUTSIDE_LINKS.cloudflareSubprocessors,
	},
	{
		// The owner's decision of 25 December 2026 (decision 94): Stripe takes the
		// payment for a plan (TS-160). It is asked over its API, not through a
		// binding of wrangler.jsonc, and only for an organisation whose owner goes
		// to pay. The companies are the two Stripe's services agreement names for
		// a business in the United Kingdom.
		id: "stripe",
		name: "Stripe",
		based:
			"Stripe Payments Europe, Limited, in Ireland, and Stripe Payments UK Ltd, in the United Kingdom, which take the payment for a plan, and only for an organisation whose owner goes to pay",
		receives: [
			"the organisation's name and its identifier in Timesifier, the plan chosen and the number of people paid for",
			"what the owner who pays gives it on its own pages: their name, their email address, their billing address and their card, which Timesifier never receives",
		],
		bindings: [],
		agreement: { kind: "processing", dpa: OUTSIDE_LINKS.stripeDpa },
		list: OUTSIDE_LINKS.stripeSubprocessors,
		since: `Stripe was added by the version of the data processing agreement of ${STRIPE_ADDED.inWords}. For an organisation that was there before, it is given nothing until ${SUB_PROCESSOR_NOTICE_DAYS} days after that organisation's owners were told of it by email.`,
	},
	{
		// The owner's choice of 27 November 2026: a personal Gmail account, not a paid
		// Google Workspace or Microsoft 365 one, so no processing agreement (decision 80).
		id: "google",
		name: "Google",
		based: "Google LLC, in the United States, which hosts the company's mailbox in Gmail",
		receives: ["the mail that Cloudflare forwards to it"],
		bindings: [],
		agreement: {
			kind: "none",
			service: "Gmail",
			terms: OUTSIDE_LINKS.googleTerms,
			privacy: OUTSIDE_LINKS.googlePrivacy,
		},
	},
];

/**
 * The sub-processors of a deployment: all of them where paying for a plan is
 * open, and all but Stripe where it is closed, because nothing is then given
 * to Stripe.
 */
export function subProcessors(paymentOpen: boolean): readonly SubProcessor[] {
	return paymentOpen ? SUB_PROCESSORS : SUB_PROCESSORS.filter(({ id }) => id !== "stripe");
}

/** How the pages count them: "Two companies process personal data". */
const COUNT_IN_WORDS = ["No", "One", "Two", "Three", "Four", "Five"];

/** The sentence that leads the rows on /security and /dpa, with their number. */
export function subProcessorCount(paymentOpen: boolean): string {
	const count = subProcessors(paymentOpen).length;
	return `${COUNT_IN_WORDS[count] ?? count} companies process personal data for Timesifier, and no others.`;
}

/**
 * The sub-processors, each with where it is, what it receives, and what binds
 * it, with its own list where it has one: the same rows on /security and /dpa.
 * The anchor of each row is its `id`.
 */
export function SubProcessorRows({ paymentOpen }: { paymentOpen: boolean }) {
	return (
		<Rows>
			{subProcessors(paymentOpen).map((each) => (
				<Row key={each.id} term={each.name}>
					<p id={each.id}>{each.based}. It receives:</p>
					<ul className="mt-2 list-disc ps-6">
						{each.receives.map((what, at) => (
							<li key={what}>
								{what}
								{at === each.receives.length - 1 ? "." : ";"}
							</li>
						))}
					</ul>
					<Bound name={each.name} agreement={each.agreement} list={each.list} />
					{each.since && <p className="mt-2">{each.since}</p>}
				</Row>
			))}
		</Rows>
	);
}

/** The line under a sub-processor's row: its agreement and list, or that it has no agreement. */
function Bound({
	name,
	agreement,
	list,
}: {
	name: string;
	agreement: Agreement;
	list: OutsideLink | undefined;
}) {
	switch (agreement.kind) {
		case "processing":
			return (
				<p className="mt-2">
					<a href={agreement.dpa.href} className={LINK}>
						{name}'s data processing agreement
					</a>
					{list && (
						<>
							{" "}
							and{" "}
							<a href={list.href} className={LINK}>
								its own sub-processors
							</a>
						</>
					)}
					.
				</p>
			);
		case "none":
			return (
				<p className="mt-2">
					There is no processing agreement with {name}: {name} runs {agreement.service} under its
					consumer terms.{" "}
					<a href={agreement.terms.href} className={LINK}>
						{name}'s terms of service
					</a>{" "}
					and{" "}
					<a href={agreement.privacy.href} className={LINK}>
						its privacy policy
					</a>
					.
				</p>
			);
	}
}

/** Where the database and the files are, and what is not restricted to the EU: the same words on /security and /dpa. */
export function WhereItIsKept() {
	return (
		<>
			<p>
				In one database, Cloudflare D1, restricted to the European Union: it runs and stores its
				data only inside the EU. Cloudflare R2 holds the {R2_HOLDS}, in buckets restricted to the
				EU, whose files are stored only inside the EU.
			</p>
			<p>
				The application runs on Cloudflare Workers in Frankfurt, near the database. Your request
				reaches Cloudflare at the data centre nearest to you, which may be outside the EU, and is
				passed to Frankfurt, where it is handled and the database is read.
			</p>
			<p>
				Cloudflare's log of requests, its record of each email sent, and what Turnstile and Web
				Analytics collect are not restricted to the EU.
			</p>
		</>
	);
}

/**
 * The company's registration with the ICO, when the deployment names it
 * (`icoReference` in ./operator). Without it, nothing is said of the ICO.
 */
export function IcoRegistration({ reference }: { reference: string }) {
	return (
		<>
			The company is registered with the Information Commissioner's Office, the UK's data protection
			authority, under the reference {reference}, which anyone can check on{" "}
			<a href={OUTSIDE_LINKS.icoRegister.href} className={LINK}>
				the ICO's register
			</a>
			.
		</>
	);
}
