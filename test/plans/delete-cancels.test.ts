import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { receiptKey } from "~/expenses/receipts.server";
import { deletePersonAccount } from "~/platform/account-deletion.server";

import { captureEmail, type Mailbox, post, setBinding } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { createOrganisation, seedMembership, value } from "../organisations/harness";
import { open, type Person, pageBody, person, submit, textOf } from "../pages/harness";
import { deliver, type FakeStripe, type FakeSubscription, fakeStripe, stripeEvent } from "./stripe";

// A deleted organisation is never charged again. Each path that deletes an
// organisation ends what it pays at Stripe first (`endPayment`,
// app/plans/payment.server.ts): the owner's Delete organisation, and the
// deletion of the account of a person who was alone in it. Every subscription
// of its customer is cancelled now, with no further invoice, and a Checkout
// still open is closed. Where Stripe cannot be asked, nothing is deleted.

const SETTINGS = "/app/acme/settings";
const CANCELS = "Its subscription is cancelled at once, and nothing more is charged.";

let mailbox: Mailbox;
let stripe: FakeStripe;
let ada: Person;
let acme: { id: string; slug: string };

beforeEach(async () => {
	await freshDatabase();
	mailbox = captureEmail();
	stripe = fakeStripe();
	ada = await person(mailbox, "ada@example.com");
	acme = await createOrganisation(ada.cookie, "Acme");
	await env.DB.prepare("update organisations set seats = null where id = ?").bind(acme.id).run();
});

afterEach(() => {
	vi.restoreAllMocks();
});

/** The owner opens Checkout for Team monthly: the session Stripe was asked for. */
async function openCheckout(): Promise<string> {
	const response = await submit(
		SETTINGS,
		{ intent: "checkout", plan: "team", interval: "monthly" },
		ada,
	);
	expect(response.status).toBe(302);
	return [...stripe.sessions.keys()].at(-1) ?? "";
}

/**
 * Acme pays for Team monthly: Checkout opened, paid on Stripe's page, and the
 * owner back. Its subscription is in force, on the trial a new organisation's
 * Checkout carries, at the end of which Stripe would charge.
 */
async function acmePays(): Promise<FakeSubscription> {
	const sessionId = await openCheckout();
	const subscription = stripe.completeCheckout(sessionId);
	expect((await open(`${SETTINGS}?checkout=${sessionId}`, ada)).status).toBe(302);
	expect(await value<string>("select stripe_subscription_id from organisations")).toBe(
		subscription.id,
	);
	return subscription;
}

const organisations = () => value("select count(*) from organisations");
const cancellations = () => stripe.to("DELETE", /^\/subscriptions\//);
const deleteAcme = (who = ada) =>
	post("/organization/delete", { organizationId: acme.id }, { cookie: who.cookie });

describe("an owner deletes an organisation that pays", () => {
	it("from Workspace settings: its subscription is cancelled at Stripe now, with no further invoice, and then it goes", async () => {
		const subscription = await acmePays();

		const deleted = await submit(SETTINGS, { intent: "delete", confirmation: "Acme" }, ada);

		expect(deleted.status).toBe(302);
		expect(await organisations()).toBe(0);
		expect(subscription.status).toBe("canceled");
		// Stripe's cancel, not an update that would end it with the period, and no last invoice.
		expect(cancellations()).toEqual([
			expect.objectContaining({
				path: `/subscriptions/${subscription.id}`,
				params: { invoice_now: "false", prorate: "false" },
				authorized: true,
			}),
		]);
		expect(stripe.to("POST", /^\/subscriptions\//)).toEqual([]);
	});

	it("Stripe's event about the cancellation, arriving once the organisation is gone, is answered and changes nothing", async () => {
		const subscription = await acmePays();
		const customer = subscription.customer;
		expect((await deleteAcme()).status).toBe(200);
		const other = await createOrganisation(ada.cookie, "Other");
		const before = await env.DB.prepare("select * from organisations").all();

		const late = await deliver(
			stripeEvent("customer.subscription.deleted", { id: subscription.id, customer }),
		);

		expect(late.status).toBe(200);
		expect((await env.DB.prepare("select * from organisations").all()).results).toEqual(
			before.results,
		);
		expect(before.results.map((row) => row.id)).toEqual([other.id]);
	});

	it("is cancelled while paying for a plan is closed, when it began paying while it was open", async () => {
		const subscription = await acmePays();
		setBinding("PAYMENT_OPEN", undefined);

		const deleted = await submit(SETTINGS, { intent: "delete", confirmation: "Acme" }, ada);

		expect(deleted.status).toBe(302);
		expect(subscription.status).toBe("canceled");
		expect(await organisations()).toBe(0);
	});

	it("a subscription no event has reported yet is cancelled too, and a Checkout still open can no longer be paid", async () => {
		// Paid for on Stripe's page, and the owner never came back: the row knows nothing of it.
		const unreported = stripe.completeCheckout(await openCheckout());
		expect(await value("select stripe_subscription_id from organisations")).toBeNull();
		const stillOpen = await openCheckout();

		expect((await deleteAcme()).status).toBe(200);

		expect(unreported.status).toBe("canceled");
		expect(stripe.sessions.get(stillOpen)?.status).toBe("expired");
		expect(await organisations()).toBe(0);
	});

	it("is not deleted when Stripe cannot be asked: nothing of it goes, and asking again cancels and deletes it", async () => {
		const subscription = await acmePays();
		const receipt = receiptKey(acme.id, "expense-1");
		await env.RECEIPTS.put(receipt, new Uint8Array([1]));
		const errors = vi.spyOn(console, "error").mockImplementation(() => {});
		stripe.failing = 503;

		const refused = await deleteAcme();
		const onThePage = await submit(SETTINGS, { intent: "delete", confirmation: "Acme" }, ada, {
			byScript: true,
		});

		expect(refused.status).toBe(503);
		expect(await refused.json()).toMatchObject({ code: "SUBSCRIPTION_NOT_CANCELLED" });
		expect(onThePage.status).toBe(503);
		expect(await onThePage.text()).toContain(
			"The organisation was not deleted, because its subscription could not be cancelled.",
		);
		expect(await organisations()).toBe(1);
		expect(await value("select count(*) from memberships")).toBe(1);
		expect(await env.RECEIPTS.head(receipt)).not.toBeNull();
		expect(subscription.status).toBe("trialing");
		expect(await value<string>("select subscription_status from organisations")).toBe("trialing");
		// The log names Stripe's status and code, and nothing of the customer.
		expect(errors).toHaveBeenCalledWith(
			"organisation: subscription not cancelled, Stripe answered 503 api_error",
		);

		stripe.failing = null;
		expect((await deleteAcme()).status).toBe(200);
		expect(subscription.status).toBe("canceled");
		expect(await organisations()).toBe(0);
	});

	it("is not deleted where the deployment holds no key to cancel with", async () => {
		const subscription = await acmePays();
		vi.spyOn(console, "error").mockImplementation(() => {});
		setBinding("STRIPE_SECRET_KEY", undefined);

		const refused = await deleteAcme();

		expect(refused.status).toBe(503);
		expect(await organisations()).toBe(1);
		expect(subscription.status).toBe("trialing");
	});

	it("nobody but an owner cancels anything: an admin is refused before Stripe is asked", async () => {
		const subscription = await acmePays();
		const admin = await person(mailbox, "admin@example.com");
		await seedMembership(acme.id, admin.user.id, "admin");
		const asked = stripe.requests.length;

		expect((await deleteAcme(admin)).status).toBe(403);

		expect(stripe.requests).toHaveLength(asked);
		expect(subscription.status).toBe("trialing");
		expect(await organisations()).toBe(1);
	});

	it("the page that asks first says so, to an organisation that pays and to no other", async () => {
		expect(textOf(await pageBody(await open(SETTINGS, ada)))).not.toContain(CANCELS);

		await acmePays();

		expect(textOf(await pageBody(await open(SETTINGS, ada)))).toContain(
			`Removes Acme, its members and its invitations for everyone. ${CANCELS} It cannot be undone.`,
		);
	});
});

describe("an organisation that never paid", () => {
	it("is deleted without a word to Stripe, with or without a key", async () => {
		setBinding("STRIPE_SECRET_KEY", undefined);

		expect((await deleteAcme()).status).toBe(200);

		expect(stripe.requests).toHaveLength(0);
		expect(await organisations()).toBe(0);
	});
});

describe("deleting the account of a person alone in an organisation that pays", () => {
	it("cancels its subscription at Stripe now, and then the organisation goes with the account", async () => {
		const subscription = await acmePays();

		const deleted = await deletePersonAccount(ada.user.id);

		expect(deleted).toEqual({ ok: true, receiptsDeleted: 0, organisationsDeleted: 1 });
		expect(subscription.status).toBe("canceled");
		expect(cancellations().map(({ path, params }) => ({ path, params }))).toEqual([
			{
				path: `/subscriptions/${subscription.id}`,
				params: { invoice_now: "false", prorate: "false" },
			},
		]);
		expect(await organisations()).toBe(0);
	});

	it("deletes nothing when Stripe cannot be asked, and asking again finishes it", async () => {
		const subscription = await acmePays();
		vi.spyOn(console, "error").mockImplementation(() => {});
		stripe.failing = 503;

		const refused = await deletePersonAccount(ada.user.id);

		expect(refused).toEqual({ ok: false, notCancelled: { id: acme.id, name: "Acme" } });
		expect(await organisations()).toBe(1);
		expect(await value("select count(*) from memberships")).toBe(1);
		expect(await value("select count(*) from sessions")).toBeGreaterThan(0);
		expect(await value<string>("select email from users where id = ?", ada.user.id)).toBe(
			"ada@example.com",
		);
		expect(subscription.status).toBe("trialing");

		stripe.failing = null;
		expect((await deletePersonAccount(ada.user.id)).ok).toBe(true);
		expect(subscription.status).toBe("canceled");
		expect(await organisations()).toBe(0);
	});

	it("leaves alone the subscription of an organisation the person shares, which stays", async () => {
		const subscription = await acmePays();
		const bola = await person(mailbox, "bola@example.com");
		await seedMembership(acme.id, bola.user.id, "owner");
		const asked = stripe.requests.length;

		expect((await deletePersonAccount(ada.user.id)).ok).toBe(true);

		expect(stripe.requests).toHaveLength(asked);
		expect(subscription.status).toBe("trialing");
		expect(await organisations()).toBe(1);
	});
});
