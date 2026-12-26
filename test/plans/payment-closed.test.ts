import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DPA_VERSION, DPA_VERSION_BEFORE_PAYMENT } from "~/landing/trust";
import { paymentOpen } from "~/lib/deployment";
import { KIND_WORDS } from "~/notifications/kinds";
import { sendWaitingNotifications } from "~/notifications/mail.server";
import { sendPaymentNotices } from "~/plans/notice.server";
import { SEATS_FULL_WHILE_CLOSED } from "~/plans/plans";
import { PAYMENT_CLOSED } from "~/plans/settings.server";
import { accountPath } from "~/shell/destinations";

import { captureEmail, type Mailbox, post, setBinding } from "../auth/harness";
import { freshDatabase } from "../db/database";
import { answer, row, seedMembership, setSeats, value } from "../organisations/harness";
import { open, type Person, pageBody, person, submit, textOf } from "../pages/harness";
import { deliver, type FakeStripe, fakeStripe, stripeEvent } from "./stripe";

// A deployment where paying for a plan is closed (TS-160): `PAYMENT_OPEN` is
// not set, which is how every deployment starts. Nobody is sent to pay, no
// owner is told that payment has opened or asked to accept the agreement that
// names Stripe, and the pages say what they said before payment was built.
// `payment.test.ts` holds the same deployment with payment open.

const SETTINGS = "/app/acme/settings";
const ASK = "Accept the data processing agreement";
const NOTICE = new Date("2026-12-26T09:00:00Z");

let mailbox: Mailbox;
let stripe: FakeStripe;
let ada: Person;
let acme: { id: string; slug: string };

/** Closes paying for a plan until the test ends, and makes Acme the way a page does while it is closed. */
async function closed() {
	setBinding("PAYMENT_OPEN", undefined);
	const response = await post(
		"/organization/create",
		{ name: "Acme", dpaVersion: DPA_VERSION_BEFORE_PAYMENT.date },
		{ cookie: ada.cookie },
	);
	expect(response.status).toBe(200);
	acme = (await response.json()) as { id: string; slug: string };
}

beforeEach(async () => {
	await freshDatabase();
	mailbox = captureEmail();
	stripe = fakeStripe();
	ada = await person(mailbox, "ada@example.com");
});

afterEach(() => {
	vi.restoreAllMocks();
});

interface Held {
	plan: string;
	seats: number | null;
	trial_ends_at: number | null;
	dpa_version: string | null;
	stripe_customer_id: string | null;
	stripe_subscription_id: string | null;
	subscription_status: string | null;
	payment_notice_at: number | null;
	payment_notice_sent_at: number | null;
}

async function held(): Promise<Held | null> {
	return row<Held>(
		`select plan, seats, trial_ends_at, dpa_version, stripe_customer_id, stripe_subscription_id,
			subscription_status, payment_notice_at, payment_notice_sent_at
		 from organisations where id = ?`,
		acme.id,
	);
}

describe("the switch", () => {
	it.each([
		[undefined, false],
		["", false],
		["false", false],
		["1", false],
		["TRUE", false],
		[true, false],
		["true", true],
	])("PAYMENT_OPEN of %j is open: %j", (value, open) => {
		expect(paymentOpen({ PAYMENT_OPEN: value })).toBe(open);
	});
});

describe("Workspace settings, while paying for a plan is closed", () => {
	it("shows an owner the plan as Timesifier set it, and no way to pay", async () => {
		await closed();

		const response = await open(SETTINGS, ada);
		expect(response.status).toBe(200);
		const html = await pageBody(response);
		const page = textOf(html);

		expect(page).toContain("Plans are set by Timesifier. Ask us for more seats.");
		expect(page).not.toContain("Choose a plan");
		expect(page).not.toContain("Manage payment");
		expect(page).not.toContain("Stripe");
		for (const intent of ["checkout", "seats", "manage-payment"]) {
			expect(html).not.toContain(`value="${intent}"`);
		}
		expect(stripe.requests).toHaveLength(0);
	});

	it.each([
		["choosing a plan", { intent: "checkout", plan: "team", interval: "monthly" }],
		["changing the seats", { intent: "seats", seats: "10" }],
		["managing payment", { intent: "manage-payment" }],
	])("refuses %s, by form and by script, and asks Stripe nothing", async (_, fields) => {
		await closed();
		const before = await held();

		const byForm = await submit(SETTINGS, fields, ada);
		const byScript = await submit(SETTINGS, fields, ada, { byScript: true });

		expect(byForm.status).toBe(404);
		expect(byForm.headers.get("Location")).toBeNull();
		expect(byScript.status).toBe(404);
		expect(await byScript.text()).toContain(PAYMENT_CLOSED);
		expect(stripe.requests).toHaveLength(0);
		expect(await held()).toEqual(before);
		expect(before).toMatchObject({ stripe_customer_id: null, stripe_subscription_id: null });
	});

	it("reads nothing from Stripe for an address that names a Checkout session", async () => {
		await closed();

		const response = await open(`${SETTINGS}?checkout=cs_test_made_up`, ada);

		expect(response.status).toBe(200);
		expect(stripe.requests).toHaveLength(0);
	});

	it("does not ask an owner to accept the agreement that names Stripe", async () => {
		await closed();
		expect((await held())?.dpa_version).toBe(DPA_VERSION_BEFORE_PAYMENT.date);

		expect(textOf(await pageBody(await open(SETTINGS, ada)))).not.toContain(ASK);

		// Opened, the same organisation is asked: that is what the switch holds back.
		setBinding("PAYMENT_OPEN", "true");
		expect(textOf(await pageBody(await open(SETTINGS, ada)))).toContain(ASK);
	});

	it("does not ask an organisation that accepted the newer version to accept the older, nor record it", async () => {
		await closed();
		await env.DB.prepare("update organisations set dpa_version = ? where id = ?")
			.bind(DPA_VERSION.date, acme.id)
			.run();

		expect(textOf(await pageBody(await open(SETTINGS, ada)))).not.toContain(ASK);
		await submit(SETTINGS, { intent: "accept-dpa" }, ada, { byScript: true });

		expect((await held())?.dpa_version).toBe(DPA_VERSION.date);
	});
});

describe("a new organisation, while paying for a plan is closed", () => {
	it("accepts the agreement that does not name Stripe, starts on no trial, and is marked as there before payment opened", async () => {
		const before = Date.now();
		await closed();

		const made = await held();
		expect(made).toMatchObject({
			plan: "free",
			seats: null,
			trial_ends_at: null,
			dpa_version: DPA_VERSION_BEFORE_PAYMENT.date,
			stripe_customer_id: null,
			payment_notice_sent_at: null,
		});
		// So its owners are told, and Stripe waits for their notice, once payment opens.
		expect(made?.payment_notice_at).toBeGreaterThanOrEqual(before);
		expect(stripe.requests).toHaveLength(0);
	});

	it("is offered the same version on /app/new, and one that names the newer is told to read it again", async () => {
		setBinding("PAYMENT_OPEN", undefined);

		expect(await pageBody(await open("/app/new", ada))).toContain(
			`name="dpaVersion" value="${DPA_VERSION_BEFORE_PAYMENT.date}"`,
		);
		const newer = await post(
			"/organization/create",
			{ name: "Acme", dpaVersion: DPA_VERSION.date },
			{ cookie: ada.cookie },
		);
		expect(newer.status).toBe(400);
		expect(await value("select count(*) from organisations")).toBe(0);
	});

	it("is refused an invitation past its seats in the words that ask Timesifier, not an owner, for more", async () => {
		await closed();
		await setSeats(acme.id, 1);

		const refused = await post(
			"/organization/invite-member",
			{ organizationId: acme.id, email: "bola@example.com", role: "member" },
			{ cookie: ada.cookie },
		);

		expect(await answer(refused)).toEqual({
			status: 403,
			body: { code: "SEATS_FULL", message: SEATS_FULL_WHILE_CLOSED },
		});
		expect(SEATS_FULL_WHILE_CLOSED).not.toContain("choose a plan");
	});
});

describe("the notice that payment has opened, while it is closed", () => {
	it("is sent to nobody: no notification, no email, and the organisation is still to be told", async () => {
		await closed();
		const grace = await person(mailbox, "grace@example.com");
		await seedMembership(acme.id, grace.user.id, "owner");

		expect(await sendPaymentNotices(NOTICE)).toBe(0);
		await sendWaitingNotifications(new Date());

		expect(await value("select count(*) from notifications")).toBe(0);
		expect(
			mailbox.sent().filter((m) => m.subject === KIND_WORDS["payment-opened"].subject),
		).toHaveLength(0);
		expect((await held())?.payment_notice_sent_at).toBeNull();

		// Opened, the same run tells both owners, once.
		setBinding("PAYMENT_OPEN", "true");
		expect(await sendPaymentNotices(NOTICE)).toBe(1);
		expect(await value("select count(*) from notifications where kind = 'payment-opened'")).toBe(2);
	});

	it("opened long after, names no day already gone as the one before which nothing is charged", async () => {
		await closed();
		// Marked as there 200 days before payment opens: its 30 days without a charge are long over.
		await env.DB.prepare("update organisations set payment_notice_at = ? where id = ?")
			.bind(NOTICE.getTime() - 200 * 86_400_000, acme.id)
			.run();

		setBinding("PAYMENT_OPEN", "true");
		expect(await sendPaymentNotices(NOTICE)).toBe(1);

		const told = await row<{ title: string; body: string }>(
			"select title, body from notifications where kind = 'payment-opened'",
		);
		expect(told?.title).toBe(
			"From Monday 25 January 2027 you can pay for a plan, on Stripe's pages.",
		);
		expect(told?.body).toContain("Nothing is charged before Monday 25 January 2027.");
	});

	it("is not a kind of notification an owner can turn the email of on or off", async () => {
		await closed();

		const page = textOf(await pageBody(await open(accountPath(acme.slug), ada)));

		expect(page).not.toContain(KIND_WORDS["payment-opened"].label);

		setBinding("PAYMENT_OPEN", "true");
		expect(textOf(await pageBody(await open(accountPath(acme.slug), ada)))).toContain(
			KIND_WORDS["payment-opened"].label,
		);
	});
});

describe("Stripe's webhook, while paying for a plan is closed", () => {
	it("takes a signed event about a customer no organisation holds, and changes no organisation", async () => {
		await closed();
		const before = await held();

		const response = await deliver(
			stripeEvent("customer.subscription.updated", { id: "sub_unknown", customer: "cus_unknown" }),
		);

		expect(response.status).toBe(200);
		expect(await response.text()).toBe("ignored");
		// Nothing was read from Stripe, and nothing an organisation holds has changed.
		expect(stripe.requests).toHaveLength(0);
		expect(await held()).toEqual(before);
	});

	it("still refuses a body whose signature does not verify", async () => {
		await closed();

		const response = await deliver(
			stripeEvent("customer.subscription.updated", { id: "sub_unknown", customer: "cus_unknown" }),
			{ secret: "whsec_other" },
		);

		expect(response.status).toBe(400);
		expect(await value("select count(*) from stripe_events")).toBe(0);
	});

	it("is not there at all on a deployment that holds no webhook secret, and logs no fault", async () => {
		await closed();
		const event = stripeEvent("customer.subscription.updated", {
			id: "sub_unknown",
			customer: "cus_unknown",
		});
		setBinding("STRIPE_WEBHOOK_SECRET", undefined);
		const error = vi.spyOn(console, "error").mockImplementation(() => {});

		const response = await deliver(event, { secret: "whsec_tests" });

		expect(response.status).toBe(404);
		expect(error).not.toHaveBeenCalled();
		expect(await value("select count(*) from stripe_events")).toBe(0);
	});
});

describe("the public pages, while paying for a plan is closed", () => {
	const words = async (path: string) => textOf(await pageBody(await open(path)));

	it("/pricing says Timesifier is free until payment opens, and nothing of Stripe or a trial", async () => {
		setBinding("PAYMENT_OPEN", undefined);

		const html = await pageBody(await open("/pricing"));
		const page = textOf(html);

		expect(page).toContain("Free until payment opens.");
		expect(page).toContain("Nothing to pay today.");
		expect(html).toContain("Timesifier is free until payment opens. Then Free for up to 5 people");
		expect(page).not.toContain("Stripe");
		expect(page).not.toContain("No card to start.");
		expect(page).not.toContain("Workspace settings");
	});

	it("/terms say nothing is charged before payment opens, under the date they had before", async () => {
		setBinding("PAYMENT_OPEN", undefined);

		const page = await words("/terms");

		expect(page).toContain("Timesifier is free until payment opens.");
		expect(page).toContain("Nothing is charged before payment opens");
		expect(page).toContain("23 November 2026");
		expect(page).not.toContain("Stripe");
		expect(page).not.toContain("25 December 2026");
	});

	it.each(["/security", "/dpa"])(
		"%s lists two sub-processors, and Stripe is not one",
		async (path) => {
			setBinding("PAYMENT_OPEN", undefined);

			const html = await pageBody(await open(path));
			const section = html.match(/<section id="sub-processors"[\s\S]*?<\/section>/)?.[0] ?? "";
			const terms = [...section.matchAll(/<dt[^>]*>([^<]*)<\/dt>/g)].map(([, term]) => term);

			expect(terms).toEqual(["Cloudflare", "Google"]);
			expect(textOf(section)).toContain(
				"Two companies process personal data for Timesifier, and no others.",
			);
			expect(textOf(html)).not.toContain("Stripe");
			expect(textOf(html)).not.toContain(DPA_VERSION.inWords);
		},
	);

	it("/dpa is the version before Stripe", async () => {
		setBinding("PAYMENT_OPEN", undefined);

		expect(await words("/dpa")).toContain(
			`This is the version of ${DPA_VERSION_BEFORE_PAYMENT.inWords}.`,
		);
	});

	it("/privacy says nothing of Stripe or of payment for a plan", async () => {
		setBinding("PAYMENT_OPEN", undefined);

		const page = await words("/privacy");

		expect(page).not.toContain("Stripe");
		expect(page).not.toContain("Payment for a plan");
		expect(page).not.toContain("25 December 2026");
	});

	it("and each says payment is open once it is", async () => {
		setBinding("PAYMENT_OPEN", "true");

		expect(await words("/pricing")).toContain("pays by card on Stripe's pages");
		expect(await words("/security")).toContain(
			"Three companies process personal data for Timesifier, and no others.",
		);
	});
});
