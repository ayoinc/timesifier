import { deleteExpiredActivity } from "~/activity/activity.server";
import { runClockPass, submitClockedWeeks } from "~/attendance/pass.server";
import { deleteExpiredRecords } from "~/compliance/keeping.server";
import { deleteExpiredContracts } from "~/contracts/contracts.server";
import { paymentData, platformData } from "~/db";
import { advanceExports, deleteExpiredExports } from "~/exports/job.server";
import { dispatchWebhooks } from "~/integrations/webhooks.server";
import { runBillingSchedule } from "~/invoices/schedule.server";
import { recordToilExpiries } from "~/leave/toil.server";
import { setting } from "~/lib/deployment";
import { runAutoLock, runLockReach } from "~/locks/locks.server";
import { deleteExpiredNotifications } from "~/notifications/bell.server";
import { sendWaitingNotifications } from "~/notifications/mail.server";
import { runReminders } from "~/notifications/reminders.server";
import { sendWaitingInvitations } from "~/onboarding/onboarding.server";
import { recheckDomains } from "~/organisations/domains.server";
import { sendPaymentNotices } from "~/plans/notice.server";
import { MAIL_BATCH } from "~/platform/limits";
import { sendWaitingMail } from "~/platform/mail.server";
import { deleteLapsedAssignments } from "~/setup-import/setup-import.server";

/**
 * The Worker's background work, run by the Cron Triggers in wrangler.jsonc.
 * Each run is one short sequence of named duties, chosen by its trigger. Each
 * duty runs on its own: one that fails is logged and the next still runs.
 *
 * - Every minute: the webhooks' deliveries that are due are sent (TS-087),
 *   then the invitation emails waiting from "Invite many" and people imports
 *   (TS-108), then the next mailings to account holders: one batch between
 *   them, within the day's cap (TS-099), and the emails of notifications that
 *   wait (TS-049); then one step of the oldest export of everything being
 *   made (TS-126); then the clocks left open (TS-143a): a person clocked in
 *   for 12 hours is reminded once, and a record open for 16 is closed by the
 *   system; then, but in the hour's first minute, the reminders go on
 *   from where the last run stopped.
 * - Every hour: auto-lock (TS-065), then the lock date reaching the days that
 *   have ended since (D7: timers on them stopped, weeks auto-submitted), and
 *   the weeks of people who clock in and out, which submit themselves once
 *   ended (TS-143a); recurring invoices that are due are issued
 *   and overdue invoices are reminded (TS-074, TS-078). Exports of everything
 *   7 days old are deleted, file and row (TS-126). The owners of organisations
 *   that were there before payment opened are told of it, once (TS-160,
 *   decision 94), and only where paying for a plan is open (`PAYMENT_OPEN`):
 *   while it is closed the duty tells nobody. Then the reminders of
 *   running timers, the deadline and weeks waiting (TS-049): the hour's pass
 *   starts here, after the duties before it.
 * - Every day at 03:17 UTC: rows past their retention are deleted: activity
 *   records after 730 days (TS-072), sign-ins after 90 (TS-099),
 *   notifications after 90 (TS-049), and contracts three years after the end
 *   of the tax year (5 April) they ended in (TS-098a). TS-033 adds the other
 *   tables here. A set-up import's assignments waiting on an invitation
 *   that ran out are deleted (TS-115d, decision 77). Time off in lieu that
 *   expired unused is recorded in the activity log, once (TS-098c, decision 83).
 *   Every organisation's domains are looked up again (TS-104): the owners
 *   are told once after 7 days without the record, and the domain is
 *   unverified after 14. The ids of Stripe's events are deleted after 30 days
 *   (TS-160).
 *
 * The reminders make at most `REMINDER_QUERIES_PER_RUN` of the 1,000 queries
 * one invocation may make, and go last in theirs (decision 69).
 *
 * While the deployment's `ALERT_DRILL` names one of the lines the monitors
 * count, the run of every minute writes that line once, after its duties
 * (TS-164). No deployment sets it but for the minutes of a drill.
 */

/** The triggers, as wrangler.jsonc names them. */
export const EVERY_MINUTE = "* * * * *";
export const HOURLY = "0 * * * *";
export const DAILY = "17 3 * * *";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * Runs each of `duties` in turn; one that throws is logged by its name, and
 * the rest still run. The line is one a monitor counts (docs/operations.md,
 * TS-164): the duty and the error's name, never its message.
 */
async function runEach(duties: Record<string, () => Promise<unknown>>): Promise<void> {
	for (const [name, duty] of Object.entries(duties)) {
		try {
			await duty();
		} catch (error) {
			console.error(
				`scheduled: ${name} failed: ${error instanceof Error ? error.name : "unknown"}`,
			);
		}
	}
}

/** What a drill says failed: nothing did. */
class DrillError extends Error {
	override name = "DrillError";
}

/**
 * The lines a drill writes as they stand, in the shapes of the code that
 * writes the real ones: `handleError` (app/entry.server.tsx), Stripe's
 * webhook (TS-160) and `sendEmail` (app/auth/email.server.ts). The fourth,
 * `scheduled`, is not here: its drill is a duty that throws, and `runEach`
 * writes the line as it does for any other.
 */
const DRILL_LINES: Record<string, string> = {
	error: "error: DrillError at /drill (request none)",
	webhook: "webhook: stripe drill failed: DrillError",
	email: "email: send failed with DRILL",
};

/**
 * The drill of one monitor (docs/operations.md, "Owner: Cloudflare
 * Monitors"): the owner sets `ALERT_DRILL` to `error`, `scheduled`, `webhook`
 * or `email`, waits for the alert, and deletes it. Any other value writes
 * nothing. A drill sends no email, reads no row and fails no request.
 */
async function drill(line: string): Promise<void> {
	if (line === "scheduled") throw new DrillError();
	const written = DRILL_LINES[line];
	if (written) console.error(written);
}

export async function scheduled(controller: ScheduledController, env: Env): Promise<void> {
	const now = controller.scheduledTime;
	if (controller.cron === EVERY_MINUTE) {
		// The hour's first minute is the hourly run's: its reminders follow auto-lock and the lock date.
		const hoursFirst = now % HOUR_MS < MINUTE_MS;
		// The invitations and the mailings share one batch (TS-108).
		let invitations = 0;
		const drilled = setting(env, "ALERT_DRILL");
		await runEach({
			webhooks: () => dispatchWebhooks({ now }),
			invitations: async () => {
				invitations = await sendWaitingInvitations(new Date(now));
			},
			mail: () => sendWaitingMail(new Date(now), MAIL_BATCH - invitations),
			notificationEmails: () => sendWaitingNotifications(new Date(now)),
			exports: () => advanceExports(new Date(now)),
			clocks: () => runClockPass(now),
			...(hoursFirst ? {} : { reminders: () => runReminders(now) }),
			...(drilled ? { drill: () => drill(drilled) } : {}),
		});
	}
	if (controller.cron === HOURLY) {
		await runEach({
			autoLock: () => runAutoLock(now),
			lockReach: () => runLockReach(now),
			// The week of a person who clocks in and out submits itself once it has ended (TS-143a).
			clockedWeeks: () => submitClockedWeeks(now),
			billing: () => runBillingSchedule(now),
			expiredExports: () => deleteExpiredExports(new Date(now)),
			paymentNotices: () => sendPaymentNotices(new Date(now)),
			reminders: () => runReminders(now),
		});
	}
	if (controller.cron === DAILY) {
		await runEach({
			activity: () => deleteExpiredActivity(env.DB, new Date(now)),
			signIns: () => platformData.deleteOldSignIns(env.DB, new Date(now)),
			notifications: () => deleteExpiredNotifications(new Date(now)),
			contracts: () => deleteExpiredContracts(env.DB, new Date(now)),
			records: () => deleteExpiredRecords(env.DB, new Date(now)),
			lapsedAssignments: () => deleteLapsedAssignments(env.DB, new Date(now)),
			toilExpiries: () => recordToilExpiries(env.DB, new Date(now)),
			domains: () => recheckDomains(new Date(now)),
			stripeEvents: () => paymentData.deleteOldStripeEvents(env.DB, new Date(now)),
		});
	}
}
