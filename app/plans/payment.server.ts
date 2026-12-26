import { env } from "cloudflare:workers";
import * as z from "zod";

import { record } from "~/activity/activity.server";
import { organisationScope, paymentData, platformData } from "~/db";
import { SUB_PROCESSOR_NOTICE_DAYS } from "~/landing/trust";

import {
	CHARGES_VAT,
	chargedEachPeriod,
	checkoutTrialEnd,
	type Interval,
	PAID_PLANS,
	type PaidPlan,
	PLAN_DETAILS,
	PRICE_CURRENCY,
	priceLookupKey,
	priceOfLookupKey,
	subscriptionEnded,
	subscriptionInForce,
} from "./plans";
import {
	CHECKOUT_SESSION_PLACEHOLDER,
	cancelSubscription,
	createCheckout,
	createCustomer,
	createPortal,
	expireCheckout,
	openCheckoutsOf,
	previewNextInvoice,
	priceAt,
	readCheckout,
	readSubscription,
	type StripeInvoicePreview,
	type StripeSubscription,
	setQuantity,
	subscriptionsOf,
} from "./stripe.server";

// How an organisation pays (TS-160, decision 93). Payment is on Stripe's
// pages: an owner is sent to Checkout and to the customer portal, and what
// the organisation then has is read back from Stripe, on the way back from
// Checkout and whenever Stripe sends an event. No address a browser can type
// and no event's own content decides a plan: each only names a subscription,
// which is then asked of Stripe.

/** Something the organisation's own state refuses, in a sentence for its owner. */
export type Refused = { ok: false; problem: string; status: number };

const refusal = (problem: string, status = 409): Refused => ({ ok: false, problem, status });

/** The seats a paid plan may hold, as the pricing page says: Team's 25, Business's 100. */
function overThePlan(plan: PaidPlan, seats: number): Refused | null {
	const { label, seats: most } = PLAN_DETAILS[plan];
	if (seats <= most) return null;
	return refusal(
		plan === "team"
			? `${label} holds up to ${most} people, and ${seats} seats were asked for. Choose Business.`
			: `${label} holds up to ${most} people, and ${seats} seats were asked for. Write to Timesifier for a larger plan.`,
	);
}

/**
 * Stripe's price for the plan, held to `PRICES`: the amount a person, in
 * pounds, before tax, each month or year. A price that is anything else is a
 * fault of the deployment, and nobody is sent to pay it.
 */
async function priceFor(plan: PaidPlan, interval: Interval): Promise<string> {
	const key = priceLookupKey(plan, interval);
	const price = await priceAt(key);
	const matches =
		price !== null &&
		price.unit_amount === chargedEachPeriod(plan, interval) &&
		price.currency === PRICE_CURRENCY.toLowerCase() &&
		price.tax_behavior === "exclusive" &&
		price.recurring?.interval === (interval === "monthly" ? "month" : "year") &&
		price.recurring.interval_count === 1;
	if (!matches) {
		console.error(`payment: Stripe's price at ${key} is not the one in PRICES`);
		throw new Error(`Stripe's price at ${key} is not the one in PRICES`);
	}
	return price.id;
}

const DAY_MS = 86_400_000;

/** An organisation's two instants of notice: when payment opened for it, and when its owners were told. */
export interface Noticed {
	paymentNoticeAt: Date | null;
	paymentNoticeSentAt: Date | null;
}

/**
 * The instant from which Stripe may be given something of an organisation
 * that was there before payment opened (decision 94):
 * `SUB_PROCESSOR_NOTICE_DAYS` days after its owners were told of the new
 * sub-processor by email. Null for an organisation made since, which never
 * waits; `"untold"` while its owners have not been told.
 */
export function stripeFrom(row: Noticed): Date | "untold" | null {
	if (row.paymentNoticeAt === null) return null;
	if (row.paymentNoticeSentAt === null) return "untold";
	return new Date(row.paymentNoticeSentAt.getTime() + SUB_PROCESSOR_NOTICE_DAYS * DAY_MS);
}

/** Whether Stripe may not yet be given anything of this organisation. */
export function stripeWaits(row: Noticed, now: Date): boolean {
	const from = stripeFrom(row);
	return from === "untold" || (from !== null && now.getTime() < from.getTime());
}

/** What an owner is told while it waits; `from` is the day it ends, where it is known. */
export function stripeWaitsWords(from: string | null): string {
	return `You can choose a plan ${from ? `from ${from}` : "soon"}. Stripe, which takes the payment, is new to the data processing agreement, and an organisation that was here before is given ${SUB_PROCESSOR_NOTICE_DAYS} days' notice of it by email.`;
}

/**
 * Where to send an owner to pay for `plan`: Stripe's Checkout, for as many
 * seats as the organisation uses now. The organisation's customer is made the
 * first time, and is its own from then on. The trial runs until the
 * organisation has had its notice (`checkoutTrialEnd`).
 */
export async function startCheckout(
	organisationId: string,
	choice: { plan: PaidPlan; interval: Interval },
	/** The settings page's address, which Stripe sends the person back to. */
	settingsUrl: string,
	now: Date,
): Promise<{ ok: true; url: string } | Refused | null> {
	const [row, used] = await Promise.all([
		paymentData.paymentOf(env.DB, organisationId),
		platformData.seatsUsed(env.DB, organisationId),
	]);
	if (!row) return null;
	if (stripeWaits(row, now)) return refusal(stripeWaitsWords(null));
	if (subscriptionInForce(row.subscriptionStatus)) {
		return refusal(
			"This organisation already pays for a plan. Change or cancel it in Manage payment.",
		);
	}
	const quantity = Math.max(used, 1);
	const over = overThePlan(choice.plan, quantity);
	if (over) return over;

	const priceId = await priceFor(choice.plan, choice.interval);
	const customerId =
		row.stripeCustomerId ??
		(await paymentData.keepCustomer(env.DB, organisationId, await createCustomer(row)));
	if (!customerId) return null;
	const url = await createCheckout({
		organisationId,
		customerId,
		priceId,
		quantity,
		trialEnd: checkoutTrialEnd(row, now),
		tax: CHARGES_VAT,
		successUrl: `${settingsUrl}?${CHECKOUT_PARAM}=${CHECKOUT_SESSION_PLACEHOLDER}`,
		cancelUrl: `${settingsUrl}#plan`,
	});
	return { ok: true, url };
}

/** The name of the settings page's query that carries a Checkout session back. */
export const CHECKOUT_PARAM = "checkout";

/** A Checkout session's id, as Stripe makes them. */
const SessionId = z.string().regex(/^cs_(test|live)_[A-Za-z0-9]{1,200}$/);

/**
 * Back from Checkout: reads the session from Stripe and, where it is this
 * organisation's and complete, gives the organisation what its subscription
 * says. The address names a session and decides nothing else: one that is
 * another organisation's, or not finished, changes nothing. False where the
 * session is not this organisation's to finish.
 */
export async function finishCheckout(
	organisationId: string,
	session: string,
	/** The owner who came back. */
	actor: string,
): Promise<boolean> {
	const sessionId = SessionId.safeParse(session);
	const row = await paymentData.paymentOf(env.DB, organisationId);
	if (!sessionId.success || !row?.stripeCustomerId) return false;
	const checkout = await readCheckout(sessionId.data);
	if (
		checkout.client_reference_id !== organisationId ||
		checkout.customer !== row.stripeCustomerId
	) {
		return false;
	}
	if (checkout.status === "complete" && checkout.subscription) {
		await applySubscription(row, checkout.subscription, actor);
	}
	return true;
}

/**
 * Gives the organisation what `subscription` says, as Stripe holds it now
 * (decision 93). In force (on trial, paid, or late while Stripe still tries
 * the payment): its plan, and its quantity as the seats. Ended (cancelled,
 * unpaid, or never begun): Free with Free's seats; nothing the organisation
 * holds is deleted. Its first payment still being made: the status alone.
 *
 * Nothing changes for a subscription of another customer, for a price that is
 * not one of the plans', or for the ending of a subscription the organisation
 * has since replaced.
 *
 * A change of plan, seats or status goes into the organisation's activity
 * log: as `actor`'s, the owner who made it here, or as Timesifier's own where
 * Stripe's event brought it.
 */
export async function applySubscription(
	row: paymentData.PaymentRow,
	subscription: StripeSubscription,
	actor: string | null = null,
): Promise<boolean> {
	if (subscription.customer !== row.stripeCustomerId) return false;
	const item = subscription.items.data[0];
	const price = priceOfLookupKey(item?.price.lookup_key);
	if (!item || !price) return false;
	const inForce = subscriptionInForce(subscription.status);
	const replaced =
		row.stripeSubscriptionId !== null && row.stripeSubscriptionId !== subscription.id;
	if (replaced && !inForce) return false;

	const before = { plan: row.plan, seats: row.seats, subscriptionStatus: row.subscriptionStatus };
	const after =
		inForce || subscriptionEnded(subscription.status)
			? {
					plan: inForce ? price.plan : "free",
					seats: inForce ? item.quantity : null,
					subscriptionStatus: subscription.status,
				}
			: { ...before, subscriptionStatus: subscription.status };
	if (
		before.plan !== after.plan ||
		before.seats !== after.seats ||
		before.subscriptionStatus !== after.subscriptionStatus
	) {
		await record(
			organisationScope(env.DB, row.id),
			actor,
			"plan.changed",
			{ type: "organisation", id: row.id, ownerId: null },
			{ before, after },
			actor ? "web" : "system",
		);
	}
	if (!inForce && !subscriptionEnded(subscription.status)) {
		await paymentData.keepSubscriptionStatus(env.DB, row.id, subscription);
		return true;
	}
	await paymentData.keepSubscription(env.DB, row.id, {
		plan: after.plan,
		seats: after.seats,
		stripeSubscriptionId: subscription.id,
		subscriptionStatus: subscription.status,
		subscriptionInterval: price.interval,
		subscriptionRenewsAt: inForce ? item.current_period_end : null,
		subscriptionCancelAt: inForce
			? (subscription.cancel_at ??
				(subscription.cancel_at_period_end ? item.current_period_end : null))
			: null,
	});
	return true;
}

/** What the next invoice will carry, in the words the page says. */
export interface NextInvoice {
	/** When Stripe makes it. */
	at: Date;
	/** What is due, VAT included, as money: "£36.00". */
	due: string;
	/** The VAT in it, as money; null where there is none. */
	vat: string | null;
}

function nextInvoiceOf(preview: StripeInvoicePreview): NextInvoice {
	const money = new Intl.NumberFormat("en-GB", {
		style: "currency",
		currency: preview.currency.toUpperCase(),
	});
	const tax =
		preview.total_excluding_tax === null ? 0 : preview.amount_due - preview.total_excluding_tax;
	return {
		at: preview.next_payment_attempt ?? preview.period_end,
		due: money.format(preview.amount_due / 100),
		vat: tax > 0 ? money.format(tax / 100) : null,
	};
}

/**
 * Sets the seats an organisation pays for: Stripe's quantity first, then the
 * organisation's seats from what Stripe answers. Never fewer than the people
 * who hold one now, nor more than the plan holds.
 */
export async function changeSeats(
	organisationId: string,
	seats: number,
	/** The owner who asked. */
	actor: string,
): Promise<{ ok: true; seats: number; next: NextInvoice } | Refused | null> {
	const [row, used] = await Promise.all([
		paymentData.paymentOf(env.DB, organisationId),
		platformData.seatsUsed(env.DB, organisationId),
	]);
	if (!row) return null;
	const plan = PAID_PLANS.find((paid) => paid === row.plan);
	if (!row.stripeSubscriptionId || !subscriptionInForce(row.subscriptionStatus) || !plan) {
		return refusal("This organisation does not pay for a plan yet. Choose a plan first.");
	}
	if (seats < used) {
		return refusal(
			`${used} people hold a seat now, so the plan needs at least ${used}. Remove someone or cancel an invitation first.`,
		);
	}
	const over = overThePlan(plan, seats);
	if (over) return over;

	const subscription = await readSubscription(row.stripeSubscriptionId);
	if (subscription.customer !== row.stripeCustomerId) return null;
	const changed = await setQuantity(subscription, seats);
	await applySubscription(row, changed, actor);
	return {
		ok: true,
		seats: changed.items.data[0]?.quantity ?? seats,
		next: nextInvoiceOf(await previewNextInvoice(changed.id)),
	};
}

/** Where to send an owner to manage payment: Stripe's customer portal for this organisation's customer, and no other. */
export async function openPortal(
	organisationId: string,
	returnUrl: string,
): Promise<{ ok: true; url: string } | Refused | null> {
	const row = await paymentData.paymentOf(env.DB, organisationId);
	if (!row) return null;
	if (!row.stripeCustomerId) {
		return refusal("There is no payment to manage yet. Choose a plan first.");
	}
	return { ok: true, url: await createPortal(row.stripeCustomerId, returnUrl) };
}

/**
 * Whether a subscription gives the organisation its plan now, whether or not
 * paying for a plan is open: what deleting it would cancel, for the page that
 * asks first.
 */
export async function paysNow(organisationId: string): Promise<boolean> {
	const row = await paymentData.paymentOf(env.DB, organisationId);
	return subscriptionInForce(row?.subscriptionStatus ?? null);
}

/**
 * Ends what an organisation pays, before the organisation is deleted: every
 * path that deletes one calls this first, and deletes nothing if it throws.
 * A deleted organisation has no owner and no settings page, so a subscription
 * left behind would be charged with nobody able to reach it.
 *
 * The customer's Checkout sessions that are still open are closed, so nobody
 * pays for an organisation that is gone, and then each subscription Stripe
 * holds for the customer is cancelled now, with no further invoice. Stripe is
 * asked which there are: the row may not know yet of one just paid for. What
 * each cancellation answers is written to the organisation as an event would
 * write it, so one that is then not deleted stands as Stripe says.
 *
 * It does not ask whether paying for a plan is open: an organisation that
 * pays goes on paying while it is closed. One with no customer at Stripe
 * asks nothing of Stripe, and needs no key. Asked again after a failure, it
 * cancels what is left.
 */
export async function endPayment(organisationId: string): Promise<void> {
	const row = await paymentData.paymentOf(env.DB, organisationId);
	if (!row?.stripeCustomerId) return;
	for (const sessionId of await openCheckoutsOf(row.stripeCustomerId)) {
		await expireCheckout(sessionId);
	}
	for (const subscription of await subscriptionsOf(row.stripeCustomerId)) {
		if (subscriptionEnded(subscription.status)) continue;
		const cancelled = await cancelSubscription(subscription.id);
		if (cancelled) await applySubscription(row, cancelled);
	}
}

// ---------------------------------------------------------------------------
// Stripe's events

/** An event, as far as it is read: which it is, and the ids its object names. */
export const StripeEvent = z.object({
	id: z.string().min(1).max(255),
	type: z.string().min(1).max(100),
	data: z.object({
		object: z.object({
			id: z.string().max(255).optional(),
			customer: z.string().max(255).nullish(),
			subscription: z.string().max(255).nullish(),
		}),
	}),
});
export type StripeEvent = z.output<typeof StripeEvent>;

/** The events acted on. Any other is answered and left alone. */
export const HANDLED_EVENTS: readonly string[] = [
	"checkout.session.completed",
	"customer.subscription.created",
	"customer.subscription.updated",
	"customer.subscription.deleted",
	"invoice.payment_failed",
];

/**
 * Acts on one event, once: its id is taken first, and one already taken does
 * nothing. An event names a customer and a subscription; the organisation is
 * the one whose customer that is, and what it gets is the subscription as
 * Stripe holds it now, so events that arrive late or out of order end at the
 * same state. A failed payment asks after the organisation's own
 * subscription. If Stripe cannot be asked, the id is given back and the error
 * thrown, so Stripe's next delivery is acted on.
 */
export async function takeEvent(event: StripeEvent): Promise<"done" | "repeat" | "ignored"> {
	if (!HANDLED_EVENTS.includes(event.type)) return "ignored";
	if (!(await paymentData.takeStripeEvent(env.DB, event))) return "repeat";
	try {
		const { object } = event.data;
		const row = object.customer
			? await paymentData.paymentOfCustomer(env.DB, object.customer)
			: null;
		if (!row) return "ignored";
		const subscriptionId = event.type.startsWith("customer.subscription.")
			? object.id
			: event.type === "invoice.payment_failed"
				? row.stripeSubscriptionId
				: object.subscription;
		if (!subscriptionId) return "ignored";
		await applySubscription(row, await readSubscription(subscriptionId));
		return "done";
	} catch (error) {
		await paymentData.releaseStripeEvent(env.DB, event.id);
		throw error;
	}
}
