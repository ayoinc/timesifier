import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";

import { organisationScope, paymentData } from "~/db";
import { notify } from "~/notifications/notify.server";
import { paymentOpened } from "~/notifications/words";
import { dayOf } from "~/time/calendar";

import { stripeFrom } from "./payment.server";
import { noChargeBefore } from "./plans";

/** How many organisations one run tells: each is three statements, well inside an invocation's queries. */
export const PAYMENT_NOTICE_BATCH = 25;

/**
 * Tells the owners of each organisation that was there before payment opened
 * that it has (TS-160, decision 94): once, in the bell and, by the
 * notifications' own sender, in an email each. It says that Stripe is a new
 * sub-processor, the day from which a plan can be chosen, and the day before
 * which nothing is charged.
 *
 * An organisation is marked as told in the statement that takes it, before
 * anything is written, so two runs at once tell it once; where writing then
 * fails it is given back for the next run, and the notification's key keeps
 * an owner from a second one. Returns how many organisations were told.
 */
export async function sendPaymentNotices(now: Date, limit = PAYMENT_NOTICE_BATCH): Promise<number> {
	let told = 0;
	for (const id of await paymentData.paymentNoticesDue(env.DB, limit)) {
		const organisation = await paymentData.takePaymentNotice(env.DB, id, now);
		if (!organisation) continue;
		try {
			const scope = organisationScope(env.DB, id);
			const owners = await scope.memberships.select((m) => eq(m.role, "owner"));
			const from = stripeFrom({ ...organisation, paymentNoticeSentAt: now });
			if (!(from instanceof Date)) throw new Error("An organisation taken has a notice.");
			const day = (at: Date) => dayOf(at.getTime(), organisation.timeZone);
			await notify(
				scope,
				owners.map((owner) =>
					paymentOpened(owner.userId, day(from), day(noChargeBefore(organisation))),
				),
			);
			told += 1;
		} catch (error) {
			await paymentData.releasePaymentNotice(env.DB, id);
			throw error;
		}
	}
	return told;
}
