import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { deploymentOperator, icoReference } from "~/landing/operator";
import {
	ACCESSIBILITY_PATH,
	DPA_PATH,
	OUTSIDE_LINKS,
	PRICING_PATH,
	PRIVACY_EMAIL,
	PRIVACY_PATH,
	PUBLIC_PAGES,
	SECURITY_PATH,
	TERMS_PATH,
} from "~/landing/Site";
import {
	chargeInWords,
	NOTICE_DAYS,
	PAID_PLANS,
	PLAN_DETAILS,
	PLANS,
	priceInWords,
	TRIAL_DAYS,
	TRIAL_PLAN,
	VAT_WORDS,
} from "~/plans/plans";

import { ORIGIN, setBinding } from "./auth/harness";

// The privacy notice and the terms, as the server sends them to anybody: no
// session, no script. What they claim is held to the facts in test/claims.test.ts.

async function page(path: string): Promise<string> {
	const response = await exports.default.fetch(`${ORIGIN}${path}`);
	expect(response.status).toBe(200);
	expect(response.headers.get("Content-Type")).toContain("text/html");
	return response.text();
}

describe.each([PRIVACY_PATH, TERMS_PATH])("%s", (path) => {
	it("is answered whole by the server, with the date of its version and the address to write to", async () => {
		const html = await page(path);

		expect(html).toMatch(/<h1[^>]*>[^<]+<\/h1>/);
		expect(html).toMatch(/<time datetime="\d{4}-\d{2}-\d{2}"/i);
		expect(html).toContain(`href="mailto:${PRIVACY_EMAIL}"`);
	});

	it("links to the other of the two", async () => {
		const other = path === PRIVACY_PATH ? TERMS_PATH : PRIVACY_PATH;
		expect(await page(path)).toContain(`href="${other}"`);
	});
});

// A company's website must show its registered name, its number, where it is
// registered and its registered office (TS-121). The company is the
// deployment's, from its settings: the pages hold no company of their own.

/** The words of one element of a page, as a person reads them. */
function wordsOf(html: string, element: "main" | "footer"): string {
	const [, inside] = html.match(new RegExp(`<${element}\\b[^>]*>(.*)</${element}>`, "s")) ?? [];
	expect(inside, element).toBeDefined();
	return (inside ?? "")
		.replace(/<!--.*?-->/gs, "")
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ");
}

/** Who runs this deployment, as every page that says it says it. */
function operatorSentences(): string {
	const { name, companyNumber, registeredIn, registeredOffice } = deploymentOperator(env);
	return `Timesifier is operated by ${name}, a company registered in ${registeredIn} with company number ${companyNumber}. Its registered office is ${registeredOffice}.`;
}

it.each(PUBLIC_PAGES)(
	"the foot of %s names the company that runs this deployment, its number, where it is registered and its registered office",
	async (path) => {
		expect(wordsOf(await page(path), "footer")).toContain(operatorSentences());
	},
);

it("the terms say which company they are with", async () => {
	const terms = wordsOf(await page(TERMS_PATH), "main");

	expect(terms).toContain(operatorSentences());
	expect(terms).toContain("These terms are between you and that company.");
});

it("the privacy notice names each organisation the controller of its work, and the company its processor and the controller of the rest", async () => {
	const notice = wordsOf(await page(PRIVACY_PATH), "main");

	expect(notice).toContain(operatorSentences());
	expect(notice).toContain("Each organisation is the controller of its people");
	expect(notice).toContain("the company processes it for the organisation, as its processor");
	expect(notice).toContain(
		"The company remains the controller of your account, your sessions and sign-ins",
	);
});

it("the home page links to both", async () => {
	const html = await page("/");
	expect(html).toContain(`href="${PRIVACY_PATH}"`);
	expect(html).toContain(`href="${TERMS_PATH}"`);
});

it("the privacy notice names contracts and pay: what is stored, who sees it, and how long it is kept", async () => {
	const notice = wordsOf(await page(PRIVACY_PATH), "main").replace(/&#x27;/g, "'");

	// What is stored (TS-098a).
	expect(notice).toContain("Contracts and pay");
	expect(notice).toContain(
		"Each person's contracts and their changes, each from its day: the kind (permanent, fixed term or contractor), its first and last days and why it ended, the job title, the work schedule that gives its hours, the pay and how it is stated,",
	);
	expect(notice).toContain("the person's works number in the organisation's payroll.");
	// Who sees it.
	expect(notice).toContain("everyone's contracts with their pay");
	expect(notice).toContain("contracts without their pay");
	expect(notice).toContain("leave with its adjustments and contract with its pay");
	// The adjustments to a person's leave (TS-098b): what is stored, and who reads them.
	expect(notice).toContain(
		"Adjustments an owner or admin makes to a person's annual leave in a leave year: how much more or less, the reason they give, who made it and when.",
	);
	// How long it is kept, and that it stays when the person leaves.
	expect(notice).toContain(
		"and so do their contracts, which are payroll records, and their requests for leave and for overtime, which are holiday and pay records; owners and admins still read their leave in Reports.",
	);
	// TS-150: the pay class, seven years after the tax year.
	expect(notice).toContain(
		"A contract that has ended is kept, with its changes, until 5 April 7 years after the end of the tax year in which it ended",
	);
	expect(notice).toContain(
		"Adjustments to a person's leave stay after they leave, as their contracts do, and each is deleted on 5 April 7 years after the end of the tax year its leave year ends in.",
	);
	// Holds on records (TS-150): what is stored.
	expect(notice).toContain("Holds on records");
	expect(notice).toContain(
		"While the hold is open, nothing of that person's is deleted for its age.",
	);
});

it("the terms' Price section says what the pricing page says, from the same prices", async () => {
	const terms = wordsOf(await page(TERMS_PATH), "main");
	const pricing = wordsOf(await page(PRICING_PATH), "main");

	// Payment is open (TS-160): neither says it is still to come.
	for (const text of [terms, pricing]) expect(text).not.toMatch(/until payment opens/i);
	for (const plan of PLANS) {
		const { label, seats } = PLAN_DETAILS[plan];
		expect(terms, plan).toContain(`${label}, up to ${seats} people ${priceInWords(plan)}.`);
		expect(pricing, plan).toContain(`${label} Up to ${seats} people`);
	}
	// No VAT is charged (decision 94): both say so, in the words of `VAT_WORDS`, and neither says prices exclude it.
	expect(terms).toContain(VAT_WORDS.terms);
	expect(pricing).toContain(VAT_WORDS.note);
	for (const text of [terms, pricing]) {
		expect(text).toContain("No VAT is charged at present: the company is not registered for VAT.");
		expect(text).not.toMatch(/exclud\w+ VAT/);
	}
	for (const text of [terms, pricing]) {
		expect(text).toContain(`told at least ${NOTICE_DAYS} days before its first charge`);
		// The trial a new organisation starts on, from the same constants.
		expect(text).toContain(
			`A new organisation tries ${PLAN_DETAILS[TRIAL_PLAN].label} for ${TRIAL_DAYS} days, and no card is asked for.`,
		);
		expect(text).toContain("pays by card on");
	}
	// What a year costs is twelve times the billed-yearly figure, said from `chargedEachPeriod`.
	for (const plan of PAID_PLANS) {
		expect(pricing, plan).toContain(
			`${PLAN_DETAILS[plan].label} is ${chargeInWords(plan, "yearly")}`,
		);
	}
	expect(terms).toContain(
		`is on ${PLAN_DETAILS.free.label}, which holds ${PLAN_DETAILS.free.seats} people: nobody more can be invited, and nothing it holds is deleted.`,
	);
});

it.each([SECURITY_PATH, ACCESSIBILITY_PATH, DPA_PATH])(
	"%s is answered whole by the server, with its date, and says which company runs Timesifier",
	async (path) => {
		const html = await page(path);

		expect(html).toMatch(/<h1[^>]*>[^<]+<\/h1>/);
		expect(html).toMatch(/<time datetime="\d{4}-\d{2}-\d{2}"/i);
		expect(html).toContain('href="mailto:security@timesifier.com"');
	},
);

it("the terms incorporate the data processing agreement, which offers a signed copy on request", async () => {
	const terms = await page(TERMS_PATH);
	const processing = terms.match(/<section id="processing"[\s\S]*?<\/section>/)?.[0] ?? "";
	expect(processing).toContain("Processing your organisation&#x27;s data");
	expect(processing).toContain(`href="${DPA_PATH}"`);
	expect(wordsOf(terms, "main")).toContain("sets out how, and is part of these terms.");

	const dpa = wordsOf(await page(DPA_PATH), "main");
	expect(dpa).toContain(operatorSentences());
	expect(dpa).toContain(
		"A copy signed by the company is available on request, from security@timesifier.com",
	);
	expect(await page(DPA_PATH)).toContain(`href="${TERMS_PATH}"`);
});

// The company's registration with the ICO (TS-105) is optional: shown from its
// setting when the deployment has one, and nothing said of the ICO when not.
describe("the ICO reference", () => {
	it("the ICO reference is the setting's", async () => {
		const reference = icoReference(env);
		expect(reference).toBe("ZA000000");

		for (const path of [PRIVACY_PATH, SECURITY_PATH]) {
			const main = wordsOf(await page(path), "main").replace(/&#x27;/g, "'");
			expect(main, path).toContain(
				`registered with the Information Commissioner's Office, the UK's data protection authority, under the reference ${reference}`,
			);
			expect(await page(path), path).toContain(`href="${OUTSIDE_LINKS.icoRegister.href}"`);
		}
	});

	it("without the setting, no page says anything of the ICO", async () => {
		setBinding("OPERATOR_ICO_REFERENCE", undefined);

		for (const path of ["/", PRIVACY_PATH, TERMS_PATH, SECURITY_PATH, ACCESSIBILITY_PATH]) {
			const html = await page(path);
			expect(html, path).not.toMatch(/Information Commissioner|\bICO\b/);
			expect(html, path).not.toContain(OUTSIDE_LINKS.icoRegister.href);
		}
	});
});
