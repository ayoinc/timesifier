/**
 * What a deployment tells the Worker about itself: where it is served, which
 * Turnstile widget is its own, which address its mail comes from, its
 * secrets, who the platform's owners are (TS-099), which company runs it
 * (TS-121), that company's registration with the ICO (TS-105), its clients
 * at Google and Microsoft (TS-104), and its key and webhook secret at Stripe
 * (TS-160).
 * docs/security.md, "Secrets", lists every one and where it is set.
 *
 * None has a default in the code. A value that is missing is never guessed:
 * the code that needs it fails, and the log names what was missing. A missing
 * `PLATFORM_OWNERS` closes the platform console to everyone; a provider whose
 * client ID or secret is missing is not offered. Without the optional
 * `OPERATOR_ICO_REFERENCE` the pages say nothing of the ICO. Without
 * `STRIPE_SECRET_KEY` nobody is sent to pay, and without
 * `STRIPE_WEBHOOK_SECRET` no event of Stripe's is taken: each request fails.
 */
export type Setting =
	| "ENVIRONMENT"
	| "APP_HOST"
	| "PREVIEW_HOST_SUFFIX"
	| "TURNSTILE_SITE_KEY"
	| "EMAIL_FROM"
	| "BETTER_AUTH_SECRET"
	| "TURNSTILE_SECRET_KEY"
	| "PLATFORM_OWNERS"
	| "OPERATOR_NAME"
	| "OPERATOR_COMPANY_NUMBER"
	| "OPERATOR_REGISTERED_IN"
	| "OPERATOR_REGISTERED_OFFICE"
	| "OPERATOR_ICO_REFERENCE"
	| "GOOGLE_CLIENT_ID"
	| "GOOGLE_CLIENT_SECRET"
	| "MICROSOFT_CLIENT_ID"
	| "MICROSOFT_CLIENT_SECRET"
	| "STRIPE_SECRET_KEY"
	| "STRIPE_WEBHOOK_SECRET";

/** Anything that may carry the settings: the Worker's `env`, or a part of it. */
export type Settings = { readonly [Name in Setting]?: unknown };

/** The setting's value, or `undefined` where it is missing, empty or not text. */
export function setting(env: Settings, name: Setting): string | undefined {
	const value = env[name];
	return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * The setting's value, which must be there and, where a `shape` is given, must
 * match it. Otherwise this throws, and the log gets one line that names the
 * setting and never holds its value, so that a deployment's fault can be read
 * there: React Router logs an error's name and nothing else (docs/security.md,
 * "Never logged").
 */
export function required(env: Settings, name: Setting, shape?: RegExp): string {
	const value = setting(env, name);
	if (value !== undefined && (!shape || shape.test(value))) return value;
	const fault = `${name} is ${value === undefined ? "not set" : "not valid"}`;
	console.error(`deployment: ${fault}`);
	throw new Error(fault);
}
