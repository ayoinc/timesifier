import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { paymentData } from "~/db";
import { SUB_PROCESSOR_NOTICE_DAYS } from "~/landing/trust";
import { KIND_WORDS } from "~/notifications/kinds";
import { sendWaitingNotifications } from "~/notifications/mail.server";
import { NOT_ALLOWED } from "~/organisations/problems";
import { sendPaymentNotices } from "~/plans/notice.server";
import { startCheckout } from "~/plans/payment.server";
import {
	CHARGES_VAT,
	CHECKOUT_TRIAL_LEAST_MS,
	chargedEachPeriod,
	checkoutTrialEnd,
	INTERVALS,
	NOTICE_DAYS,
	noChargeBefore,
	PAID_PLANS,
	PLAN_DETAILS,
	PRICES,
	priceLookupKey,
	SEATS_FULL,
	TRIAL_DAYS,
	TRIAL_PLAN,
} from "~/plans/plans";
import { planStanding } from "~/plans/plans.server";
import { STRIPE_VERSION, stripeKey } from "~/plans/stripe.server";
import { dayOf } from "~/time/calendar";
import { formatDayWithYear } from "~/time/format";

import { captureEmail, type Mailbox, post, setBinding } from "../auth/harness";
import { freshDatabase } from "../db/database";
import {
	answer,
	createOrganisation,
	createOrganisationOnTrial,
	invite,
	row,
	seedMembership,
	value,
} from "../organisations/harness";
import { open, openData, type Person, pageBody, person, submit, textOf } from "../pages/harness";
import { deliver, type FakeStripe, fakeStripe, STRIPE_PRICES, stripeEvent } from "./stripe";

// An organisation pays for its plan (TS-160, docs/decisions.md entry 93). An
// owner is sent to Stripe's Checkout and customer portal from Workspace
// settings; what the organisation then has is read from Stripe, on the way
// back from Checkout and whenever Stripe sends an event. Stripe's API is
// answered at `fetch` (./stripe.ts): no test reaches Stripe, and the key the
// tests hold is no account's.

const DAY = 86_400_000;
const SETTINGS = "/app/acme/settings";
/** What another webhook endpoint would sign with: made up, and no endpoint's. */
const OTHER_ENDPOINT = "whsec_other";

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
	// On the plan's own seats, not the room other tests are given.
	await env.DB.prepare("update organisations set seats = null where id = ?").bind(acme.id).run();
});

afterEach(() => {
	vi.restoreAllMocks();
});

interface Paying {
	plan: string;
	seats: number | null;
	trial_ends_at: number | null;
	stripe_customer_id: string | null;
	stripe_subscription_id: string | null;
	subscription_status: string | null;
	subscription_interval: string | null;
	subscription_renews_at: number | null;
	subscription_cancel_at: number | null;
}

async function paying(organisationId = acme.id): Promise<Paying> {
	const found = await row<Paying>(
		`select plan, seats, trial_ends_at, stripe_customer_id, stripe_subscription_id,
			subscription_status, subscription_interval, subscription_renews_at, subscription_cancel_at
		 from organisations where id = ?`,
		organisationId,
	);
	if (!found) throw new Error("No such organisation.");
	return found;
}

async function memberOfAcme(role: "admin" | "finance" | "member"): Promise<Person> {
	const who = await person(mailbox, `${role}@example.com`);
	await seedMembership(acme.id, who.user.id, role);
	return who;
}

/** The owner chooses a plan: the answer, and the Checkout session Stripe was asked for. */
async function choose(
	who: Person,
	plan: string,
	interval: string,
	settings = SETTINGS,
): Promise<{ response: Response; sessionId: string }> {
	const response = await submit(settings, { intent: "checkout", plan, interval }, who);
	const sessionId = [...stripe.sessions.keys()].at(-1) ?? "";
	return { response, sessionId };
}

/** Acme pays for Team monthly: Checkout opened, paid on Stripe's page, and the owner back. */
async function acmePays(plan = "team", interval = "monthly") {
	const { sessionId } = await choose(ada, plan, interval);
	const subscription = stripe.completeCheckout(sessionId);
	const back = await open(`${SETTINGS}?checkout=${sessionId}`, ada);
	expect(back.status).toBe(302);
	return { sessionId, subscription };
}

describe("Stripe's prices", () => {
	it("are the plans' prices: the monthly figure a month, and twelve times the billed-yearly figure a year", () => {
		// What Stripe's sandbox held at each lookup key on 25 December 2026 (./stripe.ts).
		expect(Object.keys(STRIPE_PRICES).sort()).toEqual(
			PAID_PLANS.flatMap((plan) =>
				INTERVALS.map((interval) => priceLookupKey(plan, interval)),
			).sort(),
		);
		for (const plan of PAID_PLANS) {
			expect(STRIPE_PRICES[priceLookupKey(plan, "monthly")]).toEqual({
				amount: PRICES[plan].monthly,
				interval: "month",
			});
			expect(STRIPE_PRICES[priceLookupKey(plan, "yearly")]).toEqual({
				amount: PRICES[plan].billedYearly * 12,
				interval: "year",
			});
			for (const interval of INTERVALS) {
				expect(chargedEachPeriod(plan, interval)).toBe(
					STRIPE_PRICES[priceLookupKey(plan, interval)]?.amount,
				);
			}
		}
		// The owner's decision of 24 December 2026: £60 and £96 a person a year.
		expect(chargedEachPeriod("team", "yearly")).toBe(6000);
		expect(chargedEachPeriod("business", "yearly")).toBe(9600);
	});

	it("nobody is sent to pay a price at Stripe that is not the plan's", async () => {
		const team = stripe.prices.timesifier_team_monthly;
		if (team) team.amount = 700;

		const { response } = await choose(ada, "team", "monthly");

		expect(response.status).toBe(500);
		expect(stripe.sessions.size).toBe(0);
		expect(stripe.customers.size).toBe(0);
	});
});

describe("choosing a plan", () => {
	it("sends an owner to Stripe Checkout, with the seats in use as the quantity", async () => {
		await invite(ada.cookie, acme.id, "bola@example.com");
		await invite(ada.cookie, acme.id, "chen@example.com");

		const { response, sessionId } = await choose(ada, "business", "yearly");

		expect(response.status).toBe(302);
		expect(response.headers.get("Location")).toBe(`https://checkout.stripe.com/c/pay/${sessionId}`);
		// The organisation's customer, made once, carrying its name and its id.
		const { stripe_customer_id: customer } = await paying();
		expect([...stripe.customers]).toEqual([[customer, { name: "Acme", organisationId: acme.id }]]);
		const [asked] = stripe.to("POST", "/checkout/sessions");
		expect(asked?.params).toMatchObject({
			mode: "subscription",
			customer,
			client_reference_id: acme.id,
			"line_items[0][price]": "price_timesifier_business_yearly",
			// Ada, and the two people invited.
			"line_items[0][quantity]": "3",
			"customer_update[address]": "auto",
			billing_address_collection: "required",
			success_url: "https://timesifier.example/app/acme/settings?checkout={CHECKOUT_SESSION_ID}",
			cancel_url: "https://timesifier.example/app/acme/settings#plan",
		});
		// No VAT is charged (decision 94): Stripe is asked for no tax and no VAT number.
		expect(CHARGES_VAT).toBe(false);
		expect(asked?.params).not.toHaveProperty("automatic_tax[enabled]");
		expect(asked?.params).not.toHaveProperty("tax_id_collection[enabled]");
		// Every request names the key and the version of Stripe's API.
		for (const request of stripe.requests) {
			expect(request.authorized).toBe(true);
			expect(request.version).toBe(STRIPE_VERSION);
		}
		// Opening Checkout changes nothing: the plan is what Stripe says once it is paid for.
		expect(await paying()).toMatchObject({ plan: "free", stripe_subscription_id: null });
	});

	it("keeps one customer for the organisation however often Checkout is opened", async () => {
		await choose(ada, "team", "monthly");
		await choose(ada, "team", "yearly");

		expect(stripe.to("POST", "/customers")).toHaveLength(1);
		expect(stripe.sessions.size).toBe(2);
		expect(new Set([...stripe.sessions.values()].map(({ customer }) => customer)).size).toBe(1);
	});

	it("is refused for more people than the plan holds, and for an organisation that already pays", async () => {
		await env.DB.prepare("update organisations set seats = 100 where id = ?").bind(acme.id).run();
		for (let n = 0; n < PLAN_DETAILS.team.seats; n++) {
			await env.DB.prepare(
				`insert into invitations (id, organisation_id, email, role, status, expires_at, inviter_id, created_at, updated_at)
				 values (?1, ?2, ?3, 'member', 'pending', ?4, ?5, ?6, ?6)`,
			)
				.bind(`i-${n}`, acme.id, `p${n}@example.com`, Date.now() + DAY, ada.user.id, Date.now())
				.run();
		}

		const tooMany = await submit(
			SETTINGS,
			{ intent: "checkout", plan: "team", interval: "monthly" },
			ada,
			{ byScript: true },
		);
		expect(tooMany.status).toBe(409);
		expect(await tooMany.text()).toContain("Team holds up to 25 people");
		expect(stripe.sessions.size).toBe(0);

		await acmePays("business");
		const again = await choose(ada, "business", "monthly");
		expect(again.response.status).toBe(409);
		expect(stripe.sessions.size).toBe(1);
	});

	// The role table: paying is the owners' alone. An admin opens Workspace
	// settings and is told it may not; to anyone else the page is not there
	// (as accepting the agreement is, test/organisations/terms-acceptance.test.ts).
	const FORMS: Record<string, string>[] = [
		{ intent: "checkout", plan: "team", interval: "monthly" },
		{ intent: "seats", seats: "10" },
		{ intent: "manage-payment" },
	];
	const KINDS: Record<string, { status: number; who: () => Promise<Person> }> = {
		admin: { status: 403, who: () => memberOfAcme("admin") },
		finance: { status: 404, who: () => memberOfAcme("finance") },
		member: { status: 404, who: () => memberOfAcme("member") },
		stranger: { status: 404, who: () => person(mailbox, "stranger@example.com") },
	};

	it.each(Object.keys(KINDS))(
		"is refused to a %s, as is changing the seats and managing payment, and Stripe is asked nothing",
		async (kind) => {
			await acmePays();
			const before = await paying();
			const asked = stripe.requests.length;
			const { status, who } = KINDS[kind] as (typeof KINDS)[string];
			const them = await who();

			for (const fields of FORMS) {
				for (const byScript of [false, true]) {
					const response = await submit(SETTINGS, fields, them, { byScript });
					expect(response.status, `${fields.intent}, by script: ${byScript}`).toBe(status);
					expect(response.headers.get("Location")).toBeNull();
					if (status === 403) expect(await response.text()).toContain(NOT_ALLOWED);
				}
			}

			expect(stripe.requests).toHaveLength(asked);
			expect(await paying()).toEqual(before);
		},
	);

	it("shows an owner the buttons, and an admin how the plan stands without them", async () => {
		const owners = textOf(await pageBody(await open(SETTINGS, ada)));
		expect(owners).toContain("You choose the plan and its seats here, and pay on Stripe's pages.");
		expect(owners).toContain("Choose a plan");
		expect(owners).not.toContain("Manage payment");

		await acmePays();
		const paid = textOf(await pageBody(await open(SETTINGS, ada)));
		expect(paid).toContain("Change seats");
		expect(paid).toContain("Manage payment");
		expect(paid).toContain("Billed monthly. The first invoice is on");

		const admins = textOf(await pageBody(await open(SETTINGS, await memberOfAcme("admin"))));
		expect(admins).toContain("An owner chooses the plan and its seats, and pays for them.");
		expect(admins).toContain("Billed monthly. The first invoice is on");
		for (const button of ["Choose a plan", "Change seats", "Manage payment"]) {
			expect(admins).not.toContain(button);
		}
	});
});

describe("back from Checkout", () => {
	it("the plan, the seats and the renewal date are what Stripe says", async () => {
		await invite(ada.cookie, acme.id, "bola@example.com");
		const { sessionId } = await choose(ada, "team", "yearly");
		const subscription = stripe.completeCheckout(sessionId);
		// What Stripe holds is not what Checkout was opened with: the customer
		// changed the quantity on Stripe's page.
		subscription.quantity = 7;

		const back = await open(`${SETTINGS}?checkout=${sessionId}`, ada);

		expect(back.status).toBe(302);
		expect(back.headers.get("Location")).toBe("/app/acme/settings#plan");
		expect(await paying()).toMatchObject({
			plan: "team",
			seats: 7,
			trial_ends_at: null,
			stripe_subscription_id: subscription.id,
			subscription_status: "trialing",
			subscription_interval: "yearly",
			subscription_renews_at: subscription.currentPeriodEnd * 1000,
			subscription_cancel_at: null,
		});
		expect(await planStanding(acme.id, new Date())).toMatchObject({
			plan: "team",
			seats: 7,
			used: 2,
		});
	});

	it("an address that names a plan, seats or a date changes nothing: only Stripe's session is read", async () => {
		const { sessionId } = await choose(ada, "team", "monthly");
		// Nobody has paid: the session is still open at Stripe.

		const back = await open(
			`${SETTINGS}?checkout=${sessionId}&plan=business&seats=100&status=active&renews=2099-01-01`,
			ada,
		);

		expect(back.status).toBe(302);
		expect(await paying()).toMatchObject({
			plan: "free",
			seats: null,
			stripe_subscription_id: null,
			subscription_status: null,
		});
	});

	it("is 404 for a session that is not the organisation's, or is nobody's, and for anyone but an owner", async () => {
		const bob = await person(mailbox, "bob@example.com");
		await createOrganisation(bob.cookie, "Globex");
		const theirs = await choose(bob, "business", "monthly", "/app/globex/settings");
		stripe.completeCheckout(theirs.sessionId);
		const ours = await choose(ada, "team", "monthly");
		stripe.completeCheckout(ours.sessionId);
		const admin = await memberOfAcme("admin");

		const attempts: [string, Person][] = [
			// Globex's paid session, brought to Acme's address by Acme's owner.
			[`${SETTINGS}?checkout=${theirs.sessionId}`, ada],
			// A session Stripe has never made, and what is not a session's id at all.
			[`${SETTINGS}?checkout=cs_test_nobodys`, ada],
			[`${SETTINGS}?checkout=${encodeURIComponent("../customers/cus_1")}`, ada],
			// Acme's own paid session, by its admin and by Globex's owner.
			[`${SETTINGS}?checkout=${ours.sessionId}`, admin],
			[`${SETTINGS}?checkout=${ours.sessionId}`, bob],
		];
		for (const [address, who] of attempts) {
			expect((await open(address, who)).status, address).toBe(404);
			expect((await openData(address, who)).status, address).toBe(404);
		}

		expect(await paying()).toMatchObject({ plan: "free", stripe_subscription_id: null });
		const globex = await value<string>("select id from organisations where slug = 'globex'");
		expect(await paying(globex ?? "")).toMatchObject({
			plan: "free",
			stripe_subscription_id: null,
		});
	});
});

describe("the webhook", () => {
	/** Acme pays for three seats of Team; the event says its subscription changed. */
	async function changed() {
		const { subscription } = await acmePays();
		subscription.quantity = 3;
		const event = stripeEvent("customer.subscription.updated", {
			id: subscription.id,
			customer: subscription.customer,
		});
		return { subscription, event };
	}

	it("refuses a body whose signature does not verify, with 400, and changes nothing", async () => {
		const { event } = await changed();
		const asked = stripe.requests.length;
		const signed = JSON.stringify(event);

		const refused = [
			// No signature at all, and what is not one.
			await deliver(event, { signature: null }),
			await deliver(event, { signature: "" }),
			await deliver(event, { signature: "t=,v1=" }),
			await deliver(event, {
				signature: `t=${Math.floor(Date.now() / 1000)},v1=${"0".repeat(64)}`,
			}),
			// Signed with another endpoint's secret.
			await deliver(event, { secret: OTHER_ENDPOINT }),
			// Signed, and the body then changed on its way.
			await deliver(event, { body: signed.replace(event.id, `${event.id}x`) }),
		];

		for (const response of refused) {
			expect(response.status).toBe(400);
			expect(await response.text()).toBe("The signature does not verify");
		}
		expect(stripe.requests).toHaveLength(asked);
		expect(await value("select count(*) from stripe_events")).toBe(0);
		expect((await paying()).seats).toBe(1);
	});

	it("refuses an event signed more than five minutes ago, or from, now", async () => {
		const { event } = await changed();
		const minute = 60_000;

		expect((await deliver(event, { at: Date.now() - 6 * minute })).status).toBe(400);
		expect((await deliver(event, { at: Date.now() + 6 * minute })).status).toBe(400);
		expect(await value("select count(*) from stripe_events")).toBe(0);
		expect((await paying()).seats).toBe(1);

		// Four minutes old, it is taken.
		expect((await deliver(event, { at: Date.now() - 4 * minute })).status).toBe(200);
		expect((await paying()).seats).toBe(3);
	});

	it("an event delivered twice changes the organisation once", async () => {
		const { subscription, event } = await changed();

		const first = await deliver(event);
		expect(first.status).toBe(200);
		expect(await first.text()).toBe("done");
		expect((await paying()).seats).toBe(3);

		// Stripe holds something new by the time the same event comes again.
		subscription.quantity = 9;
		const asked = stripe.requests.length;
		const second = await deliver(event);

		expect(second.status).toBe(200);
		expect(await second.text()).toBe("repeat");
		expect(stripe.requests).toHaveLength(asked);
		expect((await paying()).seats).toBe(3);
		expect(await row("select id, type from stripe_events")).toEqual({
			id: event.id,
			type: "customer.subscription.updated",
		});
	});

	it("gives an event back when Stripe cannot be asked, so the next delivery is acted on", async () => {
		const { event } = await changed();

		stripe.failing = 503;
		expect((await deliver(event)).status).toBe(500);
		expect(await value("select count(*) from stripe_events")).toBe(0);
		expect((await paying()).seats).toBe(1);

		stripe.failing = null;
		expect((await deliver(event)).status).toBe(200);
		expect((await paying()).seats).toBe(3);
	});

	it("a handler that throws: the event is answered 500 so that Stripe sends it again, written to the log once, and nothing is changed", async () => {
		const { event } = await changed();
		const before = await paying();
		const asked = stripe.requests.length;
		const lines: string[] = [];
		for (const level of ["debug", "log", "info", "warn", "error"] as const) {
			vi.spyOn(console, level).mockImplementation((...parts: unknown[]) => {
				lines.push(parts.map(String).join(" "));
			});
		}
		// The database refuses the statement that finds the organisation.
		const refused = vi.spyOn(paymentData, "paymentOfCustomer").mockRejectedValue(
			Object.assign(new Error("Failed query: select * from organisations"), {
				name: "DrizzleQueryError",
			}),
		);

		const response = await deliver(event);

		expect(response.status).toBe(500);
		// One line, the webhook's own: the route's error line is not written beside it.
		expect(lines).toEqual([
			"webhook: stripe customer.subscription.updated failed: DrizzleQueryError",
		]);
		expect(await paying()).toEqual(before);
		expect(stripe.requests).toHaveLength(asked);
		// The event's id is given back, so the delivery Stripe makes next is acted on.
		expect(await value("select count(*) from stripe_events")).toBe(0);
		refused.mockRestore();
		expect((await deliver(event)).status).toBe(200);
		expect((await paying()).seats).toBe(3);
	});

	it("reads the subscription from Stripe, never from what the event says of it", async () => {
		const { subscription } = await acmePays();
		const event = stripeEvent("customer.subscription.updated", {
			id: subscription.id,
			customer: subscription.customer,
			status: "active",
			quantity: 100,
			items: { data: [{ quantity: 100, price: { lookup_key: "timesifier_business_yearly" } }] },
		});

		expect((await deliver(event)).status).toBe(200);

		expect(await paying()).toMatchObject({
			plan: "team",
			seats: 1,
			subscription_status: "trialing",
			subscription_interval: "monthly",
		});
	});

	it("answers an event about nobody's customer, or of a kind it does not act on, and changes nothing", async () => {
		const { subscription } = await acmePays();
		const before = await paying();
		stripe.subscribe({ ...subscription, id: "sub_elsewhere", customer: "cus_elsewhere" });

		const strangers = await deliver(
			stripeEvent("customer.subscription.updated", {
				id: "sub_elsewhere",
				customer: "cus_elsewhere",
			}),
		);
		const unhandled = await deliver(stripeEvent("customer.updated", { id: subscription.customer }));
		// Another customer's subscription, said to be Acme's customer's.
		const crossed = await deliver(
			stripeEvent("customer.subscription.deleted", {
				id: "sub_elsewhere",
				customer: subscription.customer,
			}),
		);
		const notAnEvent = await deliver(stripeEvent("", {}));

		expect([strangers.status, unhandled.status, crossed.status]).toEqual([200, 200, 200]);
		expect(await strangers.text()).toBe("ignored");
		expect(await unhandled.text()).toBe("ignored");
		expect(notAnEvent.status).toBe(400);
		expect(await paying()).toEqual(before);
	});

	it("is the only thing at its address: a GET is not answered", async () => {
		const response = await exports.default.fetch("https://timesifier.example/api/stripe/webhook");
		expect(response.status).toBe(405);
		expect(response.headers.get("Allow")).toBe("POST");
	});

	it("forgets an event's id after 30 days", async () => {
		const { event } = await changed();
		await deliver(event);
		const taken = Date.now();

		await paymentData.deleteOldStripeEvents(env.DB, new Date(taken + 29 * DAY));
		expect(await value("select count(*) from stripe_events")).toBe(1);
		await paymentData.deleteOldStripeEvents(env.DB, new Date(taken + 31 * DAY));
		expect(await value("select count(*) from stripe_events")).toBe(0);
	});
});

describe("what Stripe's events make of the organisation", () => {
	/** Acme, paying for Team with four seats, and three people in it. */
	async function acmeWithPeople() {
		await invite(ada.cookie, acme.id, "bola@example.com");
		await memberOfAcme("member");
		const { subscription } = await acmePays();
		subscription.quantity = 4;
		subscription.status = "active";
		const about = { id: subscription.id, customer: subscription.customer };
		await deliver(stripeEvent("customer.subscription.updated", about));
		expect(await paying()).toMatchObject({ plan: "team", seats: 4, subscription_status: "active" });
		return { subscription, about };
	}

	/** What the organisation holds, which no event may delete. */
	const held = async () => ({
		members: await value("select count(*) from memberships where organisation_id = ?", acme.id),
		invitations: await value("select count(*) from invitations where organisation_id = ?", acme.id),
		categories: await value(
			"select count(*) from expense_categories where organisation_id = ?",
			acme.id,
		),
		organisations: await value("select count(*) from organisations"),
	});

	it("customer.subscription.updated: the plan, seats, interval and renewal follow the subscription", async () => {
		const { subscription, about } = await acmeWithPeople();
		subscription.lookupKey = "timesifier_business_yearly";
		subscription.quantity = 40;
		subscription.currentPeriodEnd += 365 * 86_400;

		await deliver(stripeEvent("customer.subscription.updated", about));

		expect(await paying()).toMatchObject({
			plan: "business",
			seats: 40,
			subscription_interval: "yearly",
			subscription_renews_at: subscription.currentPeriodEnd * 1000,
			subscription_cancel_at: null,
		});
	});

	it("customer.subscription.updated: a cancellation at the period's end keeps the plan until then, and says when", async () => {
		const { subscription, about } = await acmeWithPeople();
		subscription.cancelAtPeriodEnd = true;

		await deliver(stripeEvent("customer.subscription.updated", about));

		expect(await paying()).toMatchObject({
			plan: "team",
			seats: 4,
			subscription_status: "active",
			subscription_cancel_at: subscription.currentPeriodEnd * 1000,
		});
		const page = textOf(await pageBody(await open(SETTINGS, ada)));
		expect(page).toContain("It has been cancelled and ends on");
	});

	it("invoice.payment_failed: the plan stays while Stripe still tries the payment, and the page says it failed", async () => {
		const { subscription, about } = await acmeWithPeople();
		const before = await held();
		subscription.status = "past_due";

		const response = await deliver(
			stripeEvent("invoice.payment_failed", { id: "in_fake1", customer: about.customer }),
		);

		expect(await response.text()).toBe("done");
		expect(await paying()).toMatchObject({
			plan: "team",
			seats: 4,
			subscription_status: "past_due",
		});
		expect(await held()).toEqual(before);
		const page = textOf(await pageBody(await open(SETTINGS, ada)));
		expect(page).toContain("The last payment failed.");
	});

	it.each([
		["customer.subscription.updated", "unpaid"],
		["customer.subscription.deleted", "canceled"],
		["invoice.payment_failed", "unpaid"],
		["customer.subscription.updated", "incomplete_expired"],
	])(
		"%s, with the subscription %s: Free with Free's seats, and nothing is deleted",
		async (type, status) => {
			const { subscription, about } = await acmeWithPeople();
			const before = await held();
			subscription.status = status;

			await deliver(
				stripeEvent(type, type.startsWith("invoice.") ? { customer: about.customer } : about),
			);

			expect(await paying()).toMatchObject({
				plan: "free",
				seats: null,
				trial_ends_at: null,
				// The customer and the subscription are kept: the owner can still manage payment.
				stripe_customer_id: about.customer,
				stripe_subscription_id: subscription.id,
				subscription_status: status,
				subscription_renews_at: null,
				subscription_cancel_at: null,
			});
			expect(await planStanding(acme.id, new Date())).toMatchObject({
				plan: "free",
				seats: PLAN_DETAILS.free.seats,
				used: 3,
			});
			expect(await held()).toEqual(before);
			const page = textOf(await pageBody(await open(SETTINGS, ada)));
			expect(page).toContain(
				"The subscription has ended, so the organisation is on Free. Nothing was deleted.",
			);
			expect(page).toContain("Choose a plan");
		},
	);

	it("checkout.session.completed gives the plan too, for an owner who never came back from Stripe", async () => {
		const { sessionId } = await choose(ada, "team", "monthly");
		const subscription = stripe.completeCheckout(sessionId);

		await deliver(
			stripeEvent("checkout.session.completed", {
				id: sessionId,
				customer: subscription.customer,
				subscription: subscription.id,
			}),
		);

		expect(await paying()).toMatchObject({
			plan: "team",
			seats: 1,
			stripe_subscription_id: subscription.id,
			subscription_status: "trialing",
		});
	});

	it("each change is in the organisation's activity log: the owner's as theirs, Stripe's as Timesifier's own, and a repeat adds none", async () => {
		const logged = () =>
			env.DB.prepare(
				"select actor_id, source, summary from activity_records where organisation_id = ? and action = 'plan.changed' order by id",
			)
				.bind(acme.id)
				.all<{ actor_id: string | null; source: string; summary: string }>()
				.then(({ results }) =>
					results.map((each) => ({ ...each, summary: JSON.parse(each.summary) })),
				);

		const { subscription } = await acmePays();
		expect(await logged()).toEqual([
			{
				actor_id: ada.user.id,
				source: "web",
				summary: {
					before: { plan: "free", seats: null, subscriptionStatus: null },
					after: { plan: "team", seats: 1, subscriptionStatus: "trialing" },
				},
			},
		]);

		subscription.status = "canceled";
		const event = stripeEvent("customer.subscription.deleted", {
			id: subscription.id,
			customer: subscription.customer,
		});
		await deliver(event);
		await deliver(event);
		// The same state again, under another event's id: nothing changed, so nothing is logged.
		await deliver(
			stripeEvent("customer.subscription.updated", {
				id: subscription.id,
				customer: subscription.customer,
			}),
		);

		expect((await logged()).slice(1)).toEqual([
			{
				actor_id: null,
				source: "system",
				summary: {
					before: { plan: "team", seats: 1, subscriptionStatus: "trialing" },
					after: { plan: "free", seats: null, subscriptionStatus: "canceled" },
				},
			},
		]);
		// And the Activity log's page says it in words.
		const page = textOf(await pageBody(await open("/app/acme/activity", ada)));
		expect(page).toContain("Changed the plan");
	});

	it("the late ending of a subscription the organisation has replaced changes nothing", async () => {
		const { subscription, about } = await acmeWithPeople();
		subscription.status = "canceled";
		await deliver(stripeEvent("customer.subscription.deleted", about));
		// It pays again: a new subscription.
		const again = await acmePays("business");
		const now = await paying();
		expect(now).toMatchObject({ plan: "business", stripe_subscription_id: again.subscription.id });

		// Stripe sends the old one's ending once more, under a new event id.
		await deliver(stripeEvent("customer.subscription.deleted", about));

		expect(await paying()).toEqual(now);
	});
});

describe("the seats paid for", () => {
	async function inviting(email: string) {
		return answer(
			await post(
				"/organization/invite-member",
				{ organizationId: acme.id, email, role: "member" },
				{ cookie: ada.cookie },
			),
		);
	}

	it("refuse an invitation past them with SEATS_FULL, until an owner raises them and Stripe's quantity follows", async () => {
		await invite(ada.cookie, acme.id, "bola@example.com");
		const { subscription } = await acmePays();
		expect((await paying()).seats).toBe(2);

		expect(await inviting("chen@example.com")).toEqual({
			status: 403,
			body: { code: "SEATS_FULL", message: SEATS_FULL },
		});
		expect(SEATS_FULL).toContain(
			"An owner can choose a plan with more seats in Workspace settings",
		);

		const asked = stripe.requests.length;
		const raised = await submit(SETTINGS, { intent: "seats", seats: "5" }, ada, { byScript: true });

		expect(raised.status).toBe(200);
		// Stripe's quantity first, then the organisation's seats from its answer.
		expect(stripe.requests.slice(asked).map(({ method, path }) => `${method} ${path}`)).toEqual([
			`GET /subscriptions/${subscription.id}`,
			`POST /subscriptions/${subscription.id}`,
			"POST /invoices/create_preview",
		]);
		expect(stripe.to("POST", `/subscriptions/${subscription.id}`)[0]?.params).toEqual({
			"items[0][id]": `si_${subscription.id}`,
			"items[0][quantity]": "5",
			proration_behavior: "create_prorations",
		});
		expect(subscription.quantity).toBe(5);
		expect((await paying()).seats).toBe(5);
		// What the next invoice will carry: five people at £6, and the VAT Stripe adds.
		const zone =
			(await value<string>("select time_zone from organisations where id = ?", acme.id)) ?? "";
		const on = formatDayWithYear(dayOf(subscription.currentPeriodEnd * 1000, zone));
		expect(await raised.text()).toContain(
			`The plan now pays for 5 seats. The next invoice, on ${on}, will carry £36.00, of which £6.00 is VAT.`,
		);

		expect((await inviting("chen@example.com")).status).toBe(200);
	});

	it("are never fewer than the people who hold one, nor more than the plan holds, and Stripe is not asked", async () => {
		await invite(ada.cookie, acme.id, "bola@example.com");
		await acmePays();
		const asked = stripe.requests.length;

		const fewer = await submit(SETTINGS, { intent: "seats", seats: "1" }, ada, { byScript: true });
		const more = await submit(SETTINGS, { intent: "seats", seats: "26" }, ada, { byScript: true });

		expect(fewer.status).toBe(409);
		expect(await fewer.text()).toContain("2 people hold a seat now, so the plan needs at least 2.");
		expect(more.status).toBe(409);
		expect(await more.text()).toContain("Team holds up to 25 people");
		expect(stripe.requests).toHaveLength(asked);
		expect((await paying()).seats).toBe(2);
	});

	it("stay as they were when Stripe does not take the change", async () => {
		const { subscription } = await acmePays();
		stripe.failing = 503;

		const raised = await submit(SETTINGS, { intent: "seats", seats: "5" }, ada, { byScript: true });

		expect(raised.status).toBe(502);
		expect(await raised.text()).toContain("Stripe did not answer, so nothing was changed.");
		expect(subscription.quantity).toBe(1);
		expect((await paying()).seats).toBe(1);
	});

	it("cannot be changed by an organisation that does not pay", async () => {
		const response = await submit(SETTINGS, { intent: "seats", seats: "5" }, ada, {
			byScript: true,
		});

		expect(response.status).toBe(409);
		expect(stripe.requests).toHaveLength(0);
		expect((await paying()).seats).toBeNull();
	});
});

describe("Manage payment", () => {
	it("opens Stripe's customer portal for the organisation's own customer", async () => {
		await acmePays();
		const { stripe_customer_id: customer } = await paying();

		const response = await submit(SETTINGS, { intent: "manage-payment" }, ada);

		expect(response.status).toBe(302);
		expect(response.headers.get("Location")).toBe(
			`https://billing.stripe.com/p/session/${customer}`,
		);
		expect(stripe.to("POST", "/billing_portal/sessions").map(({ params }) => params)).toEqual([
			{ customer, return_url: "https://timesifier.example/app/acme/settings#plan" },
		]);
	});

	it("is 404 for the owner of another organisation, and opens no portal for any customer", async () => {
		await acmePays();
		const bob = await person(mailbox, "bob@example.com");
		await createOrganisation(bob.cookie, "Globex");
		await choose(bob, "team", "monthly", "/app/globex/settings");
		const globex = await value<string>("select id from organisations where slug = 'globex'");
		const theirs = (await paying(globex ?? "")).stripe_customer_id;
		const ours = (await paying()).stripe_customer_id;
		expect(theirs).not.toBe(ours);

		for (const byScript of [false, true]) {
			const response = await submit(SETTINGS, { intent: "manage-payment" }, bob, { byScript });
			expect(response.status).toBe(404);
			expect(response.headers.get("Location")).toBeNull();
		}
		expect(stripe.to("POST", "/billing_portal/sessions")).toHaveLength(0);

		// At their own address they get their own customer's portal, whatever the form says.
		const own = await submit(
			"/app/globex/settings",
			{ intent: "manage-payment", customer: String(ours), organisation: acme.id },
			bob,
		);
		expect(own.headers.get("Location")).toBe(`https://billing.stripe.com/p/session/${theirs}`);
		expect(
			stripe.to("POST", "/billing_portal/sessions").map(({ params }) => params.customer),
		).toEqual([theirs]);
	});

	it("is refused where the organisation has no customer at Stripe yet", async () => {
		const response = await submit(SETTINGS, { intent: "manage-payment" }, ada, { byScript: true });

		expect(response.status).toBe(409);
		expect(stripe.requests).toHaveLength(0);
	});
});

describe("no charge before the notice has run", () => {
	const told = new Date("2026-12-25T12:00:00Z");
	const made = new Date("2026-06-01T09:00:00Z");

	it("an organisation made before payment opened is charged nothing for NOTICE_DAYS days after it was told", () => {
		const existing = { createdAt: made, paymentNoticeAt: told };
		const free = new Date("2027-01-24T12:00:00Z");
		expect(NOTICE_DAYS).toBe(30);
		expect(noChargeBefore(existing)).toEqual(free);

		// The first Checkout it opens, on any day before then, carries a trial to that date.
		expect(checkoutTrialEnd(existing, told)).toEqual(free);
		expect(checkoutTrialEnd(existing, new Date("2027-01-10T08:00:00Z"))).toEqual(free);
		// Stripe takes no trial that ends within 48 hours: then it ends 48 hours on, which is later still.
		const near = new Date(free.getTime() - 60 * 60_000);
		expect(checkoutTrialEnd(existing, near)).toEqual(
			new Date(near.getTime() + CHECKOUT_TRIAL_LEAST_MS),
		);
		expect(CHECKOUT_TRIAL_LEAST_MS).toBe(2 * DAY);
		// Once the notice has run it pays from the day it subscribes.
		expect(checkoutTrialEnd(existing, free)).toBeNull();
		expect(checkoutTrialEnd(existing, new Date("2027-03-01T00:00:00Z"))).toBeNull();
	});

	it("an organisation made since was told when it was made", () => {
		const fresh = { createdAt: made, paymentNoticeAt: null };
		expect(noChargeBefore(fresh)).toEqual(new Date(made.getTime() + NOTICE_DAYS * DAY));
		expect(checkoutTrialEnd(fresh, new Date(made.getTime() + DAY))).toEqual(
			new Date(made.getTime() + NOTICE_DAYS * DAY),
		);
		expect(checkoutTrialEnd(fresh, new Date(made.getTime() + 31 * DAY))).toBeNull();
	});

	it("the Checkout an organisation opens in its first 30 days carries the trial to that date, and one opened later carries none", async () => {
		const madeAt = Date.now() - 10 * DAY;
		await env.DB.prepare("update organisations set created_at = ? where id = ?")
			.bind(madeAt, acme.id)
			.run();

		await choose(ada, "team", "monthly");

		const [first] = stripe.to("POST", "/checkout/sessions");
		expect(first?.params["subscription_data[trial_end]"]).toBe(
			String(Math.floor((madeAt + NOTICE_DAYS * DAY) / 1000)),
		);

		await env.DB.prepare("update organisations set created_at = ? where id = ?")
			.bind(Date.now() - 31 * DAY, acme.id)
			.run();
		await choose(ada, "team", "monthly");

		const [, second] = stripe.to("POST", "/checkout/sessions");
		expect(second?.params).not.toHaveProperty("subscription_data[trial_end]");
	});
});

// Decision 94: Stripe is a new sub-processor. An organisation that was there
// before payment opened is given nothing to do with Stripe until 30 days
// after its owners were told of it, in the bell and by email, once.
describe("an organisation that was there before payment opened", () => {
	const OPENED = new Date("2026-12-25T12:00:00Z");
	const TOLD = new Date("2026-12-26T09:00:00Z");
	const URL = "https://timesifier.example/app/acme/settings";
	let grace: Person;
	let admin: Person;

	/** Acme was there, with a second owner and an admin; Bob's Globex was made since. */
	beforeEach(async () => {
		await env.DB.prepare(
			"update organisations set created_at = ?, payment_notice_at = ? where id = ?",
		)
			.bind(OPENED.getTime() - 200 * DAY, OPENED.getTime(), acme.id)
			.run();
		grace = await person(mailbox, "grace@example.com");
		await seedMembership(acme.id, grace.user.id, "owner");
		admin = await memberOfAcme("admin");
		await createOrganisation((await person(mailbox, "bob@example.com")).cookie, "Globex");
	});

	const notices = async () =>
		(
			await env.DB.prepare(
				"select u.email as email, o.slug as slug, n.kind as kind, n.title as title, n.path as path from notifications n join users u on u.id = n.user_id join organisations o on o.id = n.organisation_id order by u.email",
			).all()
		).results;

	it("cannot be sent to Stripe before its owners are told, and the page says so in place of the button", async () => {
		const refused = await submit(
			SETTINGS,
			{ intent: "checkout", plan: "team", interval: "monthly" },
			ada,
			{ byScript: true },
		);
		expect(refused.status).toBe(409);
		expect(await refused.text()).toContain("You can choose a plan soon.");
		expect(stripe.requests).toHaveLength(0);
		expect(await paying()).toMatchObject({ stripe_customer_id: null });

		const page = textOf(await pageBody(await open(SETTINGS, ada)));
		expect(page).toContain("You can choose a plan soon.");
		expect(page).toContain("is given 30 days' notice of it by email");
		expect(page).not.toContain("Choose a plan");
	});

	it("has its owners told once, in the bell and in one email each, and nobody else; an organisation made since is told nothing", async () => {
		expect(await sendPaymentNotices(TOLD)).toBe(1);
		// Again, and again: nobody is told twice.
		expect(await sendPaymentNotices(new Date(TOLD.getTime() + 60 * 60_000))).toBe(0);

		const from = "Monday 25 January 2027";
		expect(await notices()).toEqual(
			["ada@example.com", "grace@example.com"].map((email) => ({
				email,
				slug: "acme",
				kind: "payment-opened",
				title: `From ${from} you can pay for a plan, on Stripe's pages.`,
				path: "/settings#plan",
			})),
		);
		expect(await value("select count(*) from notifications where user_id = ?", admin.user.id)).toBe(
			0,
		);

		await sendWaitingNotifications(new Date());
		await sendWaitingNotifications(new Date());
		const sent = mailbox.sent().filter((m) => m.subject === KIND_WORDS["payment-opened"].subject);
		expect(sent.map(({ to }) => to).sort()).toEqual(["ada@example.com", "grace@example.com"]);
		for (const message of sent) {
			// What a notice of a new sub-processor must say: who, from when, and what an owner who objects may do.
			expect(message.text).toContain("Stripe, which takes the payment, is a new sub-processor");
			expect(message.text).toContain(`From ${from}`);
			expect(message.text).toContain("Nothing is charged before Sunday 24 January 2027.");
			expect(message.text).toContain("may export everything and delete the organisation first");
			expect(message.text).toContain("https://timesifier.example/app/acme/settings#plan");
		}
	}, 60_000);

	it("is sent to Stripe from 30 days after its owners were told, and not a moment sooner", async () => {
		await sendPaymentNotices(TOLD);
		const opens = new Date(TOLD.getTime() + SUB_PROCESSOR_NOTICE_DAYS * DAY);
		expect(SUB_PROCESSOR_NOTICE_DAYS).toBe(30);
		const choice = { plan: "team", interval: "monthly" } as const;

		const early = await startCheckout(acme.id, choice, URL, new Date(opens.getTime() - 1));
		expect(early).toMatchObject({ ok: false });
		expect(stripe.requests).toHaveLength(0);

		const page = textOf(await pageBody(await open(SETTINGS, ada)));
		expect(page).toContain("You can choose a plan from Monday 25 January 2027.");

		const then = await startCheckout(acme.id, choice, URL, opens);
		expect(then).toMatchObject({ ok: true });
		// Its 30 days without a charge ran from the day payment opened, and are over: no trial.
		const [asked] = stripe.to("POST", "/checkout/sessions");
		expect(asked?.params).not.toHaveProperty("subscription_data[trial_end]");
	});

	it("is given back to the next run where its owners could not be told", async () => {
		const failing = vi.spyOn(env.DB, "batch").mockRejectedValueOnce(new Error("D1 is away"));
		await expect(sendPaymentNotices(TOLD)).rejects.toThrow("D1 is away");
		failing.mockRestore();
		expect(
			await value("select payment_notice_sent_at from organisations where id = ?", acme.id),
		).toBeNull();

		expect(await sendPaymentNotices(TOLD)).toBe(1);
		expect(await notices()).toHaveLength(2);
	});
});

describe("a new organisation", () => {
	it("starts on a trial of Team with no card: nothing is asked of Stripe, and it is on Free when the trial ends", async () => {
		const bob = await person(mailbox, "bob@example.com");
		const before = Date.now();
		const globex = await createOrganisationOnTrial(bob.cookie, "Globex");

		const made = await paying(globex.id);
		expect(made).toMatchObject({
			plan: TRIAL_PLAN,
			seats: null,
			stripe_customer_id: null,
			stripe_subscription_id: null,
			subscription_status: null,
		});
		expect(made.trial_ends_at).toBeGreaterThanOrEqual(before + TRIAL_DAYS * DAY);
		expect(made.trial_ends_at).toBeLessThanOrEqual(Date.now() + TRIAL_DAYS * DAY);
		expect(stripe.requests).toHaveLength(0);
		expect(await planStanding(globex.id, new Date())).toMatchObject({
			plan: "team",
			seats: PLAN_DETAILS.team.seats,
		});
		// It was told the price when it was made, so it has no notice of payment opening.
		expect(
			await value("select payment_notice_at from organisations where id = ?", globex.id),
		).toBeNull();

		const after = new Date(Date.now() + (TRIAL_DAYS + 1) * DAY);
		expect(await planStanding(globex.id, after)).toMatchObject({
			plan: "free",
			seats: PLAN_DETAILS.free.seats,
			trialEnded: true,
		});
	});

	it("paying during the trial takes the trial's place", async () => {
		const bob = await person(mailbox, "bob@example.com");
		const globex = await createOrganisationOnTrial(bob.cookie, "Globex");

		const { sessionId } = await choose(bob, "business", "monthly", "/app/globex/settings");
		stripe.completeCheckout(sessionId);
		await open(`/app/globex/settings?checkout=${sessionId}`, bob);

		expect(await paying(globex.id)).toMatchObject({
			plan: "business",
			seats: 1,
			trial_ends_at: null,
			subscription_status: "trialing",
		});
	});
});

describe("the deployment's key at Stripe", () => {
	const settings = (key: unknown, environment: string) => ({
		STRIPE_SECRET_KEY: key,
		ENVIRONMENT: environment,
	});

	it("is a sandbox key in the tests", () => {
		// Compared as booleans, so a failure prints no key.
		expect(String(env.STRIPE_SECRET_KEY).startsWith("sk_test_")).toBe(true);
		expect(stripeKey(env) === env.STRIPE_SECRET_KEY).toBe(true);
	});

	it("is refused outside production when it is a live key, so no preview and no test can make a charge", () => {
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		for (const key of ["sk_live_abc123", "rk_live_abc123"]) {
			for (const environment of ["preview", "development", "test", ""]) {
				expect(() => stripeKey(settings(key, environment)), `${environment}`).toThrow(
					"STRIPE_SECRET_KEY is a live key outside production",
				);
			}
			expect(stripeKey(settings(key, "production"))).toBe(key);
		}
		for (const environment of ["preview", "development", "production"]) {
			expect(stripeKey(settings("sk_test_abc123", environment))).toBe("sk_test_abc123");
		}
		// The log names the setting and never holds the key.
		expect(logged.mock.calls.flat().join(" ")).not.toContain("abc123");
	});

	it("has no default: missing, empty or not a key, it throws and names the setting", () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		for (const key of [undefined, "", "pk_test_abc123", "not a key"]) {
			expect(() => stripeKey(settings(key, "production"))).toThrow(/^STRIPE_SECRET_KEY is not /);
		}
	});

	it.each([undefined, "", "sk_live_abc123"])(
		"with the key %s in a preview, the request to pay fails and nothing is asked of Stripe",
		async (key) => {
			vi.spyOn(console, "error").mockImplementation(() => {});
			setBinding("STRIPE_SECRET_KEY", key);
			setBinding("ENVIRONMENT", "preview");

			const direct = await startCheckout(
				acme.id,
				{ plan: "team", interval: "monthly" },
				"https://timesifier.example/app/acme/settings",
				new Date(),
			).then(
				() => "sent",
				(error: Error) => error.message,
			);

			expect(direct).toMatch(/^STRIPE_SECRET_KEY is /);
			expect(stripe.requests).toHaveLength(0);
			expect(await paying()).toMatchObject({ plan: "free", stripe_customer_id: null });
		},
	);

	it("missing, the owner's request to pay is answered 500", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		setBinding("STRIPE_SECRET_KEY", undefined);

		const { response } = await choose(ada, "team", "monthly");

		expect(response.status).toBe(500);
		expect(stripe.requests).toHaveLength(0);
	});

	it.each([undefined, "", "not a webhook's secret"])(
		"with the webhook's secret %s, an event is answered 500 and changes nothing",
		async (secret) => {
			const { subscription } = await acmePays();
			subscription.quantity = 3;
			const logged = vi.spyOn(console, "error").mockImplementation(() => {});
			setBinding("STRIPE_WEBHOOK_SECRET", secret);

			const response = await deliver(
				stripeEvent("customer.subscription.updated", {
					id: subscription.id,
					customer: subscription.customer,
				}),
				{ secret: secret || OTHER_ENDPOINT },
			);

			expect(response.status).toBe(500);
			expect((await paying()).seats).toBe(1);
			expect(logged.mock.calls.flat().join(" ")).toContain("STRIPE_WEBHOOK_SECRET is not");
		},
	);
});
