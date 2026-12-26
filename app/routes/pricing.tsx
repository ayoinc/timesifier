import { env } from "cloudflare:workers";

import { configuredProviders, PROVIDERS, type Provider } from "~/auth/providers";
import { BuyerPage } from "~/landing/BuyerPage";
import { CAPABILITIES } from "~/landing/capabilities";
import { deploymentOperator } from "~/landing/operator";
import { SECTION, SectionHead } from "~/landing/Section";
import {
	FEATURES_PATH,
	LINK,
	PRICING_PATH,
	pageMeta,
	rootOrigin,
	TERMS_PATH,
} from "~/landing/Site";
import { paymentOpen } from "~/lib/deployment";
import {
	chargeInWords,
	NOTICE_DAYS,
	PAID_PLANS,
	PLAN_DETAILS,
	PLANS,
	PRICES,
	pounds,
	TRIAL_DAYS,
	TRIAL_PLAN,
	VAT_WORDS,
} from "~/plans/plans";

import type { Route } from "./+types/pricing";

// What Timesifier costs (TS-106, the owner's answers 8 and 9; decision 64),
// and how an organisation pays it (TS-160, decision 93). The plans and their
// seats are the console's (TS-099), the prices `PRICES`, the trial and the
// notice `TRIAL_DAYS` and `NOTICE_DAYS`: the page names no number of its own.
// The plans differ in the people they hold, never in what they can do, so
// every capability on the features page is on every plan.
//
// The page has two states, by `PAYMENT_OPEN` (app/lib/deployment.ts). Where
// paying for a plan is closed it says what it said before payment was built:
// free until payment opens, and what it will then cost. Where it is open it
// says how an organisation pays.

export function meta({ matches, loaderData }: Route.MetaArgs) {
	return pageMeta({
		origin: rootOrigin(matches),
		path: PRICING_PATH,
		title: "Pricing · Timesifier",
		description: loaderData?.paymentOpen
			? `Free for up to 5 people, Team for 25 and Business for 100, priced a person a month in pounds${VAT_WORDS.description} A new organisation tries ${PLAN_DETAILS[TRIAL_PLAN].label} for ${TRIAL_DAYS} days with no card.`
			: "Timesifier is free until payment opens. Then Free for up to 5 people, Team for 25 and Business for 100, priced a person a month in pounds, excluding VAT.",
	});
}

/** The company that runs this deployment, which the foot names, the providers it offers, and whether paying for a plan is open on it. */
export function loader() {
	return {
		operator: deploymentOperator(env),
		providers: configuredProviders(env),
		paymentOpen: paymentOpen(env),
	};
}

/** How the list names each provider a person may sign in with. */
const PROVIDER_LINES: Record<Provider, string> = {
	google: "Google",
	microsoft: "a Microsoft work or school account",
};

/**
 * Sign-in for companies (TS-104), as the owner decided it comes on the plans
 * (answer 8), said as this deployment offers it (decision 64). Where no
 * provider is configured, as on a preview, none of it can be used yet, so the
 * section says it is available soon and lists all of it. Where one is, it says
 * what is offered, naming only the providers configured. SAML is not built:
 * Business has it on request.
 */
function companySignIn(providers: readonly Provider[]) {
	const offered = providers.length > 0;
	const named = offered ? providers : PROVIDERS;
	return {
		title: offered ? "Company sign-in." : "Company sign-in, available soon.",
		lead: offered
			? "A person signs in with a code sent to their email address, or with their company's account. It comes on the plans as follows."
			: "Today a person signs in with a code sent to their email address. When sign-in for companies arrives, it comes to the plans as follows.",
		everyPlan: [
			`Sign in with ${named.map((provider) => PROVIDER_LINES[provider]).join(" or with ")}`,
			"Require company sign-in for an organisation",
			"Verified email domains",
		],
		business: "SAML single sign-on, on request",
	};
}

export default function Pricing({
	loaderData: { operator, providers, paymentOpen: open },
}: Route.ComponentProps) {
	const companySignInWords = companySignIn(providers);

	return (
		<BuyerPage
			path={PRICING_PATH}
			title={open ? "One price a person a month." : "Free until payment opens."}
			lead={
				open ? (
					<p>
						An organisation pays by the number of people it holds. Every plan has everything
						Timesifier does. {VAT_WORDS.prices}
					</p>
				) : (
					<p>
						Then one price a person a month, by the number of people an organisation holds. Every
						plan has everything Timesifier does. Prices are in pounds sterling and exclude VAT.
					</p>
				)
			}
			operator={operator}
		>
			<section aria-labelledby="plans-heading" className={SECTION}>
				<h2 id="plans-heading" className="sr-only">
					The plans
				</h2>
				<ul className="grid gap-6 expanded:grid-cols-3">
					{PLANS.map((plan) => {
						const { label, seats } = PLAN_DETAILS[plan];
						const { monthly, billedYearly } = PRICES[plan];
						return (
							<li
								key={plan}
								className="flex flex-col rounded-large border border-outline-variant p-6"
							>
								<h3 className="text-headline-small">{label}</h3>
								<p className="mt-1 text-body-large text-on-surface-variant">Up to {seats} people</p>
								<p className="mt-8 flex items-baseline gap-2">
									<span className="text-display-medium tabular-nums">{pounds(monthly)}</span>
									{monthly > 0 && (
										<span className="text-body-large text-on-surface-variant">
											a person a month
										</span>
									)}
								</p>
								<p className="mt-2 text-body-large text-on-surface-variant">
									{monthly > 0 ? `or ${pounds(billedYearly)} billed yearly` : "Always"}
								</p>
								<p className="mt-8 border-t border-outline-variant pt-4 text-body-large">
									Everything Timesifier does
								</p>
							</li>
						);
					})}
				</ul>
				{open ? (
					<p className="mt-6 text-body-medium text-on-surface-variant">
						{VAT_WORDS.note} A person is anyone the organisation holds: its members, and the people
						invited who have not yet joined. Billed yearly, a plan is paid for twelve months at
						once:{" "}
						{PAID_PLANS.map(
							(plan) => `${PLAN_DETAILS[plan].label} is ${chargeInWords(plan, "yearly")}`,
						).join(" and ")}
						.
					</p>
				) : (
					<p className="mt-6 text-body-medium text-on-surface-variant">
						Excluding VAT, which is added at the rate in force. A person is anyone the organisation
						holds: its members, and the people invited who have not yet joined.
					</p>
				)}
			</section>

			<section aria-labelledby="until-heading" className="border-t border-outline-variant">
				<div className={SECTION}>
					{open ? (
						<SectionHead id="until-heading" title="No card to start.">
							A new organisation tries {PLAN_DETAILS[TRIAL_PLAN].label} for {TRIAL_DAYS} days, and
							no card is asked for. An owner chooses a plan in Workspace settings and pays by card
							on Stripe's pages. Each organisation is told at least {NOTICE_DAYS} days before its
							first charge: one that chooses a plan sooner pays nothing until those days have
							passed. Without a paid plan an organisation is on {PLAN_DETAILS.free.label}, and
							nothing it holds is deleted.
						</SectionHead>
					) : (
						<SectionHead id="until-heading" title="Nothing to pay today.">
							Timesifier is free for every organisation until payment opens. Each organisation is
							told at least {NOTICE_DAYS} days before its first charge, and nothing is charged for
							the time before it.
						</SectionHead>
					)}
					<p className="mt-8 text-body-large">
						<a href={`${TERMS_PATH}#price`} className={`${LINK} inline-flex min-h-11 items-center`}>
							The terms say the same
						</a>
					</p>
				</div>
			</section>

			<section aria-labelledby="every-heading" className="border-t border-outline-variant">
				<div className={SECTION}>
					<SectionHead id="every-heading" title="Every plan has all of it.">
						The plans differ in the people they hold, never in what those people can do.
					</SectionHead>
					<ul className="mt-10 grid gap-x-8 medium:grid-cols-2 expanded:grid-cols-4">
						{CAPABILITIES.map(({ id, title }) => (
							<li
								key={id}
								className="relative border-t border-outline-variant py-4 text-title-medium"
							>
								{/* The row is the link's target: its `after:` covers the row. */}
								<a
									href={`${FEATURES_PATH}#${id}`}
									className={`${LINK} after:absolute after:inset-0`}
								>
									{title}
								</a>
							</li>
						))}
					</ul>
				</div>
			</section>

			<section
				aria-labelledby="company-sign-in-heading"
				className="border-t border-outline-variant"
			>
				<div className={SECTION}>
					<SectionHead id="company-sign-in-heading" title={companySignInWords.title}>
						{companySignInWords.lead}
					</SectionHead>
					<dl className="mt-10 grid gap-x-8 expanded:grid-cols-2">
						<div className="border-t border-outline-variant py-4">
							<dt className="text-title-medium">On every plan</dt>
							<dd className="mt-1 text-body-large text-on-surface-variant">
								<ul className="flex flex-col gap-1">
									{companySignInWords.everyPlan.map((line) => (
										<li key={line}>{line}</li>
									))}
								</ul>
							</dd>
						</div>
						<div className="border-t border-outline-variant py-4">
							<dt className="text-title-medium">On Business</dt>
							<dd className="mt-1 text-body-large text-on-surface-variant">
								{companySignInWords.business}
							</dd>
						</div>
					</dl>
				</div>
			</section>
		</BuyerPage>
	);
}
