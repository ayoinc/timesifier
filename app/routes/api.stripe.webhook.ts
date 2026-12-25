import { env } from "cloudflare:workers";

import { required } from "~/lib/deployment";
import { readAtMost } from "~/lib/validate";
import { StripeEvent, takeEvent } from "~/plans/payment.server";
import { isSignedByStripe } from "~/plans/stripe.server";
import * as clock from "~/time/clock";

import type { Route } from "./+types/api.stripe.webhook";

// Stripe's events (TS-160, decision 93). Stripe is the only caller: it has no
// session, and what proves an event is its signature under the endpoint's
// secret, `STRIPE_WEBHOOK_SECRET`. A body that is not signed with it, or was
// signed more than five minutes ago, is answered 400 before it is read as
// anything. An event already taken is answered 200 and changes nothing.
// Nothing an event carries is logged or kept but its id and its kind.

/** Stripe's events are a few kilobytes; nothing larger is read. */
const EVENT_MAX_BYTES = 256 * 1024;

const refused = (words: string, status = 400) => new Response(words, { status });

/** Nothing is read here: the address takes Stripe's POST and no other request. */
export function loader() {
	return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
}

export async function action({ request }: Route.ActionArgs) {
	const secret = required(env, "STRIPE_WEBHOOK_SECRET", /^whsec_\w+$/);
	const bytes = await readAtMost(request, EVENT_MAX_BYTES);
	if (!bytes) return refused("Too large", 413);
	const body = new TextDecoder().decode(bytes);
	if (
		!(await isSignedByStripe(secret, request.headers.get("Stripe-Signature"), body, clock.now()))
	) {
		return refused("The signature does not verify");
	}
	let json: unknown;
	try {
		json = JSON.parse(body);
	} catch {
		return refused("Not an event");
	}
	const event = StripeEvent.safeParse(json);
	if (!event.success) return refused("Not an event");
	return new Response(await takeEvent(event.data), { status: 200 });
}
