import { env } from "cloudflare:workers";
import { redirect } from "react-router";
import * as z from "zod";

import { paymentData } from "~/db";
import { paymentOpen } from "~/lib/deployment";
import { type Membership, notFound } from "~/organisations/membership.server";
import { declined, done } from "~/organisations/outcome.server";
import { NOT_ALLOWED } from "~/organisations/problems";
import { destinationPath } from "~/shell/destinations";
import { dayOf } from "~/time/calendar";
import { formatDayWithYear } from "~/time/format";

import {
	CHECKOUT_PARAM,
	changeSeats,
	finishCheckout,
	openPortal,
	type Refused,
	startCheckout,
	stripeFrom,
	stripeWaits,
	stripeWaitsWords,
} from "./payment.server";
import {
	chargeInWords,
	INTERVALS,
	MAX_SEATS,
	noChargeBefore,
	PAID_PLANS,
	PLAN_DETAILS,
	subscriptionInForce,
} from "./plans";
import { StripeError } from "./stripe.server";

/**
 * Workspace settings' Plan (TS-160, decision 93): the forms that send an
 * owner to pay, change the seats paid for and open Stripe's customer portal,
 * which only an owner sends, and what the section shows of payment.
 *
 * All of it is there only where paying for a plan is open on the deployment
 * (`PAYMENT_OPEN`, app/lib/deployment.ts). Where it is closed the section
 * shows nothing of payment, each form is refused before Stripe is asked
 * anything, and an address that names a Checkout session is the settings
 * page's own.
 */

/** What every form of the section is answered with while paying for a plan is closed. */
export const PAYMENT_CLOSED = "Paying for a plan is not open. Nothing was changed.";

export const PAYMENT_FORMS = [
	z.object({
		intent: z.literal("checkout"),
		plan: z.enum(PAID_PLANS),
		interval: z.enum(INTERVALS),
	}),
	z.object({ intent: z.literal("seats"), seats: z.coerce.number().int().min(1).max(MAX_SEATS) }),
	z.object({ intent: z.literal("manage-payment") }),
] as const;

const PaymentForm = z.discriminatedUnion("intent", [...PAYMENT_FORMS]);
export type PaymentForm = z.infer<typeof PaymentForm>;

/** What the section shows of payment. Days are written out in the organisation's zone. */
export interface PaymentSettingsData {
	/** Whether the person is an owner: only they are shown the buttons. */
	canPay: boolean;
	/** Whether a subscription gives the plan now. */
	paying: boolean;
	/** How the subscription stands, where there is or was one: Stripe's word. */
	status: string | null;
	interval: string | null;
	/** The day the period paid for ends and the next invoice is made. */
	renewsOn: string | null;
	/** The day the subscription ends, where it has been cancelled. */
	endsOn: string | null;
	/** Whether Stripe holds a customer for the organisation, so there is payment to manage. */
	hasCustomer: boolean;
	/** The day before which nothing is charged, while it is still to come. */
	noChargeBefore: string | null;
	/** Why no plan can be chosen yet, where Stripe's notice has not run for this organisation; else null. */
	waits: string | null;
	/** What an owner chooses between, with each price in words. */
	choices: { plan: string; label: string; seats: number; prices: Record<string, string> }[];
}

export async function paymentSettingsData(
	organisation: { id: string; timeZone: string },
	isOwner: boolean,
	now: Date,
): Promise<PaymentSettingsData | null> {
	if (!paymentOpen(env)) return null;
	const row = await paymentData.paymentOf(env.DB, organisation.id);
	if (!row) return null;
	const day = (at: Date | null) =>
		at ? formatDayWithYear(dayOf(at.getTime(), organisation.timeZone)) : null;
	const paying = subscriptionInForce(row.subscriptionStatus);
	const free = noChargeBefore(row);
	const from = stripeFrom(row);
	return {
		canPay: isOwner,
		paying,
		status: row.subscriptionStatus,
		interval: row.subscriptionInterval,
		renewsOn: paying ? day(row.subscriptionRenewsAt) : null,
		endsOn: paying ? day(row.subscriptionCancelAt) : null,
		hasCustomer: row.stripeCustomerId !== null,
		noChargeBefore: free.getTime() > now.getTime() ? day(free) : null,
		waits: stripeWaits(row, now) ? stripeWaitsWords(from instanceof Date ? day(from) : null) : null,
		choices: PAID_PLANS.map((plan) => ({
			plan,
			label: PLAN_DETAILS[plan].label,
			seats: PLAN_DETAILS[plan].seats,
			prices: Object.fromEntries(
				INTERVALS.map((interval) => [interval, chargeInWords(plan, interval)]),
			),
		})),
	};
}

/**
 * Back from Checkout (`?checkout=<session>` on the settings page): an owner's
 * organisation gets what Stripe says the session bought, and the person is
 * sent on to the page without the query. Anybody else, or a session that is
 * not this organisation's, gets the 404 of a page that is not theirs.
 */
export async function checkoutReturn(request: Request, membership: Membership): Promise<void> {
	const session = new URL(request.url).searchParams.get(CHECKOUT_PARAM);
	if (session === null || !paymentOpen(env)) return;
	const { organisation, role, user } = membership;
	if (role !== "owner") throw notFound();
	let finished: boolean;
	try {
		finished = await finishCheckout(organisation.id, session, user.id);
	} catch (error) {
		// A session Stripe does not know is nobody's; any other fault of Stripe's is ours to show.
		if (error instanceof StripeError && error.status === 404) throw notFound();
		throw error;
	}
	if (!finished) throw notFound();
	throw redirect(`${destinationPath(organisation.slug, "settings")}#plan`);
}

const STRIPE_UNREACHABLE = "Stripe did not answer, so nothing was changed. Try again in a moment.";

/** What one of the section's forms asks for, as `membership`, at `now`. */
export async function paymentAction(
	input: PaymentForm,
	membership: Membership,
	request: Request,
	now: number,
) {
	// Closed, there is nothing here for anybody, whatever their role.
	if (!paymentOpen(env)) return declined(PAYMENT_CLOSED, 404);
	const { organisation, role, user } = membership;
	// Only an owner pays for the organisation, as only an owner accepts its agreement.
	if (role !== "owner") return declined(NOT_ALLOWED, 403);
	const settingsUrl = `${new URL(request.url).origin}${destinationPath(organisation.slug, "settings")}`;

	let outcome:
		| { ok: true; url: string }
		| { ok: true; seats: number; next: { at: Date; due: string; vat: string | null } }
		| Refused
		| null;
	try {
		outcome =
			input.intent === "checkout"
				? await startCheckout(organisation.id, input, settingsUrl, new Date(now))
				: input.intent === "seats"
					? await changeSeats(organisation.id, input.seats, user.id)
					: await openPortal(organisation.id, `${settingsUrl}#plan`);
	} catch (error) {
		if (!(error instanceof StripeError)) throw error;
		// The status and Stripe's code: nothing that was sent.
		console.error(`payment: ${error.message}`);
		return declined(STRIPE_UNREACHABLE, 502);
	}
	if (!outcome) throw notFound();
	if (!outcome.ok) return declined(outcome.problem, outcome.status);
	if ("url" in outcome) return redirect(outcome.url);

	const { seats, next } = outcome;
	const on = formatDayWithYear(dayOf(next.at.getTime(), organisation.timeZone));
	return done(
		`The plan now pays for ${seats} ${seats === 1 ? "seat" : "seats"}. The next invoice, on ${on}, will carry ${next.due}${next.vat ? `, of which ${next.vat} is VAT` : ""}.`,
	);
}
