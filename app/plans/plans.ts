// Plans and seats (TS-099, docs/decisions.md entry 36). Three plans, each with
// a number of seats: the people an organisation holds, members and pending
// invitations together. A new organisation starts on a trial; an owner pays
// for Team or Business on Stripe's pages (TS-160, entry 93), and the seats
// are then the ones paid for. A platform owner sets a plan, its seats and any
// trial in the console for an organisation that does not pay. The limit is
// soft: an organisation at its seats is warned, and only adding one more
// person is refused.

export const PLANS = ["free", "team", "business"] as const;
export type Plan = (typeof PLANS)[number];

/** What each plan is called, and the seats it holds unless the console sets another number. */
export const PLAN_DETAILS: Record<Plan, { label: string; seats: number }> = {
	free: { label: "Free", seats: 5 },
	team: { label: "Team", seats: 25 },
	business: { label: "Business", seats: 100 },
};

/**
 * What each plan costs (the owner's answer 9, 23 November 2026; decision 64):
 * pence a person a month, billed monthly or billed yearly, in `PRICE_CURRENCY`.
 * Whether VAT is added to them is `CHARGES_VAT`. Nothing is charged
 * in an organisation's first `NOTICE_DAYS` days (`noChargeBefore`). The
 * pricing page and the terms' Price section both read these, and Stripe's
 * prices are held to them (`chargedEachPeriod`).
 */
export const PRICES: Record<Plan, { monthly: number; billedYearly: number }> = {
	free: { monthly: 0, billedYearly: 0 },
	team: { monthly: 600, billedYearly: 500 },
	business: { monthly: 1000, billedYearly: 800 },
};

export const PRICE_CURRENCY = "GBP";

/**
 * Whether VAT is added to the prices (the owner's decision of 25 December
 * 2026, decision 94). False: the company is not registered for VAT, so none
 * is charged, Checkout is opened without Stripe's tax, and every page says
 * so. True, once the company has a VAT number: the prices exclude VAT,
 * Stripe works it out on Checkout from the customer's address, and the pages
 * say that instead. Everything that speaks of VAT reads this or `VAT_WORDS`.
 */
export const CHARGES_VAT: boolean = false;

/** What the pages say of VAT, each sentence for the one place named. */
export const VAT_WORDS = CHARGES_VAT
	? {
			/** After "priced a person a month in pounds", in the pricing page's description. */
			description: ", excluding VAT.",
			/** The pricing page's lead. */
			prices: "Prices are in pounds sterling and exclude VAT.",
			/** Under the pricing page's plans. */
			note: "Excluding VAT, which is added at the rate in force.",
			/** After "at these prices in pounds sterling", in the terms. */
			termsPrices: ", excluding VAT:",
			/** The terms' sentence on VAT. */
			terms: "VAT is added at the rate in force.",
			/** The choice of a plan in Workspace settings. */
			choice: "Prices exclude VAT, which Stripe adds.",
		}
	: {
			description: ". No VAT is charged at present.",
			prices: "Prices are in pounds sterling. No VAT is charged at present.",
			note: "No VAT is charged at present: the company is not registered for VAT. If that changes, this page and the terms say so first.",
			termsPrices: ":",
			terms:
				"No VAT is charged at present: the company is not registered for VAT. If that changes, these terms say so first, with a new date.",
			choice: "No VAT is charged at present.",
		};

/** The days' notice an organisation is given before its first charge. */
export const NOTICE_DAYS = 30;

/**
 * How long the id of an event of Stripe's is kept, so that one sent again is
 * acted on once: Stripe sends an event again for three days at most. The
 * privacy notice says this number.
 */
export const STRIPE_EVENT_KEEP_DAYS = 30;

/** The plans an organisation pays for. */
export const PAID_PLANS = ["team", "business"] as const;
export type PaidPlan = (typeof PAID_PLANS)[number];

/** How often a paid plan is billed. */
export const INTERVALS = ["monthly", "yearly"] as const;
export type Interval = (typeof INTERVALS)[number];

/**
 * What one person costs for one period, in pence, before any VAT: the monthly
 * figure for a month, and twelve times the billed-yearly figure for a year
 * (the owner's decision of 24 December 2026). Stripe's price at
 * `priceLookupKey` is this amount; Checkout is refused where it is not.
 */
export function chargedEachPeriod(plan: PaidPlan, interval: Interval): number {
	return interval === "monthly" ? PRICES[plan].monthly : PRICES[plan].billedYearly * 12;
}

/** The lookup key of the plan's price at Stripe: `timesifier_team_monthly`. */
export function priceLookupKey(plan: PaidPlan, interval: Interval): string {
	return `timesifier_${plan}_${interval}`;
}

/** The plan and interval a lookup key names, or null for a price that is not one of ours. */
export function priceOfLookupKey(key: unknown): { plan: PaidPlan; interval: Interval } | null {
	for (const plan of PAID_PLANS) {
		for (const interval of INTERVALS) {
			if (key === priceLookupKey(plan, interval)) return { plan, interval };
		}
	}
	return null;
}

/** A paid plan's price as the choice of it reads: "£6 a person a month", "£60 a person a year". */
export function chargeInWords(plan: PaidPlan, interval: Interval): string {
	return `${pounds(chargedEachPeriod(plan, interval))} a person a ${interval === "monthly" ? "month" : "year"}`;
}

const DAY_MS = 86_400_000;

/**
 * The instant before which an organisation is charged nothing: `NOTICE_DAYS`
 * days after it was told. One made before payment opened was told when it
 * opened (`paymentNoticeAt`, set by migration 0053); one made since was told
 * when it was made.
 */
export function noChargeBefore(organisation: {
	createdAt: Date;
	paymentNoticeAt: Date | null;
}): Date {
	const told = organisation.paymentNoticeAt ?? organisation.createdAt;
	return new Date(told.getTime() + NOTICE_DAYS * DAY_MS);
}

/** The least Stripe takes between now and the end of a Checkout's trial: 48 hours. */
export const CHECKOUT_TRIAL_LEAST_MS = 2 * DAY_MS;

/**
 * When the trial of a Checkout opened at `now` ends, so that no charge comes
 * before `noChargeBefore`: that instant, or 48 hours from now where it is
 * nearer than Stripe allows a trial to end. Null once it has passed: the
 * organisation has had its notice, and pays from the day it subscribes.
 */
export function checkoutTrialEnd(
	organisation: { createdAt: Date; paymentNoticeAt: Date | null },
	now: Date,
): Date | null {
	const free = noChargeBefore(organisation);
	if (free.getTime() <= now.getTime()) return null;
	return new Date(Math.max(free.getTime(), now.getTime() + CHECKOUT_TRIAL_LEAST_MS));
}

/**
 * Whether a subscription in this status, Stripe's word for it, gives its
 * plan (entry 93): on trial, paid, or late with a payment Stripe is still
 * trying. Cancelled, unpaid or never begun, it gives none and the
 * organisation is on Free.
 */
export function subscriptionInForce(status: string | null): boolean {
	return status === "trialing" || status === "active" || status === "past_due";
}

/**
 * Whether a subscription in this status has ended: the organisation is on
 * Free with Free's seats. `incomplete` is neither in force nor ended: its
 * first payment is still being made.
 */
export function subscriptionEnded(status: string): boolean {
	return !subscriptionInForce(status) && status !== "incomplete";
}

/** An amount in pence as the pages write it: £6, or £6.50 where there are pence. */
export function pounds(pence: number): string {
	return new Intl.NumberFormat("en-GB", {
		style: "currency",
		currency: PRICE_CURRENCY,
		minimumFractionDigits: pence % 100 === 0 ? 0 : 2,
	}).format(pence / 100);
}

/**
 * A plan's price in the words the pricing page and the terms both use: "£0",
 * or "£6 a person a month, or £5 billed yearly".
 */
export function priceInWords(plan: Plan): string {
	const { monthly, billedYearly } = PRICES[plan];
	if (monthly === 0) return pounds(0);
	return `${pounds(monthly)} a person a month, or ${pounds(billedYearly)} billed yearly`;
}

/** The most seats the console may give an organisation. */
export const MAX_SEATS = 10_000;

/** The days a trial lasts: a new organisation's, and one the console starts without naming an end. */
export const TRIAL_DAYS = 14;

/** The plan a new organisation tries, with no card asked for (the owner's decision of 24 December 2026). */
export const TRIAL_PLAN: PaidPlan = "team";

export function isPlan(value: unknown): value is Plan {
	return typeof value === "string" && (PLANS as readonly string[]).includes(value);
}

/** What the organisation's row says about its plan. */
export interface PlanRow {
	plan: string;
	seats: number | null;
	trialEndsAt: Date | null;
}

/** The plan in force at `now`, its seats, and whether it is a trial and until when. */
export interface PlanInForce {
	plan: Plan;
	label: string;
	seats: number;
	/** The end of a trial still running; null when the plan is not a trial. */
	trialEndsAt: Date | null;
	/** A trial that has ended: the organisation is on Free until the console says otherwise. */
	trialEnded: boolean;
}

/**
 * The plan in force: the row's, unless its trial has ended, when it is Free
 * with Free's seats. An unknown plan in the row is read as Free.
 */
export function planInForce(row: PlanRow, now: Date): PlanInForce {
	const named: Plan = isPlan(row.plan) ? row.plan : "free";
	const trialEnded = row.trialEndsAt !== null && row.trialEndsAt.getTime() <= now.getTime();
	if (trialEnded) {
		return {
			plan: "free",
			label: PLAN_DETAILS.free.label,
			seats: PLAN_DETAILS.free.seats,
			trialEndsAt: null,
			trialEnded,
		};
	}
	return {
		plan: named,
		label: PLAN_DETAILS[named].label,
		seats: row.seats ?? PLAN_DETAILS[named].seats,
		trialEndsAt: row.trialEndsAt,
		trialEnded: false,
	};
}

/** Where an organisation stands against its seats. */
export type SeatStanding = "room" | "full" | "over";

/** `used` counts members and pending invitations. */
export function seatStanding(used: number, seats: number): SeatStanding {
	if (used > seats) return "over";
	if (used === seats) return "full";
	return "room";
}

/** Whether `adding` more people fit: the hard part of the soft limit. */
export function seatsAllow(used: number, seats: number, adding = 1): boolean {
	return used + adding <= seats;
}

/** The sentence an owner reads about their seats, or null while there is room to spare. */
export function seatWarning(used: number, seats: number): string | null {
	const standing = seatStanding(used, seats);
	if (standing === "over") {
		return `${used} people use ${seats} seats. Nobody more can be invited until people leave or the plan has more seats.`;
	}
	if (standing === "full") {
		return `Every seat is taken (${seats} of ${seats}). Inviting one more person needs a plan with more seats.`;
	}
	if (seats - used === 1) return `One seat is left of ${seats}.`;
	return null;
}

/** The refusal when an invitation would take a seat there is not, where an owner can pay for more. */
export const SEATS_FULL =
	"Every seat on this organisation's plan is taken. An owner can choose a plan with more seats in Workspace settings, or remove someone first.";

/** The same refusal where paying for a plan is closed, and the console sets the seats. */
export const SEATS_FULL_WHILE_CLOSED =
	"Every seat on this organisation's plan is taken. Ask Timesifier for more seats, or remove someone first.";

/** The refusal for this deployment, by whether paying for a plan is open on it. */
export function seatsFull(paymentOpen: boolean): string {
	return paymentOpen ? SEATS_FULL : SEATS_FULL_WHILE_CLOSED;
}
