import { createRequestHandler, RouterContextProvider } from "react-router";
import { withRequestMemo } from "~/organisations/request-memo.server";
import * as clock from "~/time/clock";

import { canonicalHost } from "./canonical-host";
import { formerSignUp } from "./former-sign-up";
import { keepNoCopy } from "./no-copy";
import { createNonce, nonceContext } from "./nonce";
import { rejectCrossOrigin } from "./origin-check";
import { scheduled } from "./scheduled";
import { withSecurityHeaders } from "./security-headers";

const requestHandler = createRequestHandler(
	() => import("virtual:react-router/server-build"),
	import.meta.env.MODE,
);

/** React Router's handling of `request`, with the request's memo of what it has read (`request-memo.server.ts`). */
function handleWithFramework(request: Request, nonce: string): Promise<Response> {
	const context = new RouterContextProvider();
	context.set(nonceContext, nonce);
	return withRequestMemo(request, () => requestHandler(request, context));
}

export default {
	// Keep this a short sequence of named steps; each step is one line.
	async fetch(request, env) {
		clock.takeTestNow(env);
		const nonce = createNonce();
		const response =
			canonicalHost(request, env) ??
			rejectCrossOrigin(request) ??
			formerSignUp(request) ??
			(await handleWithFramework(request, nonce));
		return withSecurityHeaders(keepNoCopy(request, response), nonce);
	},
	// Background work on the Cron Triggers: auto-lock, and deleting expired rows.
	scheduled(controller, env, context) {
		clock.takeTestNow(env);
		context.waitUntil(scheduled(controller, env));
	},
} satisfies ExportedHandler<Env>;
