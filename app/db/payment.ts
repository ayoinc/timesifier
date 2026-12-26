import { and, asc, eq, isNotNull, isNull, lt } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { STRIPE_EVENT_KEEP_DAYS } from "~/plans/plans";
import * as clock from "~/time/clock";
import { organisations, stripeEvents } from "./schema";

// What an organisation pays for (TS-160, decision 93): its customer and its
// subscription at Stripe, and the events Stripe has sent. These are columns
// of the organisation itself, not rows an organisation keeps, so they are
// read and written here, by the organisation's id or by its customer, which
// is how Stripe names it. Nothing else writes them.

const DAY = 86_400_000;

const PAYMENT_COLUMNS = {
	id: organisations.id,
	name: organisations.name,
	slug: organisations.slug,
	createdAt: organisations.createdAt,
	plan: organisations.plan,
	seats: organisations.seats,
	trialEndsAt: organisations.trialEndsAt,
	stripeCustomerId: organisations.stripeCustomerId,
	stripeSubscriptionId: organisations.stripeSubscriptionId,
	subscriptionStatus: organisations.subscriptionStatus,
	subscriptionInterval: organisations.subscriptionInterval,
	subscriptionRenewsAt: organisations.subscriptionRenewsAt,
	subscriptionCancelAt: organisations.subscriptionCancelAt,
	paymentNoticeAt: organisations.paymentNoticeAt,
	paymentNoticeSentAt: organisations.paymentNoticeSentAt,
};

/** An organisation as payment knows it. */
export interface PaymentRow {
	id: string;
	name: string;
	slug: string;
	createdAt: Date;
	plan: string;
	seats: number | null;
	trialEndsAt: Date | null;
	stripeCustomerId: string | null;
	stripeSubscriptionId: string | null;
	subscriptionStatus: string | null;
	subscriptionInterval: string | null;
	subscriptionRenewsAt: Date | null;
	subscriptionCancelAt: Date | null;
	paymentNoticeAt: Date | null;
	paymentNoticeSentAt: Date | null;
}

/** The organisation's plan and what it holds at Stripe. */
export async function paymentOf(
	database: D1Database,
	organisationId: string,
): Promise<PaymentRow | null> {
	const [row] = await drizzle(database)
		.select(PAYMENT_COLUMNS)
		.from(organisations)
		.where(eq(organisations.id, organisationId))
		.limit(1);
	return row ?? null;
}

/** The organisation whose customer at Stripe is `customerId`, or null: an event about anybody else's customer finds none. */
export async function paymentOfCustomer(
	database: D1Database,
	customerId: string,
): Promise<PaymentRow | null> {
	const [row] = await drizzle(database)
		.select(PAYMENT_COLUMNS)
		.from(organisations)
		.where(eq(organisations.stripeCustomerId, customerId))
		.limit(1);
	return row ?? null;
}

/**
 * Gives the organisation its customer at Stripe, once: a second request that
 * made another finds one already there and changes nothing. Returns the
 * customer the organisation now has.
 */
export async function keepCustomer(
	database: D1Database,
	organisationId: string,
	customerId: string,
): Promise<string | null> {
	const db = drizzle(database);
	await db
		.update(organisations)
		.set({ stripeCustomerId: customerId, updatedAt: new Date(clock.now()) })
		.where(and(eq(organisations.id, organisationId), isNull(organisations.stripeCustomerId)));
	const [row] = await db
		.select({ stripeCustomerId: organisations.stripeCustomerId })
		.from(organisations)
		.where(eq(organisations.id, organisationId))
		.limit(1);
	return row?.stripeCustomerId ?? null;
}

/** What a subscription makes of an organisation: its plan columns and the subscription's own. */
export interface SubscriptionState {
	plan: string;
	seats: number | null;
	stripeSubscriptionId: string;
	subscriptionStatus: string;
	subscriptionInterval: string | null;
	subscriptionRenewsAt: Date | null;
	subscriptionCancelAt: Date | null;
}

/** Writes what Stripe says. A subscription takes the place of any trial the console set. */
export async function keepSubscription(
	database: D1Database,
	organisationId: string,
	state: SubscriptionState,
): Promise<void> {
	await drizzle(database)
		.update(organisations)
		.set({ ...state, trialEndsAt: null, updatedAt: new Date(clock.now()) })
		.where(eq(organisations.id, organisationId));
}

/** Records a subscription's status alone, where it does not decide the plan: one whose first payment has not been made. */
export async function keepSubscriptionStatus(
	database: D1Database,
	organisationId: string,
	subscription: { id: string; status: string },
): Promise<void> {
	await drizzle(database)
		.update(organisations)
		.set({
			stripeSubscriptionId: subscription.id,
			subscriptionStatus: subscription.status,
			updatedAt: new Date(clock.now()),
		})
		.where(eq(organisations.id, organisationId));
}

/**
 * Takes an event by Stripe's id: true the first time, false for one already
 * taken. One statement, so two deliveries at once cannot both take it.
 */
export async function takeStripeEvent(
	database: D1Database,
	event: { id: string; type: string },
): Promise<boolean> {
	const taken = await drizzle(database)
		.insert(stripeEvents)
		.values({ id: event.id, type: event.type })
		.onConflictDoNothing()
		.returning({ id: stripeEvents.id });
	return taken.length > 0;
}

/** Gives an event back, so that Stripe's next delivery of it is acted on: what acting on it needed has failed. */
export async function releaseStripeEvent(database: D1Database, eventId: string): Promise<void> {
	await drizzle(database).delete(stripeEvents).where(eq(stripeEvents.id, eventId));
}

/**
 * Marks an organisation made while paying for a plan was closed as one that
 * was there before payment opened, as migration 0053 marked those of its day:
 * it accepted the agreement that does not name Stripe, so its owners are told
 * when payment opens and Stripe waits for their notice to run.
 */
export async function markThereBeforePayment(
	database: D1Database,
	organisationId: string,
	now: Date,
): Promise<void> {
	await drizzle(database)
		.update(organisations)
		.set({ paymentNoticeAt: now })
		.where(and(eq(organisations.id, organisationId), isNull(organisations.paymentNoticeAt)));
}

/** An organisation whose owners are to be told that payment has opened. */
export interface PaymentNoticeDue {
	id: string;
	timeZone: string;
	createdAt: Date;
	plan: string;
	seats: number | null;
	trialEndsAt: Date | null;
	paymentNoticeAt: Date | null;
}

/** Up to `limit` organisations that were there before payment opened and whose owners have not been told, oldest first. */
export async function paymentNoticesDue(database: D1Database, limit: number): Promise<string[]> {
	const due = await drizzle(database)
		.select({ id: organisations.id })
		.from(organisations)
		.where(and(isNotNull(organisations.paymentNoticeAt), isNull(organisations.paymentNoticeSentAt)))
		.orderBy(asc(organisations.createdAt))
		.limit(limit);
	return due.map(({ id }) => id);
}

/**
 * Takes one such organisation, marking it as told at `now` in the statement
 * that finds it still untold: of two runs at once one takes it, and it is
 * never taken twice. Null where another run has it.
 */
export async function takePaymentNotice(
	database: D1Database,
	organisationId: string,
	now: Date,
): Promise<PaymentNoticeDue | null> {
	const [taken] = await drizzle(database)
		.update(organisations)
		.set({ paymentNoticeSentAt: now })
		.where(
			and(
				eq(organisations.id, organisationId),
				isNotNull(organisations.paymentNoticeAt),
				isNull(organisations.paymentNoticeSentAt),
			),
		)
		.returning({
			id: organisations.id,
			timeZone: organisations.timeZone,
			createdAt: organisations.createdAt,
			plan: organisations.plan,
			seats: organisations.seats,
			trialEndsAt: organisations.trialEndsAt,
			paymentNoticeAt: organisations.paymentNoticeAt,
		});
	return taken ?? null;
}

/** Gives an organisation back to `paymentNoticesDue`: telling its owners failed, and nothing was written. */
export async function releasePaymentNotice(
	database: D1Database,
	organisationId: string,
): Promise<void> {
	await drizzle(database)
		.update(organisations)
		.set({ paymentNoticeSentAt: null })
		.where(eq(organisations.id, organisationId));
}

/** Deletes the events taken more than `STRIPE_EVENT_KEEP_DAYS` days before `now`. */
export async function deleteOldStripeEvents(database: D1Database, now: Date): Promise<void> {
	await drizzle(database)
		.delete(stripeEvents)
		.where(lt(stripeEvents.createdAt, new Date(now.getTime() - STRIPE_EVENT_KEEP_DAYS * DAY)));
}
