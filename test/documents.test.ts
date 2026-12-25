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
import { LIABILITY_CAP, TERMS_VERSION } from "~/landing/trust";
import { NOTICE_DAYS, PLAN_DETAILS, PLANS, pounds, priceInWords } from "~/plans/plans";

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

	expect(terms).toContain("Timesifier is free until payment opens.");
	expect(pricing).toContain("Free until payment opens.");
	for (const plan of PLANS) {
		const { label, seats } = PLAN_DETAILS[plan];
		expect(terms, plan).toContain(`${label}, up to ${seats} people ${priceInWords(plan)}.`);
		expect(pricing, plan).toContain(`${label} Up to ${seats} people`);
	}
	expect(terms).toContain("excluding VAT");
	expect(pricing).toContain("exclude VAT");
	for (const text of [terms, pricing]) {
		expect(text).toContain(`told at least ${NOTICE_DAYS} days before its first charge`);
	}

	// How a change of price is told (TS-162): to whom, how, how far ahead, from
	// the constant of the first charge's notice, and never inside a paid period.
	const price = await termsSection("price");
	expect(price).toContain(
		`Before a price changes, every owner of an organisation that pays it is told in writing, by email, at least ${NOTICE_DAYS} days ahead.`,
	);
	expect(price).toContain(
		"The new price applies from the organisation's next renewal after those days, and never inside a period already paid for.",
	);
	expect(price).toContain("An owner who does not want the new price may cancel before it applies.");
	// One number of days is stated for a notice about money, and it is the constant's.
	expect(price.match(/at least \d+ days/g)).toEqual([
		`at least ${NOTICE_DAYS} days`,
		`at least ${NOTICE_DAYS} days`,
	]);
});

/** The words of one part of the terms, as a person reads them. */
async function termsSection(id: string): Promise<string> {
	const html = await page(TERMS_PATH);
	const section = html.match(new RegExp(`<section id="${id}"[\\s\\S]*?</section>`))?.[0];
	expect(section, `${TERMS_PATH}#${id}`).toBeDefined();
	return (section ?? "")
		.replace(/<!--.*?-->/gs, "")
		.replace(/<[^>]+>/g, " ")
		.replace(/&#x27;/g, "'")
		.replace(/\s+/g, " ");
}

it("the terms' version is TERMS_VERSION, shown under the title beside the date of the first version", async () => {
	const html = await page(TERMS_PATH);
	const dates = [...html.matchAll(/<time dateTime="(\d{4}-\d{2}-\d{2})">([^<]+)<\/time>/gi)].map(
		([, date, inWords]) => ({ date, inWords }),
	);
	expect(dates).toEqual([
		{ date: TERMS_VERSION.date, inWords: TERMS_VERSION.inWords },
		{ date: "2026-11-11", inWords: "11 November 2026" },
	]);
	// The version that adds the clauses on money is later than the one payment opened with.
	expect(TERMS_VERSION.date > "2026-12-25").toBe(true);
	expect(wordsOf(html, "main")).toContain(
		`This version ${TERMS_VERSION.inWords} ; first version 11 November 2026`,
	);
});

it("the terms say they are for organisations in business, and not for consumers", async () => {
	const business = await termsSection("business");
	expect(business).toContain(
		"Timesifier is for organisations that use it in the course of a business, a trade, a profession or a charity.",
	);
	expect(business).toContain("It is not offered to consumers");
	expect(business).toContain(
		"confirms that they do so for a business and that they may accept these terms for it",
	);
});

it("the terms limit liability, and say what is never limited", async () => {
	const liability = await termsSection("liability");

	// What is never limited comes first, and the rest is subject to it.
	const never =
		"Nothing in these terms limits or excludes the company's liability for death or personal injury caused by its negligence, for fraud or fraudulent misrepresentation, or for anything else the law does not allow a company to limit or exclude.";
	expect(liability).toContain(never);
	expect(liability).toContain("Everything else in this section is subject to that.");
	expect(liability.indexOf(never)).toBeLessThan(liability.indexOf("is limited to"));

	// The cap the owner chose: what was paid in the twelve months before, and £100 where nothing was.
	expect(LIABILITY_CAP).toEqual({ months: 12, monthsInWords: "twelve", leastPence: 10_000 });
	expect(liability).toContain(
		`is limited to what the organisation paid for Timesifier in the ${LIABILITY_CAP.monthsInWords} months before the claim arose.`,
	);
	expect(liability).toContain(
		`For an organisation that paid nothing in those months, it is limited to ${pounds(LIABILITY_CAP.leastPence)}.`,
	);
	// The exclusions the owner chose.
	expect(liability).toContain(
		"The company is not liable for loss of profit, for loss of business, or for any indirect or consequential loss.",
	);
	// No other amount is named.
	expect(liability.match(/£\d[\d,]*(?:\.\d+)?/g)).toEqual([pounds(LIABILITY_CAP.leastPence)]);
});

it("the terms name the law and the courts of England and Wales", async () => {
	const law = await termsSection("law");
	expect(law).toContain("The law of England and Wales governs these terms");
	expect(law).toContain("The courts of England and Wales alone decide such a dispute.");
	// No other country's law or courts are named anywhere in the terms.
	const terms = wordsOf(await page(TERMS_PATH), "main");
	expect(terms.match(/(?:law|courts) of [A-Z][a-z]+(?: and [A-Z][a-z]+)?/g)).toEqual([
		"law of England and Wales",
		"courts of England and Wales",
	]);
});

it("the terms say when a paid plan is refunded: not after cancelling, by the day where the company ends or fails to provide the service, and in full for an error", async () => {
	const refunds = await termsSection("refunds");
	for (const sentence of [
		"An owner may cancel a paid plan at any time.",
		"Cancelling takes effect at the end of the period already paid for, whether a month or a year: the plan runs until then and is not charged again.",
		"Nothing is refunded for the period already paid for, or for any part of it that is left.",
		"If the company stops providing Timesifier, or ends an organisation's plan when the organisation has not broken these terms, the company refunds the part of the period paid for that is left, worked out by the day.",
		"If the company materially fails to provide Timesifier, the organisation may end its plan by telling the company in writing, and the company refunds the part of the period paid for that is left, worked out by the day.",
		"A charge made in error is refunded in full.",
		"No other refund is given, except where the law requires one.",
	]) {
		expect(refunds).toContain(sentence);
	}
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
