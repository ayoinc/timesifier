# Operations

What watches Timesifier in production, and the steps the owner takes to set up what the code cannot (TS-107, decision 61). Alerts go to the platform owner's address: the one listed first in the deployment's `PLATFORM_OWNERS` setting, since the owner named no other. "Opening payment" is the switch that opens paying for a plan (TS-160). The last section is how the database is restored (TS-163).

## What watches what

| Check                      | Where it runs                                                                               | What it checks                                                                                                                                                                                                  | Interval                 | Who hears                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | --------------------------------------------------------------- |
| `/health`                  | The Worker (`app/routes/health.ts`)                                                         | D1 answers `SELECT 1`; R2 answers the head of `health` in `BRAND`. `200 {"status":"ok","database":"ok","files":"ok"}`, or `503` naming the part that failed. One answer per Cloudflare location for 30 seconds. | On request               | Whoever asks                                                    |
| Smoke test                 | GitHub Actions, after each deploy (`scripts/smoke.sh`)                                      | The home page, then `/health` answers `200` with `"status":"ok"`                                                                                                                                                | Every deploy             | The pipeline fails                                              |
| Upptime                    | GitHub Actions in [`ayoinc/timesifier-status`](https://github.com/ayoinc/timesifier-status) | `/health` (`200` and `"status":"ok"`), `/`, `/sign-in`, `/privacy`, `/terms`                                                                                                                                    | 5 minutes                | An issue opens in that repository, and the status page shows it |
| UptimeRobot (107b)         | UptimeRobot Free                                                                            | `/health` for the keyword `"status":"ok"`, and `/` for `200`                                                                                                                                                    | 5 minutes                | Email to the platform owner                                     |
| Cloudflare Monitors (107e) | Cloudflare Observability, on Workers Logs and HTTP requests                                 | Error lines, scheduled duties that threw, Stripe events not handled, failed email, browser error lines, and the 5xx rate (TS-164)                                                                               | 1 minute, over 5 minutes | Email to the platform owner                                     |

The status page is `https://status.timesifier.com`, on GitHub Pages, outside Cloudflare. The footer's Status link goes to it (`OUTSIDE_LINKS.status` in `app/landing/Site.tsx`). If that address does not open (for example, when Cloudflare's DNS is down), use the repository itself, `https://github.com/ayoinc/timesifier-status`: its README shows the same table, and each outage is an issue. With a custom domain set, GitHub redirects `ayoinc.github.io/timesifier-status` to that domain, so the `github.io` address is not a fallback.

## Lines the Worker writes for monitors

Four of these are the lines an alert is raised on (TS-164). Each is written once for its event. `<Name>` is the error's name, such as `DrizzleQueryError`, and never its message. None holds an email address, a person's or an organisation's name, a slug, an id of a person, an entry's description or a token: `test/alerts.test.ts` raises each failure with those values in play and searches every line written.

- `error: <Name> at <route pattern> (request <id>)`: an error nothing caught on the server (`app/entry.server.tsx`). The entry goes on, under that first line, with up to 12 frames of the error's stack, without the message the stack opens with. `<id>` is Cloudflare's id for the request, its `cf-ray`, which finds the request in Workers Logs; `none` where the request has none.
- `scheduled: <duty> failed: <Name>`: a duty of a scheduled run that threw (`workers/scheduled.ts`). The duties after it still ran.
- `webhook: stripe <event type> failed: <Name>`: a Stripe event the webhook could not handle (`app/routes/api.stripe.webhook.ts`). It was answered 500, so Stripe sends it again.
- `email: send failed with <code>`: an email that was not sent (`app/auth/email.server.ts`). `<code>` is Email Service's, such as `E_SENDER_NOT_VERIFIED`, or `unknown`.

The others:

- `health: <database|files> failing: <Name>`: a `/health` check that failed.
- `browser-error: <kind> <Name> at <route pattern> in <frame> (release <release>, <time>) on <browser>`: an error in a page (`app/routes/browser-errors.ts`).
- `browser-error: csp <directive> blocked <origin|inline|eval> from <script path|page>:<line> on <browser>`: a Content Security Policy violation.

## Owner: the status page's DNS record (107c)

1. Cloudflare dashboard → `timesifier.com` → **DNS** → **Records** → **Add record**.
2. Type `CNAME`, name `status`, target `ayoinc.github.io`, proxy status **DNS only** (grey cloud), TTL Auto. Save.
3. Done on 30 November 2026. GitHub → `ayoinc/timesifier-status` → **Settings** → **Pages**. The custom domain `status.timesifier.com` is already set. Wait until the DNS check passes and the certificate is issued (up to an hour), then tick **Enforce HTTPS**.
4. Done on 30 November 2026. Check: `curl -sI https://status.timesifier.com/` answers `200`.

The repository needs no token. Every workflow runs on its own `GITHUB_TOKEN` with only the permissions it declares. The repository allows only GitHub's actions and `upptime/uptime-monitor` at one pinned commit.

## Owner: UptimeRobot Free (107b)

1. Sign up at https://uptimerobot.com with the platform owner's address, and confirm it. The Free plan allows commercial use, 50 monitors, a 5-minute interval and email alerts.
2. **Alert contact:** the sign-up address is the default email contact. Leave it on, and confirm it under **Integrations & Team** → **Alert contacts**.
3. **Monitor 1:** **New monitor** → type **Keyword**. URL `https://timesifier.com/health`. Keyword `"status":"ok"`. Alert when the keyword **does not exist**, case-sensitive off. Friendly name `Timesifier health`. Interval **5 minutes**. Timeout 30 seconds. Notify the email contact. Create.
4. **Monitor 2:** **New monitor** → type **HTTP(s)**. URL `https://timesifier.com/`. Friendly name `Timesifier home`. Interval **5 minutes**. Under advanced settings, the up status codes are `2xx` only. Notify the email contact. Create.
5. **Drill:** add a third **HTTP(s)** monitor on `https://timesifier.com/health-drill`, which answers 404. Wait for the email, which should arrive within 10 minutes. Write the date on card TS-107, then delete the monitor.

## Owner: Cloudflare Monitors (107e)

The builder could not create these. Wrangler has no command for Monitors, and the deploy's OAuth token has no Notifications scope: a read of `/accounts/<id>/alerting/v3/policies` answered `10000 Authentication error` on 2026-11-23. Monitors are created in the dashboard ([Monitors](https://developers.cloudflare.com/notifications/monitors/)).

For each monitor: Cloudflare dashboard → **Observability** → **Alerts** → **Monitors** → **Create a Monitor** → **Threshold**. Set the execution interval to **1 minute**, the evaluation window to **5 minutes**, and the repeat notification interval to **1h**. The destination is an email to the platform owner's address, until TS-166 gives the company an alerts address and moves all six there. Use the visual builder with dataset scope **Account** and dataset **Workers Logs** (`logs.workersLogs`), metric `COUNT`, and a filter on the Worker `timesifier`. Pick the log message's field from the builder's field list: field names depend on the dataset, so read them there rather than guessing. An alert is an email, so a monitor's name and description hold nothing about a person either: use the names below as they stand.

The first five are the alerts of TS-164, with its thresholds: one such line in five minutes is an alert. The sixth is TS-107's.

1. **`Timesifier errors`**: filter message _starts with_ `error:`. Comparison `>` `0`. This monitor was made for TS-107 with `>` `10`: change it.
2. **`Timesifier scheduled failed`**: filter message _starts with_ `scheduled:`. Comparison `>` `0`.
3. **`Timesifier webhook failed`**: filter message _starts with_ `webhook: stripe`. Comparison `>` `0`.
4. **`Timesifier email failed`**: filter message _starts with_ `email: send failed`. Comparison `>` `0`.
5. **`Timesifier 5xx`**: detection **SLO** instead of Threshold. Dataset scope **Zone** `timesifier.com`, dataset HTTP requests (`events.httpRequests`). The bad events query counts `edgeResponseStatus >= 500`, the total events query counts every request, and both filter on host `timesifier.com`. SLO target **95%**, which is more than 5% answered 5xx, short window **5 minutes**, long window **1 hour**, minimum event count `20`. An SLO monitor alerts when both windows are under the target ([Monitors](https://developers.cloudflare.com/notifications/monitors/), "Service-level objective", read on 26 December 2026), so a burst of 5xx that is over 5% of five minutes and under 5% of the hour raises no alert; monitor 1 hears the errors behind it.
6. **`Timesifier browser errors`**: filter message _starts with_ `browser-error:`. Comparison `>` `10`.

### The drill of monitors 1 to 4 (TS-164)

The Worker writes one of the four lines on request, so that a monitor can be shown to hear it without anything failing. While the production Worker holds a secret named `ALERT_DRILL` whose value is `error`, `scheduled`, `webhook` or `email`, the scheduled run of every minute writes that monitor's line once (`workers/scheduled.ts`): `error: DrillError at /drill (request none)`, `scheduled: drill failed: DrillError`, `webhook: stripe drill failed: DrillError` or `email: send failed with DRILL`. A drill sends no email, reads no row and fails no request. Any other value, and no value, writes nothing.

For each of the four in turn, from a checkout with the deploy's configuration (`docs/architecture.md`, "Delivery"):

```sh
printf '%s' error | pnpm exec wrangler secret put ALERT_DRILL     # then scheduled, webhook, email
# wait for the email: the monitor runs every minute, so within a few minutes
pnpm exec wrangler secret delete ALERT_DRILL
```

Setting and deleting a secret each deploy the Worker again with the same code. Write the date the email arrived on card TS-164, and paste one received alert there: it should hold the monitor's name, the count and the time, and nothing else. Check with `pnpm exec wrangler secret list` that `ALERT_DRILL` is gone after the last.

### The drill of monitor 5

A 5xx rate over 5% cannot be made on purpose without failing people's requests. So the drill changes the monitor for a few minutes instead: edit monitor 5 so that its bad events query counts `edgeResponseStatus = 404`, save, and ask for an address that is not there until the email arrives:

```sh
for i in $(seq 1 200); do curl -s -o /dev/null https://timesifier.com/alert-drill-$i; done
```

Then put the query back to `edgeResponseStatus >= 500` and save. With real traffic in the hour, 200 requests may be under 5% of the long window: run the loop again. Write the date on card TS-164.

### When an alert arrives

**Who hears.** The platform owner, at the address every monitor sends to. Nobody else: the company is one person. **When the owner is away** for more than a day, nobody hears until they are back, unless they add a second recipient to each monitor before they go (a monitor takes up to 20 addresses), a person who can follow this section and has the owner's leave to roll back. No such person is named yet (`docs/security.md`, "Known gaps and accepted risks").

An alert says which monitor and how many. The lines are in Cloudflare dashboard → **Workers & Pages** → `timesifier` → **Observability** → **Logs**; filter on the monitor's own prefix over the last hour. What to do first:

| Alert                         | First                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Timesifier errors`           | Read the lines: the route and the first frames of the stack say where. If they began with the last deploy, roll back (`docs/architecture.md`, "Rollback") and fix afterwards. If one route fails for everyone, check `/health`: a database or files fault is Cloudflare's, and the status page says so. The request's id finds the one request in Workers Logs.                                                              |
| `Timesifier scheduled failed` | Read which duty. The other duties still ran, and the next run tries this one again: every minute, hour or day (`workers/scheduled.ts`). One line that does not come back needs nothing more. A duty that fails on every run is a fault in the code or in a row it reads: roll back if it began with a deploy. While `mail`, `invitations` or `notificationEmails` fail, mail waits and is sent when the duty next succeeds.  |
| `Timesifier webhook failed`   | Read the event type. Stripe sends the event again for up to three days, so an organisation's plan is late, not lost. Look at Stripe → **Developers** → **Webhooks** → the endpoint, for the deliveries that failed. If Stripe's API was down, wait for the next delivery to succeed. If every event fails, roll back if it began with a deploy; when the fault is fixed, resend the failed events from Stripe's page.        |
| `Timesifier email failed`     | Read the code. `E_SENDER_NOT_VERIFIED` and its like mean the sending domain: check its records in "The domain's mail and certificate records" below and the domain's state in Cloudflare → **Email** → **Email Service**. Until mail is sent again nobody can sign in with a code. Mailings, invitations and notifications wait and are sent later; a sign-in code is not sent again, the person asks for another.           |
| `Timesifier 5xx`              | Open `https://timesifier.com/health` and the status page. If `/health` fails or does not answer, check [Cloudflare's status](https://www.cloudflarestatus.com) before anything else. If it began with a deploy, roll back. If monitor 1 is also alerting, follow its row. If neither, the 5xx are answered before the Worker: look at the zone's **Security** → **Events** and at the Worker's CPU limit in its **Metrics**. |

**Drill of TS-107:** send 20 beacons from a terminal and wait for the email from monitor 6:

```sh
for i in $(seq 1 20); do curl -s -o /dev/null -X POST https://timesifier.com/browser-errors \
  -H 'Content-Type: text/plain' \
  --data '{"kind":"error","name":"DrillError","route":"/","frame":null,"release":"drill","time":"2026-11-23T00:00:00.000Z"}'; done
```

The endpoint logs at most 20 a minute from one address, so all 20 are logged. Write the date on card TS-107.

## The domain's mail and certificate records

Live on `timesifier.com`, checked on 30 November 2026 against Cloudflare's name server.

| Record                              | Value                                                                                                                                                                                         | Why                                                                                                                                                                                                                                                 |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MX                                  | `route1.mx.cloudflare.net` and `route2.mx.cloudflare.net` (priority 15), `route3.mx.cloudflare.net` (41)                                                                                      | Cloudflare Email Routing, since 27 November 2026, 08:32 UTC. Its catch-all forwards every address to the company's mailbox (#122, decision 80).                                                                                                     |
| SPF (TXT on `@`)                    | `v=spf1 include:_spf.mx.cloudflare.net include:spf.efwd.registrar-servers.com include:icloud.com include:spf.protection.outlook.com ~all`                                                     | Names who may send as the domain. 5 DNS lookups; the limit is 10.                                                                                                                                                                                   |
| DKIM (TXT on `cf2024-1._domainkey`) | Email Routing's key                                                                                                                                                                           | Signs forwarded mail. Cloudflare manages and locks it.                                                                                                                                                                                              |
| DMARC (TXT on `_dmarc`)             | `v=DMARC1; p=none; rua=mailto:168cda07a1ba4122b9ff2f7c6c6a0b2e@dmarc-reports.cloudflare.net;`                                                                                                 | Cloudflare DMARC Management, on since 30 November 2026. The policy moves to `quarantine` only after two weeks of reports are reviewed with the owner.                                                                                               |
| CAA                                 | `0 issue "letsencrypt.org"`, `0 iodef "mailto:security@timesifier.com"`                                                                                                                       | Limits who may issue certificates. Cloudflare adds its own authorities to the answer (`comodoca.com`, `digicert.com`, `pki.goog`, `ssl.com`) for `issue` and `issuewild`. `status.timesifier.com` is a CNAME to GitHub, so GitHub's CAA governs it. |
| DNSSEC                              | Signing on in Cloudflare since 30 November 2026. DS for Namecheap: key tag `2371`, algorithm `13`, digest type `2`, digest `CD33D8F36C527D803F20B951BFBE75FB1FFE6B9436EA584B327D5897F3D8FCD3` | Signed answers. The DS is not at Namecheap yet: the owner adds it.                                                                                                                                                                                  |

How to check each:

```sh
dig +short MX timesifier.com @elias.ns.cloudflare.com
dig +short TXT timesifier.com @elias.ns.cloudflare.com              # SPF
dig +short TXT cf2024-1._domainkey.timesifier.com @elias.ns.cloudflare.com
dig +short TXT _dmarc.timesifier.com @elias.ns.cloudflare.com
dig +short CAA timesifier.com @elias.ns.cloudflare.com
dig +short DNSKEY timesifier.com @elias.ns.cloudflare.com           # signing
dig +short DS timesifier.com @a.gtld-servers.net                    # once the DS is live, returns it
dig +dnssec timesifier.com @1.1.1.1                                 # once the DS is live, shows the `ad` flag
```

**Warning.** Do not disable DNSSEC in Cloudflare while a DS is at the registrar, or the domain stops resolving. Remove the DS at Namecheap first and wait out its TTL.

## Support mail

`/help` and `/contact` tell a person where to write and how soon they are answered: within two working days, Monday to Friday in England, bank holidays apart. Both read `SUPPORT_EMAIL` (`app/landing/Site.tsx`) and `ANSWER_TIME` (`app/landing/help.ts`), and `test/claims.test.ts` ("the answer time is said once") keeps every other page and email from stating another time.

**Who answers.** The owner, alone. Mail to the support address reaches the company's mailbox through Cloudflare Email Routing (the MX row above), and the owner reads it there on every working day.

**Keeping the time.** The time runs from a message arriving to a person's answer; an automatic reply does not count. A message that arrives on a Friday is answered by the end of the following Tuesday, a day later for each bank holiday between.

**When the owner is away** for more than one working day:

1. Before leaving, the owner names one person to answer, and adds a rule in Cloudflare **Email** → **Email Routing** → **Routing rules** that sends the support address to that person's verified mailbox. Check Cloudflare's current documentation for the rule's form first.
2. That person answers from the support address within the time, and passes on to the owner only what cannot wait.
3. They are given no access to the platform console and no organisation's data. Looking inside an organisation still needs its owner's grant under Support access, which only a platform owner can use.
4. On returning, the owner removes the rule, so that the catch-all delivers the address to the company's mailbox again, and reads what was answered.

If nobody can be named, the time on the pages is not kept, and the owner changes `ANSWER_TIME` before leaving rather than break it. The stand-in arrangement is proposed with TS-165 and is the owner's to confirm.

**What goes elsewhere.** A report of a security weakness goes to `security@`, and `/security#reporting` says how it is handled. A request about a person's data (a copy, a correction, a deletion) goes to `privacy@`, and the privacy notice says what the company does with it. One that arrives at the support address is taken up by whoever reads it, not sent back to the person to send again. No answer ever asks for a password or a sign-in code.

**The day of a deploy that changes the support address:** send one message to it from outside the company's domain and write its arrival time on the card (TS-165).

## Opening payment

Paying for a plan (TS-160) is built, and closed until the owner opens it. One Worker variable decides: `PAYMENT_OPEN`. Payment is open where its value is exactly `true`, and closed where it is anything else or not set, which is how every deployment starts (`paymentOpen` in `app/lib/deployment.ts`; decision 95).

### While it is closed

A signed-in person sees what they saw before payment was built.

| Where                                   | Closed                                                                                                                                        | Open                                                                                                       |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Workspace settings, Plan                | "Plans are set by Timesifier. Ask us for more seats." No Choose a plan, Change seats or Manage payment                                        | An owner chooses a plan and its seats, and pays on Stripe's pages                                          |
| The three payment forms, posted anyway  | 404, before Stripe is asked anything                                                                                                          | Checkout, the seats and the portal                                                                         |
| The email and bell notice to owners     | Not sent: the hourly duty tells nobody, and marks nobody as told                                                                              | Sent once to each owner of an organisation that was there                                                  |
| The data processing agreement           | The version of 30 November 2026, without Stripe. Nobody is asked to accept another                                                            | The version of 25 December 2026, with Stripe. An owner whose organisation holds an older one is asked once |
| A new organisation                      | On Free, no trial, as before                                                                                                                  | On a 14-day trial of Team                                                                                  |
| My account, Notifications               | No "Paying for a plan"                                                                                                                        | "Paying for a plan" for owners                                                                             |
| `/pricing` and the terms' Price section | "Free until payment opens"                                                                                                                    | How an organisation pays                                                                                   |
| `/security`, `/dpa` and `/privacy`      | Two sub-processors, Cloudflare and Google. No word of Stripe                                                                                  | Three, with Stripe                                                                                         |
| `/api/stripe/webhook`                   | Live. A signed event about a customer no organisation holds is answered 200 and changes nothing. With no webhook secret set the answer is 404 | Live                                                                                                       |
| A deploy                                | Does not ask for Stripe's two secrets                                                                                                         | Fails unless `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` are set on the Worker                         |

The migrations run either way. They add columns and one table that nothing reads while payment is closed, and `0053_payment` marks every organisation there is as one that was there before payment opened. An organisation made while payment is closed is marked the same way when it is made, so its owners are told too when payment opens.

### Before opening

1. The live Stripe account is activated and holds the four prices at the lookup keys `timesifier_{team,business}_{monthly,yearly}`, with the amounts of `PRICES` (`app/plans/plans.ts`). Checkout refuses a price that differs.
2. The production Worker holds both secrets: `pnpm exec wrangler secret list` names `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. `docs/security.md`, "Every secret and variable", says what each is and how it is set.
3. The live webhook endpoint at `https://<APP_HOST>/api/stripe/webhook` sends the five events that row names.
4. The owner has read what owners will be sent (`paymentOpened` in `app/notifications/words.ts`) and `/dpa` as it will stand. Opening sends the notice within the hour, and it is not unsent.

### Opening it

1. Set the repository variable: `gh variable set PAYMENT_OPEN --body true --repo ayoinc/timesifier`. Only `true` is taken: the pipeline refuses any other value by name rather than leave payment closed without saying so.
2. Deploy: merge the next pull request to `main`, or re-run the last run of `ci` on `main` from the Actions tab. `scripts/deploy-config.ts` writes the variable into production's and the previews' configuration, and requires the two secrets.
3. Check, signed out: `/pricing` no longer says "Free until payment opens", and `/security` lists Stripe.
4. Check, as an owner of a test organisation: Workspace settings, Plan, names the day from which a plan can be chosen, 30 days after the notice.

From then: within the hour the owners of every organisation that was there are told once, in the bell and by email; each is asked once, in Workspace settings, to accept the new version of the agreement; none can be sent to Stripe for 30 days after its notice; and an organisation made from then on starts on a trial and may pay at once.

On a developer's machine, `PAYMENT_OPEN=true` in `.dev.vars` opens it, with a sandbox key beside it (`.dev.vars.example`).

### Closing it again

Delete the variable (`gh variable delete PAYMENT_OPEN --repo ayoinc/timesifier`) and deploy. The pages, the forms and the notice go back to closed. It does not undo what opening did:

- A notice that was sent stays sent, and its 30 days go on counting.
- An organisation that accepted the newer agreement keeps it, and is not asked to accept the older.
- An organisation that pays goes on paying: its subscription is Stripe's, and the webhook still takes Stripe's events about it, so a cancellation or a failed payment still reaches it. Its owner cannot open the portal or change the seats from Workspace settings while payment is closed; cancel or change such a subscription in the Stripe Dashboard. Deleting the organisation still cancels its subscription at once, and is refused while that cannot be done, so `STRIPE_SECRET_KEY` stays on the Worker for as long as any organisation holds a customer at Stripe.
- A trial that had started runs to its end.

So close it only before anybody pays, or with a plan for those who do.

## Restoring the database

The production database is restored from its own history: D1's Time Travel keeps every minute of the last 30 days on the Workers Paid plan ([Time Travel and backups](https://developers.cloudflare.com/d1/reference/time-travel/), read on 25 December 2026). There is no other copy until TS-022b (`docs/security.md`, "Known gaps and accepted risks").

This section has two parts. The first is a rehearsal that only reads production: it exports it into a scratch database and proves the copy. The second is the restore in place, for the day it is needed.

**The rehearsal has not been run yet.** Every place below that says "not yet run" is filled in by the owner on the day, in the pull request that records the rehearsal on card TS-163.

### Who may

Only a platform owner who holds the Cloudflare account's access to D1, on their own machine. Not the pipeline, and not a builder's or an assistant's session. Nobody runs a command of part one that writes to production: the bookmark, the reading and the export are the only three that touch it, and all three read.

### What the export does to production while it runs

Cloudflare's documentation says of `wrangler d1 export`: "A running export will block other database requests" ([Import and export data](https://developers.cloudflare.com/d1/best-practices/import-export-data/), "Export an existing D1 database", "Known limitations"; read on 25 December 2026, when the page gave 8 December 2026 as its last change). So for as long as the export runs:

- every page and action of the application that asks the database waits, and may fail if the wait is long. `/health` asks the database too, so the monitors of "What watches what" may report an outage; that is the export, and it ends with it;
- the scheduled duties that fall in those minutes wait or fail the same way. The one that sends webhooks runs every minute and tries again on its next run.

The documentation does not say how long an export of a given size takes. The rehearsal measures it: the time of step 3 below is how long production was held. Run the rehearsal in the hour the application is used least, and write that hour down.

Importing into the scratch database holds only the scratch database. Wrangler says so when the import starts: "your D1 database will be unavailable to serve queries".

### The export file holds personal data

The export is every row of production as SQL text: names, email addresses, who worked on what and when. These rules hold from the moment it is written to the moment it is deleted.

- It is written only to the encrypted disk of the machine that runs the rehearsal, in a directory only that user can read. Step 0 checks the encryption and makes the directory.
- It is never committed, uploaded, attached, pasted or sent. The directory is outside the repository, so no `git add` reaches it. It is not opened in an editor or shown to an AI assistant.
- It does not go into a folder that is synchronised or backed up elsewhere.
- It is deleted, with the scratch database, at the end of the same sitting. The last step is a command that shows neither exists. A rehearsal that is interrupted is not left for another day: run steps 7 and 8 first.
- The scratch database is created with `--jurisdiction eu`, as production was, so the copy stays where the original must.
- `scripts/restore-check.ts` prints counts and the names of tables, never a row, so its output may go on the card. The reading it saves in step 2 holds the same and nothing else.

One thing the rules cannot change: the import of step 5 sends the file to Cloudflare, which already holds the same rows as our processor. Wrangler uploads it to a temporary address Cloudflare gives it and D1 reads it from there. Cloudflare's documentation does not say where that temporary copy is kept or for how long.

### Part one: rehearsing a restore

Paste each step in order, in one terminal that was opened for this and nothing else. `time` in front of a command prints how long it took: copy the `real` figure into the table under "What the rehearsal recorded".

**Step 0. A clean terminal.** In a clone of the repository at the commit production runs, with nothing changed:

```sh
git fetch origin && git switch --detach origin/main
git status --short                                # prints nothing
pnpm install --frozen-lockfile
fdesetup status                                   # must say: FileVault is On.
pnpm exec wrangler whoami                         # the owner's account, with access to D1
umask 077
export RESTORE_DIR="$(mktemp -d)"                 # readable by this user only, outside the repository
export RESTORE_CONFIG="$RESTORE_DIR/wrangler.jsonc"
printf '{ "name": "timesifier-restore", "compatibility_date": "2026-11-09" }\n' > "$RESTORE_CONFIG"
export D1_DATABASE_ID="$(gh variable get D1_DATABASE_ID)"   # production's id, from the deployment's variables
export RESTORE_ORGANISATION="<the slug of one organisation that has time entries>"
export SCRATCH="timesifier-restore-$(date -u +%Y-%m-%d)"
date -u +%Y-%m-%dT%H:%M:%SZ                       # the start: the hour of the rehearsal
```

Every Wrangler command below is given `--config "$RESTORE_CONFIG"`. That file names no database, so Wrangler looks each one up at Cloudflare by the id or the name on the command line, and the repository's own `wrangler.jsonc`, whose database id is no database's, is never read.

**Step 1. Note the bookmark of production.** It reads; it changes nothing.

```sh
time pnpm exec wrangler d1 time-travel info "$D1_DATABASE_ID" --config "$RESTORE_CONFIG"
```

Write the bookmark down. It is the state the export is compared with.

**Step 2. Read production's counts.** Production goes on being written to after it is exported, so the counts the copy must match are taken now, seconds before the export, and saved: the number of rows of each table, the applied migrations, and the entries and minutes of the one organisation. No row is saved.

```sh
time node scripts/restore-check.ts --remote --config "$RESTORE_CONFIG" --source "$D1_DATABASE_ID" --save "$RESTORE_DIR/reading.json"
```

**Step 3. Export production.** This is the step that holds production (see above). Run it straight after step 2.

```sh
time pnpm exec wrangler d1 export "$D1_DATABASE_ID" --remote --config "$RESTORE_CONFIG" --output "$RESTORE_DIR/production.sql"
wc -c < "$RESTORE_DIR/production.sql"             # the size of the export, in bytes
```

**Step 4. Create a scratch database named for the day.**

```sh
time pnpm exec wrangler d1 create "$SCRATCH" --jurisdiction eu --config "$RESTORE_CONFIG"
```

If Wrangler offers to add the database to a configuration file, answer no.

**Step 5. Import the export into it.**

```sh
time pnpm exec wrangler d1 execute "$SCRATCH" --remote --yes --config "$RESTORE_CONFIG" --file "$RESTORE_DIR/production.sql"
```

**Step 6. Run the checks.** The copy is compared with the reading of step 2.

```sh
time node scripts/restore-check.ts --remote --config "$RESTORE_CONFIG" --source-reading "$RESTORE_DIR/reading.json" --copy "$SCRATCH"
echo "exit $?"                                    # 0: every check passed
date -u +%Y-%m-%dT%H:%M:%SZ                       # the end: the total runs from the start to here
```

It prints five lines, one a check, each starting `ok` or `FAIL`: the tables of the last snapshot in `migrations/meta` all exist; every table has the same number of rows; the applied migrations are the same list; a foreign-key check of the copy finds nothing; the organisation has the same count of entries and the same sum of minutes. Copy the five lines onto card TS-163.

If the `rows` line fails, it names each table with both counts. A count that differs by one or two in a table the application writes to whenever someone signs in or asks (`sessions`, `rate_limits`, `sign_ins`) is a write that fell between step 2 and step 3: say so on the card, with the line. Any other difference is a failed restore: the card does not move, and the difference is written on it.

The checks do not compare indexes or triggers, and they do not compare the contents of rows beyond the one organisation's sum.

**Step 7. Delete the scratch database and the export file.** The name is checked first, so this cannot delete any other database.

```sh
case "$SCRATCH" in timesifier-restore-20*) pnpm exec wrangler d1 delete "$SCRATCH" --skip-confirmation --config "$RESTORE_CONFIG" ;; *) echo "not a scratch database: nothing deleted" ;; esac
rm -rf "$RESTORE_DIR"
```

**Step 8. Show that neither exists.**

```sh
pnpm exec wrangler d1 list --json | grep -c "\"$SCRATCH\""   # prints 0: no database of that name
ls "$RESTORE_DIR"                                            # prints: No such file or directory
```

Then close the terminal.

#### What the rehearsal recorded

| What                                             | Value       |
| ------------------------------------------------ | ----------- |
| Date                                             | not yet run |
| Hour it started (UTC), and why that hour         | not yet run |
| Commit of the repository                         | not yet run |
| Bookmark of production (step 1)                  | not yet run |
| Size of the export (step 3)                      | not yet run |
| Step 1, the bookmark: time taken                 | not yet run |
| Step 2, the reading: time taken                  | not yet run |
| Step 3, the export: time production was held     | not yet run |
| Step 4, the scratch database: time taken         | not yet run |
| Step 5, the import: time taken                   | not yet run |
| Step 6, the checks: time taken                   | not yet run |
| Total, from the start of step 0 to checks passed | not yet run |
| The five lines of step 6                         | not yet run |
| Step 8 printed `0` and `No such file`            | not yet run |

The total is the recovery time `docs/architecture.md` states once it is measured here. A real restore from an export would start at the decision to restore, so the time to open this page and a terminal belongs in it: start the clock of step 0 when you sit down.

### Part two: restoring for real

This is the restore in place: production itself is taken back to a minute of its own history. It overwrites the database. Cloudflare's words: "Restoring a database to a specific point-in-time is a destructive operation, and overwrites the database in place" (Time Travel and backups, as above).

**Which of these steps were rehearsed: none yet.** When the rehearsal of part one has been run, steps 2 and 6 will have been rehearsed in part: reading a bookmark, and the checks of `scripts/restore-check.ts`. The restore in place itself (step 5), stopping requests (step 4) and matching the Worker to the restored schema (step 3) will still not have been: part one never writes to production. TS-022a's first criterion plans a rehearsal of the restore in place on the preview database.

**Step 1. Who decides.** The owner, and nobody else: it throws away everything written after the chosen minute, for every organisation, and that cannot be chosen per organisation. An assistant or a builder may prepare the commands; it does not run them. First ask whether something smaller mends it: a rollback of the code (`docs/architecture.md`, "Rollback") undoes a bad deploy without touching the data, and one organisation's rows can sometimes be mended by hand.

**Step 2. Choose the minute, and note where production is now.** The minute is the last one known to be good: just before the migration, the deploy or the statement that did the damage. Use the terminal set-up of part one, step 0, without `RESTORE_ORGANISATION` and `SCRATCH`.

```sh
pnpm exec wrangler d1 time-travel info "$D1_DATABASE_ID" --config "$RESTORE_CONFIG"                                      # now: the way back if the restore was a mistake
pnpm exec wrangler d1 time-travel info "$D1_DATABASE_ID" --config "$RESTORE_CONFIG" --timestamp "<the minute, RFC 3339, UTC>"   # the bookmark to restore to
```

Write both bookmarks down.

**Step 3. Make the Worker match that minute.** A restore takes the schema back as well as the rows, and the list of applied migrations with it. If a migration was applied after the chosen minute, roll the Worker back to the version that was serving at that minute (`docs/architecture.md`, "Rollback"), and revert the commit on `main`, or the next deploy applies the migration again.

**Step 4. Keep people from writing meanwhile.** Nothing in the Worker refuses writes on request (`docs/security.md`, "Known gaps and accepted risks"). What exists is a rule in front of it: Cloudflare dashboard → `timesifier.com` → **Security** → **Security rules** → **Create rule** → **Custom rules**; when the hostname equals the application's host or `www.` before it, action **Block**; **Deploy** ([Create a custom rule in the dashboard](https://developers.cloudflare.com/waf/custom-rules/create-dashboard/), read on 25 December 2026). Every request is then answered 403 by Cloudflare before it reaches the Worker, the monitors report an outage, and nothing a person does is written and then lost. The scheduled duties are not requests and still run; what they write between now and the restore is lost with the rest, and after the restore they work on the restored rows.

Save a reading of production as it is, so step 6 can say what the restore took away:

```sh
node scripts/restore-check.ts --remote --config "$RESTORE_CONFIG" --source "$D1_DATABASE_ID" --organisation "<a slug>" --save "$RESTORE_DIR/before.json"
```

**Step 5. Restore.**

```sh
time pnpm exec wrangler d1 time-travel restore "$D1_DATABASE_ID" --config "$RESTORE_CONFIG" --bookmark "<the bookmark of step 2>"
```

Wrangler asks before it overwrites, cancels the queries in flight, and prints the bookmark that undoes the restore. Write it down. D1 allows 10 restores of one database in 10 minutes ([Limits](https://developers.cloudflare.com/d1/platform/limits/), read on 25 December 2026).

**Step 6. Check the result with the same script.** Compare the restored database with the reading of step 4:

```sh
node scripts/restore-check.ts --remote --config "$RESTORE_CONFIG" --source-reading "$RESTORE_DIR/before.json" --copy "$D1_DATABASE_ID" --organisation "<the same slug>"
```

`tables` and `foreign keys` must say `ok`: every table of the commit that is checked out, which must be the one the Worker now runs, is there, and no row points at one that is not. `rows`, `migrations` and `organisation` are expected to differ here, and what they print is the measure of what the restore took away: the tables with both counts, before and after. If `tables` fails, the Worker and the schema do not match: go back to step 3. Then `curl -s https://<the host>/health` from a network the rule of step 4 lets through, or after step 7, must answer `"status":"ok"`.

**Step 7. Open again, and say what was lost.** Delete the rule of step 4, then `rm -rf "$RESTORE_DIR"`. Everything written after the chosen minute is gone: time entries, leave, expenses, invoices and their numbers, invitations, settings, and sign-ins, so people who signed in after that minute are asked to sign in again. What was done outside the database is not undone: an email that was sent stays sent, a webhook that was delivered stays delivered, and a receipt or an export stored in R2 after that minute stays there with no row that points at it. Tell each organisation the minute, and what kinds of record it must enter again. Losing people's records can be a personal data breach under UK GDPR: the owner records it and weighs whether it must be reported to the ICO, which has to be done within 72 hours of learning of it. No document here sets that procedure out yet.

**If production cannot be restored in place** (the database is gone, or the history does not reach back far enough), there is nothing to restore from until TS-022b: the export of a rehearsal is deleted the day it is made.
