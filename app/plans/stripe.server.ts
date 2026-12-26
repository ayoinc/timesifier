import { env } from "cloudflare:workers";
import * as z from "zod";

import { required, type Settings, setting } from "~/lib/deployment";

// Stripe, asked over its REST API with `fetch` (TS-160, decision 93). This is
// the only module that holds the secret key or names Stripe's addresses. Each
// answer is read through a schema that keeps the few fields the application
// uses, so nothing else of a customer's is held in memory or logged.

const API = "https://api.stripe.com/v1";

/**
 * The version of Stripe's API every request names, so an answer's shape does
 * not change when the account's default does. In this one a subscription's
 * period is on its item, and the next invoice is `invoices/create_preview`.
 */
export const STRIPE_VERSION = "2026-12-16.endive";

/** How long Stripe is given to answer. */
const TIMEOUT_MS = 10_000;

/** A secret or restricted key, of the sandbox or live. */
const KEY_SHAPE = /^(sk|rk)_(test|live)_\w+$/;

/**
 * The deployment's Stripe key. A live key works in production alone: a
 * preview, a developer's machine and the tests hold a sandbox key, and a live
 * one found there is refused before any request is made, so none of them can
 * make a charge.
 */
export function stripeKey(settings: Settings): string {
	const key = required(settings, "STRIPE_SECRET_KEY", KEY_SHAPE);
	if (!key.includes("_live_") || setting(settings, "ENVIRONMENT") === "production") return key;
	console.error("deployment: STRIPE_SECRET_KEY is a live key outside production");
	throw new Error("STRIPE_SECRET_KEY is a live key outside production");
}

/** Stripe refused a request, or could not be reached. The message holds the status and Stripe's code, never a value sent. */
export class StripeError extends Error {
	readonly status: number;
	constructor(status: number, code: string) {
		super(`Stripe answered ${status} ${code}`);
		this.name = "StripeError";
		this.status = status;
	}
}

type Params = Record<string, string | number | boolean | undefined>;

function encode(params: Params): string {
	const body = new URLSearchParams();
	for (const [name, value] of Object.entries(params)) {
		if (value !== undefined) body.append(name, String(value));
	}
	return body.toString();
}

const Refusal = z.object({ error: z.object({ code: z.string().optional(), type: z.string() }) });

async function ask<Schema extends z.ZodType>(
	method: "GET" | "POST" | "DELETE",
	path: string,
	params: Params,
	schema: Schema,
	idempotencyKey?: string,
): Promise<z.output<Schema>> {
	const key = stripeKey(env);
	const query = encode(params);
	let response: Response;
	try {
		response = await fetch(`${API}${path}${method !== "POST" && query ? `?${query}` : ""}`, {
			method,
			headers: {
				Authorization: `Bearer ${key}`,
				"Stripe-Version": STRIPE_VERSION,
				...(method === "POST" && { "Content-Type": "application/x-www-form-urlencoded" }),
				...(idempotencyKey && { "Idempotency-Key": idempotencyKey }),
			},
			body: method === "POST" ? query : undefined,
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
	} catch (error) {
		throw new StripeError(0, error instanceof Error ? error.name : "unreachable");
	}
	const body: unknown = await response.json().catch(() => null);
	if (!response.ok) {
		const refusal = Refusal.safeParse(body);
		throw new StripeError(
			response.status,
			refusal.success ? (refusal.data.error.code ?? refusal.data.error.type) : "unknown",
		);
	}
	const read = schema.safeParse(body);
	if (!read.success) throw new StripeError(response.status, "unexpected_answer");
	return read.data;
}

/** Stripe counts time in whole seconds. */
const Instant = z
	.number()
	.int()
	.transform((at) => new Date(at * 1000));

// ---------------------------------------------------------------------------
// Prices

const Price = z.object({
	id: z.string(),
	lookup_key: z.string().nullable(),
	unit_amount: z.number().int().nullable(),
	currency: z.string(),
	tax_behavior: z.string().nullable(),
	recurring: z.object({ interval: z.string(), interval_count: z.number().int() }).nullable(),
});
export type StripePrice = z.output<typeof Price>;

/** The active price at `lookupKey`, or null where the account has none. */
export async function priceAt(lookupKey: string): Promise<StripePrice | null> {
	const { data } = await ask(
		"GET",
		"/prices",
		{ "lookup_keys[]": lookupKey, active: true, limit: 1 },
		z.object({ data: z.array(Price) }),
	);
	return data[0] ?? null;
}

// ---------------------------------------------------------------------------
// Customers

/** Makes the organisation's customer. Its name is the organisation's; the invoice's address is asked for on Checkout. */
export async function createCustomer(organisation: { id: string; name: string }): Promise<string> {
	const { id } = await ask(
		"POST",
		"/customers",
		{ name: organisation.name, "metadata[organisation_id]": organisation.id },
		z.object({ id: z.string() }),
		// One customer an organisation, however many times the request is made.
		`customer-${organisation.id}`,
	);
	return id;
}

// ---------------------------------------------------------------------------
// Subscriptions

const Subscription = z.object({
	id: z.string(),
	customer: z.string(),
	status: z.string(),
	cancel_at: Instant.nullable(),
	cancel_at_period_end: z.boolean(),
	items: z.object({
		data: z
			.array(
				z.object({
					id: z.string(),
					quantity: z.number().int(),
					current_period_end: Instant,
					price: z.object({ lookup_key: z.string().nullable() }),
				}),
			)
			.min(1),
	}),
});
export type StripeSubscription = z.output<typeof Subscription>;

export function readSubscription(subscriptionId: string): Promise<StripeSubscription> {
	return ask("GET", `/subscriptions/${encodeURIComponent(subscriptionId)}`, {}, Subscription);
}

/** Sets how many people the subscription pays for. The difference for the days left goes on the next invoice. */
export function setQuantity(
	subscription: StripeSubscription,
	quantity: number,
): Promise<StripeSubscription> {
	return ask(
		"POST",
		`/subscriptions/${encodeURIComponent(subscription.id)}`,
		{
			"items[0][id]": subscription.items.data[0]?.id,
			"items[0][quantity]": quantity,
			proration_behavior: "create_prorations",
		},
		Subscription,
	);
}

/** How many of a list Stripe gives at once: its most. */
const PAGE = 100;

/**
 * The customer's subscriptions that have not been cancelled, whatever the
 * organisation's row knows of them: asked of Stripe a page at a time, so one
 * paid for on Checkout that no event has yet reported is among them.
 */
export async function subscriptionsOf(customerId: string): Promise<StripeSubscription[]> {
	const found: StripeSubscription[] = [];
	for (;;) {
		const page = await ask(
			"GET",
			"/subscriptions",
			{ customer: customerId, limit: PAGE, starting_after: found.at(-1)?.id },
			z.object({ data: z.array(Subscription), has_more: z.boolean() }),
		);
		found.push(...page.data);
		if (!page.has_more || page.data.length === 0) return found;
	}
}

/**
 * Cancels a subscription now, not at the end of its period, and makes no
 * invoice for it: nothing is invoiced for what was used (`invoice_now`), no
 * proration is made (`prorate`), and Stripe drops the prorations that were
 * waiting and stops collecting the customer's open invoices. Returns the
 * subscription as it then stands, or null where Stripe no longer holds one
 * to cancel, which is the same end.
 * https://docs.stripe.com/api/subscriptions/cancel
 */
export async function cancelSubscription(
	subscriptionId: string,
): Promise<StripeSubscription | null> {
	try {
		return await ask(
			"DELETE",
			`/subscriptions/${encodeURIComponent(subscriptionId)}`,
			{ invoice_now: false, prorate: false },
			Subscription,
		);
	} catch (error) {
		if (error instanceof StripeError && error.status === 404) return null;
		throw error;
	}
}

const Preview = z.object({
	currency: z.string(),
	amount_due: z.number().int(),
	total_excluding_tax: z.number().int().nullable(),
	next_payment_attempt: Instant.nullable(),
	period_end: Instant,
});
export type StripeInvoicePreview = z.output<typeof Preview>;

/** The subscription's next invoice, as Stripe would make it now. */
export function previewNextInvoice(subscriptionId: string): Promise<StripeInvoicePreview> {
	return ask("POST", "/invoices/create_preview", { subscription: subscriptionId }, Preview);
}

// ---------------------------------------------------------------------------
// Checkout and the customer portal

/** What Stripe puts in the return address for the session's id. */
export const CHECKOUT_SESSION_PLACEHOLDER = "{CHECKOUT_SESSION_ID}";

/**
 * Opens Checkout for a subscription of `quantity` people at `price`, and
 * returns the address of Stripe's page. With `tax`, Stripe works out the VAT
 * from the address the customer gives (`automatic_tax`) and takes a VAT
 * number; without it neither is asked of Stripe, and no tax is added. Either
 * way Stripe keeps the billing address and name on the customer.
 */
export async function createCheckout(checkout: {
	organisationId: string;
	customerId: string;
	priceId: string;
	quantity: number;
	trialEnd: Date | null;
	/** Whether VAT is charged: `CHARGES_VAT`. */
	tax: boolean;
	successUrl: string;
	cancelUrl: string;
}): Promise<string> {
	const { url } = await ask(
		"POST",
		"/checkout/sessions",
		{
			mode: "subscription",
			customer: checkout.customerId,
			client_reference_id: checkout.organisationId,
			"line_items[0][price]": checkout.priceId,
			"line_items[0][quantity]": checkout.quantity,
			"automatic_tax[enabled]": checkout.tax ? true : undefined,
			"customer_update[address]": "auto",
			"customer_update[name]": "auto",
			billing_address_collection: "required",
			"tax_id_collection[enabled]": checkout.tax ? true : undefined,
			"subscription_data[metadata][organisation_id]": checkout.organisationId,
			"subscription_data[trial_end]": checkout.trialEnd
				? Math.floor(checkout.trialEnd.getTime() / 1000)
				: undefined,
			success_url: checkout.successUrl,
			cancel_url: checkout.cancelUrl,
		},
		z.object({ url: z.url() }),
	);
	return url;
}

const CheckoutSession = z.object({
	id: z.string(),
	status: z.string().nullable(),
	customer: z.string().nullable(),
	client_reference_id: z.string().nullable(),
	subscription: Subscription.nullable(),
});
export type StripeCheckoutSession = z.output<typeof CheckoutSession>;

/** A Checkout session with its subscription, as Stripe holds them now. */
export function readCheckout(sessionId: string): Promise<StripeCheckoutSession> {
	return ask(
		"GET",
		`/checkout/sessions/${encodeURIComponent(sessionId)}`,
		{ "expand[]": "subscription" },
		CheckoutSession,
	);
}

/** The ids of the customer's Checkout sessions that can still be paid. */
export async function openCheckoutsOf(customerId: string): Promise<string[]> {
	const found: string[] = [];
	for (;;) {
		const page = await ask(
			"GET",
			"/checkout/sessions",
			{ customer: customerId, status: "open", limit: PAGE, starting_after: found.at(-1) },
			z.object({ data: z.array(z.object({ id: z.string() })), has_more: z.boolean() }),
		);
		found.push(...page.data.map(({ id }) => id));
		if (!page.has_more || page.data.length === 0) return found;
	}
}

/** Closes a Checkout session that was open, so nobody can pay on it. */
export async function expireCheckout(sessionId: string): Promise<void> {
	await ask(
		"POST",
		`/checkout/sessions/${encodeURIComponent(sessionId)}/expire`,
		{},
		z.object({ id: z.string() }),
	);
}

/** Opens Stripe's customer portal for one customer, and returns its address. */
export async function createPortal(customerId: string, returnUrl: string): Promise<string> {
	const { url } = await ask(
		"POST",
		"/billing_portal/sessions",
		{ customer: customerId, return_url: returnUrl },
		z.object({ url: z.url() }),
	);
	return url;
}

// ---------------------------------------------------------------------------
// The webhook's signature

/** How old a signed event may be, either way of the clock: Stripe's own five minutes. */
export const SIGNATURE_TOLERANCE_SECONDS = 5 * 60;

const encoder = new TextEncoder();

/**
 * Whether Stripe signed `body` with `secret`: the header carries the time of
 * signing and one or more signatures, each the HMAC-SHA-256 of
 * `<time>.<body>`. The comparison is the platform's, which takes the same
 * time wherever two differ. An event signed more than five minutes from `now`
 * is refused, so one that was read on its way cannot be sent again later.
 * https://docs.stripe.com/webhooks#verify-manually
 */
export async function isSignedByStripe(
	secret: string,
	header: string | null,
	body: string,
	now: number,
): Promise<boolean> {
	if (!header) return false;
	const parts = header.split(",").map((part) => part.trim().split("="));
	const time = parts.find(([name]) => name === "t")?.[1] ?? "";
	const signatures = parts.filter(([name]) => name === "v1").map(([, value]) => value ?? "");
	if (!/^\d{1,12}$/.test(time)) return false;
	if (Math.abs(Math.floor(now / 1000) - Number(time)) > SIGNATURE_TOLERANCE_SECONDS) return false;

	const key = await crypto.subtle.importKey(
		"raw",
		encoder.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["verify"],
	);
	const signed = encoder.encode(`${time}.${body}`);
	for (const signature of signatures) {
		if (!/^[0-9a-f]{64}$/.test(signature)) continue;
		const bytes = Uint8Array.from(signature.match(/../g) ?? [], (pair) =>
			Number.parseInt(pair, 16),
		);
		if (await crypto.subtle.verify("HMAC", key, bytes, signed)) return true;
	}
	return false;
}
