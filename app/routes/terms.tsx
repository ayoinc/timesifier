import { env } from "cloudflare:workers";

import { Document, DocumentSection, Row, Rows } from "~/landing/Document";
import { deploymentOperator, OperatorDetails } from "~/landing/operator";
import {
	DPA_PATH,
	LINK,
	PRIVACY_EMAIL,
	PRIVACY_PATH,
	pageMeta,
	rootOrigin,
	TERMS_PATH,
} from "~/landing/Site";
import { LIABILITY_CAP, TERMS_VERSION } from "~/landing/trust";
import { NOTICE_DAYS, PLAN_DETAILS, PLANS, pounds, priceInWords } from "~/plans/plans";

import type { Route } from "./+types/terms";

// The terms. Like the privacy notice, they say what the application does and
// what it expects, and no more: the limits are the ones docs/security.md gives,
// the roles the ones in app/organisations/roles.ts and access.ts. Nothing here
// is a legal promise that the repository cannot back. The clauses on money
// (TS-162: who the terms are for, price changes, cancelling and refunds,
// liability, and the law) are the owner's decisions of 25 December 2026, in
// docs/decisions.md, entry 95; their wording is signed off by the owner or a
// solicitor before it changes.

export function meta({ matches }: Route.MetaArgs) {
	return pageMeta({
		origin: rootOrigin(matches),
		path: TERMS_PATH,
		title: "Terms · Timesifier",
		description:
			"What Timesifier is today, how accounts, organisations and roles work, the limits on its use, what is paid, and how to leave.",
	});
}

/** The company that runs this deployment, which the terms are with, from its settings. */
export function loader() {
	return { operator: deploymentOperator(env) };
}

export default function Terms({ loaderData: { operator } }: Route.ComponentProps) {
	return (
		<Document
			path={TERMS_PATH}
			title="Terms"
			version={TERMS_VERSION}
			lead="What Timesifier is today, who runs it and who it is for, what an account and an organisation are, the limits on their use, what is paid and how a plan is cancelled, what the company is liable for, and how to leave. They change as the product does, and their date with them."
			operator={operator}
		>
			<DocumentSection id="what" title="What Timesifier is">
				<p>
					Timesifier is a web application that keeps track of time, for one person or a team. In it
					you track time with a timer or by hand, submit your timesheet for approval, ask for leave,
					and record expenses with their receipts; reports add the time up. Owners, admins and
					Finance also set rates and budgets, and send clients invoices and estimates.
				</p>
				<p>
					It is an early version. It can be unavailable for a time, and what it does will change.
				</p>
			</DocumentSection>

			<DocumentSection id="who" title="Who runs Timesifier">
				<p>
					<OperatorDetails operator={operator} />
				</p>
				<p>These terms are between you and that company.</p>
			</DocumentSection>

			<DocumentSection id="business" title="Who Timesifier is for">
				<p>
					Timesifier is for organisations that use it in the course of a business, a trade, a
					profession or a charity. It is not offered to consumers, that is, to people who would use
					it for purposes outside their work.
				</p>
				<p>
					Whoever creates an organisation, or pays for a plan, confirms that they do so for a
					business and that they may accept these terms for it.
				</p>
			</DocumentSection>

			<DocumentSection id="account" title="Your account">
				<p>
					An account is for one person and stands on an email address that person can read.
					Timesifier has no passwords: you sign in with a code sent to that address, so whoever can
					read the mailbox can sign in. Keep the mailbox your own.
				</p>
				<p>You can sign out of the browser you are using, or end every session you have at once.</p>
			</DocumentSection>

			<DocumentSection id="organisations" title="Organisations">
				<p>
					What you keep in Timesifier belongs to an organisation. The person who creates one is its
					owner, and an organisation always has at least one owner. Each person in it has one role.
				</p>
				<Rows>
					<Row term="Owners">
						Everything an admin can do. An owner can also make another person an owner, change an
						owner's role, and delete the organisation. The last owner cannot leave, be removed or be
						given a lesser role.
					</Row>
					<Row term="Admins">
						Rename the organisation and set how it works; invite people and cancel invitations; make
						anyone but an owner an admin, Finance or a member; remove anyone except an owner; manage
						teams, clients, tasks and the integrations; see everyone's time, expenses and leave, and
						approve timesheets and leave.
					</Row>
					<Row term="Finance">
						See everyone's time and expenses, set rates, and make and send invoices and estimates
						and record their payments. Finance manages no people.
					</Row>
					<Row term="Members">
						Track their own time, submit their timesheet, ask for leave and record their expenses;
						see the organisation's projects and who is in it; leave it.
					</Row>
				</Rows>
				<p>
					Whatever their role, a person an owner or admin makes the manager of a team also sees the
					time, expenses and leave of the people in it, and approves their timesheets and leave, but
					never their own. Nobody changes another person's time entries or expenses. The privacy
					notice says in full who sees what.
				</p>
				<p>
					To anyone who is not in it, an organisation answers exactly as one that does not exist.
				</p>
			</DocumentSection>

			<DocumentSection id="processing" title="Processing your organisation's data">
				<p>
					An organisation decides what is done with the personal data in it, and the company
					processes that data for it. The{" "}
					<a href={DPA_PATH} className={LINK}>
						data processing agreement
					</a>{" "}
					sets out how, and is part of these terms. An owner accepts it for the organisation when
					they create it; for an organisation made before it, an owner accepts it once in Workspace
					settings.
				</p>
			</DocumentSection>

			<DocumentSection id="limits" title="Limits">
				<p>
					The application holds everyone to the same limits, so that nobody can use it against
					someone else.
				</p>
				<Rows>
					<Row term="Sign-in codes">
						An address is sent at most five codes in an hour to browsers that have signed in as it
						before, and five to all others. A code works once, for five minutes, and stops working
						after three wrong attempts.
					</Row>
					<Row term="Invitations">
						One person can send at most twenty invitations in 24 hours. An invitation works once,
						for seven days, and only for the address it was sent to.
					</Row>
					<Row term="Organisations">One person can own at most five.</Row>
					<Row term="Invoices and estimates by email">
						An organisation can send at most 200 in 24 hours.
					</Row>
				</Rows>
				<p>
					Do not invite people who are not expecting it, send invoices or estimates to anyone who is
					not your client's contact, try to reach an organisation you do not belong to, or try to
					get around these limits.
				</p>
			</DocumentSection>

			<DocumentSection id="price" title="Price">
				<p>
					Timesifier is free until payment opens. When it opens, an organisation pays by the number
					of people it holds, members and pending invitations together, at these prices in pounds
					sterling, excluding VAT:
				</p>
				<Rows>
					{PLANS.map((plan) => (
						<Row
							key={plan}
							term={`${PLAN_DETAILS[plan].label}, up to ${PLAN_DETAILS[plan].seats} people`}
						>
							{priceInWords(plan)}.
						</Row>
					))}
				</Rows>
				<p>
					Every plan has every part of Timesifier. VAT is added at the rate in force. Nothing is
					charged before payment opens, and an organisation is told at least {NOTICE_DAYS} days
					before its first charge. If the prices change, these terms say so first, with a new date.
				</p>
				<p>
					Before a price changes, every owner of an organisation that pays it is told in writing, by
					email, at least {NOTICE_DAYS} days ahead. The new price applies from the organisation's
					next renewal after those days, and never inside a period already paid for. An owner who
					does not want the new price may cancel before it applies.
				</p>
			</DocumentSection>

			<DocumentSection id="refunds" title="Cancelling and refunds">
				<p>
					An owner may cancel a paid plan at any time. Cancelling takes effect at the end of the
					period already paid for, whether a month or a year: the plan runs until then and is not
					charged again.
				</p>
				<Rows>
					<Row term="After cancelling">
						Nothing is refunded for the period already paid for, or for any part of it that is left.
					</Row>
					<Row term="If the company ends the service">
						If the company stops providing Timesifier, or ends an organisation's plan when the
						organisation has not broken these terms, the company refunds the part of the period paid
						for that is left, worked out by the day.
					</Row>
					<Row term="If the company fails to provide it">
						If the company materially fails to provide Timesifier, the organisation may end its plan
						by telling the company in writing, and the company refunds the part of the period paid
						for that is left, worked out by the day.
					</Row>
					<Row term="A charge made in error">A charge made in error is refunded in full.</Row>
				</Rows>
				<p>
					A refund goes back the way the payment was made. No other refund is given, except where
					the law requires one.
				</p>
			</DocumentSection>

			<DocumentSection id="liability" title="Liability">
				<p>
					Nothing in these terms limits or excludes the company's liability for death or personal
					injury caused by its negligence, for fraud or fraudulent misrepresentation, or for
					anything else the law does not allow a company to limit or exclude.
				</p>
				<p>Everything else in this section is subject to that.</p>
				<Rows>
					<Row term="The most the company owes">
						The company's total liability to an organisation, for everything that arises from these
						terms or from Timesifier, is limited to what the organisation paid for Timesifier in the{" "}
						{LIABILITY_CAP.monthsInWords} months before the claim arose. For an organisation that
						paid nothing in those months, it is limited to {pounds(LIABILITY_CAP.leastPence)}.
					</Row>
					<Row term="What the company does not owe">
						The company is not liable for loss of profit, for loss of business, or for any indirect
						or consequential loss.
					</Row>
				</Rows>
				<p>
					These limits apply however a claim arises: in contract, in tort (negligence included) or
					otherwise.
				</p>
			</DocumentSection>

			<DocumentSection id="leaving" title="Your data, and leaving">
				<p>
					What you put into Timesifier is yours and your organisation's. The{" "}
					<a href={PRIVACY_PATH} className={LINK}>
						privacy notice
					</a>{" "}
					says what is stored, who sees it, where, for how long, and how to export it.
				</p>
				<p>
					You can stop using Timesifier whenever you like. You can leave an organisation from My
					account; the time and expenses you recorded in it stay with it. An owner can delete an
					organisation, and everything in it goes with it. To have your account deleted, or to ask
					anything about these terms, write to{" "}
					<a href={`mailto:${PRIVACY_EMAIL}`} className={LINK}>
						{PRIVACY_EMAIL}
					</a>
					.
				</p>
				<p>
					When a paid plan ends, because an owner cancelled it or for any other reason, the
					organisation is on {PLAN_DETAILS.free.label}. Nothing it holds is deleted because its plan
					has ended. If it holds more people than {PLAN_DETAILS.free.label}'s{" "}
					{PLAN_DETAILS.free.seats}, they stay, and nobody more can be invited until people leave.
					An owner can still export everything the organisation holds, from Workspace settings, and
					can still delete the organisation.
				</p>
			</DocumentSection>

			<DocumentSection id="law" title="Law and disputes">
				<p>
					The law of England and Wales governs these terms, and any dispute or claim that arises
					from them or from Timesifier. The courts of England and Wales alone decide such a dispute.
				</p>
			</DocumentSection>
		</Document>
	);
}
