/**
 * The lines the monitors count (TS-164; docs/operations.md, "Lines the Worker
 * writes for monitors"). Each is written once for its event, in one shape,
 * and says what failed and where, never whose it was: an alert is an email,
 * and what a line holds an alert may carry.
 *
 * Each test raises its failure with a person's values in play, in the rows,
 * in the request and in the error's own message, and searches every line
 * written while it happened.
 */
import {
	createExecutionContext,
	createScheduledController,
	waitOnExecutionContext,
} from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendEmail } from "~/auth/email.server";
import { paymentData } from "~/db";
import { handleError } from "~/entry.server";
import { runBillingSchedule } from "~/invoices/schedule.server";
import worker from "../workers/app";
import { HOURLY } from "../workers/scheduled";
import { captureEmail, type Mailbox, ORIGIN, signIn } from "./auth/harness";
import { freshDatabase } from "./db/database";
import { createOrganisation, value } from "./organisations/harness";
import { deliver, stripeEvent } from "./plans/stripe";

vi.mock("~/invoices/schedule.server", { spy: true });

const EMAIL = "ada.lovelace@example.com";
const NAME = "Ada Lovelace";
const ORGANISATION = "Lovelace Engines";
const DESCRIPTION = "Call with Dr Babbage about his diagnosis";
/** A request id as Cloudflare writes one in `cf-ray`. */
const RAY = "8f3c2a1b9d4e5f60-LHR";

let mailbox: Mailbox;

beforeEach(async () => {
	await freshDatabase();
	mailbox = captureEmail();
});

afterEach(() => {
	vi.restoreAllMocks();
});

/** Ada, signed in, the owner of an organisation: the values no line may hold. */
async function ada() {
	const { cookie, user } = await signIn(mailbox, EMAIL);
	await env.DB.prepare("update users set name = ? where id = ?").bind(NAME, user.id).run();
	const organisation = await createOrganisation(cookie, ORGANISATION);
	const token = decodeURIComponent(cookie.split("=")[1] ?? "").split(".")[0] ?? "";
	return { cookie, user, organisation, token };
}

/** Every line written to the console from here on. */
function logLines(): string[] {
	const lines: string[] = [];
	for (const level of ["debug", "log", "info", "warn", "error"] as const) {
		vi.spyOn(console, level).mockImplementation((...parts: unknown[]) => {
			lines.push(parts.map(String).join(" "));
		});
	}
	return lines;
}

/**
 * An error whose message says everything a line must not: what Drizzle throws
 * for a refused statement is the statement and its parameters. One of its
 * lines is shaped like a frame of a stack, to be told from one.
 */
function failure(personal: string[], more: Record<string, unknown> = {}): Error {
	return Object.assign(
		new Error(
			[
				'Failed query: update "entries" set "description" = ? where "user_id" = ?',
				`params: ${personal.join(",")}`,
				...personal.map((value) => `    at ${value} (told.js:1:1)`),
			].join("\n"),
		),
		more,
	);
}

/** Fails if any of `personal` is in any line, or is empty and so proves nothing. */
function expectNothingPersonal(lines: string[], personal: string[]) {
	const written = lines.join("\n");
	for (const value of personal) {
		expect(value).not.toBe("");
		expect(written).not.toContain(value);
	}
}

describe("the lines the monitors count", () => {
	it("error: an error nothing caught is written once, as its name, the route's pattern, the request's id and the stack without its message", async () => {
		const { cookie, user, organisation, token } = await ada();
		const personal = [
			EMAIL,
			"ada.lovelace",
			NAME,
			"Lovelace",
			ORGANISATION,
			organisation.slug,
			organisation.id,
			user.id,
			DESCRIPTION,
			token,
			"secret-in-the-query",
			"Failed query",
			"params:",
		];
		// The guard on /app reads the session. D1 refuses the statement, and
		// Drizzle's error for it is the statement with the token it looked for.
		await env.DB.exec("drop table sessions");
		const lines = logLines();

		const response = await exports.default.fetch(
			new Request(
				`${ORIGIN}/app/${organisation.slug}/settings?invitation=0193a1b2-secret-in-the-query`,
				{ headers: { Cookie: cookie, "cf-ray": RAY } },
			),
		);
		await response.text();

		expect(response.status).toBe(500);
		const errors = lines.filter((line) => line.startsWith("error: "));
		expect(errors).toHaveLength(1);
		const [first = "", ...stack] = (errors[0] ?? "").split("\n");
		expect(first).toBe(`error: Error at /app/:organisation/settings (request ${RAY})`);
		// The stack is there, and is frames alone.
		expect(stack.length).toBeGreaterThan(0);
		for (const frame of stack) expect(frame).toMatch(/^\s+at \S/);
		expectNothingPersonal(lines, personal);

		// The same for an error whose message is anything at all, at a path
		// that holds a person's id, with an id for the request that is not one.
		lines.length = 0;
		handleError(failure(personal, { name: "DrizzleQueryError" }), {
			request: new Request(`${ORIGIN}/app/${organisation.slug}/people/${user.id}?email=${EMAIL}`, {
				headers: { "cf-ray": EMAIL },
			}),
			params: { organisation: organisation.slug, id: user.id },
		});

		expect(lines).toHaveLength(1);
		const [told = "", ...frames] = (lines[0] ?? "").split("\n");
		expect(told).toBe("error: DrizzleQueryError at /app/:organisation/people/:id (request none)");
		expect(frames.length).toBeGreaterThan(0);
		expectNothingPersonal(lines, personal);
	});

	it("scheduled: a duty that threw is written once, as the duty and the error's name", async () => {
		const { user, organisation, token } = await ada();
		const personal = [
			EMAIL,
			"ada.lovelace",
			NAME,
			"Lovelace",
			ORGANISATION,
			organisation.slug,
			organisation.id,
			user.id,
			DESCRIPTION,
			token,
			"Failed query",
			"params:",
		];
		vi.mocked(runBillingSchedule).mockRejectedValue(
			failure(personal, { name: "DrizzleQueryError" }),
		);
		const lines = logLines();

		const context = createExecutionContext();
		await worker.scheduled(
			createScheduledController({
				scheduledTime: Date.parse("2026-11-23T16:00:00Z"),
				cron: HOURLY,
			}),
			env,
			context,
		);
		await waitOnExecutionContext(context);

		expect(lines).toEqual(["scheduled: billing failed: DrizzleQueryError"]);
		expectNothingPersonal(lines, personal);
	});

	it("webhook: a Stripe event that could not be handled is written once, as the event's kind and the error's name", async () => {
		const { user, organisation, token } = await ada();
		const personal = [
			EMAIL,
			"ada.lovelace",
			NAME,
			"Lovelace",
			ORGANISATION,
			organisation.slug,
			organisation.id,
			user.id,
			DESCRIPTION,
			token,
			"cus_of_lovelace",
			"sub_of_lovelace",
			"evt_of_lovelace",
			"Failed query",
			"params:",
		];
		// The database refuses the statement that finds whose customer it is.
		vi.spyOn(paymentData, "paymentOfCustomer").mockRejectedValue(
			failure(personal, { name: "DrizzleQueryError" }),
		);
		const lines = logLines();

		// Stripe's event names the customer, and may carry anything else of theirs.
		const response = await deliver(
			stripeEvent(
				"customer.subscription.updated",
				{
					id: "sub_of_lovelace",
					customer: "cus_of_lovelace",
					customer_email: EMAIL,
					customer_name: NAME,
					metadata: { organisation_id: organisation.id, organisation: ORGANISATION },
				},
				"evt_of_lovelace",
			),
		);

		expect(response.status).toBe(500);
		expect(lines).toEqual([
			"webhook: stripe customer.subscription.updated failed: DrizzleQueryError",
		]);
		expectNothingPersonal(lines, personal);
		expect(await value("select count(*) from stripe_events")).toBe(0);
	});

	it("email: a message that was not sent is written once, as the service's code or none", async () => {
		const { user, organisation, token } = await ada();
		const personal = [
			EMAIL,
			"ada.lovelace",
			NAME,
			"Lovelace",
			ORGANISATION,
			organisation.slug,
			organisation.id,
			user.id,
			DESCRIPTION,
			token,
			"cannot deliver",
		];
		const message = {
			to: EMAIL,
			subject: `${NAME} asked to join ${ORGANISATION}`,
			text: `${DESCRIPTION} ${token} ${user.id} ${organisation.slug}`,
			html: `<p>${DESCRIPTION}</p>`,
		};
		const lines = logLines();

		// Email Service's refusal quotes the address; its code is all that is kept.
		mailbox.send.mockRejectedValueOnce(
			Object.assign(new Error(`cannot deliver to ${personal.join(",")}`), {
				code: "E_SENDER_NOT_VERIFIED",
			}),
		);
		expect(await sendEmail(message)).toBe(false);
		// A code that is not shaped like one is not written either.
		mailbox.send.mockRejectedValueOnce(
			Object.assign(new Error(`cannot deliver to ${EMAIL}`), { code: `rejected ${EMAIL}` }),
		);
		expect(await sendEmail(message)).toBe(false);
		mailbox.send.mockRejectedValueOnce(`cannot deliver to ${EMAIL}`);
		expect(await sendEmail(message)).toBe(false);

		expect(lines).toEqual([
			"email: send failed with E_SENDER_NOT_VERIFIED",
			"email: send failed with unknown",
			"email: send failed with unknown",
		]);
		expectNothingPersonal(lines, personal);
	});
});
