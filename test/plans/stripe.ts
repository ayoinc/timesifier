import { env, exports } from "cloudflare:workers";
import { vi } from "vitest";
import { STRIPE_WEBHOOK_PATH } from "~/plans/paths";

import { ORIGIN } from "../auth/harness";

// Stripe, answered at the `fetch` boundary (TS-160): the tests reach no
// network, so this stands where `https://api.stripe.com` is and answers the
// few requests the application makes, in the shape Stripe's API gave on
// 25 December 2026 (version 2026-12-16.endive, asked of the sandbox). It keeps
// what it was asked, so a test can say what was sent and in which order.

const API = "https://api.stripe.com/v1";

/**
 * The four prices, as the sandbox held them on 25 December 2026: pence a
 * person, each month or year, in pounds, before tax.
 */
export const STRIPE_PRICES: Record<string, { amount: number; interval: "month" | "year" }> = {
	timesifier_team_monthly: { amount: 600, interval: "month" },
	timesifier_team_yearly: { amount: 6000, interval: "year" },
	timesifier_business_monthly: { amount: 1000, interval: "month" },
	timesifier_business_yearly: { amount: 9600, interval: "year" },
};

/** The rate of VAT the stand-in adds to an invoice, as Stripe Tax does for a customer in the UK. */
const VAT = 0.2;

export interface FakeSubscription {
	id: string;
	customer: string;
	status: string;
	lookupKey: string;
	quantity: number;
	/** In seconds, as Stripe counts. */
	currentPeriodEnd: number;
	cancelAt: number | null;
	cancelAtPeriodEnd: boolean;
}

interface FakeSession {
	id: string;
	customer: string;
	reference: string;
	lookupKey: string;
	quantity: number;
	trialEnd: number | null;
	status: "open" | "complete" | "expired";
	subscription: string | null;
}

export interface StripeRequest {
	method: string;
	path: string;
	/** The query of a GET, or the form of a POST. */
	params: Record<string, string>;
	/**
	 * Whether it carried the Worker's key as its bearer. The key itself is not
	 * kept: on a developer's machine `.dev.vars` may give the tests a real
	 * sandbox key, and a failed assertion prints what it compared.
	 */
	authorized: boolean;
	version: string | null;
}

export interface FakeStripe {
	/** Every request made of Stripe, oldest first. */
	requests: StripeRequest[];
	/** The requests to one path, oldest first. */
	to(method: string, path: string | RegExp): StripeRequest[];
	prices: typeof STRIPE_PRICES;
	customers: Map<string, { name: string; organisationId: string }>;
	subscriptions: Map<string, FakeSubscription>;
	sessions: Map<string, FakeSession>;
	/** The customer pays on Stripe's page: the session is complete and has a subscription. */
	completeCheckout(sessionId: string): FakeSubscription;
	/** A subscription made at Stripe without Checkout. */
	subscribe(subscription: Omit<FakeSubscription, "id"> & { id?: string }): FakeSubscription;
	/** Makes every request fail with this status until set back to null. */
	failing: number | null;
}

function subscriptionBody(subscription: FakeSubscription) {
	return {
		id: subscription.id,
		object: "subscription",
		customer: subscription.customer,
		status: subscription.status,
		cancel_at: subscription.cancelAt,
		cancel_at_period_end: subscription.cancelAtPeriodEnd,
		items: {
			data: [
				{
					id: `si_${subscription.id}`,
					quantity: subscription.quantity,
					current_period_end: subscription.currentPeriodEnd,
					price: { lookup_key: subscription.lookupKey },
				},
			],
		},
	};
}

const refusal = (status: number, code: string) =>
	Response.json({ error: { type: "invalid_request_error", code } }, { status });

/** Stands in for Stripe until `vi.restoreAllMocks()`. */
export function fakeStripe(): FakeStripe {
	let made = 0;
	const next = (prefix: string) => `${prefix}${String(++made).padStart(6, "0")}`;
	const stripe: FakeStripe = {
		requests: [],
		to: (method, path) =>
			stripe.requests.filter(
				(request) =>
					request.method === method &&
					(typeof path === "string" ? request.path === path : path.test(request.path)),
			),
		prices: structuredClone(STRIPE_PRICES),
		customers: new Map(),
		subscriptions: new Map(),
		sessions: new Map(),
		failing: null,
		subscribe(subscription) {
			const kept = { ...subscription, id: subscription.id ?? next("sub_fake") };
			stripe.subscriptions.set(kept.id, kept);
			return kept;
		},
		completeCheckout(sessionId) {
			const session = stripe.sessions.get(sessionId);
			if (!session) throw new Error(`No Checkout session ${sessionId}.`);
			if (session.status !== "open") throw new Error(`Checkout session ${sessionId} is not open.`);
			const price = stripe.prices[session.lookupKey];
			const month = 30 * 86_400;
			const subscription = stripe.subscribe({
				customer: session.customer,
				status: session.trialEnd ? "trialing" : "active",
				lookupKey: session.lookupKey,
				quantity: session.quantity,
				currentPeriodEnd:
					session.trialEnd ??
					Math.floor(Date.now() / 1000) + (price?.interval === "year" ? 12 * month : month),
				cancelAt: null,
				cancelAtPeriodEnd: false,
			});
			session.status = "complete";
			session.subscription = subscription.id;
			return subscription;
		},
	};

	function answer(method: string, path: string, params: Record<string, string>): Response {
		if (stripe.failing !== null) return refusal(stripe.failing, "api_error");
		const lookupOf = (priceId: string | undefined) => (priceId ?? "").replace(/^price_/, "");

		if (method === "GET" && path === "/prices") {
			const key = params["lookup_keys[]"] ?? "";
			const price = stripe.prices[key];
			return Response.json({
				object: "list",
				data: price
					? [
							{
								id: `price_${key}`,
								lookup_key: key,
								unit_amount: price.amount,
								currency: "gbp",
								tax_behavior: "exclusive",
								recurring: { interval: price.interval, interval_count: 1 },
							},
						]
					: [],
			});
		}
		if (method === "POST" && path === "/customers") {
			const id = next("cus_fake");
			stripe.customers.set(id, {
				name: params.name ?? "",
				organisationId: params["metadata[organisation_id]"] ?? "",
			});
			return Response.json({ id, object: "customer" });
		}
		if (method === "POST" && path === "/checkout/sessions") {
			const customer = params.customer ?? "";
			if (!stripe.customers.has(customer)) return refusal(400, "resource_missing");
			const id = next("cs_test_fake");
			stripe.sessions.set(id, {
				id,
				customer,
				reference: params.client_reference_id ?? "",
				lookupKey: lookupOf(params["line_items[0][price]"]),
				quantity: Number(params["line_items[0][quantity]"]),
				trialEnd: params["subscription_data[trial_end]"]
					? Number(params["subscription_data[trial_end]"])
					: null,
				status: "open",
				subscription: null,
			});
			return Response.json({ id, url: `https://checkout.stripe.com/c/pay/${id}` });
		}
		if (method === "GET" && path === "/checkout/sessions") {
			return Response.json({
				object: "list",
				has_more: false,
				data: [...stripe.sessions.values()]
					.filter(
						(session) => session.customer === params.customer && session.status === params.status,
					)
					.map(({ id }) => ({ id, object: "checkout.session" })),
			});
		}
		const expired = /^\/checkout\/sessions\/([^/]+)\/expire$/.exec(path);
		if (method === "POST" && expired) {
			const found = stripe.sessions.get(expired[1] ?? "");
			if (!found) return refusal(404, "resource_missing");
			if (found.status !== "open") return refusal(400, "checkout_session_not_open");
			found.status = "expired";
			return Response.json({ id: found.id, object: "checkout.session", status: "expired" });
		}
		const session = /^\/checkout\/sessions\/([^/]+)$/.exec(path);
		if (method === "GET" && session) {
			const found = stripe.sessions.get(session[1] ?? "");
			if (!found) return refusal(404, "resource_missing");
			const subscription = found.subscription
				? stripe.subscriptions.get(found.subscription)
				: undefined;
			return Response.json({
				id: found.id,
				status: found.status,
				customer: found.customer,
				client_reference_id: found.reference,
				subscription: subscription ? subscriptionBody(subscription) : null,
			});
		}
		// Without a status Stripe lists the customer's subscriptions that are not cancelled.
		if (method === "GET" && path === "/subscriptions") {
			return Response.json({
				object: "list",
				has_more: false,
				data: [...stripe.subscriptions.values()]
					.filter(
						(subscription) =>
							subscription.customer === params.customer && subscription.status !== "canceled",
					)
					.map(subscriptionBody),
			});
		}
		const one = /^\/subscriptions\/([^/]+)$/.exec(path);
		if (one) {
			const found = stripe.subscriptions.get(one[1] ?? "");
			if (!found) return refusal(404, "resource_missing");
			// Cancelled now: Stripe makes no invoice unless it is asked for one.
			if (method === "DELETE") {
				found.status = "canceled";
				found.cancelAt = null;
				found.cancelAtPeriodEnd = false;
				return Response.json(subscriptionBody(found));
			}
			if (method === "POST") found.quantity = Number(params["items[0][quantity]"]);
			return Response.json(subscriptionBody(found));
		}
		if (method === "POST" && path === "/invoices/create_preview") {
			const found = stripe.subscriptions.get(params.subscription ?? "");
			if (!found) return refusal(404, "resource_missing");
			const net = found.quantity * (stripe.prices[found.lookupKey]?.amount ?? 0);
			return Response.json({
				object: "invoice",
				currency: "gbp",
				amount_due: Math.round(net * (1 + VAT)),
				total_excluding_tax: net,
				next_payment_attempt: found.currentPeriodEnd,
				period_end: found.currentPeriodEnd,
			});
		}
		if (method === "POST" && path === "/billing_portal/sessions") {
			if (!stripe.customers.has(params.customer ?? "")) return refusal(400, "resource_missing");
			return Response.json({
				object: "billing_portal.session",
				url: `https://billing.stripe.com/p/session/${params.customer}`,
			});
		}
		throw new Error(`The stand-in for Stripe has no answer for ${method} ${path}.`);
	}

	const real = globalThis.fetch;
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const request = new Request(input, init);
		if (!request.url.startsWith(`${API}/`)) return real(input, init);
		const url = new URL(request.url);
		const path = url.pathname.slice("/v1".length);
		const params = Object.fromEntries(
			request.method === "POST"
				? new URLSearchParams(new TextDecoder().decode(await request.arrayBuffer()))
				: url.searchParams,
		);
		stripe.requests.push({
			method: request.method,
			path,
			params,
			authorized: request.headers.get("Authorization") === `Bearer ${env.STRIPE_SECRET_KEY}`,
			version: request.headers.get("Stripe-Version"),
		});
		return answer(request.method, path, params);
	});
	return stripe;
}

// ---------------------------------------------------------------------------
// Stripe's events

let events = 0;

export interface EventUnderTest {
	id: string;
	type: string;
	data: { object: Record<string, unknown> };
}

/** An event of `type` about `object`, with an id of its own unless one is given. */
export function stripeEvent(
	type: string,
	object: Record<string, unknown>,
	id = `evt_fake${String(++events).padStart(6, "0")}`,
): EventUnderTest {
	return { id, type, data: { object } };
}

/** The `Stripe-Signature` header Stripe would send with `body`, signed with `secret` at `at`. */
export async function stripeSignature(body: string, secret: string, at: number): Promise<string> {
	const time = Math.floor(at / 1000);
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${time}.${body}`));
	const hex = Array.from(new Uint8Array(mac), (byte) => byte.toString(16).padStart(2, "0")).join(
		"",
	);
	return `t=${time},v1=${hex}`;
}

/**
 * Sends an event to the webhook as Stripe does: a JSON body, a signature, and
 * no cookie and no `Origin`. `signature` replaces the header whole; `null`
 * sends none. `secret` and `at` say what it is signed with and when.
 */
export async function deliver(
	event: EventUnderTest,
	{
		secret = String(env.STRIPE_WEBHOOK_SECRET),
		at = Date.now(),
		signature,
		body = JSON.stringify(event),
	}: { secret?: string; at?: number; signature?: string | null; body?: string } = {},
): Promise<Response> {
	const header =
		signature === undefined ? await stripeSignature(JSON.stringify(event), secret, at) : signature;
	return exports.default.fetch(
		new Request(`${ORIGIN}${STRIPE_WEBHOOK_PATH}`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json; charset=utf-8",
				...(header !== null && { "Stripe-Signature": header }),
			},
			body,
		}),
	);
}
