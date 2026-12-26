# Board

How the board works, and what Ready and Done mean, is in `docs/ways-of-working.md`. The columns are listed nearest to done first. Only the integrator edits this file; a criterion is ticked only with its evidence beside it.

**The path.** The owner added two cards on 2026-11-11, and they come first: TS-036, one way in, and TS-037, the signed-in pages in the landing page's direction. After them the next three cards are TS-011a, TS-012a and TS-013, in that order. No card outside this path is pulled until a person can sign in for the first time, run a timer and see it in the week view in production. Three more things are named here so that nobody has to guess: the cards already in progress below finish; TS-022a is Done before TS-012a is pulled, because that is when the first data worth recovering arrives; and TS-043 is Done before TS-030 is deployed, because anyone may make an account. The cards for teams and managers, the month and year views, leave, the team calendar and policies (TS-038 to TS-042), which the owner asked for on 2026-11-11, wait behind this path.

## In progress (limit 1 per builder)

### TS-031 · Apply the review of the plan

Builder: an AI session on branch `ts-031-plan`. Six reviewers went over the architecture, the design flow and the way of working. This card applies what they found to the documents, the board and the pipeline. It changes no application code.

- [ ] TS-011a, TS-012a and TS-013 are in Ready, each with its routes, tables and columns, a role table and criteria a test can decide.
- [ ] `docs/ways-of-working.md` holds one procedure for a card, with each step given to the builder or the integrator.
- [ ] Decisions 25 (time entries) and 26 (time zone) are written in `docs/decisions.md`.
- [ ] The browser tests run in a job of their own, `browser tests`, beside `checks`; `preview` and `deploy` need both. The integrator adds `browser tests` to the checks `main` requires, in the same hour as the merge.
- [ ] A pull request whose new migration holds `DROP` or `RENAME` fails the job `migration check` unless it changes only `migrations/` and `app/db/schema.ts`.
- [ ] Done cards are in `docs/board-done.md`, and the board keeps one line for each.
- [ ] TS-036 and TS-037, which the owner asked for on 2026-11-11, are on the board with their criteria.
- [ ] `docs/ways-of-working.md` describes the goldfish review of a brief.
- [ ] `docs/product.md` describes the product as the owner described it on 2026-11-11, and TS-038 to TS-042 are in Backlog with their criteria.
- [ ] `pnpm format` and `pnpm lint` exit 0.

### TS-064 · Foundation for the business features

Builder: an AI session on branch `ts-064-foundation-b2b`. It lays what the business cards share, from `docs/research/harvest-b2b.md` (cards B3 to B22, here TS-065 to TS-084) and the owner's decisions of 2026-11-11, and builds no feature beyond an empty destination. TS-053 is its precedent. Migration `0008_business` was generated from `app/db/schema.ts` after TS-061 (migration `0007_leave`) merged.

- [x] The destinations by heading and role: Track (Timesheet, Time off, Expenses), Organize (Team, Clients, Projects, Tasks), Bill (Invoices, Estimates), Review (Approvals, Reports, Dashboards, Activity log), then Integrations and Workspace settings; a heading only with a link under it; links without Time off 4 for a member, 8 for a manager, 9 for Finance, 14 for an owner or admin (`test/pages/destinations.test.ts`).
- [x] A destination a person may not see answers the same 404 as another organisation's, for every new destination (`test/pages/destinations.test.ts`, `test/pages/isolation.test.ts`).
- [x] The navigation under 600px: Timesheet, Time off, Expenses, Projects and More, each an equal share of the bar and at least 48px tall; More a native popover under the person's headings, marked current when the page is inside it and showing the pending count; a lone item sits in the bar; "Track time" a floating button, one strip only while a timer runs, not on Timesheet (audit W03, W11; browser test).
- [x] The Finance role: given by an owner or admin, with a member's plugin permissions; and the employee or contractor flag on a membership (`app/organisations/roles.ts`, `test/organisations/permissions.test.ts`).
- [x] The access rules: `isFinance`, `maySeeRates`, `mayManageRates`, `mayInvoice`, `mayManageTasks`, `mayManageIntegrations`, `maySeeExpensesOf`, `mayChangeExpensesOf`, `activityScopeOf`, and `timeScopeOf` giving Finance everyone (`app/organisations/access.ts`, with tests).
- [x] The schema of every business card in `app/db/schema.ts`, every new table in `tenantTables` with composite references inside the organisation (`test/db/business-tables.test.ts`, once `0008` exists).
- [x] The shared rules with their tests: `app/money`, `app/rates`, `app/billing`, `app/budgets`, `app/locks`, `app/integrations`.
- [x] The activity writer, `app/activity/activity.server.ts`, called from the existing writes for entries, periods, projects, clients and members; it copies no description; records kept 730 days (by retention class since TS-150, decision 86).
- [x] Each new destination has its heading and an empty state until its card replaces it.
- [x] `docs/navigation.md`, `docs/security.md`, `docs/architecture.md` and `docs/harvest-comparison.md` describe the destinations, roles, tables and what is taken from Harvest.
- [x] Migration `0008_business`, generated after TS-061 merged, with the trigger that refuses an UPDATE of `activity_records` added by hand. It drops and renames nothing: `time_entries` gains its three columns in place, so the CI migration check passes; applied by hand to a database holding an entry, it keeps the entry, and a new organisation still gets its leave defaults from `organisations_leave_defaults`.
- [ ] typecheck, lint, tests and the shell's browser tests pass in the pipeline.

### TS-121 · A person can see which company runs Timesifier

Builder: an AI session on branch `ts-121-company-details`, the owner's own work of 2026-11-14 (commit 15fa8a6). Pushed on 2026-11-22 with the owner's approval; it merges only after the owner has accepted the screenshots. The owner decided on 2026-11-14 who runs Timesifier (`docs/decisions.md`, entry 46), which closes the open criterion of TS-030 about who runs it. An instruction from the owner, so this card is in the pull request of the work.

**Depends on:** TS-030 (Review), whose pages and footer it changes; TS-032 (Done), whose settings it follows.
**Reference for the screen:** the footer and the sections of the two notices as TS-030 built them (`docs/design-direction.md`). It adds one paragraph to the footer and one section to each notice, and the owner reviews them before they are published.
**Owns:** `app/landing/operator.tsx`, `app/landing/Site.tsx`, `app/landing/Document.tsx`, `app/lib/deployment.ts`, `app/routes/home.tsx`, `app/routes/sign-in.tsx`, `app/routes/privacy.tsx`, `app/routes/terms.tsx`, `app/routes/auth/AuthPage.tsx`, `app/routes/auth/session.server.ts`, `scripts/deploy-config.ts`, `wrangler.jsonc`, `vitest.workers.config.ts`, `.github/workflows/ci.yml`, their tests, and the documents that describe them.
**Interfaces:** gives `deploymentOperator(env)` and `<OperatorDetails>` from `app/landing/operator.tsx`, and `operator` as a required property of `SiteFooter`, `Document` and `AuthPage`. Takes `required` from `app/lib/deployment.ts`.

- [x] The foot of `/`, `/sign-in`, `/privacy` and `/terms` states the registered name of the company the deployment names, its number, where it is registered and its registered office (`test/documents.test.ts`, "the foot of … names the company that runs this deployment, its number, where it is registered and its registered office").
- [x] The terms say which company they are with, and the privacy notice says which company answers for what is stored (`test/documents.test.ts`, "the terms say which company they are with", "the privacy notice says which company answers for what is stored"; in a browser, `e2e/documents.spec.ts`, "says which company runs Timesifier, in the page and at its foot").
- [x] No company is in the code: the four details are the settings `OPERATOR_NAME`, `OPERATOR_COMPANY_NUMBER`, `OPERATOR_REGISTERED_IN` and `OPERATOR_REGISTERED_OFFICE`, listed in `docs/security.md`, "Secrets". The pipeline refuses to deploy without each (`scripts/deploy-config.test.ts`, "with no setting at all fails, names every one, and writes nothing"), and a Worker without one serves none of the four pages (`test/deployment.test.ts`, "a Worker without the company that runs it names nobody").
- [x] The four repository variables are set in GitHub with the values of entry 46 before this card's pull request is opened: its preview and the deploy fail the settings check without them. _The integrator's or the owner's to do; evidence is the settings step passing in the pull request's run._ _Set on 2026-11-22; the settings step passed in run 45074909880, and the preview `pr-78` names the company on `/`, `/sign-in`, `/terms` and `/privacy`._
- [x] The owner has accepted screenshots of the foot of the home page and of both notices at 390px and 1280px, in both colour schemes. _The owner answered "Accepted: merge it" on 2026-11-22, of the 24 screenshots in `cmux-assets/browser/timesifier/TS-121/`._
- [x] In production, `https://timesifier.com/terms` and `https://timesifier.com/privacy` name Virtual Concept Technologies Limited, company number 17581385. _On 2026-11-30, `curl -s https://timesifier.com/terms` and `/privacy` each contain "Virtual Concept Technologies Limited" 3 times and "17581385" 3 times._
- [x] typecheck, lint and tests pass in the pipeline: run 45083939453, main push of #78 (`e1795447`), success.

Left for the owner, not part of this card: whether the emails name the company (see "Later"), and a way to the notices from the pages that have none (see "Later").

### TS-124 · Tests independent of the clock

Builder: an AI session on branch `ts-124-test-clock`, pull request "TS-124 · Tests independent of the clock". Builds the fix list of `research/time-dependent-tests.md` (sections 5 and 6); decision 81. No migration. Every server-side read of now goes through `now()` (`app/time/clock.ts`), which `TEST_NOW` sets; the unit tests fake `Date` from `TEST_NOW`, the browser tests set the server and the page from `E2E_NOW` and the browser's zone from `E2E_TZ`.

- [x] `now()` is `TEST_NOW`'s instant where the Worker has it, `Date`'s without, and refuses a `TEST_NOW` that is not an instant; a request reads its day from it. Test: `test/time/clock.test.ts` ("now()", "a request").
- [x] With `TEST_NOW` set, every unit test file starts at that instant and its clock runs on (`test/clock.ts`); the Node tests run in UTC (`vitest.node.config.ts`).
- [x] No deploy with `TEST_NOW`: as a variable of the pipeline or in `wrangler.jsonc`, for production and the previews. Test: `scripts/deploy-config.test.ts` ("refuses to deploy while TEST_NOW is set, and writes nothing", "refuses a committed configuration whose vars set TEST_NOW, and writes nothing", "… whose previews set TEST_NOW …").
- [x] `E2E_NOW` reaches the server as `TEST_NOW` (a variable of the build's own configuration) and every browser context, the test's own and any it makes, through `clock.setFixedTime`, with Turnstile stood in for; `E2E_TZ` is the browser's zone (`playwright.config.ts`, `e2e/fixtures.ts`, `e2e/clock.ts`). Test: the `@clock` specs at `E2E_NOW`, below. The tests of a running timer (`e2e/timesheet.spec.ts`, "the timer") are not tagged: they need the server's clock to move.
- [x] C2: the feeds' leave is dated from today. Test: `test/integrations/feeds.test.ts` ("lists approved leave and, when chosen, entries on their local day with descriptions", "lists the team's approved leave by name, with no entries and no words"), failing on main at `TEST_NOW=2027-11-20T12:00:00Z` and passing after.
- [x] S1: an expense is dated from the page's own day in the person's zone. Test: `e2e/expenses.spec.ts` ("an expense is recorded with its receipt, submitted with the week, and reported", "an expense tagged from the keyboard, the report filtered by it, stepped, and a range refused inline").
- [x] S4: the invoice export's day is read either side of the request. Test: `test/integrations/invoice-export.test.ts` ("gives an owner a ZIP of every invoice's own PDF, drafts and void ones too, named by number").
- [x] Found by the matrix and fixed: `test/pages/internal-billing.test.ts` ("under Both, each page offers to make one: what the switch takes away was there", a weekend hour left out of Uninvoiced all weekend), `test/notifications/reminders.test.ts` ("is not sent for a week from before the person joined", Ada's joining day said), `test/trust.test.ts` ("security.txt expires within a year and is renewed a month before", the renewal read on the real calendar), `e2e/leave-rules.spec.ts` ("the owner sets the timesheet rules with the keyboard alone, then asks for overtime, approved as it is sent", rules from UTC's today were not yet in force in Los Angeles at 00:30 UTC).
- [x] C1 and C3 were fixed on main by #101 (`afternoonZone()` in `e2e/billing.spec.ts`), which now reads `testNow()`; R2 does not reproduce at Monday 00:30 and 23:30 UTC (`e2e/timesheet-taste.spec.ts`, 12 passed at each); R1 stays in the matrix (`e2e/leave-rules.spec.ts`).
- [x] The time-sensitive browser tests are tagged `@clock`; `scripts/time-matrix.sh` runs any instants and zones locally; the `time-matrix` jobs of `ci.yml` run all of them nightly and on `workflow_dispatch`, never on a pull request or a push.
- [ ] typecheck, lint, tests and the browser tests pass in the pipeline; the `time-matrix` run dispatched on the branch passes.

## Review (limit 2; a card waiting only on the owner is not counted)

### TS-150 · Records kept as long as the law asks

Builder: an AI session on branches `ts-150-retention` (#134), `ts-150b-leave-requests` (#135), `ts-150c-work-requests` (#136) and `ts-150d-leavers-records` (#138), stacked in that order, from `research/workforce/compliance.md` §6 and the owner's answers of 2026-11-30 (C1). Decision 86. The replay tests of the two rebuilds are in #138: a pull request whose migration drops may change only `migrations/` and `app/db/schema.ts` (CI's migration check), so #135 and #136 hold the migrations alone.

- [x] Leave and work requests outlive the membership: `0051` and `0052`, each a rebuild that ships alone, copying every row (`test/db/requests-outlive-membership.test.ts`, in #138; `test/db/leave-tables.test.ts`, "stays when its person leaves the organisation"; `test/pages/leavers.test.ts`, "stay, and the owner and admin read the leaver's leave in Reports; nobody else does").
- [x] `app/compliance/keeping.ts` holds `PAY_CLASS_KEEP_YEARS = 7` and `payClassDeletableBy`, replacing `CONTRACT_KEEP_YEARS` and `deletableEndedBy`; leave adjustments no longer go with the last contract. Ended contracts, adjustments, work requests and leave other than sick and parental go on 6 April seven years after their tax year, sick and parental leave three (`test/compliance/keeping.test.ts`; `test/pages/contracts.test.ts`, "keeps a contract seven years after the end of the tax year it ended in"; `test/scheduled/duties.test.ts`).
- [x] The activity log is kept two calendar years, and its records of pay-class subjects with the pay class (`test/activity/activity.test.ts`, "retention").
- [x] Record holds: owners and admins only, with a reason; an open hold stops every deletion of that person's rows (`test/pages/records.test.ts`; `test/compliance/keeping.test.ts`, "deletes nothing of a person whose records are held"; `test/pages/finance.test.ts` and `test/pages/isolation.test.ts` rows).
- [x] `/privacy`, `/security`, `docs/security.md`, the DPA's Duration row and data concerning health, and this board's TS-064, TS-072 and TS-105 claims say the new rules; `DPA_VERSION` is 2026-11-30 (`test/claims.test.ts`; `test/documents.test.ts`).
- [x] Deleting an account keeps the organisations' requests as records, their notes and reasons cleared (`test/platform/account-deletion.test.ts`).
- [x] `e2e/retention.spec.ts` (in #138): by keyboard, Records kept and a hold, and a removed member's leave in Reports › Leave, scanned at 390px and 1280px in both schemes; screenshots in `cmux-assets/browser/timesifier/TS-150/`.
- [ ] The owner has accepted the screenshots.
- [ ] typecheck, lint, tests, build and browser tests pass in the pipeline on all four heads.
- [x] The migrations are numbered in merge order: holds 0050, leave requests 0051, work requests 0052 (`migrations/meta/_journal.json`).
- [ ] Their snapshots are chained again from 0049 once #132 is on main.

### TS-127 · Company mail through Cloudflare Email Routing

Builder: an AI session on branch `ts-127-company-mail`, pull request "TS-127 · Company mail through Cloudflare Email Routing". Since 08:32 UTC on 27 November 2026 Cloudflare Email Routing receives every address at `timesifier.com` and forwards it to the company's mailbox, a personal Gmail account; Microsoft 365 no longer receives the company's mail. The public pages say so, with no processing agreement for Google said openly. Decision 80, which amends 59 and 60. DNS and Email Routing were done before the card; Microsoft sign-in (TS-104) and DMARC (TS-109) are not part of it.

- [x] Cloudflare's row on `/security` and `/dpa` says it receives mail sent to privacy@, security@, hello@ or any other address at timesifier.com through Email Routing, which forwards it to the company's mailbox; Google's row says Google LLC, in the United States, hosts the mailbox in Gmail, says there is no processing agreement and Google runs Gmail under its consumer terms, and links its terms and privacy policy (`test/claims.test.ts`, "the company's mail is received by Cloudflare and kept by Google in Gmail, with no processing agreement, on every page that says who handles it"; "the sub-processors on /security and /dpa are the ones the notice names, and every binding in wrangler.jsonc belongs to one of them").
- [x] A sub-processor without a processing agreement is its own case of `SubProcessor.agreement` (`{ kind: "none" }`), not a missing `dpa`; `OUTSIDE_LINKS.microsoftDpa` is replaced by `googleTerms` and `googlePrivacy`, each linked from a public page (`test/claims.test.ts`, the same test, and "the sitemap lists exactly the public pages, which link to one another and nowhere else").
- [x] No public page says Microsoft hosts or receives the company's mail, read with Microsoft sign-in on (`test/claims.test.ts`, "the company's mail is received by Cloudflare…").
- [x] `/privacy`, "Who else handles it", says mail to the company's addresses is received by Cloudflare and forwarded to the company's mailbox at Google, in Gmail under its consumer terms with no processing agreement (`test/claims.test.ts`, the same test).
- [x] The DPA's Sub-processors term binds Cloudflare by contract, says Google has no processing agreement, and the company answers for both; `#transfers` says no agreement covers the mail's transfer to Google; `DPA_VERSION` is 2026-11-27 and `/dpa` shows it beside its first version (`test/claims.test.ts`, "the data processing agreement binds by contract only the sub-processor it has a contract with, and is the version of 27 November 2026").
- [x] `/privacy`, `/security` and `/dpa` show 27 November 2026 as their version.
- [x] No organisation had accepted a DPA, so no 30-day notice was owed (decision 80).
- [x] Screenshots of `/security` (sub-processors), `/dpa` (sub-processors, transfers and the version under its title) and `/privacy` ("Who else handles it") at 1280 light and 390 dark, and the Settings DPA prompt an owner of an organisation holding the version of 23 November sees, in `cmux-assets/browser/timesifier/TS-127/`; no page wider than the viewport there.
- [ ] The owner's look at the screenshots.
- [ ] typecheck, the claims tests and the browser tests pass in the pipeline.

### TS-116 · Time share

Builder: an AI session on branch `ts-116-time-share`, pull request "TS-116 · Time share". Builds the owner's decision 6 of `research/projects-model.md` and the allocations parts of Data and "Where it shows"; decision 78. Migration `0043_allocations` (additive; renumber at merge).

- **Data:** `allocations` (person, project, work package or none, first and last day, amount in days or hours a week or a percentage of the schedule). The plan of a day is read from the person's schedule on that day, less public holidays and approved leave.
- **Who:** owners, admins, the client's account managers and the project's delivery managers set shares (`mayManageTeam`).
- **Where:** the project's Team tab; Team › Allocation (people by week, four weeks, 50 a page, filters by team, client, project and name, over and under said in words); the Timesheet's plan line; Reports › Planned; the API's `allocations`.
- **Tests:** `test/allocations/planned.test.ts`, `test/allocations/allocation-view.test.ts`, `test/timesheet/plan-line.test.ts`, `test/reports/planned.test.ts`, `test/integrations/allocations.test.ts`.
- **Still to do before Done:** browser specs with keyboard and axe at 390 and 1280 px, light and dark, and their screenshots; the owner's look.

### TS-117 · Approval by project

Builder: an AI session on branch `ts-117-approval-by-project`, pull request #118. The owner's decision 7 of `research/projects-model.md`; decision 79. Migration `0044_approval_parts` only adds.

- [x] A week's split into project parts and the line part; none without a delivery manager in the week. Test: `test/approvals/approval-by-project.test.ts` ("a week's parts", "planning parts").
- [x] Each part's deciders for every role: owner, admin, Finance, account manager, delivery manager, line manager, member, contractor, stranger. Test: "who decides each part", "Approvals' tabs and the number on its link".
- [x] D5 and D6: a delivery manager's own time to another delivery manager or owners and admins; one on leave skipped; a part nobody else may decide approved alone. Test: "nobody approves their own time (D5), and a manager on leave is skipped (D6)".
- [x] Return and resubmit of one part; approved only when every part is; reopen returns every part. Test: "returning one part and submitting it again".
- [x] Locks per part, withdraw refused once a part is approved, the lock date, auto-submit in parts. Test: "locks".
- [x] Approve all on each tab. Test: "Approve all acts on parts".
- [x] Unchanged without delivery managers. Test: "an organisation with no delivery managers".
- [x] Notifications per part (TS-049 kinds `week-waiting`, `week-decided`), reminders and the number on Approvals' link count parts.
- [x] The privacy notice, Who sees what and `docs/security.md`.
- [x] Browser spec of both tabs with keyboard and axe at 390 and 1280 px, light and dark, port 5434, and screenshots in `cmux-assets/browser/timesifier/TS-117/`. Test: `e2e/approval-by-project.spec.ts`: the People tab's waiting parts, the rest of the week approved there, the Projects tab's people and hours per day, a part approved and another returned with a reason by the delivery manager, the person refused on the approved part and resubmitting the returned one, the week approved only once every part is, and Approvals unchanged in an organisation with no delivery managers.
- [x] typecheck, lint, tests and the browser tests pass in the pipeline. Run 45961828705 on 1e06bd5f.
- [x] TS-117b: in a returned week, a part approved or still waiting is read-only wherever the person could change it, and says why ("Approved by Grace Hopper on Friday 27 November, so it cannot be changed."): its cells on the Week grid, its entries on the Day view (no Start again, Edit or Delete), Track time and the Edit entry sheet, whose Save does not send while such a project is chosen, and Copy day and Copy week, which leave its entries out and say how many. Tests: `test/approvals/approval-by-project.test.ts` ("the views read each part not back with its person", "Copy week leaves out the entries of a part not back with its person"); `e2e/approval-by-project.spec.ts` step 6, with screenshots in `cmux-assets/browser/timesifier/TS-117/locked-part/`.

### TS-115c · Project teams and assigned-only tracking

Builder: an AI session on branch `ts-115c-project-teams`, pull request #112. Builds the owner's decisions 3 and 4 of `research/projects-model.md`. Decision 75 is this card's. Migration `0040_project_teams` only adds: `project_members` and its two overlap triggers, `setup_imports` (TS-115d's), and `organisations.project_tracking`, `anyone` by default. The CSV set-up import is TS-115d, stacked on this one.

- [x] A project's team is its people's stretches from a day to a day or on, as a member or a delivery manager; no two of one person on one project share a day, refused by the server and by triggers. Test: `test/projects/project-teams.test.ts` ("a stretch on a team").
- [x] Existing organisations keep `anyone`, and every path takes time as before. Test: `test/projects/project-teams.test.ts` ("an organisation from before").
- [x] `/app/new` asks an organisation with clients who tracks time, "Assigned people only" first; Internal work is not asked. Tests: `test/pages/app.test.ts` ("tracking by"), `e2e/organisations-keyboard.spec.ts`, `e2e/codes.spec.ts`.
- [x] Under `assigned`, time on a day goes to a project only from a person on its team that day, the owner too, on track, a calendar slot, the timer, a cell, edit, undo and the API; a change that keeps project and day and adds no time is let be. Test: `test/projects/project-teams.test.ts` ("each path an entry is written by").
- [x] Copy leaves out entries whose teams do not have the person on the day, and says how many; the CSV time import skips such a row, and a row on a project it would add, with why. Test: `test/projects/project-teams.test.ts` ("copying time forward", "the CSV time import").
- [x] Owners, admins and a project's delivery managers, while they lead it, add themselves from the picker in one step, recorded as their own doing; Finance, account managers, line managers, members and contractors 403, a stranger 404. Test: `test/projects/project-teams.test.ts` ("adding yourself from the picker").
- [x] Owners, admins, the client's account managers and the project's delivery managers assign, end, change and remove; only the first three name a delivery manager; Finance, other account managers, line managers, members and contractors 403, a stranger 404; a stretch with time is ended, not removed. Test: `test/projects/project-teams.test.ts` ("who manages a project's team").
- [x] The Team tab shows the whole team to owners, admins, Finance, account managers, delivery managers and line managers, and others their own stretches. Test: `test/projects/project-teams.test.ts` ("the Team tab").
- [x] The API: `project_members` (GET, POST, PATCH, DELETE) under `projects:read` and the new `projects:write`, by the page's rules; `docs/api.md` and `docs/openapi.yaml` kept in step. Tests: `test/integrations/project-members.test.ts`, `test/integrations/api.test.ts`.
- [x] The privacy notice, Who sees what and `docs/security.md` say what is stored and who sees and manages it. Test: `test/claims.test.ts`.
- [x] Browser specs with keyboard and axe at 390px and 1280px, light and dark, and screenshots in `cmux-assets/browser/timesifier/TS-115c/`. Test: `e2e/project-teams.spec.ts` (the Team tab as an owner, a delivery manager and a member; "Your projects", "Not on the team" and "Add me to the team" in the picker; a member not on the team, not offered the project and told why), `e2e/organisations-keyboard.spec.ts` and `e2e/codes.spec.ts` (/app/new's tracking question by keyboard).
- [x] typecheck, lint, tests and the browser tests pass in the pipeline (run 45370942980, its second attempt: the first reached the checks job's 25-minute limit with no test failed).

### TS-115d · Set up projects, work packages and teams from a CSV

Builder: an AI session on branch `ts-115d-setup-import`, stacked on TS-115c (`ts-115c-project-teams`). Decision 77. Owners and admins set up projects, work packages and assignments from one CSV with a Kind column: a dry run, an import in one batch, and a revert.

- [x] One file with a Kind column, rows matched by code ignoring case, codes resolved within the file whatever the order: `test/setup-import/setup-import.test.ts` › "resolves codes within the same file, whatever the order of its rows".
- [x] Parsing: quoted commas, a byte order mark, unknown columns named: "reads quoted commas, a byte order mark, …" and "refuses a file with no Kind or Project code column, …".
- [x] Duplicates against existing codes and names, ignoring case, and within the file: "refuses duplicates of existing codes and names …".
- [x] An assignment's person is a member or invited, said per row; roles, dates and overlaps: "puts members and invited people on teams, …".
- [x] Dry run shows each row's outcome and error, writes nothing: "shows each row's outcome and why a row is not added, and writes nothing".
- [x] Import in one batch, projects then work packages then assignments, recorded in Activity: "adds projects, then their work packages, then assignments, in one batch, and records it"; once only: "imports once, however often it is asked".
- [x] A 500-row file within D1's limits: "imports a 500-row file within D1's limits: one batch, every row".
- [x] Invited people (`invitation_assignments`, 0042): applied on acceptance; a cancelled invitation leaves nothing; an overlap or archived project at acceptance skipped and recorded, and the person joins: the three tests under "invited people". Waiting assignments are deleted when their invitation is cancelled or rejected (`afterCancelInvitation`, `afterRejectInvitation`) and, by the daily `lapsedAssignments` duty, once it runs out; a pending one stays: "deletes the assignments of an invitation cancelled by the organisation", "… its person rejects", "deletes, each day, the assignments of invitations that ran out, and keeps those still pending".
- [x] Revert before and after acceptance, and refused whole once time exists: the five tests under "reverting".
- [x] Owners and admins only; finance, account manager, delivery manager, line manager, member, contractor and stranger get 404; Projects' link for owners and admins alone: "is a page for owners and admins alone, linked from Projects for them alone"; and the route registries (`finance`, `isolation`, `action-validation`).
- [x] Browser spec, keyboard and axe at 390 and 1280 px, light and dark: `e2e/setup-import.spec.ts`, 4 passed on port 5432; screenshots in `cmux-assets/browser/timesifier/TS-115d/`.
- [ ] The owner looks at the result.

### TS-098e · Expense rules

Builder: an AI session on branch `ts-098e-expense-rules`, pull request #132. Decision 85; `research/contracts-model.md` section 9. Migration `0049_expense_rules`, after 0045 to 0048 on main; its snapshot is generated from 0048's. HMRC's rate comes from TS-119's dated seed: gov.uk gives "55p from 6 April 2026 (45p before 6 April 2026)" (decision 85).

- [x] Mileage from the contract: a contract's mileage rate prices this person's mileage from the version's day; before it, and for others, the category's price. Test: `test/pages/expenses.test.ts`, "mileage from the contract".
- [x] Limits: a claim, or a month, over its limit is flagged on Approvals and on the expense with §3's sentence, never refused; a manager reads it without the amount; `expenseFlagsOf` gives payroll a person's month. Test: `test/pages/expenses.test.ts`, "over the limit".
- [x] Accepted for payroll: with `finance`, a reimbursable expense waits for Finance, an owner or an admin once its week is approved; manager, member and contractor are refused, a stranger is not found; Approvals and Expenses show the waiting state; a non-reimbursable expense never waits; acceptance is recorded once in the Activity log under a double click and cleared by an edit; nobody accepts their own while another could. Tests: `test/pages/expenses.test.ts`, "accepted for payroll", "nobody accepts their own while another could", "with the week, as before, nothing waits for payroll".
- [x] The tax year's miles: miles in the tax year to date and the amount above HMRC's approved amount, 55p to 10,000 miles and 25p after, from the dated seed; gov.uk's 12,000 miles is £6,000; the approved amount never exceeds the rate × the miles and a claim crossing 10,000 splits at it (property); 5 and 6 April; a claim on 5 April 2026 at 45p. Test: `test/expenses/mileage.test.ts`.
- [x] Contract sheet: an Expenses section with the mileage rate, the expense check and each category's limits, for owners and admins; those who see pay read them; a manager's page and data carry no rate or limit. Tests: `test/pages/contracts.test.ts`, "the contract's expense rules (TS-098e)".
- [x] `e2e/expense-rules.spec.ts`: the rate and a limit set by the keyboard with `fill()`, an over-limit mileage claim filed, and Finance accepting it for payroll by the keyboard; axe at 390px and 1280px in both schemes, 6 passed; screenshots in `cmux-assets/browser/timesifier/TS-098e/`.
- [ ] The owner looks at the result.

### TS-098a · Contracts and their changes

Builder: an AI session on branch `ts-098a-contracts`, pull request #111. Decision 74; `research/contracts-model.md` section 9. Migration `0039_contracts`, kept at 0039 for the merge train to renumber.

- [x] An owner or admin gives a person a contract with all its terms; an overlap is refused by the server and by the trigger. Tests: `test/contracts/contracts.test.ts` (overlap as a property over random pairs of spans); `test/pages/contracts.test.ts`, "gives a contract", "refuses an overlap", the trigger hit directly.
- [x] A change is a version from a day; days before keep their terms; ending, a new contract after it, and a change of kind work. Tests: `test/contracts/contracts.test.ts`, "a version from a later day changes no day before it"; `test/pages/contracts.test.ts`, "changes from a day", "ends and starts again".
- [x] A contract's schedule is a person assignment with `source_kind = 'contract'`; ending it falls back; a manual person assignment over those days is refused. Tests: `test/pages/contracts.test.ts`, "the contract gives the hours", "a manual assignment is refused while a contract owns it"; `test/schedules/schedules.test.ts` unchanged.
- [x] A contract's kind decides whether the person is a contractor that day; "Mark as contractor" is not offered. Test: `test/pages/contractors.test.ts`, "a contractor contract makes a contractor".
- [x] Who sees what follows section 6's table; a manager gets no pay field; a member gets 404 at a colleague's contract; a person reads their own on My account. Tests: `test/pages/contracts.test.ts`, "by role"; `test/pages/finance.test.ts` rows.
- [x] Nobody changes their own contract while another owner or admin exists; a sole owner can, and the page says so. Test: `test/pages/contracts.test.ts`, "not one's own".
- [x] `contract.*` and `contract_pay.changed` are in the Activity log, pay records hidden from managers. Test: `test/pages/activity.test.ts`, "contract records by role".
- [x] Contracts stay after the person leaves; the privacy notice and `docs/security.md` say what is stored, who sees it and how long. Tests: `test/pages/contracts.test.ts`, "a leaver's contract is kept"; `test/documents.test.ts`, "the privacy notice names contracts and pay".
- [x] `e2e/contracts.spec.ts`: "an owner gives a part-timer a contract and her week shows its hours", axe on Contract and its sheets; screenshots in `cmux-assets/browser/timesifier/TS-098a/`.

### TS-098b · Leave from the contract

Builder: an AI session on branch `ts-098b-leave-from-contract`, pull request #114. Decision 76; `research/contracts-model.md` section 9. Migration `0041_leave_from_contract`, kept at 0041 for the merge train to renumber. A day of the leave year no contract covers counts nothing, but for the days before a first contract, which count at the kind's allowance where the giver says the person worked here before it (decision 76).

- [x] The organisation's leave year starts on a chosen day (default 1 January), changed in Settings › Leave, and Time off shows balances for it. Tests: `test/leave/entitlement.test.ts`, "leave year"; `test/pages/time-off.test.ts`, "balance in the leave year"; `test/pages/settings-rules.test.ts`, "Settings › Leave: the leave year (TS-098b)".
- [x] A year's entitlement is `leave_days ÷ 5 × weekly hours`, by version and pro rata for the days it covers, rounded up to half an average day: 25 days on 22:30 a week is 112:30; a starter on 13 January gets the days left; a version change mid-year counts each part. Tests: `test/leave/entitlement.test.ts`, "entitlement" (the worked examples, gov.uk's starter example, and the properties that the year's sum never passes the full-year figure).
- [x] Balances are counted in minutes and shown in days where every working day is the same length. Tests: `test/leave/entitlement.test.ts`, "days or hours".
- [x] A contract sheet warns below 5.6 weeks. Tests: `test/contracts/contracts.test.ts`, "statutory floor", including "caps the floor at 28 days on a six-day week".
- [x] Carry-over up to `carry_over_days`, expiring as set; a negative balance carries in full. Tests: `test/leave/entitlement.test.ts`, "carry-over".
- [x] Owners and admins add adjustments with a reason; each is recorded; a manager is refused; the manager and the person read them. Tests: `test/pages/time-off.test.ts`, "adjustments by role"; kept after the person leaves and deleted with their last contract, `test/pages/contracts.test.ts`, "keeps a person's leave adjustments after they leave".
- [x] Leave after the last contract ends is refused with the sentence. Tests: `test/pages/time-off.test.ts`, "after the contract".
- [x] A person without a contract has exactly today's balances. Tests: `test/leave/entitlement.test.ts`, "no contract is today" (a property over random requests against main's `balance`); `test/pages/time-off.test.ts`, "no contract is today", on seeded data through `myLeave`.
- [x] The days before a first contract count as its giver answers, and a gap between contracts counts nothing; the Give sheet previews the balance, and so does a Give or Change that leaves a gap this leave year. Tests: `test/leave/entitlement.test.ts`, "continuity"; `test/pages/contracts.test.ts`, "the days before a first contract", "a gap between contracts".
- [x] The privacy notice and `docs/security.md` say what an adjustment holds, who sees it and how long it is kept. Tests: `test/claims.test.ts`, "the privacy notice says what every table holds", "Who sees what names every role".
- [x] `e2e/leave.spec.ts`: "Time off shows the leave year's balance from the contract", by keyboard through Settings › Leave, the Give question and its preview, the Contract page's balance and adjustment sheet, and Time off, with axe at 390px and 1280px in both schemes; screenshots in `cmux-assets/browser/timesifier/TS-098b/`.

### TS-098d · Cost rate from the contract

Builder: an AI session on branch `ts-098d-contract-cost`, pull request #126. Decision 84; `research/contracts-model.md` section 9. Migration `0046_contract_cost`, additive, after TS-098c-1's `0045_leave_kind_toil`, its snapshot made from 0045's; it fills nothing in, as nothing changes until a contract is edited and production had no contracts. A version writes the person's default cost rate from its day as a row of `rates` (`source_kind = 'contract'`), worked out once and rounded once; the employer on-cost is set on Profitability's Cost rates.

- [x] A version writes the person's default cost rate (`source_kind = 'contract'`) from its day: hourly × (1 + on-cost), daily ÷ the day's hours, yearly × (1 + on-cost) ÷ (52 × weekly hours), or the override; a change or an end leaves the days before it alone. Tests: `test/contracts/cost.test.ts`, each basis and "a property: a version never changes an earlier day's cost"; `test/pages/contracts.test.ts`, "writes the cost rate".
- [x] Rates shows it as from the contract, to read only; a manual default cost rate for that person is refused with the sentence while a contract sets one; project-person rates are unchanged; only owners and admins change the on-cost. Tests: `test/pages/report-views.test.ts`, "Cost rates from a contract".
- [x] The Contractors report and Profitability price time by it, per day, by version. Tests: `test/pages/contractors.test.ts`, "cost from the contract"; `test/pages/report-views.test.ts`, "prices Linus's time by the version of each day".
- [x] Managers never see a cost figure: a manager's Contract page and its data carry none, and the version's rate is in the organisation's own pay record. Tests: `test/pages/contracts.test.ts`, "writes the cost rate", "is written only by those who change contracts"; `test/pages/report-views.test.ts`, "sends a manager no cost figure".
- [x] `e2e/contract-cost.spec.ts`: "Cost rates shows a contract's rate as from the contract, to read only", the on-cost by keyboard, with axe at 390px and 1280px in both schemes on Cost rates, its on-cost sheet and the Change sheet; screenshots in `cmux-assets/browser/timesifier/TS-098d/`.

### TS-098c · Overtime terms and time off in lieu

Builder: an AI session in three stacked pull requests, each deployed before the next: #124 (`0045_leave_kind_toil`, alone), #127 (the code and `0047_toil_terms`, additive) and TS-098c-3 (`0048_toil_kind`, the kind for every organisation and its trigger). Decision 83; `research/contracts-model.md` section 9. Time off in lieu is worked out on every read, never stored.

- [ ] The migration that adds `toil` to `leave_kinds` ships alone first; every organisation gets the kind. Tests: `test/pages/time-off.test.ts`, "the toil kind exists"; `test/db/leave-tables.test.ts`, "the migration's statements run over a copy holding requests, and nothing is lost". _In TS-098c-3._
- [x] TOIL is earned per approved or locked day at the multiplier, and a reopened week takes it back. Tests: `test/leave/toil.test.ts`, "earned on approval", "earned on a day on or before the lock date", "taken back on reopening"; `test/pages/toil.test.ts`.
- [x] D2: half a day off and 8:00 worked with overtime allowed earns TOIL for 0:30 only; 4:00 worked earns none. Tests: `test/leave/toil.test.ts`, "D2 on a half day…", tracked through the Timesheet.
- [x] Rest-day multiplier on days not worked and public holidays (D8). Tests: `test/leave/toil.test.ts`, "rest day…".
- [x] A TOIL request larger than the balance less what waits is refused with the sentence; it follows notice in working days (D4) and approval (D5, D6). Tests: `test/pages/toil.test.ts`, "taking it" (four cases, approval refused once the balance has gone among them), and "Time off, by role" (owner, admin, Finance, manager, member, contractor, stranger).
- [x] Expiry, oldest first, and the cap, as question 3 decides, editable per contract; the daily job records what expired. Tests: `test/leave/toil.test.ts`, "expiry is oldest first", "holds no more than the cap…", the property earned = taken + expired + balance, "the daily job records what expired unused, once, as the system"; `test/scheduled/duties.test.ts`; the cap on Approvals, `test/pages/toil.test.ts`, "the cap on Approvals".
- [x] Profitability costs paid overtime at the multiplier and leaves unpaid and TOIL overtime as today. Tests: `test/reports/profitability.test.ts`, "overtime at its multiplier", and the same read from the database.
- [ ] Team and Approvals flag a 17-week average over 48 hours with no opt-out. _Moved to TS-153: regulation 4 averages (A + B) ÷ C, excluding leave, sickness and opt-out days and averaging a starter over their weeks, which dividing 17 weeks' time by 17 under-reports (`research/workforce/compliance.md` §3.2). The opt-out day stays on the contract (`opted_out_of_48_on`)._
- [x] The privacy notice and `docs/security.md` say what the contract's new terms hold, that the balance is not stored, and what `toil.expired` records.
- [ ] `e2e/leave.spec.ts`: "overtime approved becomes time off in lieu, and it is taken". _In TS-098c-3, once every organisation has the kind._ The Contract sheet's terms by keyboard are `e2e/contracts.spec.ts`. Screenshots in `cmux-assets/browser/timesifier/TS-098c/`.

### TS-049 · Notifications and reminders

Builder: an AI session on branch `ts-049-notifications`, pull request #102. Decisions 68 and 69. Migrations `0035_notifications` (renumbered from 0034 at merge; its snapshot follows `0034_codes_and_work_model` from TS-115a) and `0036_reminder_pass` (renumbered from 0037), additive, next to each other and in order; the SQL of neither changed. The bell is in the band beside the profile menu; My account › Notifications holds an email switch per kind. The reminders make at most 300 of an invocation's 1,000 D1 queries a run, every minute, from where the last stopped (decision 69); one Queue message per organisation is TS-049b's.

- [x] A notification is made for each event and each opens its page: a week submitted, to its deciders (D5, D6 and the fallback to owners and admins); a week approved, returned or reopened, to its person with the reason; a request for leave or extra work, to its deciders, and its decision to its person; what the system did at the lock date; a budget past its alert; and the reminders of the deadline, of weeks waiting and of a running timer, each in its person's zone, once in its period. Tests: `test/notifications/events.test.ts` ("a week submitted", "a week decided", "a request", "what the system does", "what nobody is told", role by role with a stranger), `test/notifications/reminders.test.ts` (London, Tokyo and Los Angeles; once in a period; nobody on leave), `test/pages/money-rules.test.ts` ("a budget's alert"); its link followed in `e2e/notifications.spec.ts`.
- [x] An owner, admin or manager asks one person, or everyone listed, to submit from Approvals › Not submitted: "Remind" on a row and "Remind all", each with a confirmation; only those the asker decides for, once the week has ended, once a day for each week. Two Reminds of the same person on the same day, from one decider or two, store one notification and send one email. Tests: `test/notifications/events.test.ts`, "asked to submit (Approvals › Not submitted)" (one person, pressed twice by two deciders, Remind all from a manager and an owner, a week still open, a person not the asker's, a member who decides nobody's).
- [x] The band shows the number unread on the bell; opening the bell marks everything read and the count goes to 0; an item, reached with Tab, follows its link; Escape gives the focus back. The band stays 80px with the bell in it (TS-123). Tests: `test/notifications/events.test.ts`, "the bell's list" (the person's own, in their organisation alone; a stranger's post marks nothing); `test/organisations/request-memo.test.ts` (one read of the count a page); `e2e/notifications.spec.ts` (keyboard and axe at 390 and 1280 px, light and dark).
- [x] A person turns each kind's email on or off in My account › Notifications, for themselves in every organisation; a kind for deciders or budgets is offered only to those who can receive it; a kind turned off still shows in the bell. Tests: `test/notifications/choices.test.ts`, `test/notifications/mail.test.ts` ("is not sent when its person turned the kind off"), `test/platform/personal-data.test.ts` (the choices in the export); `e2e/notifications.spec.ts` (a switch by keyboard, kept on reload).
- [x] Emails: at most 100 a run, oldest first; one more than a day old is never sent; the first that fails stops the run. Notifications are kept 90 days, and the privacy notice and `/security` say so. Tests: `test/notifications/mail.test.ts`, `test/claims.test.ts` ("the security page says how long each thing is kept").
- [x] A run of the reminders reads only organisations with a timer running, a week waiting (the partial index `periods_submitted_idx`) or a deadline due within 25 hours; with nothing to do it is five queries, and a minute whose hour's pass is finished is one, however many organisations there are. Test: `test/notifications/reminders.test.ts`, "the hourly run's reads (decision 69)" (each set from its partial index, by the query plan).
- [x] A run makes at most 300 of the invocation's 1,000 D1 queries (`REMINDER_QUERIES_PER_RUN`), counted as D1 counts them and refused past the share, and goes last in its invocation; it stops cleanly when its share is spent, and the runs of the following minutes go on from where it stopped, each reminder once. Reminders are due at or after their moment, so one a run did not reach is still sent in its period. The pass's lease runs out after two minutes, so a run that dies holding it blocks nothing, and two runs at once never check the same item. Tests: `test/notifications/reminders-pass.test.ts` ("a run's share of the invocation's queries": six timers with a share of 60; "a reminder a run did not reach": a timer past its hours at 15:30 sent at 17:30 when the 16:00 run had no room, the deadline's at 09:40, weeks waiting at 19:30; "the pass's lease": taken over once run out, one of two runs at once, a run that lost it writes nothing).
- [x] Each scheduled duty, in every cron, runs on its own: one that fails is logged and the others still run, auto-lock, the lock date and billing before the reminders. Test: `test/scheduled/duties.test.ts`.
- [x] Browser spec `e2e/notifications.spec.ts`; screenshots in `cmux-assets/browser/timesifier/TS-049/`. A section reached by its anchor now keeps its rule in view below the band (`Section`, `app/shell/PageHeading.tsx`).
- [x] typecheck, lint and tests pass in the pipeline: run 45315964640 on `90f52a9` (the budgeted reminders, with TS-125 merged in), every job green on its first attempt; the final head's run, after TS-126 was merged in and the share set at 300, is named on the pull request.

### TS-126 · Export everything

Builder: an AI session on branch `ts-126-export-everything`, pull request #105. Closes gap 18 of `research/corporate-readiness.md`: one ZIP of every table the organisation owns, plus receipts and logos. Decision 71. Migration `0033_organisation_exports`, after #100's 0033 and #102's 0034; renumbered at merge. With #102 (TS-049, the bell) merged, TS-126b tells the owner in the bell too.

- [x] An owner asks for one ZIP of everything on Workspace settings › Export everything; it holds every table of the organisation as CSV, its receipts and logo, and `manifest.json` whose counts are the files' (`test/exports/export-everything.test.ts`, "holds every table of the organisation as CSV, its receipts and logo, and a manifest whose counts are the files'").
- [x] It holds nothing of another organisation, and a former member by id alone (`test/exports/export-everything.test.ts`, "holds no row, receipt or name of another organisation", "names a former member's rows by their id alone, as the export of all time does").
- [x] It leaves out the secrets that sign in or prove a link (`WITHHELD_COLUMNS`; `test/exports/export-everything.test.ts`, "holds every table…", which reads each table's header).
- [x] A job of steps into one R2 multipart upload under `org/<id>/exports/`, each step stopped at 15 s or 400 calls, parts of exactly 5 MiB, its place kept between steps (`test/exports/export-everything.test.ts`, "pages each table by id across page boundaries, splits a table into files, and loses or repeats no row", "keeps its place between steps, uploads parts of 5 MiB as it goes, and makes one ZIP of them").
- [x] The every-minute trigger advances it; a lease holds a step against a second; three failures in a row fail it (`test/exports/export-everything.test.ts`, "holds a step against a second one, and the trigger steps the oldest export free of one", "runs a failed step again from where the last one ended, and fails the export after three in a row").
- [x] One at a time; a new one replaces the last (`test/exports/export-everything.test.ts`, "lets one export be made at a time, and a new one replaces the last", "tells an owner asking while one is being made that it is").
- [x] ZIP64 past 4 GiB or 65,535 files (`test/exports/export-everything.test.ts`, "writes a file's place past 4 GiB in its extra field", "writes ZIP64's end record and locator past 65,535 files or 4 GiB, and not before").
- [x] Owners alone: the page, the action and the download are 404 to an admin, Finance, a manager, a member, a contractor and a stranger (`test/exports/export-everything.test.ts`, "who may export"; `test/pages/finance.test.ts`; `test/pages/isolation.test.ts`; `test/action-validation.test.ts`).
- [x] Each request, export made or failed, download and deletion is an activity record (`test/exports/export-everything.test.ts`, "is recorded: asked for by its owner, made by the system", "who may export").
- [x] Expired after 7 days: the page says so and the download is 404, then the hourly trigger deletes its file and its row; it goes with its organisation (`test/exports/export-everything.test.ts`, "is expired and no longer offered, and the hourly trigger deletes its file and its row", "goes with its organisation, and no other organisation's").
- [x] The privacy notice names the email, the table and the 7 days; `/privacy`, `/security` and `/dpa` say R2 holds the exports, each for 7 days, from `R2_HOLDS` (`test/claims.test.ts`, "the notice names every email the application sends, and whom it goes to", "the pages say receipts, logos and exports are kept in the EU because their buckets have the EU jurisdiction", "the security page says how long each thing is kept from the constant that keeps it").
- [x] Decision 71, with Cloudflare's limits read again on 2026-11-24; `docs/architecture.md` and `docs/security.md` ("The export of everything").
- [x] Browser spec: an owner asks, sees it being made, then ready after the every-minute trigger's step, downloads it from the keyboard, sees it expire and the hourly trigger delete it; an admin is never shown it; axe at 390 and 1280 px, light and dark (`e2e/export-everything.spec.ts`); screenshots in `cmux-assets/browser/timesifier/TS-126/`.
- [x] TS-126b, pull request on branch `ts-126b-export-bell`: the notice is in the bell. Ready (`export-ready`) and not made (`export-failed`) are notifications for the owner who asked alone, leading to Workspace settings › Export everything; the every-minute sender sends the one email, on by default, and My account › Notifications has a switch for each, for owners; `tellOwner`'s direct email is gone. Decisions 68 and 71 have its note; the privacy notice names it among the notifications. Tests: `test/exports/export-everything.test.ts` ("telling the owner who asked"), `test/notifications/choices.test.ts`, `test/claims.test.ts`; `e2e/export-everything.spec.ts` sees it in the bell, with axe.
- [x] typecheck, lint, tests and the browser tests pass in the pipeline: run 45316350235, main push of #105 (`8739f662`), success.

### TS-115b · Work packages

Builder: an AI session on branch `ts-115b-work-packages`, pull request #110. Builds the owner's decision 2 of `research/projects-model.md`. Decision 73 is this card's. Migration `0038_work_packages` only adds: `work_packages`, `time_entries.work_package_id` and three triggers. Delivery managers are TS-115c's. It waits only on the owner's screenshots.

- [x] A project's work packages: code unique in the project whatever its case, name, days, open or closed, budget, billable, archived. Test: `test/projects/work-packages.test.ts` ("the database").
- [x] The database refuses an entry on another project's or organisation's work package, on insert and update, and a work package moving project. Test: `test/projects/work-packages.test.ts` ("the database").
- [x] While a project has an open work package, a new or changed entry names one, open and of that project, on track, the timer, a cell, a calendar slot, edit, copy, undo, the API and the import; a closed one takes no new time and keeps what it has; old entries are untouched. Test: `test/projects/work-packages.test.ts`.
- [x] The picker, the Week grid's rows, the Day view and the calendar name the work package. Tests: `test/timesheet/sheets.test.ts`, `test/projects/project-picker.test.ts`.
- [x] Projects › a project › Work packages: list, add, edit, close, reopen, archive, with budget progress equal to the sums. Test: `test/projects/work-packages.test.ts` ("budget progress and reports", "who manages work packages").
- [x] Reports group by work package, totals equal the entries, and the CSV has `work_package_code`; invoice lines carry the code. Tests: `test/projects/work-packages.test.ts`, `test/billing/overtime.test.ts`, `test/reports/report.test.ts`.
- [x] The API: `/work_packages`, `work_package_id` and `work_package` on entries; `docs/api.md` and `docs/openapi.yaml` kept in step. Tests: `test/projects/work-packages.test.ts` ("the API"), `test/integrations/api.test.ts`.
- [x] Owners, admins and the client's account managers manage them; Finance, managers, members and contractors 403, a stranger 404. Test: `test/projects/work-packages.test.ts`.
- [x] The privacy notice and `docs/security.md` say what is stored and who manages it. Test: `test/claims.test.ts`.
- [x] Browser specs with keyboard and axe at 390px and 1280px, light and dark, and screenshots in `cmux-assets/browser/timesifier/TS-115b/`. Test: `e2e/work-packages.spec.ts` (the picker, the Week grid, the Day view and the calendar, the Work packages tab as an owner, an admin, the client's account manager and a member, and an old entry edited).
- [x] typecheck, lint, tests and the browser tests pass in the pipeline.

### TS-115a · Codes, How you work, and who creates projects

Builder: an AI session on branch `ts-115a-codes`, pull request #100. Builds the owner's decisions 1 (codes), 5 (who creates projects) and 8 (How you work) of `research/projects-model.md`; work packages, project teams and the time share are later cards. Decisions 42 and 67 are this card's, and it amends decisions 25 and 65. Migration `0034_codes_and_work_model`, after #91's `0032_pins` and #105's `0033_organisation_exports`. It waits only on the owner's screenshots. Left over: dropping `clients_enabled` (Backlog, "Drop `clients_enabled` (after TS-115a)").

- [x] A client and a project each have an optional code, shown first wherever they appear (`ACME-001 · Website`): on the Timesheet and in the picker, which finds a project by its code or its client's, on Projects, Clients and a project's page, in Reports and their export, on invoices and estimates, and in the API and the import. Tests: `test/pages/codes-timesheet.test.ts`, `test/reports/codes.test.ts`, `test/billing/documents.test.ts`, `test/integrations/codes.test.ts`.
- [x] Two codes that differ only in capitals or in how the letters are written are the same in an organisation, archived ones included, and the unique index refuses the second even when two writes pass the check at once; another organisation may use it. Test: `test/pages/codes-unique.test.ts`.
- [x] An organisation may require a code on every project and give a pattern such as `PRJ-0001`, which numbers a project left without one, widening past its digits, by one statement, so two creations at once differ; creating, starting from an estimate and importing all number by it. Tests: `test/projects/pattern-codes.test.ts` ("gives two creations at once different numbers"), `test/integrations/codes.test.ts`.
- [x] How you work is asked on `/app/new` and changed by owners and admins on Workspace settings, between Client projects, Internal work and Both. Tests: `test/pages/app.test.ts` ("starts it working by %s, as the person chose"), `test/pages/settings.test.ts` ("the general settings: default time zone, week start and How you work").
- [x] Under Both a project with no client that bills nobody is a work code, grouped apart, with its own code rule that no pattern numbers. Tests: `test/pages/work-code-rule.test.ts`, `test/pages/codes-timesheet.test.ts` ("keeps work codes with the projects that have no client outside Both").
- [x] Under Internal work no page says "project" or "client"; the organisation's own term is said, with the article it takes ("Create an activity"). Tests: `test/pages/internal-words.test.ts`, `test/workspace/work-model.test.ts`, `test/pages/codes-timesheet.test.ts` ("the Timesheet under Internal work").
- [x] Under Internal work nothing says billable: not a project's page, Reports, nor Track time's task field. Tests: `test/pages/internal-billable.test.ts`; `e2e/codes.spec.ts`, "4. an Internal-work organisation's Timesheet says Work codes…" (no "Billable" with a task chosen) against "1. Track time's picker…" (says "Billable" under Both).
- [x] Under Internal work Clients is gone (404), and Invoices and Estimates stay while the organisation holds any invoice or estimate, to whoever saw them. Tests: `test/pages/destinations.test.ts` ("keeps Invoices and Estimates under Internal work while the organisation holds one, to whoever saw them"; "Clients, Invoices and Estimates are hidden and 404 for everyone under Internal work").
- [x] Whether it holds one adds no statement: two `EXISTS` in the statement that reads the organisation. Test: `test/organisations/keeps-billing.test.ts` ("adds no statement…").
- [x] Switching from Both to Internal work while holding invoices and estimates keeps each reachable, offers no new invoice, estimate, recurring invoice or retainer (nor Make invoice, Invoice funds or Uninvoiced's Invoice), refuses each on the server and stores nothing, and the hourly schedule issues none of its recurring invoices until it is back to Both. Test: `test/pages/internal-billing.test.ts`.
- [x] Owners, admins and a client's account managers create projects, an account manager only for their clients; nobody else is offered Create, and the server refuses them with 403. Tests: `test/pages/project-creators.test.ts` ("who creates projects (decision 42)"), `test/integrations/codes.test.ts` ("starting a project from an estimate").
- [x] Editing, archiving, restoring and Duplicate follow the same rule as creating a project for that client, on the page and at the server; a stranger gets 404. Test: `test/pages/project-creators.test.ts` ("who edits, archives and duplicates projects (decisions 42 and 65)").
- [x] A copy's code is never its source's: none, the pattern's next, or one typed that no other project has; a work code's copy follows the work codes' rule. Test: `test/pages/projects-duplicate.test.ts` ("the copy's code (TS-115a)").
- [x] The Code field's example is OPS-01 for a work code and anything under Internal work, and ACME-001 for a client project. Test: `e2e/codes.spec.ts` ("2. Create on Projects gives a client project's code as its example…", "4. …Projects page is Work codes…", "3. the account manager is offered Create…").
- [x] Migration 0034 makes an organisation with Clients on Client projects and one with Clients off Internal work called "Projects", and shows each what it was shown before, but the empty Invoices and Estimates of one with Clients off holding none. Test: `test/db/work-model-migration.test.ts`.
- [x] Each part works by the keyboard alone and axe finds nothing, at 390px and 1280px in light and dark; on `/app/new` each radio's ring is centred on its label's first line. Test: `e2e/codes.spec.ts`.
- [ ] The owner has accepted the screenshots at 390px and 1280px in both colour schemes, in `cmux-assets/browser/timesifier/TS-115a/`.

### TS-108 · Company onboarding

Builder: an AI session on branch `ts-108-onboarding`, pull request #106. An owner or admin invites many people at once, or imports them from a CSV with a dry run and a revert. Decision 72 is this card's. Migration `0037_people_import` (renumbered from 0036 at merge, after #102's `0036_reminder_pass`) only adds: `people_imports` and `invitation_plans`; `import_jobs` and the time import are untouched.

- [x] Invite many on Invitations: up to 200 addresses with one role and team, the seats left shown, members, waiting invitations and repeats reported and not sent. Tests: `test/organisations/onboarding.test.ts` ("Invite many"); `e2e/onboarding.spec.ts`.
- [x] Import people from a CSV: a dry run with each row's outcome, Invite, Discard, earlier imports and Revert at any age, people who joined staying. Team, manager, schedule from a start date and name applied when each person accepts. Tests: `test/organisations/onboarding.test.ts` ("importing people from a CSV"); `e2e/onboarding.spec.ts`.
- [x] One D1 batch per send through `insertMany`; the bulk cap at the plan's seats, never under 20; emails 40 a minute within the shared 1,000 a day. Tests: the 500-row and cap tests in `test/organisations/onboarding.test.ts`.
- [x] The privacy notice (24 November 2026) and `docs/security.md` describe `invitation_plans` and `people_imports`. Test: `test/claims.test.ts`.

### TS-122 · The rest of the Harvest sweep

Builder: an AI session on branch `ts-122-sweep-rest`, pull request #91. Builds S2-07, S2-06, S2-12 and S2-09 of `research/harvest-sweep-2.md`'s top 15; S2-14, S2-13 and S2-10 are built on a branch of their own, and S2-08 (Team's week as a capacity table) waits for #84. Decision 65 is this card's. Migration `0033_pins`, renumbered at merge. Team's change is kept small, as #84 changes the same page: a pinned person is put first before #84's paging takes its page.

- [x] S2-07 · Projects shows each budget's progress for the current period, from the project page's own sums (`projectBudgets` and `budgetShownTo`): "62% of 40:00 · 15:12 left", a 4px bar, and a Sort field with "Nearest budget limit". Hours budgets go to those who oversee the work, fees budgets only to those who see rates. A budget past its alert says so in words, with no warning colour (decision 65). Tests: `test/pages/projects-budget.test.ts` (each role and stranger, the property test against the project page, the order); `e2e/sweep-rest.spec.ts`.
- [x] S2-06 · Duplicate a project from the row's Actions or from the project page: its client, settings, budget and lines, tasks, tags and rates, never its time, expenses or dates, offered as "<name> (copy)", logged as "Duplicated from" its source. Owners and admins alone; nobody else is offered it, and the server answers 403 (decision 65). Tests: `test/pages/projects-duplicate.test.ts` (copy contents, Activity, name clash, another organisation's project, owner and admin copy, Finance, manager, member and contractor refused, stranger, offered name); `e2e/sweep-rest.spec.ts`.
- [x] S2-12 · Once a week has closed, Approvals' empty Pending says "Nothing is waiting for you this week. 3 people have not submitted: Grace Hopper, Linus Torvalds and Mona Lisa." with "Show them" opening `?status=not-submitted`: the people the viewer decides, whole-week leave left out, the first four named past five. Tests: `test/pages/approvals-not-submitted.test.ts` (owner, admin, manager, whole-week leave, an open week, Finance, member, contractor and stranger, the sentence); `e2e/sweep-rest.spec.ts`.
- [x] S2-09 · Pin and Unpin in the row Actions of Projects and of Team's This week, for the person alone: pinned projects head Projects under "Pinned" and Track time's picker above Recent, pinned people head This week. The table `pins` (migration `0033_pins`, decision 65) loses a pin when the pinner or the pinned person leaves, or the project goes. By keyboard, the row's Actions keeps the focus after it moves. Tests: `test/pages/pins.test.ts` (each role and stranger on Projects and the picker, owner, admin and manager on Team, Finance, member, contractor and stranger refused, leaving, the check), `test/projects/project-picker.test.ts`; `e2e/sweep-rest.spec.ts`.
- [x] Browser spec `e2e/sweep-rest.spec.ts`: each item by keyboard, scanned with axe, at 390 and 1280 px, light and dark; screenshots in `cmux-assets/browser/timesifier/TS-122/`.

### TS-123 · The sweep's small feel details

Builder: an AI session on branch `ts-123-sweep-feel`. From `research/harvest-sweep-2.md`, S2-14, S2-13 and S2-10; decision 66. No migration. In review: the pull request against `main`.

- [x] **1. Where today is (S2-14).** The Day, Week and Calendar steppers, the day picker, the Day view's heading, the Track time sheet's date and History lead with Yesterday, Today, Tomorrow, Last/This/Next week or Last/This/Next month, in the person's zone, the dates kept beneath for every reader (`nearWord`; `test/time/format.test.ts`, "the word a period leads with", over Tokyo, London and Los Angeles across a week's end and both changes of the clocks; `test/pages/sweep-feel.test.ts`, "S2-14", per role and a stranger's 404).
- [x] **2. An unavailable action says why (S2-13).** "Copy last week with hours" and the Day view's copy are there when they cannot be used: `isUnavailable`, `aria-disabled`, kept in the focus order, described by their reason (`copyWeekRefusal`, `copyRefusal`; `test/pages/sweep-feel.test.ts`, "S2-13", per role, the week and day yet to come, and a stranger's 404; `test/pages/timesheet.test.ts`, "with nothing tracked").
- [x] **3. The menu tucks away (S2-10).** "Hide menu" in the band from 600px, or Ctrl+\ / ⌘\, folds the column to a 72px strip that keeps a running timer stoppable; the page's column takes the page's width; kept per browser in `__Host-menu`, read on the server; a form that works without script (`/app/<slug>/menu`); 200ms on `motion-safe:` only; the focus on a link that leaves goes to the toggle (`test/pages/sweep-feel.test.ts`, "S2-10", per role, the way back kept inside the organisation, and a stranger's 404; `test/action-validation.test.ts`).
- [x] **4. Decision 66**, `docs/design-system.md`, `docs/navigation.md`, `docs/security.md` ("The menu cookie").
- [x] **5. Browser spec.** Keyboard and axe at 390 and 1280px in both schemes; the strip's 72px and the wider column at 1280px, a reload that arrives hidden, a timer stopped from the strip, the shortcut and the focus, and no transition with reduced motion (`e2e/sweep-feel.spec.ts`); screenshots in `cmux-assets/browser/timesifier/TS-123/`.
- [x] typecheck, lint, tests and the browser tests pass in the pipeline: run 45302911856, main push of #93 (`94d2a502`), success.

### TS-125 · Team's week as a capacity table

Builder: an AI session on branch `ts-125-capacity`. S2-08 of `research/harvest-sweep-2.md`, the last of its top 15; decision 70. No migration. In review: pull request #104.

- [x] **1. The table.** Each person on This week has their logged time (overtime apart), the time expected of them from their schedule less public holidays and approved leave, a bar of logged against expected with leave hatched and the time over in the error colour, and "3:45 under · 89% of capacity" in words; a headline "103:30 of 198:45 expected" leads (`test/pages/capacity.test.ts`, "gives each person their week's expected hours, logged hours, and where they stand", "draws each week as a meter that reads out its figures, leave hatched, overtime past the end", "takes a public holiday off everyone's week, part time or not").
- [x] **2. The headline equals the sum of the rows, and each row's expected equals Reports' for that person and week** (`test/pages/capacity.test.ts`, "leads with a headline that is the sum of the rows, each row's expected the same as Reports'").
- [x] **3. Leave shortens the expected week by its hours** (half a day: 33:45 expected, 3:45 hatched; `test/pages/capacity.test.ts`, "gives each person…" and "draws each week as a meter…").
- [x] **4. Sorted by Name, Most logged, Most of capacity and Most remaining, in `?sort=`**, kept by the week's arrows, the pages and the search; "Most remaining" is expected − logged, most first (`test/pages/capacity.test.ts`, "order by name, logged, share and remaining, ties kept by name", "orders the people by each key, kept in the address").
- [x] **5. Who sees whom as before**: owner and admin everybody, a manager their teams' people, Finance, member, contractor and stranger 404 (`test/pages/capacity.test.ts`, "who sees whom").
- [x] **6. #84's paging and #91's pins together**: everyone the search keeps is ordered before the page of 50 is taken, the pinned first on page 1 (`test/pages/capacity.test.ts`, "sorts all of them before taking a page, the pins first on page 1").
- [x] **7. The figures are #84's SQL sums**: one `SUM … GROUP BY user_id` for the rows, the order and the total, no entry read row by row, the same statements for any order or page (`test/pages/capacity.test.ts`, "adds up everyone's week in SQL, however many pages or whatever order"; `test/organisations/request-memo.test.ts`, Team 36 → 35 statements).
- [x] **8. Decision 70**, `docs/architecture.md`, `docs/navigation.md`.
- [x] **9. Browser spec.** Keyboard Sort and the week's arrows, axe at 390 and 1280 px in both schemes (`e2e/capacity.spec.ts`); screenshots in `cmux-assets/browser/timesifier/TS-125/`.
- [x] typecheck, lint, tests and the browser tests pass in the pipeline: run 45312301673, main push of #104 (`cb147a28`), success.

### TS-106 · Buyer pages

Builder: AI session on branch `ts-106-buyer-pages`. In review: the pull request against `main`. No migration. Spec: `research/corporate/cards.md`, TS-106, built to the owner's answers 8, 9 and 10 of 23 November 2026. Decision 64.

- [x] `/features`: a section per capability (Time and the timer, Timesheets and approvals, Leave, Expenses and receipts, Invoices and estimates, Reports, Roles and the activity log, Integrations), each naming the destinations it is done in (`test/claims.test.ts`, "every capability on the features page is a destination of the application", "the features page counts and lists what the application holds").
- [x] Its drawings say "Example" (`e2e/buyer-pages.spec.ts`, "every drawing on the features page that shows a time says it is an example").
- [x] `/integrations`: the API, webhooks, calendar feeds, the CSV import and export, and the Xero CSV, with the code's own limits (`test/claims.test.ts`, "the integrations page states the limits the code enforces").
- [x] `/developers/api` is `docs/api.md`, drawn at build (`test/claims.test.ts`, "the published API reference is docs/api.md").
- [x] `/api/v1/openapi.yaml` answers without a token, and documents every API route and no other (`test/integrations/api.test.ts`, "the OpenAPI document is public", "documents every route the API answers"); `/work_days` added.
- [x] `/contact`: `mailto:hello@`, `privacy@` and `security@`, the company's details from its settings, no form, no promised time (`test/claims.test.ts`, "the contact page gives the company's details…").
- [x] `/pricing`: the plans and seats from `PLAN_DETAILS`, the prices from `PRICES`, GBP excluding VAT, free until payment opens with 30 days' notice, no badge (`test/claims.test.ts`, "the pricing page's seats are the plans' seats…").
- [x] Each line on `/pricing` names a built capability; company sign-in reads "Company sign-in, available soon" where no provider is configured, and names only the configured providers once one is (`test/claims.test.ts`, "each line on the pricing page names a built capability…", "the pricing page's company sign-in is what this deployment offers…").
- [x] The terms' Price section says the same, from the same prices, in a new version of 23 November 2026 (`test/documents.test.ts`, "the terms' Price section says what the pricing page says").
- [x] The band leads to Features and Pricing; the foot groups Notices, Product and Company; every page is in the sitemap with its canonical link and description (`e2e/buyer-pages.spec.ts`; `test/claims.test.ts`, "the sitemap lists exactly the public pages…", "each public page names itself…"; `test/documents.test.ts`, the foot of every public page).
- [x] No accessibility violations at 390 and 1280px in both schemes, nothing runs off the side, nothing moves with reduced motion, pricing works without script (`e2e/buyer-pages.spec.ts`).
- [x] The owner approves the terms' new Price text (quoted in the pull request). _Approved: the owner's form answer, 23 Nov 2026._
- [x] The owner accepts the screenshots (`cmux-assets/browser/timesifier/TS-106/`). _Accepted: the owner's form answer, 23 Nov 2026._
- [x] **Owner (106a):** the Search Console Domain property verified by DNS TXT, the sitemap submitted, Bing imported from Search Console (steps in the pull request). _Done 2026-11-30: the Domain property is verified by DNS TXT; Google read https://timesifier.com/sitemap.xml, Success, 12 pages; Bing imported timesifier.com alone from Search Console, and its sitemap was submitted._

### TS-105 · Trust centre

Builder: AI sessions on branch `ts-105-trust`, pull request #86 (slices 105a–105c); slice 105d, the data processing agreement, on `ts-105-dpa`, pull request #90, stacked on it. The owner's answers of 23 November 2026 (`research/corporate/cards.md`, TS-105). No migration in #86; #90 adds migration 0029, which only adds columns. Decisions 59 and 60.

- [x] `/.well-known/security.txt` answers in plain text with one `Contact`, `Expires`, `Canonical`, `Policy` and `Preferred-Languages` (`test/trust.test.ts`, "security.txt has the fields RFC 9116 requires, once each").
- [x] Its `Expires` is within a year, and the test fails 30 days before it passes (`test/trust.test.ts`, "security.txt expires within a year and is renewed a month before").
- [x] Its `Policy` reaches `/security#reporting`, which names the same address (`test/trust.test.ts`, "its Policy is the security page's part on reporting…").
- [x] `/accessibility` states WCAG 2.2 AA, the browsers the tests use, read from `playwright.config.ts`, that no independent audit has been done, how to ask for help, and its date (`test/claims.test.ts`, "the accessibility statement names the browsers and the standard the tests use"); it passes axe at 390px and 1280px in both schemes (`e2e/documents.spec.ts`).
- [x] `/security` says where data lives in the same words as `/` and `/privacy` (`test/claims.test.ts`, the three location claims, now over `/security` as well).
- [x] Encryption at rest and in transit, and the secrets kept only as keyed hashes (`test/claims.test.ts`, "the security page's hashed secrets are the ones docs/security.md lists, and the code hashes them so").
- [x] Who sees what, through the notice's own component (`test/claims.test.ts`, "Who sees what names every role…", over both pages).
- [x] The activity log is only added to, and kept 730 days, by retention class since TS-150 (`test/claims.test.ts`, "the notice says activity records are deleted after the retention the daily job applies", over both pages).
- [x] Backups: any minute of the last 30 days, from `TIME_TRAVEL_DAYS`, and no restore claimed (`test/claims.test.ts`, "both pages state the restore window from one constant, and no restore is claimed until one is rehearsed").
- [x] How long each thing is kept, each from its constant, `SIGN_IN_DAYS` now one (`test/claims.test.ts`, "the security page says how long each thing is kept from the constant that keeps it").
- [x] Sub-processors from `SUB_PROCESSORS`, each with its agreement, the notice naming the same, and every binding in `wrangler.jsonc` belonging to one (`test/claims.test.ts`, "the sub-processors on /security are the ones the notice names…").
- [x] What is not done, and where to report a vulnerability (`test/claims.test.ts`, "the security page says what is not done, and where to report a vulnerability").
- [x] The ICO registration shows only from `OPERATOR_ICO_REFERENCE` (`test/documents.test.ts`, "the ICO reference is the setting's" and "without the setting, no page says anything of the ICO"; `scripts/deploy-config.test.ts`; `test/deployment.test.ts`).
- [x] The foot's notices gain Security and Accessibility; the sitemap lists both; a public page links only to public pages and to `OUTSIDE_LINKS`, each matched whole (`test/claims.test.ts`, "the sitemap lists exactly the public pages…"; `e2e/public-links.spec.ts`; `e2e/one-way-in.spec.ts`).
- [x] The owner accepts the screenshots of `/security` and `/accessibility` at 390px and 1280px, in both schemes (`cmux-assets/browser/timesifier/TS-105/`). _Accepted: the owner's form answer, 23 Nov 2026._
- [x] `/dpa` states the Article 28(3) terms, with its sub-processors from `SUB_PROCESSORS`, the 48-hour breach notice and the 30 days' notice of a new sub-processor from `BREACH_NOTICE_HOURS` and `SUB_PROCESSOR_NOTICE_DAYS`, and where the data is kept in the same words as the other pages (`test/claims.test.ts`, "the sub-processors on /security and /dpa…", "the data processing agreement gives the owner's notice periods from their constants", and the three location claims, now over `/dpa` as well); it passes axe at 390px and 1280px in both schemes, and its links all lead somewhere (`e2e/documents.spec.ts`, `e2e/public-links.spec.ts`).
- [x] The terms incorporate it, in "Processing your organisation's data"; a signed copy is on request; the foot's notices and the sitemap gain it (`test/documents.test.ts`).
- [x] The privacy notice's `#who-we-are` names each organisation the controller of its people's work data and the company its processor (`test/documents.test.ts`).
- [x] Creating an organisation says "By creating it you accept the terms and the data processing agreement for it", with both links, and is refused with `DPA_NOT_ACCEPTED` without the current version; the organisation keeps who accepted, when, and which version (`test/organisations/terms-acceptance.test.ts`, "creating an organisation").
- [x] An owner of an organisation that has not accepted this version is asked once, at the top of Workspace settings, until one owner accepts; nobody else is asked, every other role and a stranger is refused, and nothing waits on it (`test/organisations/terms-acceptance.test.ts`; `e2e/dpa-acceptance.spec.ts`, with axe at 390px and 1280px: a journey of the organisations', in a file of its own because it writes to the database and so runs with the seeded tests). Creating an organisation names both documents, each a link the keyboard reaches before the action (`e2e/organisations-keyboard.spec.ts`).
- [x] Each acceptance is a `dpa.accepted` record in the activity log, with the version (`test/organisations/terms-acceptance.test.ts`, "the activity log").
- [x] The owner approves the text of `/dpa` before it goes live. _Approved: the owner's form answer, 23 Nov 2026._
- [x] The owner accepts the screenshots of `/dpa` and of the ask in Settings at 390px and 1280px, in both schemes (`cmux-assets/browser/timesifier/TS-105/`). _Accepted: the owner's form answer, 23 Nov 2026._
- [x] typecheck, lint and tests pass in the pipeline: runs 45281138549 (#86, `0ba68b02`) and 45283973658 (#90, `963fc64e`), main pushes, success.

### TS-107 · Monitoring and status

Branch `ts-107-monitoring`. Decision 61; `docs/operations.md`. Status repository: https://github.com/ayoinc/timesifier-status.

- [x] `GET` or `HEAD` `/health` answers `200 {"status":"ok","database":"ok","files":"ok"}` when D1 and R2 answer. _`test/health.test.ts`, "health answers ok when the database and the files answer"._
- [x] Otherwise `503`, naming the part that failed and nothing more. _Same file, "health answers 503 naming the part that failed: the database" and "…: the files"._
- [x] It reads no row, writes nothing, sets no cookie and is `no-store`. _Same file, "reads no row and writes nothing…" and the first test._
- [x] A second check within 30 seconds reaches neither D1 nor R2. _Same file, "a second check within 30 seconds reaches neither D1 nor R2"._
- [x] `scripts/smoke.sh` requires `/health` to answer `200 ok` after every deploy. _The script; it runs in CI after each preview and production deploy._
- [x] The status repository checks `/health` and the four public pages every 5 minutes on `GITHUB_TOKEN`, and an outage opens an issue. _Its Uptime CI runs; issue #1 opened while `/health` did not exist yet in production._
- [x] The footer links to the status page under Company, through `OUTSIDE_LINKS`: since 2026-11-30 the link goes to https://status.timesifier.com/. _`test/claims.test.ts`, "the sitemap lists exactly the public pages…"; `e2e/browser-errors.spec.ts`, "links to the status page under Company", at 390 and 1280 px with axe._
- [x] An uncaught error sends exactly one report, of exactly `kind`, `name`, `route`, `frame`, `release` and `time`, holding neither the address nor the message. _`e2e/browser-errors.spec.ts`, "sends exactly one report per distinct error…"._
- [x] The handler logs one line and never reads the session. It answers 204, or 400 to a body over the limit or anything not in the schema. _`test/browser-errors.test.ts`._
- [x] Above 20 a minute from one client, nothing more is logged. _Same file, "logs at most 20 reports a minute from one client…"._
- [x] A CSP report keeps only the four fields. _Same file, "keeps only the directive, the blocked origin, the script and the line"._
- [x] Every response carries `Reporting-Endpoints` and a CSP with `report-to csp`. _`test/browser-policy.test.ts`; `public/_headers`._
- [x] The privacy notice names the report's fields from the same constants. _`test/claims.test.ts`, "the notice names exactly the fields a browser error report carries"._
- [x] Owner: the DNS record `status` → `ayoinc.github.io`, then Enforce HTTPS (`docs/operations.md`). Done and checked on 30 November 2026: `elias.ns.cloudflare.com` answers a CNAME to `ayoinc.github.io`, Pages has `https_enforced=true` with a certificate to 2027-02-25, and `https://status.timesifier.com/` answers `200`.
- [ ] Owner: UptimeRobot's two monitors and the drill, with its date (`docs/operations.md`).
- [ ] Owner: the four Cloudflare Monitors and the drill, with its date (`docs/operations.md`).
- [x] Owner accepted the footer and notice screenshots (`cmux-assets/browser/timesifier/TS-107/`): the owner's form, about 10:45 UTC on 2026-11-23, "Screenshots accepted".

### TS-109 · Email domain

Branch `ts-107-status-link`. `docs/operations.md`, "The domain's mail and certificate records"; decision 80 (#122).

- [x] DMARC reports: Cloudflare DMARC Management, `p=none` with `rua` to Cloudflare, on since 30 November 2026. _`dig +short TXT _dmarc.timesifier.com @elias.ns.cloudflare.com`._
- [x] CAA: `0 issue "letsencrypt.org"` and `0 iodef "mailto:security@timesifier.com"`, checked on 30 November 2026. _`dig +short CAA timesifier.com @elias.ns.cloudflare.com`._
- [x] DNSSEC signing on in Cloudflare since 30 November 2026 (key tag 2371, algorithm 13, digest type 2). _`dig +short DNSKEY timesifier.com @elias.ns.cloudflare.com`._
- [ ] Owner: the DS record at Namecheap. _`dig +short DS timesifier.com @a.gtld-servers.net` returns it; `dig +dnssec timesifier.com @1.1.1.1` shows `ad`._
- [ ] DMARC to `quarantine` after two weeks of reports reviewed with the owner (target 14 December 2026).
- [ ] DMARC to `reject` after that.
- [ ] BIMI: needs the `reject` policy and a square SVG logo.

### TS-104 · Company sign-in

Builder: AI sessions on branch `ts-104-company-sign-in`. From `research/corporate/cards.md` › TS-104 and the owner's answers 6 and 7 there. In review: pull request #89 against `main`; Google and Microsoft are offered only once the owner has created the two clients (steps in the pull request). Migration `0030_company_sign_in.sql`. Decisions 62 and 63 (entry 23 reads "Amended by 62"); `docs/security.md` (21 endpoints, company sign-in, the four provider settings). Slice 104d, SAML or OIDC per organisation, waits for a customer who asks (question 8).

**104a · Sign in with Google or Microsoft**

- [x] "Sign in with Google" and "Sign in with Microsoft" stand under the email field, each only where its client ID and secret are both set, so never on a preview (`test/auth/social.test.ts`, "appear only where the client is configured, each with its provider's mark", "a provider whose ID is set without its secret, or its secret without its ID, is not offered").
- [x] A button asks `POST /api/auth/sign-in/social` for the provider's address, carrying the state in a `__Host-` cookie; another provider, an ID token from the browser, extra scopes, a login hint or a return to another site are refused (same file, "answers with the provider's address, carrying the state, and sets the state cookie", "refuses …"); without the state cookie of the browser that asked, nobody is signed in ("without the state cookie of the browser that asked, signs nobody in").
- [x] Google signs a new person in, verified, and a returning one into the same account by Google's account id (same file, "signs a new person in, verified, with the Workspace domain on the session", "returns to the same account next time, by the account's id at Google"); any Google account may, a personal one with no domain on its session ("a personal Google account signs in, with no domain on the session").
- [x] A person made by code who signs in with Google at the same address lands in the same account (same file, "a person made by code who signs in with Google at the same address lands in the same account").
- [x] An address counts only when the provider vouches for it: one Google does not say is verified signs nobody in, makes nobody and links to nobody (same file, "an address Google does not say is verified …"); Microsoft links to a person made by code only on `xms_edov` or `email_verified`, and otherwise links to nothing and makes nobody ("links to a person made by code when Microsoft says the domain is verified", "an unverified Microsoft address links to nothing, and makes nobody"; the claims alone in "the rules, on the claims alone").
- [x] Microsoft takes work and school accounts only: a work account signs in with its tenant on the session ("signs a work account in, with its tenant on the session"); a personal account, by the personal tenant or with no tenant, is refused with words that point to the code and writes nothing; so is a token whose issuer is not its own tenant's ("a token whose issuer is not the tenant it names …", "Microsoft: `tid` is believed only from …"), and an account linked before is refused once it is in the personal tenant (same file, "refuses a personal account …", "an account linked before is refused once it is in the personal tenant"). Were the refusal bypassed, the user hook still writes nobody verified and links to nobody (`test/auth/social-unrefused.test.ts`).
- [x] No provider token is kept and no picture: the `accounts` row holds the provider and the account id, its tokens null (`test/auth/social.test.ts`, "no provider token is stored" for each provider, "keeps no picture from Google"); the privacy notice says so (`test/claims.test.ts`, "the notice says no token from Google or Microsoft is kept, as the account hooks make sure").
- [x] Every session records how it was made, `code`, `google` or `microsoft`, with Google's `hd` or Microsoft's `tid`; each sign-in in the history records its method (`test/auth/social.test.ts`, the sessions above; `test/platform/closed-account.test.ts`, "keeps each sign-in with the browser's kind, and nothing finer"), and the console's Sign-ins list says "with Microsoft" or "with a code" beside the device (`test/platform/console-accounts.test.ts`, "says beside each sign-in how it was made").
- [x] The callback answers with the security headers and a session cookie with every flag (`test/auth/social.test.ts`, "from %s carries the security headers, and a session cookie with every flag").
- [x] `POST /sign-in/social`, `GET /callback/google` and `GET /callback/microsoft` are offered, each with a rate-limit rule, 21 in all, and `docs/security.md` says 21 (`test/auth/endpoints.test.ts`, "are these 21 and no other").
- [x] The state cookie is in the privacy notice, six cookies in all (`test/claims.test.ts`, "signing in with Google or Microsoft sets no cookie the notice does not list", "the privacy notice lists every cookie the application sets, and counts them").
- [x] "Who else handles it" names Google and Microsoft, as learning that you signed in to Timesifier, only where this deployment offers them (`test/claims.test.ts`, "the notice names Google and Microsoft under who else handles it only where this deployment offers them").
- [x] Production is given a provider's client ID where its GitHub variable is set, a preview neither, and a malformed ID stops the deploy (`scripts/deploy-config.test.ts`, "gives production a provider's client ID where one is set, and a preview neither", "refuses GOOGLE_CLIENT_ID …", "refuses MICROSOFT_CLIENT_ID …"); the committed `wrangler.jsonc` names no client ("names no host, no key and no address of one …").

**104b · Require company sign-in**

- [x] Settings › Sign-in (`/app/<slug>/settings/sign-in`) opens for owners, with the domains section, and for admins, without it; it is a 404 to Finance, a manager, a member, a contractor, a stranger, and the owner of another organisation (`test/organisations/company-sign-in.test.ts`, "opens for an owner, with the domains section, and for an admin, without it", "is a 404 for Finance, a manager, a member, a contractor and a stranger, to open and to post", "is a 404 to the owner of another organisation …"; the role table in `test/pages/finance.test.ts`; `test/pages/isolation.test.ts`; `test/action-validation.test.ts`).
- [x] A change cannot lock out the person making it: an owner signed in by code may require Microsoft, since owners are exempt; an admin signed in by code may not; an admin signed in with Microsoft may, at their own tenant and not another; a provider this deployment does not offer cannot be required (same file, "an owner signed in by code may require Microsoft …", "an admin signed in by code cannot require Microsoft …", "an admin signed in with Microsoft may require it, at their own tenant and not another", "a provider this deployment does not offer cannot be required, and a tenant must be one").
- [x] With Microsoft required, a member signed in by code gets 403 on every page of Acme, its data and its forms, and the page reads "Acme asks you to sign in with Microsoft" with the one button, or says the deployment does not offer it (same file, "every page of Acme, its data and its forms answer a member signed in by code with 403", "the page says who asks, for which sign-in, and offers the one button", "where the deployment does not offer the provider, the page says so and has no button").
- [x] A membership is read only through the policy (`requireMembershipOf`; `test/organisations/membership.test.ts`); a policy naming a provider the code does not know is locked to the owners, not open (`test/organisations/company-sign-in.test.ts`, "a provider this code does not know locks Acme to its owners …", "the policy a row holds"); Settings › Sign-in says why to name a Workspace domain or tenant, and saves without one ("an owner may require Google at no Workspace domain, and the page says why to name one").
- [x] Every role but owner is held to it; a member signed in with Microsoft at the tenant gets in, at another tenant or with Google does not; a stranger and a member of another organisation get a 404 (same file, "each role but owner is held to it …", "a member signed in with Microsoft at the tenant opens it …", "tells a stranger, and a member of another organisation, nothing: a 404").
- [x] The emailed code still signs the member in to Timesifier and opens `/app` (same file, "still lets the member sign in to Timesifier by code, and open /app").
- [x] The organisation API is held to it, 403 `COMPANY_SIGN_IN_REQUIRED`; API tokens and calendar feeds keep working (same file, "holds the organisation API to it too …", "leaves API tokens and calendar feeds working: neither is a session").
- [x] Each change of policy is in the Activity log, before and after, and choosing the policy in force records nothing (same file, "is recorded in the Activity log, before and after", "choosing the policy already in force records nothing").

**104c · Verified domains**

- [x] An owner adds `acme.com` and is shown `_timesifier.acme.com TXT "timesifier-verification=<token>"`; Check looks it up over DNS over HTTPS and verifies the domain; a record with another token, or a failed lookup, verifies nothing (`test/organisations/domains.test.ts`, "shows the owner the TXT record to add, and Check finds it and verifies the domain", "a record with another token, or a lookup that fails, verifies nothing").
- [x] Free mail domains and names that are not domains are refused; a domain is added once to an organisation, and one another organisation has verified cannot be verified for a second (same file, "refuses a free mail domain, and a name that is not a domain", "adds a domain once to an organisation", "a domain another organisation has verified cannot be verified for a second: no squatting").
- [x] The daily job (`17 3 * * *`) re-checks every domain: the owners get one email after 7 days without the record, the domain is unverified after 14, a failed lookup counts toward both, and a record missing a second time is told of again (same file, "emails the owners once after 7 days without the record, and unverifies after 14", "failed lookups count toward unverifying …", "a record that goes missing a second time is told of again").
- [x] With joining on, a person whose verified address is at the domain sees "Join Acme" on `/app` and joins as a member; nobody joins while it is off, by an unverified address or at another domain; a full organisation is not joined and the person is told so; removing the domain ends joining by it (same file, "a person whose verified address is at the domain sees Join Acme and joins as a member", "nobody joins while joining is off …", "an organisation with no free seat is not joined …", "removing a domain ends joining by it").
- [x] Joining asks for fresh proof of the address, a code within 15 minutes, Google at the address's own Workspace domain, or Microsoft; a person removed is not offered Join until invited again; two people joining for the last seat cannot both have it; a domain whose record was last seen more than 48 hours ago is not joined by (same file, "proof of the address …", "a code session older than 15 minutes proves nothing now …", "a person removed from Acme is not offered Join …", "two people joining for the last seat …", "a verified domain whose record was last seen more than 48 hours ago is not joined by").
- [x] The domain actions are the owners' alone, and an owner of another organisation cannot reach Acme's domains (same file, "are the owners' alone …", "an owner of another organisation cannot reach Acme's domains through their own").
- [x] Deleting an organisation deletes its domains, and the notice says what the table holds (`test/claims.test.ts`, "deleting an organisation deletes everything in it …", "the privacy notice says what every table holds …").

**In the browser**

- [x] The sign-in page with both buttons, Settings › Sign-in, its domains section, and the "asks you to sign in" page pass axe at 390px and 1280px in both schemes (`e2e/company-sign-in.spec.ts`); screenshots in `cmux-assets/browser/timesifier/TS-104/`.
- [x] Follow-up, stacked on #89: the buttons read "Sign in with Google" and "Sign in with Microsoft" and carry each provider's own mark, inline, in the colours its branding guidelines fix for light and dark, as brand-mark tokens (decision 62, note of 2026-11-23); "Work or school account" stands under Microsoft's and describes it. Each mark is hidden from assistive technology; the marks appear only where the provider is configured (`test/auth/social.test.ts`, "appear only where the client is configured, each with its provider's mark"); each button's colours, light and dark, and Microsoft's description are checked in the browser (`e2e/company-sign-in.spec.ts`) and its words' contrast in `scripts/tokens.test.ts` ("brand marks"); screenshots `sign-in-logos-{390,1280}-{light,dark}.png`.
- [x] typecheck, lint and tests pass in the pipeline: run 45289708737, main push of #89 (`0d8830c1`), success. The follow-up #94's main push run 45292823662 failed on `e2e/billing.spec.ts:218` just after midnight UTC, the C1 clock failure (`research/time-dependent-tests.md`) that #101 pinned; #94 shipped with the next green deploy.

**The owner's**

- [ ] Creates the Google OAuth client and the Entra app registration (with the optional claims `email` and `xms_edov`), as the pull request lists.
- [ ] Sets the repository variables `GOOGLE_CLIENT_ID` and `MICROSOFT_CLIENT_ID`, and the secrets with `wrangler secret put GOOGLE_CLIENT_SECRET` and `MICROSOFT_CLIENT_SECRET`.
- [ ] Accepts the card.

### TS-103 · The public pages at their best

Builder: AI sessions on branch `ts-103-marketing`. The owner: "marketing on the side we'll beautify it". In review: the pull request against `main`; verifying the site in Google Search Console and Bing Webmaster Tools needs the owner (steps in the pull request). No migration. `docs/design-system.md` ("Pages outside the shell"), decision 43.

- [x] A section that runs the width of the page opens with its heading at the left and its lead at the right from 840px; the privacy section's photograph stays beside its facts while they are read (`SectionHead`, `app/routes/home.tsx`; screenshots in `cmux-assets/browser/timesifier/TS-103/`).
- [x] A section's opening words rise into place with the scrolling, by transform and opacity only, and stand still with reduced motion (`rise` in `app/landing/public.css`; `e2e/landing.spec.ts`, "with reduced motion asked for", and "nothing on the page moves when its images arrive").
- [x] "Start tracking" and "Sign in" have hover, focus and press states on the sheet, and give under the press where motion is allowed (`press` in `app/landing/public.css`; `e2e/auth-accessibility.spec.ts`, nothing transitions with reduced motion).
- [x] Text selected on the sheet shows, in both schemes (`.bg-sheet ::selection`).
- [x] The notices list their parts under the title, and each part's heading stays in the margin while it is read (`app/landing/Document.tsx`; `e2e/documents.spec.ts`).
- [x] The foot on a surface of its own: the lockup, the notices side by side on a phone, the credits in words (`SiteFooter`; `test/claims.test.ts`, "each photographer is named once").
- [x] Sign-in no longer shifts as Turnstile arrives: its empty frame is out of the flow until it asks the person something (`app/routes/auth/RobotCheck.tsx`; Lighthouse CLS 0.013 → 0).
- [x] `/sitemap.xml` lists exactly the public pages, which link only to one another; `robots.txt` is the application's and names it (`test/claims.test.ts`, "the sitemap lists exactly the public pages").
- [x] Every public page has a canonical link, its own `og:url` and a description, `/sign-in` included (`test/claims.test.ts`, "each public page names itself as its canonical address").
- [x] JSON-LD `Organization` (name, address, logo) and `SoftwareApplication`, no price and no rating (`test/claims.test.ts`, "the structured data parses"; `test/browser-policy.test.ts`).
- [x] Lighthouse 13.6.0 on the local production build, mobile, compressed as the edge sends it: 100 in performance, accessibility, best practices and SEO on all four pages; uncompressed, `vite preview` costs the home page 4 points of performance on `main` and here alike (table in the pull request).
- [x] The owner verifies the site in Google Search Console and Bing Webmaster Tools and submits the sitemap. _Done 2026-11-30: the Domain property is verified by DNS TXT; Google read https://timesifier.com/sitemap.xml, Success, 12 pages; Bing imported timesifier.com alone from Search Console, and its sitemap was submitted._

### TS-100 · The brand everywhere

Builder: AI sessions on branch `ts-100-brand`. Decided by the owner on 2026-11-12 (`docs/decisions.md` entry 38). Migration `0020_brand`; R2 binding `BRAND` (buckets `timesifier-brand` and `timesifier-brand-preview`, `eu`). In review: the pull request against `main`. The platform console's page for the platform brand is TS-099's.

- [x] **1. Every email shows a logo and fetches nothing.** Every message is built by `compose`; its images are attached inline as PNG or JPEG and named by Content-ID, so no `src` is an http(s) or data address; the platform's messages carry its logo and name, the sign-in code no link (`test/auth/email-frame.test.ts`, `test/auth/email.test.ts`, `test/brand/documents.test.ts` "every message the application sends", `test/organisations/invitations.test.ts`, `test/integrations/webhooks.test.ts`). The privacy notice says so, tied in `test/claims.test.ts`.
- [x] **2. Organisation first.** Invoice and estimate PDFs carry the organisation's logo on a band of its colour, name it as `/Author`, and say "Made with Timesifier" beside the mark at the foot of every page; the message that carries one leads with the organisation's logo, attached inline (the PNG drawn from an SVG, never the SVG), name and colour; the estimate's page leads with the organisation (`test/brand/documents.test.ts`, `test/brand/logo.test.ts` "where the logo is shown").
- [x] **3. Workspace settings › Brand.** Owners and admins upload, replace and remove a PNG, JPEG, WebP or SVG logo and set a colour; a member, Finance, a manager, a contractor and a stranger get 404 and nothing is stored; a file of the wrong kind, too large, too small or an SVG that could do more than draw is refused with why; a colour white words do not read on at 4.5 to 1 is refused; each change is `brand.changed` on the Activity log (`test/brand/logo.test.ts`, `test/brand/images.test.ts`).
- [x] **4. The logo in the product.** It stands in the band of every page for every member, at an address that changes with each upload; `/app/<slug>/logo` answers members only, `/estimate/<id>/<token>/logo` only with the estimate's own token (`test/brand/logo.test.ts`; the logo route has its row in the role table, `test/pages/finance.test.ts`, and is asked for by `test/pages/isolation.test.ts` and `test/auth/guard.test.ts` once the organisation has a logo, `NEEDS` in `test/routes.ts`).
- [x] **5. The platform brand.** `platform_brand` starts at what the product said before and equals the built-in brand; a change is validated field by field (header-safe sender name, one Reply-To, single lines, `#rrggbb`, PNGs of at most 64 KB and 16 to 1024 px) and every message then carries it (`test/brand/platform-brand.test.ts`).
- [x] **6. Deleting an organisation deletes its logos** in `BRAND` first; when a delete fails the organisation is kept and says so, and asking again finishes it (`test/brand/logo.test.ts` "deleting the organisation").
- [x] **7. Exports named for the organisation.** Internal exports are named for the organisation's name, slugged, and the day they were exported ("acme-co-time-2026-11-02-to-2026-11-08-exported-2026-11-13.csv"); the all-invoices ZIP carries an archive comment saying the same; the CSVs' contents are unchanged (`test/organisations/export-filename.test.ts`, `test/integrations/invoice-export.test.ts`, the export tests of Reports, Contractors, Activity, Xero and Integrations).
- [x] **8. Docs.** `docs/design-direction.md` ("The mark", "Email"), `docs/security.md` ("Email", "Organisation logos"), `docs/architecture.md` (R2, routes, tables), README bucket commands, decision 38.
- [x] **9. Browser spec.** Workspace settings › Brand by keyboard: a PNG uploaded and saved, a colour typed with its preview saying "Too light" then "Dark enough" before it is saved, the logo in the band on this page and the next, then removed; axe on the page and both sheets at 390px and 1280px in both schemes, with the band showing the logo (`e2e/brand.spec.ts`). An invoice PDF's first page and its email, and the sign-in code email, were seen at 1280px; the PDF's bold headings were measured in Helvetica's regular widths and stood past their column's edge, now measured in Helvetica-Bold's (`app/invoices/pdf.ts`; `test/billing/documents.test.ts` "ends a bold heading on its column's right edge").
- [x] typecheck, lint, tests and the browser tests pass in the pipeline: run 43461800109, main push of #64 (`ce4c9f51`), success.
- [ ] The buckets exist in production (owner).

### TS-084 · B3 · Leave in reports and capacity

Builder: an AI session on branch `ts-b2b-review`. In review: the pull request against `main`. Migration `0015_project_dates` adds project start and end dates, for fixed-fee spreading.

Depends on: TS-064, TS-061 (TS-042, B1), TS-014a.

- [x] Reports has a Leave view: allowance, taken, booked, pending and remaining per person and type for the leave year, with a CSV export of one row per person per type (`test/pages/report-views.test.ts`, "Leave balances": per role, and the CSV totals equal the screen).
- [x] A person's expected hours for a week are their capacity (B1) less approved leave and holidays in that week. Team's week shows "Expected", "Leave" and "Logged" (`test/pages/report-views.test.ts`, "Team's week": 3 days of leave in a 5-day week, 15:00 of 37:30).
- [ ] The research's ICS feed of approved leave is built by TS-089, which also carries entries.

### TS-074 · B11 · Sending, tax, payments and receivables

Depends on: TS-064, TS-073, TS-043 (the email ceiling).

Built with TS-073 on `ts-b2b-bill` (PR #46).

- [x] Organisation invoice settings: legal name, address, tax registration number, default payment terms (on receipt, Net 15/30/45/60, custom days), default notes, and up to two taxes (simple or compound). Per invoice: PO number, discount %, and per-line choice of taxes (tests with UK VAT 20% and a compound case). (`/invoices/settings`; `test/billing/documents.test.ts` "keeps the organisation's details…", "holds at most two taxes at once", "UK VAT at 20%…", "a compound tax is charged on the line plus its simple tax…")
- [x] Totals are computed in integer minor units with one documented rounding rule (round half up per tax line). Subtotal − discount + tax = total for random invoices (property test). (`app/money`; `test/billing/invoices.test.ts` "property: stored totals are app/money's, subtotal − discount + tax = total"; `test/money/money.test.ts`)
- [ ] Issuing turns draft into open and fixes the number, the issue date and the due date. An open invoice's lines cannot change; it can only be voided, which releases its entries, or credited (test). Built and tested except the credit note: issuing, the lines fixed by trigger, voiding that releases (`test/billing/invoices.test.ts` "an issued invoice's lines do not change", "is locked while on an invoice…"); a credit note is not built.
- [x] A PDF of the invoice is produced on the Worker, and its numbers equal the screen's (test comparing extracted text). (`app/invoices/pdf.ts`; `test/billing/documents.test.ts` "prints the numbers the page shows", GBP and de-DE EUR; `test/billing/invoices.test.ts` "the PDF")
- [x] Send by email to the client's billing contacts, with the PDF and a template subject and body holding the invoice variables. Every send is logged on the invoice's history (test against the email adapter). (`test/billing/documents.test.ts` "goes to each billing contact with the PDF, and is logged on the invoice's history")
- [x] Record a payment (date, amount, note); partial payments leave a balance; the payment can be deleted; part or all can be written off. Status is open, partly paid, paid or written off, from the payments (property test: balance = total − payments − write-offs ≥ 0). (`test/billing/invoices.test.ts` "payments and status"; `test/billing/receivables.test.ts` "property: balance = total − payments − write-offs ≥ 0…" and "the database refuses a payment beyond the balance, whoever writes it")
- [x] Reports: Invoiced, Payments received, and Receivables by age (current, 1–30, 31–60, 61–90, 90+ days overdue in the organisation's time zone), with CSV, for those who see rates (test). (`/invoices/reports?report=invoiced|payments|receivables` and `/invoices/reports/export`; `test/billing/receivables.test.ts` "buckets what is owed as current, 1–30, 31–60, 61–90 and 90+ days overdue on the organisation's day", Pacific/Auckland and London)
- [x] Optional late reminder per organisation: N days after due, then every M days, stopped by payment (test with a fake clock). (the hourly Cron Trigger and `scheduled` in `workers/app.ts`; `test/billing/schedule.test.ts`, called through the handler at a fixed `scheduledTime`: sent once, none for a paid invoice, nothing more on a second run)

### TS-062 · The calendar

Builder: an AI session on branch `ts-062-calendar`. It replaces the open parts of TS-039 (the month) and takes from TS-041 what a person's own calendar needs; the team's calendar and leave stay with TS-041 and TS-040. Asked for by the owner on 2026-11-11: "a week and … months where we can zoom in on the time", as Harvest's Timesheet has Day, Week and Calendar.

- [x] Timesheet has a third view, Calendar (`?view=calendar`), beside Day and Week; the address holds the scale (`scale=month`, the week by default), the day it is on (`date=`) and the week's zoom (`zoom=compact`, detailed by default), and an address it cannot read answers 400 (`test/timesheet/calendar.test.ts`, `test/pages/timesheet.test.ts`).
- [x] The week calendar shows the period's seven days from the organisation's week start on an hour axis, each entry a block from its start to its end, a running one growing live, each day's total at its column's head and the week's total; it opens scrolled to the working hours, an hour before the working day starts or at the earliest entry (`e2e/calendar.spec.ts`).
- [x] Zoom moves through month, week compact (the whole day fits, 24px an hour), week detailed (96px an hour: a 15-minute entry is a line of text) and the Day view, by one control or by `-` and `+`, and the zoom is kept in the address (browser test).
- [x] The month calendar shows the month's weeks from the organisation's week start, each day with its total and a bar of its share of the busiest day, today marked, the days outside the month muted, each week's total and the month's; a day opens the Day view and a week the week calendar (browser test). A week's total is the Week view's, the whole period, so a week that crosses the end of the month is counted whole in its row; the month's total counts its own days only.
- [x] Previous, Today and Next step by week or by month (browser test).
- [x] A block opens the entry's edit sheet (a running entry's, or one on a locked day, opens its Day view); an empty slot opens Track time with its start filled in, hours asked for, and the entry saved starts there (browser test; worker test of the action, a time the clocks skip refused).
- [x] Days the person may not change are marked "Submitted" and muted, and each day has a place for a status (`DayStatus`: a label, and whether the day is quiet and muted). Since TS-061 merged, it is filled from leave's `weekAway`: leave, a public holiday or "Not a working day", muted when nothing is expected that day (worker tests).
- [x] The calendar's day, week and month totals equal the Day and Week views' for the same days, for random sets of entries in London and Auckland and every week start (property test against `weekSheet` and `totalOf`); an entry belongs whole to the day it starts in, and one that crosses midnight is drawn in two parts, cut at midnight in the person's zone, on days of 23 and 25 hours too (property test that the parts cover each entry exactly).
- [x] Arrow keys move between days and along a day, Home and End to the ends, and Enter opens; each calendar is a table with one stop of Tab, its heads and cells labelled with the day, its total and its marks; nothing overflows the window at 390px (the week scrolls sideways inside its frame, opened at today); axe with WCAG 2.2 AA finds nothing at 390px and 1280px in both schemes (browser tests).
- [x] `docs/navigation.md` (the Timesheet row) describes the view.

Screenshots at 390px and 1280px in both schemes: `cmux-assets/browser/timesifier/TS-062/`. What is left is the owner's acceptance of them.

### TS-069 · B7 · Project budgets and alerts

Depends on: TS-064, TS-066, TS-067, TS-049.

The same branch and pull request as TS-066. A project's Settings tab sets the budget; Overview shows it.

- [x] A project has no budget, or a budget in total hours, hours per task, hours per person, total fees or fees per task, optionally resetting each calendar month in the organisation's time zone (`test/pages/money-rules.test.ts`, "a budget", one test per kind, and "a monthly budget": "starts again at the organisation's own midnight on the first of the month", in Auckland; `test/budgets/budget.test.ts`).
- [x] The project page shows spent, remaining and % for the budget's current period. Spent is the sum of entries (hours, or billable amount per TS-067) in that period (`test/pages/money-rules.test.ts`, "a budget's spent, for random entries (property)", over four zones, monthly and whole-project). A budget in fees is shown only to those who see rates ("a project's budget on its page"). A budget in hours is shown to those who see rates and to managers; a member is only warned.
- [x] The organisation chooses whether non-billable hours count against hour budgets (Workspace settings; `test/pages/money-rules.test.ts`, "non-billable counts against hour budgets until an owner or admin says not" and "of total hours counts every hour, the non-billable too unless the organisation says not").
- [ ] When spent first crosses the project's alert % (default 80) in a period, each manager of the project and each owner and admin gets one notification (TS-049) and at most one email. Crossing again in the same period sends nothing. The email is built and tested: once a period, to owners, admins and, for a budget in hours, the managers of those who tracked; a fees budget's to owners and admins (`test/pages/money-rules.test.ts`, "a budget's alert"). Not ticked (checked again by TS-092): the in-app notification is not built because Timesifier has no in-app notification surface yet (no notifications table, bell or inbox anywhere in `app/` or `migrations/`); the alert is sent by email only, and the in-app one comes with TS-049 (Notifications and reminders), in Backlog.
- [x] When "warn when over" is on, a person tracking to an over-budget project sees "This project is over budget" on the Track time sheet, and the entry still saves (`test/pages/money-rules.test.ts`, "the over-budget warning"; `e2e/money.spec.ts`, the keyboard test, which tracks to it after).

### Waiting on the owner's screenshots · the heading features and their Harvest parity

Merged and deployed on 2026-11-11: the Timesheet slice (TS-012a, TS-013, TS-012b, TS-046, TS-051, TS-052) in pull request #34, and TS-056 to TS-059 (`docs/harvest-comparison.md`, observed in Harvest's application with rea) in pull requests #38, #36 and #37, with the cards below. Each card's criteria and evidence stay on it; what is left for each is the owner's acceptance of its screenshots at 390px and 1280px in both schemes. Two departures from the Timesheet cards' texts, both from `docs/navigation.md`: the views are `?view=week` and `?view=history` on Timesheet's own address, not `/week`; the person's zone is set on My account, not Settings.

### TS-011a · Projects

Builder: an AI session on branch `ts-054-organize`, on TS-053's foundation, which made the table and the migration (`0006_heading_features`). In review: the pull request against `main`. Waiting on the owner for the screenshots.

**Routes:** `/app/:organisation/projects`, module `routes/app/projects.tsx`. Its loader lists the projects, active and archived. Its action takes the intents `create`, `rename`, `archive` and `restore`. The tab is kept in the address, `?show=archived`. `app/projects/projects.server.ts` holds `activeProjects` and `findActiveProject`, which the timer reads, and the writes.

**Who may** (the owner, 2026-11-11: every role manages projects)

| Action                                               | owner | admin | member |
| ---------------------------------------------------- | ----- | ----- | ------ |
| See the organisation's projects, active and archived | yes   | yes   | yes    |
| Create a project                                     | yes   | yes   | yes    |
| Rename a project                                     | yes   | yes   | yes    |
| Archive or restore a project                         | yes   | yes   | yes    |
| Delete a project                                     | no    | no    | no     |

- [x] A migration creates `projects`, and `projects` is in `tenantTables` (test: the scope of one organisation returns none of another's rows). _TS-053's `0006_heading_features`; `test/db/heading-tables.test.ts`._
- [x] `create` with a name of 1 to 120 characters after trimming stores one row and the list shows it. An empty name, a name of spaces and a name of 121 characters each answer 400 with the text "Enter a name of up to 120 characters." and store nothing. _`test/pages/projects.test.ts`, "create"._
- [x] A name is unique in its organisation ignoring case, archived projects included; the same name in another organisation is accepted. _`test/pages/projects.test.ts`, "refuses a name the organisation has in other letters, archived projects included", "accepts a name another organisation has"._
- [x] `rename` obeys both rules, and renaming "Design" to "DESIGN" is accepted. _`test/pages/projects.test.ts`, "rename"._
- [x] `archive` sets `archived_at`; the project leaves the default list and `activeProjects`, and appears under the tab "Archived". `restore` clears it. _`test/pages/projects.test.ts`, "archive and restore"; `e2e/organize.spec.ts`._
- [x] The action answers 400 to any other intent, and no request removes a `projects` row. _`test/pages/projects.test.ts`, "what the action takes"; `test/action-validation.test.ts`._
- [x] Every cell of the "Who may" table has a test through the real action, a manager's too. _`test/pages/projects.test.ts`, "who may"._
- [x] 404 for another organisation's page, and 404 with nothing changed for an action naming a project of another. _`test/pages/isolation.test.ts` (the route and its form); `test/pages/projects.test.ts`, "answers 404 to a project of another organisation"._
- [x] A new organisation has no projects. _`test/pages/projects.test.ts`, "a new organisation"._
- [x] With no projects the page shows "No projects yet", the sentence, and exactly one button, "Create project". _Same test._
- [x] A project can be created, renamed and archived with the keyboard alone. _`e2e/organize.spec.ts`, "a project is created, renamed and archived with the keyboard alone"._
- [x] axe with WCAG 2.2 AA reports no violations, empty and filled, at 390px and 1280px in both schemes. _`e2e/organize.spec.ts`, "Projects, empty and filled, its tabs and its sheets"._
- [ ] The pull request shows the page at 390px and 1280px in both schemes, and the owner has accepted the screenshots.

### TS-011b · Clients

Builder: an AI session on branch `ts-054-organize`. In review with TS-011a. Who sees Clients follows `docs/navigation.md`, which the owner approved after this card was written: owners and admins see and manage clients, and give a project its client; everybody else reads a project's client by its name on Projects and gets 404 at Clients. The organisation's switch (TS-048) hides Clients and every project's client from everyone.

- [x] A table `clients` (the columns of `projects`, with the same name rules) and a nullable `client_id` on `projects`. _TS-053's migration; `test/db/heading-tables.test.ts`._
- [x] Owners and admins can create, rename, archive and restore a client, see each client's projects, and give a project a client or none; a member and a manager get 404 for the page and every form, read a project's client on Projects, and cannot give one (403). _`test/pages/clients.test.ts`, "who may"; `test/pages/projects.test.ts`, "a project's client"._
- [x] Names are required, at most 120 characters, and unique within the organisation ignoring case, archived clients included. _`test/pages/clients.test.ts`, "names"._
- [x] An archived client is not offered when a project is created or edited, and its projects keep it, shown as "(archived client)". _`test/pages/projects.test.ts`, "an archived client is not offered, and the projects that have it keep it"; `test/pages/clients.test.ts`, "archiving a client keeps it on its projects"._
- [x] A client of another organisation is 404 to the actions and is never given to a project here. _`test/pages/clients.test.ts`; `test/pages/projects.test.ts`, "a client of another organisation is no client here"; `test/pages/isolation.test.ts`._
- [x] No accessibility violation, empty and filled, at 390px and 1280px in both schemes. _`e2e/organize.spec.ts`, "Clients and Workspace settings, with their sheets"._

### TS-048 · Workspace settings: general

Builder: an AI session on branch `ts-054-organize`. In review with TS-011a. General on Workspace settings holds the organisation's name (TS-009), its default time zone, the day its weeks start on, and the Clients switch; deletion stays below it.

- [ ] An admin or owner sets the organisation's default time zone and the day its week starts; members see the values and cannot change them (a test per role). _Not ticked. Met: owners and admins change both (`test/pages/settings.test.ts`, "the general settings"); a member and a manager get 404 for the page and every form, and nothing changes (same file). Left: Workspace settings is 404 to members (`docs/navigation.md`), so a member sees the values only through their effect: the week their Timesheet shows and their days' zone. Showing them on My account is the Timesheet slice's page._
- [ ] The week view and reports use the week start (test). _Not ticked. Met: the stored week start is the one `periodContaining` starts every period on, and the default zone is `zoneOfMember`'s for a person with none (`test/pages/settings.test.ts`). Left: the week view and reports are built on their own branches (TS-013, TS-014a), which read `membership.organisation.weekStartsOn`._
- [x] An admin or owner turns Clients off or on; off hides the Clients link and the client field everywhere and deletes nothing. _`test/pages/settings.test.ts`, "Clients off hides the link and 404s the page for everyone, and deletes nothing"; `test/pages/projects.test.ts`, "while Clients is off"; `test/pages/destinations.test.ts`; `e2e/organize.spec.ts`, "Clients turned off with the keyboard leaves the navigation, and its page is 404"._

### TS-038 · Teams and managers

Builder: an AI session on branch `ts-054-people`. Team > Teams (`/app/<slug>/team?show=teams`): an owner or admin creates, renames and deletes teams, adds and removes people, and makes a person a team's manager or ends it; a manager sees the teams they manage and changes nothing. `app/teams/teams.server.ts`; the route is `app/routes/app/team.tsx`. Who creates a team and names its manager, open for the owner, is built as proposed: an owner or admin, never the manager.

- [x] A team belongs to one organisation: the scope of one organisation returns none of another's teams (test). _`test/pages/team.test.ts`, "does not reach another organisation's team"; `test/pages/isolation.test.ts` posts to Team from another organisation and gets 404._
- [x] A member of an organisation is in none, one or several of its teams. Adding a person who is not a member of the organisation is refused (test). _`test/pages/team.test.ts`, "an owner adds people, marks a manager, and takes people out"._
- [ ] `manager` is a role a person holds for one team, between admin and member. The permission table in `docs/security.md`, "Roles", gains its rows, and a test covers every cell. _Not ticked. Met: the destinations table and `access.ts` rules (TS-053) with `test/organisations/access.test.ts`; the team-management rule in `docs/security.md`, and a manager's refusal for each change in `test/pages/team.test.ts`, "a manager sees the teams they manage and changes nothing". Left: the "Roles" table of the Better Auth endpoints has no manager column; a manager holds the role of a member there._
- [ ] A manager sees and exports the entries of the members of the teams they manage, and nobody else's (test with two teams). _Not ticked. Met for seeing: `test/pages/team.test.ts`, "shows a manager only the members of the teams they manage". Left: the export is the Reports slice's (TS-014b)._
- [x] A manager cannot change another person's entry (test). _`mayChangeTimeOf` in `test/organisations/access.test.ts`; a person's week on Team is read-only (`test/pages/team.test.ts`, "opens one person's week to read")._
- [x] Taking a person out of a team, or ending their time as its manager, takes effect on their next request (test). _`test/pages/team.test.ts`, "an owner adds people, marks a manager, and takes people out": the next request is 404._

### TS-045 · Team: this week, members and invitations

Builder: an AI session on branch `ts-054-people`. `app/routes/app/team.tsx` with `app/teams/week.server.ts`; Members and Invitations carry the tabs (`app/teams/TeamTabs.tsx`).

- [ ] Team > This week lists, for one week with arrows to earlier ones, each person the viewer may see: hours logged against their expected hours from TS-061 (which replaced TS-042), whether a timer is running, and the period's submission status (test). _Not ticked. Met: hours, running timer, status, arrows (`test/pages/team.test.ts`, "shows each visible person's hours, running timer and status"; `e2e/people.spec.ts`). Left: expected hours come with TS-061, in review._
- [x] A manager sees the members of the teams they manage, an admin or owner everyone; a member sees no Team link and gets 404 at its address (a test per role). _`test/pages/team.test.ts`, "shows a manager only…", "is not there for a member"; `test/pages/destinations.test.ts`._
- [x] Opening a person shows their Week view, read-only; nothing on it can change their entries (test). _`test/pages/team.test.ts`, "opens one person's week to read, and nobody else's"; `e2e/people.spec.ts`._
- [x] Members and Invitations move from Settings to tabs of Team, with the same rules and tests as TS-009; the old addresses redirect (test). _`test/pages/team.test.ts`, "links the tabs"; `test/pages/members.test.ts`; `e2e/organisations-keyboard.spec.ts`; the redirect is TS-053's (`test/pages/isolation.test.ts`)._

### TS-047 · Approvals

Builder: an AI session on branch `ts-054-people`. `app/routes/app/approvals.tsx` with `app/approvals/approvals.server.ts`; the count is on the link through the organisation's loader and `Navigation`'s `counts`. A decision goes through `statusAfter` and writes the period and its `period_events` row in one batch.

- [x] A manager sees submitted periods of their team's members; an admin or owner sees everyone's; a member sees no Approvals link and gets 404 at its address (a test per role). _`test/pages/approvals.test.ts`, "sees and decides only their teams' people", "is not there for a member"; `test/pages/destinations.test.ts`._
- [x] Approvals shows one period at a time with Previous and Next, in tabs Pending, Not submitted and Decided; the link shows the number pending (test). _`test/pages/approvals.test.ts`, "shows a period's pending, not submitted and decided people", "puts the pending count on the Approvals link"; `e2e/people.spec.ts`._
- [x] Approve one, or all pending on the page, or return with a comment of at most 500 characters; each decision is recorded with who and when (tests). _`test/pages/approvals.test.ts`, "approve writes the status and an event in one go", "approve all…", "return needs a comment"._
- [x] A manager's own period is decided by an admin or owner, never by the manager (test). _`test/pages/approvals.test.ts`, "whose own team manages them too still cannot decide their own"._
- [x] An owner or admin reopens an approved period with a reason, which returns it to the person (test). _`test/pages/approvals.test.ts`, "an owner or admin reopens…; a manager cannot"._
- [x] Not submitted lists the people who have not submitted a closed period (test). _`test/pages/approvals.test.ts`, first test._
- Decided by the owner on 2026-11-11: approval is always on for now. Whether an owner or admin can turn it off for the organisation, as Harvest allows, waits for a customer who asks. The evidence is in `docs/navigation.md`, "Gaps the flows show".

### TS-014a · Reports

Builder: an AI session on branch `ts-054-reports`, one of the four slices built on TS-053. In review: the pull request against `main`. This is where "administrators can look at their time" (the owner, 2026-11-11) is built, and the manager's reach that TS-038 names is the foundation's `timeScopeOf`. The brief for the heading features (2026-11-11) had the days counted in the organisation's time zone and an entry that crosses midnight cut there and counted on each day. TS-091 reversed both after the production audit (W04, W33), because Reports then disagreed with the Timesheet about the same entry: a report now follows decision 26 like every other page, its days in the viewer's zone, each entry whole on the day it starts. What the brief added and stays: a running entry is counted up to the time of the request instead of being left out (decision 26, "Reports and exports"). The date range needed no decision 28: its two days are the browser's own date fields, which write no `style` attribute.

- [x] A report covers a chosen range of days, this week, last week, this month or a custom range of up to 366 days, in the viewer's time zone, grouped by project, client or day, with its total. The range, the grouping and the person travel in the address, and each applies as it changes. A custom range that is backwards, longer than 366 days or not a date shows the page again with the days as typed and the reason under the field (`test/reports/report.test.ts`, "the report an address asks for" and "the days of a range"; `test/pages/reports.test.ts`, "shows the page again for a custom range" and "counts its days in the viewer's zone"; `e2e/reports.spec.ts`, chosen and shown with the keyboard alone, and "a custom range that runs backwards").
- [x] A report holds the entries that start in its range, each counted whole on the local day it starts, never cut at midnight (decision 26); a running entry is counted up to now (`test/reports/report.test.ts`, "an entry in a report"; `test/pages/reports.test.ts`, "counts an entry of 21:33 to 02:33 whole on the day it starts", "counts its days in the viewer's zone" and "counts a running entry up to now").
- [x] Every figure is whole minutes, and every total as written equals the sum of the rows as written, in every grouping and in Entries (property test over 60 seeded sets of entries in six zones, clock changes included: `test/reports/report.test.ts`, "a property of every report (W07)").
- [x] A member sees their own entries, a manager their own and their teams' people's, an owner or admin everyone's, and each may narrow the report to one person they may see. Naming anybody else is the 404 of another organisation (`test/pages/reports.test.ts`, "whose time a report holds", a test for each role).
- [x] The report contains only the caller's organisation ("holds nothing of another organisation"), and its two routes are in the cross-organisation 404 test (`test/pages/isolation.test.ts`).
- [x] The page works from the keyboard and has no WCAG 2.2 A or AA violation at 390 and 1280 px in either scheme, with entries and with none (`e2e/reports.spec.ts`).

### TS-014b · CSV export

Builder: the same session and branch as TS-014a. In review with it.

- [x] The export, at `reports/export` with the report's own query, has one row for each entry that starts in the range, an entry across midnight included: the rows the page lists, each its whole minutes, so its durations add up to the page's total. Its columns, in this order: `entry_id`, `person`, `project`, `client`, `description`, `started_at`, `ended_at`, `duration_seconds`. Times are in UTC, in ISO 8601 with `Z`; a running entry has no end (`test/reports/report.test.ts`, "a row of the CSV"; `test/pages/reports.test.ts`, "counts an entry of 21:33 to 02:33 whole on the day it starts" and "counts a running entry up to now"; `e2e/reports.spec.ts`, the download).
- [x] The file parses back to the same values with an RFC 4180 parser (property test over 100 seeded files of descriptions with commas, quotes, line breaks and characters outside ASCII: "a property of every export").
- [x] A cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return is prefixed with `'` (`test/reports/report.test.ts`, "a cell of the CSV"; `test/pages/reports.test.ts`, "cannot start a spreadsheet formula").
- [x] The response is streamed in pages of 200 entries keyed on `id`, and nothing is stored (`test/pages/reports.test.ts`, "holds every entry, page after page", with 451 entries).
- [x] A member exports their own entries, a manager their teams', an owner or admin every member's, and the export contains only the caller's organisation (`test/pages/reports.test.ts`).
- [x] The file is UTF-8 with a byte order mark, so Excel reads it as UTF-8, sent as `text/csv; charset=utf-8` and named `timesifier-<slug>-<first day>-to-<last day>.csv` (`test/pages/reports.test.ts`, "is a UTF-8 CSV attachment"; `e2e/reports.spec.ts`).

### TS-030 · A home page, a privacy page, a terms page, and the visual direction

Built by an AI session on branch `ts-030-landing`; not yet deployed. The owner's verdict on what was first deployed: it works, but it does not look like a designed product. This card writes the direction the product follows in `docs/design-direction.md`, changes the tokens to carry it, and replaces the three-line home page. It also takes the home-page criterion that TS-025 held. Because sign-up stays open to the public (the owner, 2026-11-11), the privacy page and the terms page ship with it. It is in Review because three criteria wait for the owner, two wait for a later card, and one waits for the deploy; what is left is said on each open criterion.

- [ ] The direction is written down before anything is built: who the product is for, the feeling, the typefaces, the palette, how imagery is used, three things the design refuses to do, and the shipped products it was checked against. It is in `docs/design-direction.md`, and an entry in `docs/decisions.md` replaces entries 4 and 16 with what stays, what goes and what is undecided. It is entry 24: entry 23 is the removal of passkeys. _Not ticked. Met: `docs/design-direction.md` holds every part named, and entry 24 in `docs/decisions.md` replaces entry 16. Left: entry 24 leaves entry 4 standing ("It changes values, not the system") and does not list what is undecided._
- [ ] The owner has approved the direction. TS-011a waits for this.
- [x] The tokens carry the direction and still come from one seed. Every text role is at least 4.5:1 on its background in both schemes (test). _`scripts/tokens.test.ts`, "colour roles". The seed is the mark's amber, `#FEAD05`, in the fidelity scheme; the ink is its charcoal, `#252A2F`._
- [x] `/` says what Timesifier does for a person, offers one primary action, "Get started", with "Sign in" beside it, both opening `/sign-in`, and shows the product before any scrolling at 390px and 1280px (browser test). _The words changed from "Create an account" on the owner's instruction of 2026-11-11, quoted on TS-036. `e2e/landing.spec.ts`, at 390px and 1280px in both schemes: "the primary action and the product are on show before any scrolling, and nothing runs off the side"; "there is one way in: the primary action at the top and at the end, and Sign in, lead to the same page". `test/claims.test.ts`: "the home page has one primary action, said the same at the top and at the end, and one way in"._
- [x] The page shows nothing the product will not do, and every total on it is the sum of what is shown above it (test). _`test/running-day.test.ts` holds the arithmetic at every time of day; `test/day-anatomy.test.ts`. `e2e/landing.spec.ts`: "the timer gains a second each second, and the day's total stays the entries shown added to it"; "every drawing that shows a time carries the word that says it is an example". `test/claims.test.ts` ties the checkable claims to their facts._
- [x] The page is server rendered and works without script (browser test). _`e2e/landing.spec.ts`, "without script": "the page is all there, and its primary action still opens the sign-in page"._
- [x] No accessibility violation at 390px and 1280px in the light and the dark scheme; the keyboard reaches the primary action, which shows its focus (browser test). _`e2e/landing.spec.ts`: "the home page has no accessibility violations" (four cases, and the drawing's own text measured at 4.5:1 or more); "the keyboard reaches the primary action, which shows where the focus is and opens the sign-in page"; "the skip link moves the focus into the main region". Each also runs in WebKit._
- [x] Every photograph is our own file with its size, a description and its source on record, and nothing moves when one arrives (tests). _Three photographs under the Unsplash licence in `public/images/` with `CREDITS.md`. `test/node/landing-images.test.ts`; `e2e/landing.spec.ts`: "every image has its size, a description, and comes from our own host"._
- [x] The components still pass their own tests on the new tokens. _`e2e/components.spec.ts`, `e2e/design.spec.ts` and `e2e/accessibility.spec.ts` pass in Chromium and WebKit on the new tokens._
- [ ] `/privacy` and `/terms` exist and are server rendered. The privacy page says what is stored about a person, why, that it rests in the EU, for how long, and how to have an account deleted before TS-021a is built. A test finds a link to each on `/`, `/sign-in` and `/sign-up`. _Not ticked. Met: both pages exist, are server rendered and are linked from `/` (`test/documents.test.ts`: "is answered whole by the server, with the date of its version and the address to write to", "the home page links to both"; `e2e/documents.spec.ts`; `test/claims.test.ts` for the EU sentence). Left: no test finds the two links on `/sign-in` and `/sign-up`; those pages are TS-036's._
- [ ] From TS-006: in the rail the travelling indicator no longer passes over the labels between two destinations; the skip link, while focused, no longer covers the top of the rail; the radio rings in Settings line up with the headings above them. Each has a browser test or a screenshot the owner has accepted. _Not done on this branch: it changes nothing in `app/shell/`. TS-037 restyles the shell._
- [ ] Deployed after TS-043, and seen by the owner at `https://timesifier.com`.

Added while the card was built, each with its evidence:

- [x] The owner's mark is the product's identity: traced to paths, beside the name at the top and the foot of every public page, as the icon of every page, and on the picture a shared link is shown with. _`app/components/mark-paths.ts` differs from the owner's drawing on 0.056% of its pixels. `e2e/identity.spec.ts`: "the name is read once at the top, with the mark beside it as decoration"; "every page names its icons, and each is a file of the right kind on our own host"; "the picture for a shared link is ours, 1200 by 630, and named in full"; "the browser's own frame takes the colour of the band, in each scheme". `docs/design-direction.md`, "The mark"._
- [x] The example on the page keeps time: the timer runs on the visitor's own clock from a believable start, the date is their today, the control stops and starts it, and every total stays the sum of what is shown. Without script it is a still example that adds up. _`e2e/landing.spec.ts`, "the clock": "the timer gains a second each second, and the day's total stays the entries shown added to it"; "the control stops the timer where it is, and starts it again from there"; "the sheet is the visitor's own today, and its timer started a believable while ago"; "without script": "the day is a still example that adds up, with nothing to press". `test/running-day.test.ts` holds the arithmetic at every time of day._
- [x] What moves is tied to the scrolling, animates only `transform` and `opacity`, moves nothing beside it, and stands still with reduced motion; a running time is never read out as it changes. _`e2e/landing.spec.ts`: "script takes the page over without moving anything on it"; "nothing on the page moves when its images arrive"; "the clock still tells the time, and nothing slides, grows or drifts"; "the control is worked from the keyboard, and nothing reads the time out as it changes". No test raises a Content Security Policy violation (`e2e/fixtures.ts`)._
- [x] One anatomy figure explains how a working day of focused stretches and breaks becomes a number to bill from, every length in it computed from the example; anatomy figures are a pattern of the design system. _`test/day-anatomy.test.ts`. `e2e/landing.spec.ts`: "the anatomy of a working day has a name, and says in words what it draws"; "reads the same clock as the timer"; "is put together as it is scrolled into the window"; "is whole wherever the page stands". `docs/design-direction.md`, "Anatomy figures". The system diagram in `docs/architecture.md` is drawn the same way by `scripts/architecture-figure.ts`._
- [x] The page counts in every scale of time: seconds on the timer, minutes and hours on the day, days in the week, and the week in its month and year. _`app/landing/YearStrip.tsx`; `test/running-day.test.ts`: "a week belongs to the year its Thursday is in"._
- [x] Every link on the three public pages leads to a page or a place that exists and says something. _`e2e/public-links.spec.ts`: "every link on / leads to a page or a place that exists", and the same for `/privacy` and `/terms`._
- [x] Nothing on the public pages is untrue. All 93 claims were audited on 11 November 2026; the 39 that were not plainly true were reworded to what is true or removed, and the checkable ones are tied to their facts. _`test/claims.test.ts`: "the privacy notice lists every cookie the application sets, and counts them"; "the pages say the database is in the EU because that is how the databases are created"; "wherever a page says the database is in the EU, it says what is not"; "the home page has one primary action, said the same at the top and at the end, and one way in". `e2e/landing.spec.ts`: "every drawing that shows a time carries the word that says it is an example". `docs/design-direction.md`, "Nothing on the page is untrue"._
- [x] What the landing page shares with the product is in `app/components/`, in the gallery, with tests: the lockup, a sheet of rows, a changing time, the timer's mark. _`e2e/components.spec.ts`: "Digits is read as one time, is not announced as it changes, and redraws only the digit that changed"; "Ledger is a list of rows under a heading: a row is read as its title, its detail and its figure"._
- [x] `docs/design-direction.md` gives the convention for the signed-in screens, concrete enough to restyle the shell and the existing pages, and the mindset as rules for every screen. _"For the product screens", "The mindset, on every screen". Guidance only: no signed-in screen is changed on this card._
- [x] The privacy notice names who runs Timesifier. _The owner supplied it on 2026-11-14: `docs/decisions.md`, entry 46. Built on TS-121, from the deployment's settings; ticked when TS-121's tests have run (`test/documents.test.ts`, "the privacy notice says which company answers for what is stored")._
- [ ] `privacy@timesifier.com`, the address both notices give, receives mail and is read.

### TS-061 · Leave and working week

Builder: an AI session on branch `ts-061-leave`, migration `0007_leave`. In review: the pull request against `main`. It replaces TS-040 (Leave) and TS-042 (Policies), which are gone from Backlog: the owner settled their open questions on 2026-11-11, as below, and a person who is not working is now shown wherever time is, which neither card asked for. Code in `app/leave/`, the destination `app/routes/app/time-off.tsx`; `docs/navigation.md`, flow 7, `docs/security.md`, "Whose time", and `docs/architecture.md`, "Tables", describe it.

The owner's decisions (2026-11-11):

- Six kinds of leave in each organisation: Annual, Sick, Study, Parental, Unpaid leave and Public holiday. An owner or admin renames a kind or switches it off. Public holidays are days the organisation lists, and apply to everyone in it.
- Leave is taken in whole days, with a half day at either end.
- Sick leave and public holidays need no approval: a request is approved as it is made. Any other kind waits for a manager of a team the person is in, or an owner or admin. Nobody decides their own. A decided request is not decided again. A pending request can be withdrawn by its person. Approved leave that has not begun can be cancelled by an owner or admin, with a reason, never on their own leave.
- Each kind has an allowance a year: Annual leave 25 days, the others none, which is no limit. The leave year is the calendar year, and nothing is carried over. What is left is the allowance less the approved and the pending days of that year; a request for more is refused.
- Everyone may be told that a colleague is on leave, never the kind. The person, the managers of their teams, owners and admins see the kind.
- Each organisation has one working week, days and hours: Monday to Friday, 7.5 hours a day, to start with.

- [ ] Every organisation, new or existing, has the six kinds and the working week of Monday to Friday at 7.5 hours; a new one gets them from the trigger `organisations_leave_defaults` however its row is made (test).
- [ ] The four tables are in `tenantTables`; the database refuses a request of another organisation's kind or for a person who is not a member, and a request goes with its person's membership (test).
- [ ] Time off is under Track, after Timesheet, for every role; a member sees four main links, a manager six, an owner or admin eight, and the eight fit the bar at 390px with the number on Approvals (tests, browser test).
- [ ] A person asks for a kind that is on, from a first to a last day, with a half day at either end; a kind switched off, the public holidays, a last day before the first, days that hold no working day, days already asked for, and more than is left of the allowance are each refused (tests).
- [ ] Sick leave is approved as it is made; a kind that needs approval waits, and its days come off what is left at once (tests).
- [ ] A pending request is withdrawn by its person and by nobody else (test).
- [ ] A request is approved or refused, with an optional comment, by a manager of a team the person is in, an owner or an admin, from Time off's Requests tab or Approvals' "Time off waiting"; never by the person, whatever their role, nor by a manager of none of their teams; a decided request answers 409 and does not change (a test for every role).
- [ ] An owner or admin cancels approved leave that has not begun, with a reason; never their own, never leave that has begun or is not approved (tests).
- [ ] The number on the Approvals link counts the periods and the requests for leave waiting for the person (test).
- [ ] An owner or admin sets the working week (hours as `7.5` or `7:30`, empty for a day not worked), renames a kind, switches it off, sets whether it needs approval and its allowance in whole or half days, and adds and removes public holidays; a manager or member is not shown Workspace settings and gets 404 there, and a kind or holiday of another organisation is 404 (a test for every role). My account shows the working week to everyone.
- [ ] Where a person stands is worked out on each request from the data, never stored: Working while their timer runs, else On leave (or on leave for half the day), Not working today on a public holiday or a day not worked, or Available (test). Whoever may not see the kind is shown "On leave" (test).
- [ ] Timesheet names each day of leave, public holiday and day not worked in the week's days and on the day, with the time expected; a whole day of leave or a public holiday says so on the Day view and still takes time; the Week view has an Expected row (tests).
- [ ] Team > This week shows each person's hours of the hours expected of them, their days of leave, and on the current week where they stand now; a person's week marks the same days (test, browser test).
- [ ] Approvals' Not submitted leaves out a person whose whole period is leave, public holidays and days not worked (test).
- [ ] Reports has a People section: each person's time worked beside the time expected of them and their leave; leave is never in a total of worked time (test).
- [ ] Every new route and form joins the cross-organisation 404 test of TS-009 (`test/pages/isolation.test.ts`).
- [ ] Keyboard alone and axe with WCAG 2.2 AA on Time off, its sheet, and leave on Timesheet, Team and My account, at 390px and 1280px in both schemes (browser test).
- [ ] typecheck, lint, the tests and the browser tests pass in the pipeline; the pull request shows Time off and the Requests tab at 390px and 1280px, and the owner has accepted them.

What follows from the decisions, and is not a defect: a change to the working week, a holiday or an allowance changes what is worked out for every day, past days included, because nothing of it is stored; no request changes its status. A request from a person nobody else may decide for (the organisation's only owner, with no other owner or admin and no manager of a team they are in) is approved as it is made, recorded as decided by them with the comment "Approved automatically: nobody else can decide it", and the request sheet tells them so before they send it (decision of 2026-11-11).

Not in this card: leave accrued month by month, carry-over, hours of leave rather than half days, a working week or holiday calendar per person or team, and the team calendar (TS-041).

## Ready (limit 3)

The next cards, in the order they are pulled. A card is pulled only when every card on its "Depends on" line is Done. Ready holds four cards until TS-036 is pulled: the owner added it on 2026-11-11, ahead of the three that were here.

### TS-036 · One way in

The owner, 2026-11-11: "We don't really need create accounts per se. We just need a word like get started or something like start tracking. When you click that, that's automatically taking us to a login page. That login page shouldn't be sloppy either. Every link we have at the bottom of the page should not be dead links."

**Depends on:** TS-029 (Done) and TS-030. The branch is cut from `main` after TS-030 merges.

**Reference for the screen:** `docs/design-direction.md` and the home page, both from TS-030. The page uses the home page's header without its section links and its footer without "Sign in".

**Owns:** `app/routes/sign-in.tsx`, `app/routes/auth/`, the words of the home, privacy and terms pages, the answer to `/sign-up` under `workers/`, the keys `app/auth/sign-in-code.server.ts` accepts, the "Signed in as" line on `/app/new` and on the invitation page, and the browser tests of signing in with `e2e/auth.ts`.

**Interfaces:** every later card signs a person in through the one page. The helper in `e2e/auth.ts` that makes a person does so, and sets a name in Settings where a test needs one.

**Routes**

- `/sign-in`, module `routes/sign-in.tsx`: one page with two views, the email address and then the eight-digit code, for new and returning people alike. It never says whether an address has an account.
- `GET /sign-up` is no longer a page. The Worker answers it before the framework with status 302 and a `Location` built by the existing rule for `next` (`safeNext`), with every other query dropped. `sign-up` leaves the route configuration and stays among the reserved organisation slugs.
- `POST /api/auth/sign-in/email-otp` stops taking a `name`. No name is asked on the way in: a person sets one in Settings, as today.

**Tables:** none. The address and the time of a request for a code are kept in the tab's `sessionStorage` for the code's five minutes, and nothing else is stored in the browser.

**Who may:** anyone, signed out. There is no role before a session.

**The words**

| Where                                                           | Words                                                                                 |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Home page, primary action (hero and closing band)               | Start tracking                                                                        |
| Home page, quiet link beside the primary action, at every width | Sign in                                                                               |
| Page title                                                      | Sign in · Timesifier                                                                  |
| Heading, first view                                             | Enter your email                                                                      |
| Lead, first view                                                | We will email you a code. If you are new here, the same code sets you up.             |
| Button, both views                                              | Continue                                                                              |
| Second view                                                     | As now, plus the sentence "We send at most five codes an hour to one address."        |
| When Turnstile's check fails                                    | We could not confirm this browser. Wait a moment and press Continue again.            |
| `/app/new` and the invitation page's "no longer valid" state    | "Signed in as" with the address, and a quiet "Use a different email", which signs out |

**Acceptance criteria**

- [ ] A new address goes from `/` by "Start tracking" to the email address, the code, "Create your organisation" and Today (browser test at 390px and 1280px).
- [ ] A returning address with an organisation goes from `/` by "Sign in" to the email address, the code and Today (browser test).
- [ ] An invited new address, signed out, goes from the invitation link to the email address, the code, the invitation's page, Join and the organisation (browser test).
- [ ] A person who asks for a code, reloads the page and types the code is signed in, without asking again (browser test at 390px).
- [ ] `GET /sign-up?next=/invitations/abc` answers 302 with `Location: /sign-in?next=%2Finvitations%2Fabc`, and `sign-up` appears under `app/` only in the reserved slugs (test).
- [ ] `POST /api/auth/sign-in/email-otp` with a `name` is answered 400 (test).
- [ ] No server-rendered page and no email contains "create an account", "create account" or "sign up" (a test over every server-rendered page).
- [ ] Every `a[href]` on `/`, `/privacy`, `/terms` and `/sign-in` leads to a page that answers 200 or to an element on the page; `mailto:` links and other origins are listed in the test (test).
- [ ] Moving between the home page and `/sign-in` is a whole page load in both directions; a test fails if a link or a redirect reaches `/sign-in` without one.
- [ ] `/app/new` and the invitation page's "no longer valid" state each show "Signed in as" with the address, and "Use a different email" signs out and returns to `/sign-in` keeping `next` (browser test).
- [ ] The existing accessibility, keyboard and reduced-motion tests of the sign-in pages pass, moved to the one page and extended only to what this card changes.
- [ ] `docs/security.md`, `docs/architecture.md` and `README.md` describe one page, and the criteria of TS-008 and TS-025 that this card supersedes are marked as such.
- [ ] The pull request shows the two views of `/sign-in`, each beside the home page, at 390px and 1280px in the light scheme and at 1280px in the dark, and the three refusals (too many attempts, a wrong code, the check failed). The owner has accepted them.

Not in this card: the signed-in shell and pages (TS-037), the sign-in and invitation emails, and any change to the server beyond the two above.

What holds for the three cards below, from `app/db/schema.ts`: an id is a UUID version 7 stored as text; a time is an integer of milliseconds since the Unix epoch, in UTC; a table with an `organisation_id` is added to `tenantTables` and reached only through `organisationScope`. The organisation's slug is the route parameter `organisation`, so the addresses below are written `/app/:organisation/…`. The integrator gives each card its migration number before work starts.

### TS-012a · Timer

**Depends on:** TS-011a; TS-022a. Decisions 25 and 26 are written.

**Reference for the screen:** `docs/design-direction.md`, and the timer shown on the home page of TS-030.

**Owns:** `app/routes/app/today.tsx`, a new folder `app/time/`, one migration, `time_entries` and `users.time_zone` in `app/db/schema.ts`, the `batch` method in `app/db/scope.ts`, and the tests of the timer.

**Interfaces:** reads the active projects through TS-011a's function. TS-013 reads `time_entries` and `users.time_zone` and builds on the same route module.

**Routes**

- `/app/:organisation`, module `routes/app/today.tsx`, the existing Today destination. Its action takes the intents `start` and `stop`.
- `/app/:organisation/settings`, module `routes/app/settings.tsx`. Its action gains the intent `time-zone`.

As built by TS-009, a new person creates an organisation at `/app/new`, then a project (TS-011a), then starts a timer. This card adds no step and removes none (the owner, 2026-11-11). No new address.

**Tables**

`users` gains `time_zone`: text, null until set. It holds an IANA name such as `Europe/London`, accepted only if it is `UTC` or `Intl.supportedValuesOf("timeZone")` holds it. While it is null, times are shown in UTC.

`time_entries`

| Column                     | Type and constraint                                                                    |
| -------------------------- | -------------------------------------------------------------------------------------- |
| `id`                       | text, primary key                                                                      |
| `organisation_id`          | text, not null, references `organisations.id`, cascade on delete                       |
| `user_id`                  | text, not null, references `users.id`, no cascade (decision 25)                        |
| `project_id`               | text, not null, references `projects.id`                                               |
| `description`              | text, null, at most 500 characters                                                     |
| `started_at`               | integer, not null                                                                      |
| `ended_at`                 | integer, null while the timer runs; check `ended_at IS NULL OR ended_at >= started_at` |
| `created_at`, `updated_at` | integer, not null                                                                      |

Indexes: unique on `(organisation_id, user_id) WHERE ended_at IS NULL`; `(organisation_id, user_id, started_at)`; `(organisation_id, project_id, started_at)`.

`organisationScope` gains `batch`: several scoped statements sent as one D1 batch, all applied or none.

**Who may**

| Action                                    | owner | admin | member |
| ----------------------------------------- | ----- | ----- | ------ |
| Start a timer for themselves              | yes   | yes   | yes    |
| Stop their own running timer              | yes   | yes   | yes    |
| See their own running timer               | yes   | yes   | yes    |
| Start, stop or see another person's timer | no    | no    | no     |
| Set their own time zone                   | yes   | yes   | yes    |

**Acceptance criteria**

- [ ] A migration adds `users.time_zone` and creates `time_entries` with the columns, the check and the three indexes above; `time_entries` is in `tenantTables` (test).
- [ ] A person whose `time_zone` is null has it set from the zone their browser reports the first time they open a page under `/app`. For a new account that is the page that follows the code: nothing is asked on the way in (TS-036). A name that is neither `UTC` nor known to `Intl` is not stored (test).
- [ ] Settings shows the person's zone and lets them choose another. The intent `time-zone` with a known name stores it; an unknown name answers 400 and stores nothing (test).
- [ ] `start` stores one row with `started_at` equal to the server's clock, whatever time the request claims, and `ended_at` null (test with a fixed clock).
- [ ] `start` names an active project of this organisation. No project, an archived project, or a project of another organisation answers 400 and stores nothing (test).
- [ ] A description of 500 characters is stored; one of 501 answers 400 and stores nothing (test).
- [ ] `stop` sets `ended_at` to the server's clock on the caller's running entry. With nothing running it changes nothing and answers the page as it is (test).
- [ ] A second running row for the same person and organisation is refused by the index when inserted directly (test).
- [ ] `start` while a timer runs stops the first and starts the second in one `batch`, and the first entry's `ended_at` equals the second's `started_at`. When the insert is made to fail, the first entry is still running (test).
- [ ] A person in two organisations can run one timer in each at the same time (test; decision 25).
- [ ] Elapsed time is worked out from the stored `started_at`. Two browsers signed in as the same person show the same elapsed value, to the second, after each loads the page (browser test with a controlled clock).
- [ ] The page reads its state again when the window gains focus and every 30 seconds. A stop made in one browser shows in the other within 30 seconds. There is no live push and no new platform part (browser test).
- [ ] The start time is shown in the person's zone. For `Europe/London`, an entry started at 2026-03-29T00:30Z shows 00:30 and one started at 01:30Z shows 02:30. An entry running across that clock change shows an elapsed time equal to end minus start in real seconds (test).
- [ ] With no active project, Today shows a heading "No project to track yet" and exactly one link, named "Create a project", which opens Projects. With at least one, it shows the active projects to choose from and one button named "Start timer" (test).
- [ ] `stop` takes no entry id. An action sent to an organisation the caller is not in answers 404 and changes nothing, and both intents are tested beside `test/pages/isolation.test.ts` (test).
- [ ] While the timer runs the seconds change once a second and the changed digit moves. With reduced motion requested, `getAnimations()` on the timer is empty (browser test, as `e2e/shell-transitions.spec.ts`).
- [ ] The timer can be started and stopped with the keyboard alone, has an accessible name, and is not announced every second. axe with WCAG 2.2 AA tags reports no violations (browser test).
- [ ] No log line holds a description: a failed statement during `start` logs the error's name and the path alone (test, as `test/error-log.test.ts`).
- [ ] The pull request shows the page with no project, with a timer stopped and with one running, at 390px and 1280px in both schemes, and the owner has accepted the screenshots.

Not in this card: adding, editing and deleting entries by hand (TS-012b).

### TS-013 · Today and week views

**Depends on:** TS-012a. Decision 26 is written.

**Reference for the screen:** `docs/design-direction.md`, and the day sheet and the week shown on the home page of TS-030.

**Owns:** the list and the totals in `app/routes/app/today.tsx`, a new module `app/routes/app/week.tsx` and its line in `app/routes.ts`, the day and week arithmetic in `app/time/`, and the tests of both pages.

**Interfaces:** none new. TS-014a reuses the day arithmetic.

**Routes**

- `/app/:organisation`, module `routes/app/today.tsx`: one day. `?day=YYYY-MM-DD` chooses it; without it, today in the person's zone.
- `/app/:organisation/week`, a new module `routes/app/week.tsx`, a page inside the Today destination: Monday to Sunday. `?start=YYYY-MM-DD` chooses the Monday; without it, the current week in the person's zone.

**Tables:** none new. The pages read `time_entries`, `projects` and `users.time_zone`. The Worker works out the bounds of the day or the week in the person's zone and passes them to SQL as UTC integers.

**Who may**

| Action                                                | owner | admin | member |
| ----------------------------------------------------- | ----- | ----- | ------ |
| See their own entries and totals for a day or a week  | yes   | yes   | yes    |
| See another person's entries or totals on these pages | no    | no    | no     |

**Acceptance criteria**

- [ ] Today lists the caller's entries whose start falls in the chosen local day, earliest first, each with its project's name, its description, start, end and duration, and one total for the day (test).
- [ ] Week shows seven days from Monday, a total for each day, a total for each project (an archived project by its name) and one total for the week (test).
- [ ] For random sets of entries, each day's total equals the sum of the durations listed for that day, and the week's total equals both the sum of its day totals and the sum of its project totals (property test).
- [ ] A running entry is listed as "Running" and counted from its start to the time of the request (test with a fixed clock).
- [ ] An entry belongs whole to the local day it starts in. For `Europe/London`, an entry from 23:30 to 00:30 is listed and counted under the first day only (test).
- [ ] The same entry falls in different days for a person in `Pacific/Auckland` and a person in `Europe/London`. In the week of 2026-03-29 in London, an entry started at 00:30 local on the Sunday is in Sunday's column, and the week's bounds are right although that day has 23 hours (test).
- [ ] A `day` or `start` value that is not a date, or a `start` that is not a Monday, answers 400 (test).
- [ ] Links named "Previous day", "Next day", "Previous week", "Next week" and "Today" change the address and are reachable by keyboard. Going later moves forward and going earlier moves back. With reduced motion requested nothing moves (browser test, as `e2e/shell-transitions.spec.ts`).
- [ ] The navigation marks Today as the current destination on `/app/:organisation/week` (test of `destinationIndex`, and browser test).
- [ ] With two members in one organisation, neither page shows the other's entries or counts them in a total (test).
- [ ] A member of organisation A receives 404 for both pages of organisation B, and `test/pages/isolation.test.ts` lists `/app/:organisation/week` among the routes it walks (test).
- [ ] The query behind each page uses the index `(organisation_id, user_id, started_at)`: `EXPLAIN QUERY PLAN` names it (test).
- [ ] With no entries in the day, the list shows the sentence "Nothing tracked on this day." and adds no button: the timer's is the page's one primary action (test).
- [ ] One browser test starts from an address never seen before and does only this: enters the address on `/sign-in`, enters the code, names an organisation, creates one project, presses "Start timer" and opens Week. It finds the running entry in today's column. The test has a time limit of 120 seconds for all of it, so it fails when the steps take longer. This is the criterion for "under two minutes" in `docs/product.md`.
- [ ] axe with WCAG 2.2 AA tags reports no violations on either page, empty and filled, in both schemes (browser test).
- [ ] The pull request shows both pages at 390px and 1280px in both schemes, and the owner has accepted the screenshots.

Moved out of this card: "an entry can be added from the keyboard alone" is on TS-012b, where entries are added by hand.

## Backlog

In priority order. Before a feature card enters Ready it gains "Routes", "Tables" and "Who may" sections like the three cards above, and the criterion that every new route joins the cross-organisation 404 test of TS-009.

The navigation these cards build towards, by role, is in `docs/navigation.md` (adopted 2026-11-11, rearranged the same day after a check against Harvest). Cards TS-045 to TS-052 come from it; each gets routes, tables, a role table and a goldfish review when it comes up. The "Flows" section of that file names the card that builds each step.

Cards TS-064 to TS-089 come from `docs/research/harvest-b2b.md`, observed in Harvest's application with rea on 2026-11-11. Its cards B3 to B22 are TS-065 to TS-084, kept in this build order: TS-065 B22, TS-066 B4, TS-067 B5, TS-068 B8, TS-069 B7, TS-070 B9, TS-071 B6, TS-072 B17, TS-073 B10, TS-074 B11, TS-075 B16, TS-076 B19, TS-077 B12, TS-078 B13, TS-079 B15, TS-080 B18, TS-081 B20, TS-082 B14, TS-083 B21, TS-084 B3. B1 and B2 are in TS-061 with TS-040 and TS-042. TS-085 to TS-089 are what the owner asked for that the research leaves out. The owner's decisions: a Finance role (from TS-064), a lock date, rates seen only by owners, admins and Finance, never managers, an activity log kept 730 days, and invoicing before import. The tables of every card are in TS-064's schema.

**The owner's instruction of 2026-12-25: any kind of organisation.** "Some companies are consultancies, some are not, some are working overtime, some are not, some working over the weekends, some don't, some need live tracking of time based on geolocation of where they are going to work, some don't. The flow should be totally flexible and configurable." Every card from here on is held to it: what only some organisations need is a setting of the organisation, off until it is chosen, and an organisation that has not chosen it sees no control, column or step for it. What is already so: how an organisation works (client projects, internal work or both; TS-115a), the working week and who works weekends (TS-097, TS-061), and overtime terms by contract (TS-098a, TS-098c). What is not built: clocking in and out, sites and the location check. Their research is done (`research/workforce/attendance.md` in the notes, cards TS-140 to TS-149, with TS-154 to TS-159 kept for working-time checks), and those cards come onto this board after TS-161.

### TS-160 · An organisation pays for its plan

Asked for by the owner on 2026-12-24: payment opens. First of the owner's order of that day: TS-160, TS-161, credit notes, TS-082, TS-041 with TS-039, TS-016 with TS-017.

**Depends on:** TS-099 (plans, seats and the console; Done).
**Reference for the screen:** Workspace settings as built (sections ruled off, one filled button); payment itself is on Stripe's hosted pages, so no card field is drawn here.
**Interfaces:** takes `PLANS`, `PRICES`, `NOTICE_DAYS` and `planInForce` from `app/plans/plans.ts`. Stripe holds two products, Timesifier Team and Timesifier Business, each with a monthly and a yearly price in GBP a person, tax exclusive, found by lookup key `timesifier_{team,business}_{monthly,yearly}`, and a default customer portal, in the sandbox and live (set up 2026-12-24).
**Open decisions (owner):** VAT by Stripe Tax or a fixed UK rate; whether a yearly price is twelve times the "billed yearly" monthly figure (as the prices in Stripe now are: £60 and £96 a person a year).
**Decided by the owner on 2026-12-24:** prices exclude VAT; the United Kingdom first, with VAT by Stripe's own tax setting on Checkout; a yearly price is twelve times the billed-yearly figure; a new organisation starts on a trial with no card. `docs/decisions.md`, entry 93, holds these and what the build decided.
**Decided by the owner on 2026-12-25 (entry 94):** no VAT is charged, because the company is not registered for it (`CHARGES_VAT`); Stripe is a named sub-processor, with a new version of the data processing agreement; the owners of each organisation that was there are told by email, and Stripe is given nothing of it for 30 days after.
**Builder and branch:** an AI session, `ts-160-payment`. Migrations `0053_payment` and `0054_payment_notice_sent`.
**Closed until the owner opens it (2026-12-25, entry 95):** everything below is behind one Worker variable, `PAYMENT_OPEN`, which is not set. Merging this card changes nothing for anybody: no way to pay, no notice, no agreement to accept again, and the public pages as they were. `docs/operations.md`, "Opening payment", is how the owner opens it. Each criterion below is evidenced with payment open; closed is held by `test/plans/payment-closed.test.ts` (all) and `e2e/payment-closed.spec.ts` (all).
**Left over, each a row of `docs/security.md`, "Known gaps and accepted risks":** the company's own record of Stripe's data processing agreement; turning VAT on if the company registers; a billing address outside the United Kingdom; no browser test in the suite of the Change seats and Manage payment sheets, and no payment yet with the live key. One Checkout was paid in the sandbox on 2026-12-25, in a browser against a local Worker, and the seats, the portal and a cancellation followed it through. The owner set both secrets in production and made the live webhook endpoint that day (`docs/security.md`, "Every secret and variable").

- [x] A test holds each Stripe price equal to `PRICES`: the amount at each lookup key is the plan's monthly figure, or twelve times its billed-yearly figure. Evidence: `test/plans/payment.test.ts` › "Stripe's prices" (both): the amounts the sandbox held on 2026-12-25 against `PRICES`, and Checkout refused where Stripe's price differs. The four prices were read from the sandbox that day: 600, 6000, 1000 and 9600 pence, GBP, tax exclusive.
- [x] An owner chooses Team or Business, monthly or yearly, in Workspace settings and is sent to Stripe Checkout with the organisation's seats in use as the quantity; nobody but an owner may, and an admin or member is answered as for any owner-only action (worker test of the role table). Evidence: `test/plans/payment.test.ts` › "choosing a plan" (all): the redirect and what Stripe was asked; an admin 403, Finance, a member and a stranger 404, for each of the three forms, by the browser and by script.
- [x] Back from Checkout the organisation's plan, seats and renewal date are what Stripe says, read from Stripe and not from the return address (worker test with Stripe's API faked at the fetch boundary). Evidence: `test/plans/payment.test.ts` › "back from Checkout" (all three); the stand-in is `test/plans/stripe.ts`.
- [x] The webhook refuses a body whose signature does not verify (400) and one older than five minutes; an event delivered twice changes the organisation once (idempotency test on the event id). Evidence: `test/plans/payment.test.ts` › "the webhook" (all eight); `test/action-validation.test.ts` › "routes/api.stripe.webhook answers malformed input with 400".
- [x] `customer.subscription.updated` and `.deleted` and `invoice.payment_failed` each move the organisation's plan as `docs/decisions.md` says: a cancelled or unpaid subscription is Free with Free's seats, and nothing is deleted. Evidence: `test/plans/payment.test.ts` › "what Stripe's events make of the organisation" (all); decision 93.
- [x] Inviting a person past the seats paid for is refused with `SEATS_FULL`; an owner raises the seats from Workspace settings, Stripe's quantity follows, and the page says what the next invoice will carry. Evidence: `test/plans/payment.test.ts` › "the seats paid for" (all four).
- [x] "Manage payment" opens Stripe's customer portal for that organisation's customer and no other (worker test: an owner of another organisation is answered 404). Evidence: `test/plans/payment.test.ts` › "Manage payment" (all three).
- [x] No organisation is charged before `NOTICE_DAYS` days after it was told: the first Checkout an existing organisation opens carries a trial to that date (test on the date arithmetic). Evidence: `test/plans/payment.test.ts` › "no charge before the notice has run" (all three: the arithmetic for an organisation that was there and for one made since, and the trial on the Checkout of one in its first 30 days); `test/db/payment-migration.test.ts` (an organisation that exists is told as migration 0053 runs). Since entry 94 an organisation that was there cannot open Checkout until its days without a charge are over, so its Checkout carries no trial ("is sent to Stripe from 30 days after its owners were told, and not a moment sooner").
- [x] The platform console shows each organisation's Stripe customer, subscription status and renewal date, and still sets a trial; it cannot change a paid plan. Evidence: `test/platform/console-pages.test.ts` › "an organisation that pays for its plan (TS-160)" (all); `test/platform/metadata.test.ts` with the columns added to the guard.
- [x] The pricing page and the terms' Price section no longer say "free until payment opens"; both read the same constants. Evidence: `test/documents.test.ts` › "the terms' Price section says what the pricing page says, from the same prices"; `test/claims.test.ts` › "the pricing page's seats are the plans' seats, and its prices the plans' prices".
- [x] `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` are in `.dev.vars.example`, `docs/security.md` ("Every secret and variable") and `scripts/deploy-*`; a missing one fails the request, with no default. Evidence: `scripts/deploy-config.test.ts` (production requires both; the committed configuration holds neither); `test/plans/payment.test.ts` › "the deployment's key at Stripe" (missing, empty or malformed: 500, and Stripe is asked nothing).
- [x] No test and no preview makes a live charge: the pipeline's previews and the tests hold a sandbox key only (a test refuses a key that starts `sk_live_` outside production). Evidence: `test/plans/payment.test.ts` › "is a sandbox key in the tests", "is refused outside production when it is a live key", "with the key … in a preview". The pipeline sets no Stripe key on a preview, so a preview holds none.
- [x] Every new route joins the cross-organisation 404 test of TS-009. Evidence: `test/pages/isolation.test.ts` › "routes/app/settings: checkout, seats and manage-payment posted to another organisation is 404" and "the way back from Checkout, at another organisation's address, is 404". The webhook is the one new route; it has no organisation in its address, and an event about another customer changes nothing (`test/plans/payment.test.ts` › "answers an event about nobody's customer").

Added by the owner's decisions of 2026-12-25 (entry 94):

- [x] No VAT is charged: Checkout asks Stripe for no tax and no VAT number, and the pricing page, the terms and Workspace settings say so from one constant. Evidence: `test/plans/payment.test.ts` › "sends an owner to Stripe Checkout, with the seats in use as the quantity"; `test/documents.test.ts` › "the terms' Price section says what the pricing page says, from the same prices"; `test/claims.test.ts` › "the pricing page's seats are the plans' seats, and its prices the plans' prices".
- [x] Stripe is a sub-processor on `/security`, `/dpa` and the privacy notice, with its agreement and its own list, and the agreement has a new version that binds it. Evidence: `test/claims.test.ts` › "the sub-processors on /security and /dpa are the ones the notice names, and every binding in wrangler.jsonc belongs to one of them" and "the data processing agreement binds by contract only the sub-processors it has a contract with, and is the version of 25 December 2026, which adds Stripe".
- [x] The owners of an organisation that was there before payment opened are told once, in the bell and in one email each, and nobody else is; until 30 days after, it cannot be sent to Stripe, and the page gives the day. Evidence: `test/plans/payment.test.ts` › "an organisation that was there before payment opened" (all four); `test/db/payment-migration.test.ts` › "0054 is the migration after it, and adds one nullable column and nothing else".

### TS-161 · A person drags on the calendar to log time

Asked for by the owner on 2026-12-24 ("multiple select drags for time logging"). It extends TS-062: a free slot is already a button that opens Track time at its start.

**Depends on:** TS-062 (the calendar; in Review).
**Reference for the screen:** the week calendar as built. The selection is drawn as an outlined block in `outline` on the paper with its span in tabular figures ("09:00 to 11:30, 2:30"); it is not amber, which stays for today and what is running (`docs/design-direction.md`, "The amber band").
**Owns:** `app/timesheet/CalendarWeek.tsx`, `app/timesheet/CalendarMonth.tsx`, a new `app/timesheet/selection.ts` (the arithmetic, no DOM), their tests, `e2e/calendar.spec.ts`.
**Interfaces:** takes `freeSlots`, `gridEntryStart` and `placeOnDay` from `app/time/grid.ts`; gives Track time a start and a length where it gave a start.

- [x] Pressing on a free slot of the week calendar and dragging down or up selects whole slots of that day from the first to the one under the pointer; releasing opens Track time with the start and the hours filled in (browser test).
- [x] The selection never covers an entry, a locked or submitted day, or time past the day's end: it stops at the last free slot before one (property test of `selection.ts` against random days of entries, in London and Auckland, on days of 23 and 25 hours).
- [x] Dragging across to other days selects the same span on each day it reaches that is free and open; releasing opens Track time once, naming the days, and saving makes one entry a day or none at all (worker test: a day that refuses leaves no entry on any).
- [x] On the month calendar, dragging across days selects them and opens Track time for those days with hours asked for (browser test).
- [x] By keyboard: Shift with an arrow key extends the selection a slot or a day, Enter opens Track time, Escape drops the selection and leaves the focus where it started (browser test).
- [x] By touch: a press held 300ms starts a selection and a shorter one scrolls as now; the calendar still scrolls with one finger at 390px (browser test with touch).
- [x] A click without a drag does what it does today.
- [x] The selection's span is read out as it changes (`aria-live="polite"`), and axe with WCAG 2.2 AA finds nothing at 390px and 1280px in both schemes with a selection held.
- [x] With reduced motion requested the block appears and goes without movement.
- [x] `docs/navigation.md` (the Timesheet row) says how to drag.

Screenshots at 390px and 1280px in both schemes go to the owner before merge.

**Before the first charge, and then any kind of organisation (the owner's journey plan, accepted 2026-12-25).** The plan is `research/journey/README.md` in the notes, with `launch-audit.md` beside it. It asks for five things before an organisation is first charged, which are TS-162 to TS-166, and then for sign-up to ask how the organisation works (TS-167) and for sites, clocking and the location check as settings that are off until chosen (TS-140, TS-143a, TS-143b and TS-145, from `research/workforce/attendance.md` §6, whose numbers they keep). Each card below is refined, and the owner approves its screen, before it enters Ready.

The order of build:

1. **TS-160** (in progress) merges first. TS-162, TS-164, TS-165 and TS-166 change files it changes, and its migrations `0053` and `0054` are the open ones.
2. **TS-163** (the rehearsed restore) may be built now, beside TS-160: it changes no file TS-160 changes.
3. After TS-160, **TS-166** (company mail), with **TS-164** (the alert) beside it. They share no file but `docs/operations.md`, where each has its own section.
4. After TS-166, **TS-162** (the terms) and **TS-165** (help) side by side: the terms name the legal address and the help page the support address, both from TS-166. TS-162 carries the one migration open at that time.
5. **No organisation is charged until TS-160 and TS-162 to TS-166 are Done.**
6. After TS-162, **TS-167** (sign-up asks how the organisation works), since both change `/app/new`. **TS-140** (sites) may be built beside it, and so may TS-151 (`times_from`, pull request #137), which TS-143a needs.
7. After TS-140 and TS-151, **TS-143a** (clocking and breaks).
8. After TS-143a, **TS-145** (the location check). **TS-143b** (clocking against a published shift) waits for TS-141 and TS-142, which come onto this board with the rota.

At most one open pull request carries a migration (`docs/ways-of-working.md`): TS-160, then TS-162, TS-140, TS-143a and TS-145 in that order, each numbered by the integrator when it is pulled.

**Open decisions (owner) that belong to no one card:** the price of a seat for a person who only clocks in (the plan settles it in principle); and the terms' sentence "Every plan has every part of Timesifier", which changes before clocking or the location check is sold apart from a plan. Until the owner decides both, TS-140, TS-143a and TS-145 are in every plan.

### TS-162 · The terms say what an organisation and the company owe each other when money changes hands

Asked for by the journey plan: "Terms before charging: add the commercial clauses first" (settled; the wording is the owner's).

**The wording needs the owner's sign-off, or a solicitor's, before this card merges.** A builder drafts each clause from the decisions below and marks the pull request as a draft until the owner has written "wording approved" on it. Nothing here is legal advice, and no criterion below is ticked on the builder's wording alone.

**Depends on:** TS-160 (its Price section and the terms' version of 25 December 2026 are the text this card adds to), TS-166 (the legal address the terms name).
**Reference for the screen:** `/terms` as built (`Document` and `DocumentSection`), and the ask an owner sees in Workspace settings for a new version of the data processing agreement (TS-105), which this card repeats for the terms.
**Owns:** `app/routes/terms.tsx`, a new `app/organisations/terms.server.ts`, `app/routes/app/settings.tsx` and `app/routes/app/new.tsx` (the acceptance only), `app/db/schema.ts` and one migration, `test/documents.test.ts`, `test/claims.test.ts`, `test/organisations/terms-acceptance.test.ts`, a new `e2e/terms-acceptance.spec.ts`.
**Interfaces:** gives `TERMS_VERSION` (a date and its words, as `DPA_VERSION` is) and `termsToAccept(organisationId)`; takes `NOTICE_DAYS`, `PLAN_DETAILS` and `VAT_WORDS` from `app/plans/plans.ts` and `LEGAL_EMAIL` from TS-166.
**Tables:** `organisations` gains `terms_version` (text), `terms_accepted_at` (timestamp) and `terms_accepted_by` (a user, set to null when that account is deleted), as `dpa_version` and its two columns are (decision 60). The migration only adds.
**What TS-160 already says, and this card does not repeat:** a plan renews until an owner cancels; cancelling runs to the end of the period paid for; a cancelled or unpaid organisation is on Free with nothing deleted; no charge before `NOTICE_DAYS` days' notice; payment is taken by Stripe.
**Open decisions (owner):**

- Liability: the cap (proposed: what the organisation paid in the twelve months before the claim, and £100 for an organisation on Free) and what is left out (proposed: loss of profit, loss of business and indirect loss). Whatever the choice, the terms say that nothing limits liability for death or personal injury caused by negligence, for fraud, or for anything the law does not let a company limit.
- Whether the terms say they are for organisations acting in business and not for consumers. If consumers may buy, the refund and cancellation clauses must follow consumer law, and a solicitor writes them.
- Refunds: proposed, none for the part of a month or year left after cancelling; a charge made in error is refunded in full; a yearly plan cancelled within 14 days of its first payment is refunded in full.
- Price changes: proposed, `NOTICE_DAYS` days' notice by email to every owner, taking effect at the next renewal and never inside a period already paid for.
- What happens to an organisation's data after cancelling: today nothing is deleted and the organisation stays on Free. Whether an organisation left unused is ever deleted, and after how long, is open; until decided the terms say what the code does.
- Whether Checkout is refused until an owner has accepted this version (proposed: yes, since the charge rests on these clauses).
- Whether the terms state a level of service. Proposed: they promise none, and point to the status page.
- Non-payment: TS-160 moves an unpaid organisation to Free. Whether anything more is said (interest, suspension) is open; proposed, nothing more.

- [ ] `/terms` has a section on liability (`#liability`) that states the cap and the exclusions the owner chose, and the sentence on what is never limited (`test/documents.test.ts`, "the terms limit liability, and say what is never limited").
- [ ] `/terms` has a section on the law (`#law`): the law of England and Wales governs the terms, and the courts of England and Wales decide a dispute (`test/documents.test.ts`, "the terms name the law and the courts of England and Wales").
- [ ] `/terms` has a section on refunds (`#refunds`) that states each case the owner chose, and no page promises a refund the section does not (`test/claims.test.ts`, "every sentence about a refund on a public page is the terms' own").
- [ ] The Price section says how a price change is told: to whom, how many days ahead, from the same constant the notice is sent by, and that it never applies inside a period already paid for (`test/documents.test.ts`, "the terms' Price section says what the pricing page says, from the same prices", extended).
- [ ] "Your data, and leaving" says what an organisation keeps, may export and may delete after it cancels, and each statement is held to the code that does it (`test/claims.test.ts`, "what the terms say happens to data after cancelling is what the plan and the export do").
- [ ] The terms' version is `TERMS_VERSION`, with this card's date, shown under the title beside the date of the first version (`test/documents.test.ts`).
- [ ] Creating an organisation sends the version of the terms the page showed, and a page showing an older version is refused and told to read it again, as for the agreement (`test/organisations/terms-acceptance.test.ts`, "creating an organisation").
- [ ] While an organisation's `terms_version` is not this one, each of its owners is asked in Workspace settings to accept, with a link to `/terms`; one owner's acceptance ends the ask for all of them and is recorded once with who, when and which version; an admin, Finance, a manager or a member is answered as for any owner-only action (`test/organisations/terms-acceptance.test.ts`, "the ask in Workspace settings", by role, by the browser and by script).
- [ ] The activity log has a `terms.accepted` record of each acceptance, naming the version (`test/organisations/terms-acceptance.test.ts`, "the activity log").
- [ ] If the owner decides so: Checkout, and a change of plan or seats, is refused with a sentence and a link while the organisation has not accepted this version (`test/plans/payment.test.ts`, "terms not accepted").
- [ ] Every owner of an organisation that exists when this version goes live is told once by email and in the bell that the terms have changed, with a link to what changed (`test/notifications/events.test.ts`, the new kind by role).
- [ ] `e2e/terms-acceptance.spec.ts`: "an owner reads the new terms and accepts them in Workspace settings", by keyboard, with axe at 390px and 1280px in both schemes; screenshots of `/terms` (the new sections) and of the ask go to the owner.
- [ ] The owner's, or a solicitor's, sign-off of the wording is recorded on this card with its date and who gave it.
- [ ] `docs/decisions.md` has an entry for the clauses and for accepting the terms by version; `docs/security.md` lists the three columns.

### TS-163 · A restore of the production database has been done once, timed, and written down

Asked for by the journey plan: "Backups before the first charge: rehearse one restore and write the runbook" (settled). TS-022a's first criterion, the rehearsal in place on the preview database, stays on that card; this card is the export of production into a scratch database. TS-022b (a nightly copy) is not part of it.

**Depends on:** nothing that is not built.
**Owns:** `docs/operations.md` (a new section, "Restoring the database"), `docs/architecture.md` (the recovery time), `app/routes/security.tsx` and `test/claims.test.ts` (what `/security` may say once a restore is rehearsed), a new `scripts/restore-check.ts` and its test.
**Interfaces:** gives the runbook, and `scripts/restore-check.ts`, which compares two databases and prints one line a check; takes the database ids from the deployment's variables, never from the repository.
**Who may:** only a platform owner who holds the Cloudflare account's access to D1, on their own machine. Not the pipeline, not a builder's session, and nobody against the production database in place: the rehearsal only reads production.
**Open decisions (owner):** the recovery time the pages state (TS-022a proposes one hour; this card measures it); whether a rehearsal is repeated on a schedule (proposed: every six months and after any change to how the database is deployed).

- [ ] The runbook's steps have been followed once, by the owner, from a clean terminal: note the Time Travel bookmark of production (`wrangler d1 time-travel info`), export production (`wrangler d1 export … --remote`), create a scratch database named for the day, import the export into it, run the checks, delete the scratch database and the export file. The date is on this card.
- [ ] The runbook says what an export does to the live database while it runs, checked against Cloudflare's documentation on the day and linked with that date, and the hour at which the rehearsal ran.
- [ ] `scripts/restore-check.ts` proves the copy: every table of `migrations/meta/_journal.json`'s last snapshot exists; the row count of every table in the scratch database equals production's at the bookmark; the applied migrations are the same list; a foreign-key check of the scratch database finds nothing; and the sum of minutes and the count of entries of one named organisation are equal in both. Its output for the rehearsal is on this card (`scripts/restore-check.test.ts` runs it against two local databases, one with a row removed, and it fails on that one).
- [ ] The runbook records the time each step took and the total, from the decision to restore to the checks passing, and the size of the export.
- [ ] `docs/architecture.md` states the recovery point (any minute of the last 30 days, by Time Travel) and the recovery time measured here, in place of a proposal.
- [ ] The export holds personal data: the runbook says it is written only to the runner's encrypted disk, is never committed, uploaded or sent, and is deleted with the scratch database at the end; the last step is a command that shows neither exists.
- [ ] The runbook has a second part, "Restoring for real": who decides, the Time Travel restore in place to a bookmark, what is lost after that minute, how the Worker is kept from writing meanwhile, and how the result is checked with the same script. It says which of its steps were rehearsed and which were not.
- [ ] `/security` says a restore was rehearsed, with the date from one constant, and no longer says none has been (`test/claims.test.ts`, "both pages state the restore window from one constant…", changed to read this card's first criterion).
- [ ] `docs/security.md`, "Known gaps and accepted risks", says that the only copy of the data is still the database's own history until TS-022b.

### TS-164 · An error in production reaches the company within minutes, with no personal data in it

Asked for by the journey plan: "one rehearsed restore and an alert on errors". The lines the Worker writes for monitors, and the owner's steps for Cloudflare Monitors, are TS-107's (`docs/operations.md`); the alert of TS-022a's fourth criterion is this card's and is ticked there with this card's evidence.

**Depends on:** TS-160 (the webhook whose failures are counted).
**Owns:** `app/entry.server.tsx`, `workers/scheduled.ts`, `app/routes/api.stripe.webhook.ts` (the log line only), `app/auth/email.server.ts` (the log line only), `docs/operations.md` ("Lines the Worker writes for monitors" and "Owner: Cloudflare Monitors"), a new `test/alerts.test.ts`.
**Interfaces:** gives four log lines of fixed shape that monitors count; takes TS-166's alerts address as the destination. Built before TS-166, it uses the platform owner's address and TS-166 moves it.
**What counts:**

| What happened                               | The line                                      | Alert when                  |
| ------------------------------------------- | --------------------------------------------- | --------------------------- |
| An error nothing caught, on the server      | `error: <Name> at <route pattern>` (as now)   | 1 or more in 5 minutes      |
| A scheduled run that threw                  | `scheduled: <duty> failed: <Name>`            | 1 or more in 5 minutes      |
| A Stripe event the webhook could not handle | `webhook: stripe <event type> failed: <Name>` | 1 or more in 5 minutes      |
| An email that was not sent                  | `email: send failed` (as now)                 | 1 or more in 5 minutes      |
| Requests answered 5xx                       | Cloudflare's own count                        | more than 5% over 5 minutes |

**Open decisions (owner):**

- Where it goes. Proposed: an email to the company's alerts address, sent by Cloudflare Monitors on Workers Logs, because an alert the Worker sent itself would be silent when the Worker or its mail is what failed. Whether it also reaches a phone some other way is open.
- A scheduled run that never starts writes no line, so nothing above notices it. Proposed: a row in `docs/security.md`, "Known gaps and accepted risks", until a customer depends on a scheduled duty to the hour.
- The thresholds in the table are proposals.

- [ ] Each of the four lines is written exactly once for its event, in exactly the shape above, and holds no email address, name, organisation name or slug, id of a person, entry description, token, or text of an error's message: a test raises each failure with such values in play and searches every line written (`test/alerts.test.ts`, one test a line).
- [ ] A scheduled duty that throws does not stop the duties after it, and the run still writes its line (`test/scheduled/duties.test.ts`, "a duty that throws").
- [ ] A Stripe event whose handling throws is answered 500 so that Stripe sends it again, writes its line once, and changes nothing (`test/plans/payment.test.ts`, "the webhook", "a handler that throws").
- [ ] The error line gains the stack without its message line, and a request id, as TS-022a asks, and the same test searches it.
- [ ] Owner: the five monitors exist in Cloudflare with the thresholds above and the destination chosen; `docs/operations.md` lists each with its filter. Each has been triggered once on purpose in production and its email arrived; the five dates are on this card.
- [ ] The alert's email, as received, holds nothing but the monitor's name, the count and the time: one received alert is pasted on this card.
- [ ] `docs/operations.md` says who hears an alert, what they do first for each of the five, and who hears it when that person is away.

### TS-165 · A person finds help, and knows how soon they will be answered

Asked for by the journey plan: "Support promise: help pages and a stated answer time" (leaning; the owner confirms). TS-050's two criteria are in this card, which replaces it.

**Depends on:** TS-166 (the support address).
**Reference for the screen:** the public pages as built (`BuyerPage`, as `/contact`); none approved for the help pages yet. The owner approves a sketch at 390px and 1280px before this card enters Ready.
**Owns:** new `app/routes/help.tsx` and `app/routes/help.$topic.tsx`, a new `app/landing/help.ts` (the topics and the answer time), `app/landing/Site.tsx` (the footer), `app/shell/ProfileMenu.tsx`, `app/routes/contact.tsx`, `app/routes.ts`, the sitemap, `test/claims.test.ts`, a new `e2e/help.spec.ts`, `docs/navigation.md`.
**Interfaces:** gives `HELP_PATH` and `ANSWER_TIME`, one constant that every page stating the time reads; takes `SUPPORT_EMAIL` from TS-166.
**Routes:** `/help` (the topics) and `/help/<topic>` (one topic). Public, no session read, no script beyond the pages' own, no form.
**Open decisions (owner):**

- The answer time. Proposed: "We answer within two working days", with working days said to be Monday to Friday in England, bank holidays apart. The owner alone answers today, so the time must hold when they are away.
- Whether support is by email only (proposed), as `/contact` is by the owner's earlier answer, or also by a form.
- Whether paying plans are promised a shorter time than Free.

- [ ] `/help` lists a topic for each flow of `docs/navigation.md`, "Flows", that is built: first sign-in, tracking time, submitting a week, approving or returning, a report and its export, inviting a person; and for paying: choosing a plan, changing seats, cancelling, and what happens to data (`test/claims.test.ts`, "the help pages cover each built flow").
- [ ] Each topic's steps name controls by the words on the page they describe: a test reads each quoted label against the route it names, so a renamed button fails it (`test/claims.test.ts`, "every control a help page names exists").
- [ ] `/help` and `/contact` state the answer time and the support address from `ANSWER_TIME` and `SUPPORT_EMAIL`, and no other page or email states a different time (`test/claims.test.ts`, "the answer time is said once").
- [ ] The public footer links to Help beside Contact, and the profile menu of the signed-in application links to it on every page (`test/claims.test.ts`, "the sitemap lists exactly the public pages, which link to one another and nowhere else"; `test/pages/destinations.test.ts`).
- [ ] A person reporting a problem is told what to include, and told not to send passwords, sign-in codes or other people's personal data.
- [ ] The mail a person sends to the support address arrives in the company's mailbox: one message sent from outside on the day of the deploy, its arrival time on this card.
- [ ] `e2e/help.spec.ts`: "a signed-in person opens Help from the profile menu and reads how to submit a week", by keyboard, with axe at 390px and 1280px in both schemes; screenshots go to the owner.
- [ ] `docs/operations.md` says who answers support mail, how the answer time is kept when they are away, and where a report of a security weakness or a data request goes instead.

### TS-166 · The company's mail is in a company mailbox, under an agreement

Asked for by the journey plan: "company mail out of the personal mailbox". Since 27 November 2026 every address at the company's domain is forwarded to a personal Gmail account with no processing agreement (TS-127, decision 80). This card ends that, and gives support and legal their own addresses.

**Depends on:** TS-160 (it changes the same sub-processor rows and the agreement's version). The owner's choice of mailbox, below, is made before the card enters Ready.
**Reference for the screen:** `/contact`, `/security` and `/dpa` as built; the rows change, the layout does not.
**Owns:** `app/landing/Site.tsx` (the addresses and `OUTSIDE_LINKS`), `app/landing/trust.tsx` (the sub-processors and `DPA_VERSION`), `app/routes/contact.tsx`, `app/routes/privacy.tsx`, `app/routes/dpa.tsx`, `app/routes/security.tsx`, `docs/security.md`, `docs/operations.md` ("The domain's mail and certificate records"), `docs/decisions.md`, `test/claims.test.ts`, `test/documents.test.ts`.
**Interfaces:** gives `SUPPORT_EMAIL` (`support@`) and `LEGAL_EMAIL` (`legal@`) on the company's domain, beside `HELLO_EMAIL`, `PRIVACY_EMAIL` and `SECURITY_EMAIL`, and an alerts address held in the deployment's settings, not in the code.
**Open decisions (owner):**

- Which mailbox. Cloudflare has no mailbox product, so this is a service outside Cloudflare, as Gmail is now. It must offer a data processing agreement and say where it stores mail. Decision 80 chose Gmail to avoid a subscription; this reverses it and costs one.
- Whether the platform owners' sign-in addresses (`PLATFORM_OWNERS`) move to the company's domain too. Proposed: yes, so that no part of running the service rests on a personal account.
- The Reply-To of the application's messages. Proposed: `support@`. Today there is none, and a reply goes to an address nobody reads.
- The data processing agreement promises 30 days' notice of a new sub-processor. Any organisation that has accepted the agreement by then is owed that notice before the new mailbox receives its mail, which sets the earliest day of the switch.

- [ ] Mail to `hello@`, `privacy@`, `security@`, `support@`, `legal@` and the alerts address arrives in the company's mailbox and no longer in a personal one: Email Routing's catch-all to the personal address is removed. One message to each, sent from outside, with its arrival time on this card (`dig +short MX`, and the routing rules as listed in `docs/operations.md`).
- [ ] `/security`, `/dpa` and `/privacy` name the new host of the company's mailbox with its agreement and where it stores mail, and none says Gmail, consumer terms, or that there is no processing agreement (`test/claims.test.ts`, "the company's mail is kept under a processing agreement on every page that says who handles it", replacing TS-127's test; "the sub-processors on /security and /dpa are the ones the notice names…").
- [ ] `DPA_VERSION` is this card's date; owners who accepted an earlier version are asked again, and were told 30 days before the switch, or the card records that no organisation had accepted (decision 60's rule; `test/documents.test.ts`).
- [ ] `/contact` lists `support@` for a problem with the product and `legal@` for the terms, notices and anything formal, beside the three addresses it has; `/terms` names `legal@` for notices once TS-162 is built.
- [ ] Every message the application sends carries the Reply-To the owner chose, set in the platform's brand; a reply to a sign-in code, sent on the day of the deploy, arrives in the company's mailbox (`test/notifications/mail.test.ts` for the header; the arrival time on this card).
- [ ] No file in the repository holds a personal mail address: `docs/security.md`'s example for `PLATFORM_OWNERS` names a placeholder, and a test searches the tracked files for an address at a free mail provider (`test/node/`, a new test using `app/organisations/free-mail.ts`'s list).
- [ ] The alert contacts of UptimeRobot, Cloudflare Monitors (TS-107, TS-164) and Stripe, and the contact addresses of the Cloudflare, GitHub, Stripe and registrar accounts, are company addresses: `docs/operations.md` lists each account and the address it holds, checked by the owner on a date on this card.
- [ ] The mail already in the personal mailbox that concerns the company is moved or deleted, and the owner records on this card which, and when.
- [ ] `docs/decisions.md` has an entry that replaces decision 80, with the options, their cost and the choice; `docs/security.md`, "Known gaps and accepted risks", loses the mailbox's row.

### TS-167 · Sign-up asks how the organisation works, and sets it up that way

The owner's instruction of 2026-12-25, and the journey plan's fourth step: "ask a few questions as sign-up does now, each only presetting a setting that can be changed". `/app/new` already asks how the organisation works (client projects, internal work or both; TS-115a) and who tracks to a project (TS-115c). This card adds the questions whose settings exist today. A question whose setting is not built joins the form in the card that builds the setting: sites in TS-140, clocking in TS-143a, the location check in TS-145, shifts with TS-141.

**Depends on:** TS-162 (both change `/app/new`); TS-115a, TS-097, TS-095 (the settings it presets; built).
**Reference for the screen:** `/app/new` as built: one page, radio groups under the name, one filled button. The owner approves the page with its new questions at 390px and 1280px before this card enters Ready.
**Owns:** `app/routes/app/new.tsx`, `app/workspace/general.server.ts` (`startWorkModel` and what it is given), a new `app/workspace/start.ts` (each question, its answers, and the settings each answer writes), `test/organisations/create.test.ts`, a new `test/workspace/start.test.ts`, `e2e/auth-journeys.spec.ts`, `docs/navigation.md` ("Flows", first sign-in).
**Interfaces:** gives `START_QUESTIONS`, a list other cards add a question to: each entry names its question, its answers, the default, and the columns each answer writes. It writes only through the functions Workspace settings already uses, so no setting has two writers.
**The questions:**

| Question                                   | Answers (the default first)                    | What it presets                                                                                       |
| ------------------------------------------ | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| How do you work? (as now)                  | Client projects; internal work; both           | `work_model`, and who tracks to a project                                                             |
| Which days do people work?                 | Monday to Friday; some weekends too; every day | The default work schedule's week (TS-097), and `non_working_days`                                     |
| Do people work overtime?                   | No; yes; yes, when it is approved              | `overtime_policy`: `none`, `allowed`, `approval`                                                      |
| Fixed hours or shifts? (from TS-141)       | Fixed hours; shifts                            | `rota`                                                                                                |
| Do people work at sites? (from TS-140)     | No; yes                                        | `sites`                                                                                               |
| Do people clock in and out? (from TS-143a) | No; yes                                        | `clocking` and `clocking_from`                                                                        |
| Check location at clock-in? (from TS-145)  | No; yes                                        | Nothing: the answer opens the setting after sign-up, where an owner must confirm the assessment first |

**Open decisions (owner):**

- "Fixed hours or shifts" has no setting to preset until the rota (TS-141) is on this board. Proposed: it is not asked until then, so that no question is asked whose answer changes nothing.
- The words of each question and answer, and their order.
- Whether an organisation that already exists is ever asked. Proposed: no; its settings are where they have always been.

- [ ] Every question has its default chosen, and the defaults are today's: an organisation created with only a name is set exactly as one is today (`test/organisations/create.test.ts`, "the defaults change nothing", comparing every column of `organisations` and the default schedule).
- [ ] Each answer writes exactly the settings the table names and no other, through the function Workspace settings uses (`test/workspace/start.test.ts`, one case an answer).
- [ ] Every setting an answer wrote can be changed afterwards in Workspace settings to any value it could have had, with nothing lost and nothing locked: the test sets each answer, then changes each setting to every other value there (`test/workspace/start.test.ts`, "every answer can be changed later").
- [ ] No answer hides a setting from Workspace settings or refuses a later choice: nothing is gated by what was said at sign-up (the same test, and `test/pages/workspace.test.ts`, by role).
- [ ] A question appears only when the setting it presets exists in the deployed code: `START_QUESTIONS` has no entry without a writer (`test/workspace/start.test.ts`, "no question without a setting").
- [ ] An answer that is not one of the question's own is answered 400, and nothing is created (`test/action-validation.test.ts`).
- [ ] The welcome on the first Today says in one sentence what was set and where to change it, with a link to Workspace settings.
- [ ] The first-run test still passes inside its 120 seconds: an address, a code, an organisation, a project, a timer, the week (TS-013's test in `e2e/auth-journeys.spec.ts`).
- [ ] `e2e/auth-journeys.spec.ts`: "a person who works weekends with approved overtime creates an organisation, and finds both set in Workspace settings", by keyboard, with axe at 390px and 1280px in both schemes; screenshots go to the owner.

### TS-140 · Sites and labour cost by site

From `research/workforce/attendance.md` §6, with §2.2 (the tables), §3.13 (an entry's site, and reports) and §5 (who sees what). The first five criteria are the spec's own; those after them are what the owner's instruction of 2026-12-25 adds.

**Depends on:** TS-115a (How you work), TS-126 (the export of everything), TS-098d (the contract's cost rate) and TS-098c (the overtime multiplier), which example K1 uses.
**Reference for the screen:** none approved yet. Sites is a list in Workspace settings like Clients (TS-011b); the owner approves a sketch at 390px and 1280px before this card enters Ready.
**Owns:** a new `app/sites/`, `app/db/schema.ts` and one migration, `app/workspace/` (the question), `app/reports/` (the grouping and the filter), `app/time/` (an entry's site), their tests, a new `e2e/sites.spec.ts`.
**Interfaces:** gives `sites` with their zone (null means the organisation's), an entry's site, and minutes by person, site and month, to Pay rules, TS-143a and TS-145; takes `resolveRate` and the money rule of `docs/security.md`.
**Tables:** `sites`, `project_sites` and `site_people`, and `time_entries.site_id`, with the columns and CHECKs of attendance.md §2.2. `sites` carries `latitude_e7`, `longitude_e7` and `geofence_m` from the start; no page reads or writes them until TS-145. `organisations` gains `sites` (boolean, 0), which the spec does not have: it is the switch the instruction asks for.
**Who may:** owners and admins change sites; managers set their people's home sites; everyone else sees names; labour cost by site is seen by owners, admins and Finance only (attendance.md §5).
**Open decisions (owner):** none of the spec's. One of this card's: whether sites need a switch at all, or simply appear once an organisation adds its first site. Proposed: the switch, so that sign-up can preset it and an organisation without sites sees no Site column, filter or picker.

- [ ] `sites`, `project_sites` and `site_people` with their CHECKs; only owners and admins write them (`test/db/sites.test.ts`; `test/pages/sites.test.ts`, by role).
- [ ] An entry's site follows §3.13's order (`test/time/entry-site.test.ts`). In this card that is the project's only site, then the picker's choice, asked only for a project with two or more sites; the attendance record's site comes first from TS-143a.
- [ ] Reports group and filter by site, with minutes by person, site and month; K1 gives £788.40; the plan is held on the scale seed (`test/reports/sums.test.ts`, "by site", K1; `test/db/scale-indexes.test.ts`, "by site").
- [ ] No amounts to managers or members (`test/pages/finance.test.ts`); the export of everything includes the tables (`test/exports/job.test.ts`).
- [ ] `e2e/sites.spec.ts`: "an owner adds a site, links a project, and reads its cost", 390 and 1280 px, light and dark, axe.
- [ ] "Do people work at sites?" is in How you work, off for every organisation that exists and for a new one unless sign-up says otherwise; an owner or admin changes it, and turning it off hides sites without deleting one (`test/pages/workspace.test.ts`, "sites", by role).
- [ ] With it off, no page shows a Site column, filter, picker or settings entry, and Timesheet, Reports and Approvals run today's statements (`test/pages/sites.test.ts`, "off costs nothing", pinning the statement counts as attendance.md §2.1 asks).
- [ ] The question joins `START_QUESTIONS` (TS-167).
- [ ] Every new route joins the cross-organisation 404 test of TS-009.

### TS-143a · A person clocks in and out, and takes breaks

From `research/workforce/attendance.md` §6, TS-143, with §2.1 (the model), §3.1, §3.2, §3.7 and §3.8. The spec's card is split in two, as `docs/ways-of-working.md` allows: this half needs no rota, as the spec says a construction gate can clock without one; TS-143b holds what reads a published shift. The owner's answers of 2026-11-30 stand: attendance is its own record with entries written inside it; times are exact, never rounded; only breaks that were taken are deducted.

**Depends on:** TS-140 (a record's site), TS-151 (`time_entries.times_from`, pull request #137, not merged), TS-049 (the store of notifications), TS-046 (submitting a week).
**Reference for the screen:** none approved yet. `/clock` is one page, designed for 390px first: Clock in, Start break, End break, Switch work, Clock out. The owner approves a sketch before this card enters Ready.
**Owns:** a new `app/attendance/`, a new `app/routes/app/clock.tsx`, `app/db/schema.ts` and one migration, `app/leave/rules.ts` (`mayWrite` for a clocker), `app/workspace/` (the question), `workers/scheduled.ts` (the reminder and the close), their tests, a new `e2e/clock.spec.ts`.
**Interfaces:** gives `clocksOn(place, day)`, attendance records and breaks as instants, and "On site now" to TS-140's reports; takes `splitAtLimit` and `MOST_WORK_MINUTES_A_DAY` from `app/leave/rules.ts`, the timer's rules for a project (TS-115b, TS-115c) and `times_from` from TS-151.
**Tables:** `attendance_records` and `attendance_breaks` as attendance.md §2.2 has them, without `shift_id` (TS-143b) and `kiosk_id` (TS-146), which their cards add; `time_entries.attendance_id`; `organisations.clocking` (`'off'`), `clocking_from`; `teams.clocks_from`; each with the spec's CHECKs.
**Who may:** a person clocks themselves; owners, admins and Finance see times, breaks, site and device; team managers see their teams'; delivery managers see minutes only; nobody changes a record but by a correction (attendance.md §5).
**Open decisions (owner):**

- TS-151 is one of the pull requests the journey plan would park, and this card cannot start without `times_from`. Either TS-151 is finished and merged first, or the column and its writers are cut out of it as a card of their own (TS-151a). Proposed: the second, since the rest of TS-151 is entry history, which clocking does not need.
- Corrections (TS-144) are not among the cards asked for, and a clocker's time comes only from the clock: until TS-144 is built, a person who forgot to clock in has no way to record the day, and neither has their manager. Proposed: TS-144 comes onto this board and is Done before clocking is turned on for any customer; this card may be built and merged before it.

- [ ] The clocking question and `clocksOn` (`test/attendance/clocks-on.test.ts`): "Do people clock in and out?" is No for every organisation that exists and for a new one, or Chosen teams, each with a "Clocks in from" day, or Everyone from a chosen day.
- [ ] With it at No, no page shows `/clock` or a control for it, no loader reads an attendance table, and Timesheet, Reports and Approvals run today's statements (`test/pages/clock.test.ts`, "off costs nothing", pinning the statement counts).
- [ ] `attendance_records` and `attendance_breaks` (`test/db/attendance.test.ts`).
- [ ] `/clock` at 390 px, on the server's clock whatever the request claims (`test/attendance/clock.test.ts`, "server clock").
- [ ] Entries tile attendance less breaks, each `timer` with `attendance_id` (`test/attendance/clock.test.ts`; a property over 200 random days: worked = Σ entries); a cell's new length on a `timer` entry makes it `set` (`test/time/times-from.test.ts`, "cell on a timer entry").
- [ ] Clocking in is never refused by a limit or a compliance check (`test/attendance/clock.test.ts`, "no time left", "never refused").
- [ ] A clocker's writes outside attendance are refused, by every writer (`test/time/entries.test.ts`, "clocker").
- [ ] The site is the person's only site, otherwise the person is asked; the running entry takes the site's only project, otherwise the picker asks, limited to the site's projects and under the timer's rules (`test/attendance/clock.test.ts`, "site and project"). An organisation without sites is asked for neither.
- [ ] The `clock-open` reminder 12 hours after clock-in, and the system's close at 16 hours with `out_via = 'system'`, `closed_by_system = 1` and the flag "Closed by the system: no clock-out" (`test/attendance/close.test.ts`, fixed clock).
- [ ] Breaks as instants and "No break clocked" on a record of more than 6 hours with none; an unclocked break is never deducted (`test/attendance/breaks.test.ts`).
- [ ] The self-submitting week, with no submit reminders to clockers (`test/attendance/submit.test.ts`; `test/notifications/reminders.test.ts`).
- [ ] An entry's site is its attendance record's site first (`test/time/entry-site.test.ts`), and Reports' "On site now" lists who is clocked in at each site, to those who may see attendance.
- [ ] `e2e/clock.spec.ts`: "Bea clocks in on her phone, takes a break, switches work and clocks out", axe.
- [ ] The question joins `START_QUESTIONS` (TS-167); the export of everything includes the two tables (`test/exports/job.test.ts`); `/privacy` and `docs/security.md` describe what a clock record holds (`test/claims.test.ts`).
- [ ] Every new route joins the cross-organisation 404 test of TS-009.

### TS-143b · A clock-in is matched to the person's published shift

The rest of attendance.md's TS-143: what reads a shift. It is written now so that nothing of the spec's card is lost, and is built with the rota.

**Depends on:** TS-143a, TS-141 (shifts and the rota) and TS-142 (a published shift sets the day's expected hours). TS-141 and TS-142 are not on this board yet.
**Reference for the screen:** `/clock` as TS-143a leaves it.
**Tables:** `attendance_records.shift_id`; `organisations.late_after_minutes` (5) and `no_show_after_minutes` (30), with the spec's CHECKs.

- [ ] The record takes the person's published shift that starts within 120 minutes of now, the nearest if there are two; its site and its project, task and work package come from the shift; a clock-in with no shift is allowed and marked "No shift" (`test/attendance/clock.test.ts`, "shift").
- [ ] C1, S1 and N1 give the spec's minutes, entries and flags (`test/attendance/clock.test.ts`).
- [ ] Lateness, early and stayed (`test/attendance/lateness.test.ts`); "Not clocked in" and `shift-missed` to its deciders; the `clock-open` reminder 60 minutes after the shift's end, and the system's close at the shift's planned end (`test/attendance/close.test.ts`, fixed clock).
- [ ] Breaks against the shift's allowance; B1; a split-shift gap is not a break (`test/attendance/breaks.test.ts`).
- [ ] On call at the workplace and sleep-in are clocked like work; on call away writes entries only for call-outs, `restricted` or not (`test/attendance/on-call.test.ts`).

### TS-145 · A site can check where a person is when they clock in

From `research/workforce/attendance.md` §6 and §3.9, changed by the owner's decisions of 2026-12-25, which replace answer A3 of 2026-11-30 ("the result only") and the spec's "flagged, never refused":

1. **When.** The check runs when a person presses Clock in on the web page, and at no other time. There is no tracking between clock actions and no position in the background: that needs a native app with always-on permission, and a data protection impact assessment by the company first. Neither is on this board.
2. **Outside the fence.** What happens is a setting of each site. It starts at flag: the clock-in is kept and marked. Block is available: the clock-in is refused.
3. **What is stored.** A rounded band of distance, never coordinates.

**Depends on:** TS-140 (sites and their fence), TS-143a (clocking), TS-150 (the retention duty that clears results).
**Reference for the screen:** none approved yet: the switch and its confirmation in Workspace settings, a site's fence and its outside rule, the first-use notice and a result on `/clock`. The owner approves a sketch of each at 390px before this card enters Ready.
**Owns:** a new `app/attendance/location.ts` (the arithmetic, no DOM), `app/routes/app/clock.tsx`, `app/sites/` (the fence and the rule), `app/workspace/` (the switch), `workers/security-headers.ts`, `app/db/schema.ts` and one migration, `app/routes/privacy.tsx`, `app/routes/dpa.tsx`, `app/landing/trust.tsx`, `app/compliance/keeping.ts`, their tests, `e2e/clock.spec.ts`.
**Interfaces:** takes a site's `latitude_e7`, `longitude_e7` and `geofence_m` from TS-140 and the clock action from TS-143a; gives each record its result and band.
**Tables:** `organisations.location_check` (boolean, 0), `location_confirmed_at`, `location_confirmed_by`, with `location_check = 0 OR location_confirmed_at IS NOT NULL`; `sites.outside_rule` (text, `'flag'`; `IN ('flag','block')`); `attendance_records.in_location` and `out_location` (`'inside','outside','rough','refused','unavailable','not-asked'`), and `in_distance_band` and `out_distance_band` (null unless the result is `outside`).
**Who may:** only an owner turns the check on or off; owners and admins set a site's fence and rule; owners, admins and a person's team managers see results and bands; the person sees their own; Finance, delivery managers and other members see none (attendance.md §5).
**Open decisions (owner):**

- The bands. Proposed, measured beyond the fence: under 100 m, under 500 m, under 2 km, 2 km or more. A band is stored only for `outside`; `inside` stores no distance.
- When a reading counts as inside. The spec's rule, distance less accuracy at most the radius, lets a reading 540 m away with 499 m accuracy pass a 50 m fence (the journey plan's correction). Proposed: keep that rule, and call a reading `rough` when its accuracy is worse than 100 m, where the spec says 500 m. The spec's example G1 keeps its three results.
- Under block, what a refused permission, an unavailable position or a rough reading does. Proposed: `outside` and `refused` are refused with a sentence that says to ask a manager; `rough` and `unavailable` are kept and flagged, since the person cannot mend them.
- The decision names Clock in. The spec also checks at clock-out. Proposed: check at both, and never refuse a clock-out whatever the rule, since a person must always be able to stop the clock.
- How long a result and its band are kept. The spec says 2 calendar years and gives no reason (the journey plan's correction). The owner states the period and its reason; until then this card cannot enter Ready.
- A blocked person has no record. Until corrections (TS-144) are built there is no way to add one, so block is not offered before TS-144 is Done. Proposed: so.

- [ ] The owner-only switch with its DPIA confirmation, stored and logged (`test/pages/workspace.test.ts`, "location check"): off for every organisation, and it cannot be turned on without the sentence "We have assessed this monitoring (a DPIA) and told our workers how it works" confirmed, beside a link to the ICO's guidance. Sign-up's answer never turns it on.
- [ ] With it off, or at a site with no fence, no position is asked for, the result is `not-asked`, and no page shows a fence, a rule, a result or a band (`test/attendance/location.test.ts`, "off asks nothing").
- [ ] `geolocation=(self)` on `/clock` only (`test/browser-policy.test.ts`).
- [ ] The position is asked for once, when the person presses Clock in or Clock out, and never on loading the page, on a timer, or from a hidden page (`e2e/clock.spec.ts`, counting the calls to the browser's geolocation over a clocked day).
- [ ] A result and a band only: G1's three cases, the 540 m reading with 499 m accuracy against a 50 m fence, which is not `inside`, and a search of every row and log line written for latitude and longitude (`test/attendance/location.test.ts`).
- [ ] The band is the one the distance beyond the fence falls in, and two readings in one band store the same value (`test/attendance/location.test.ts`, a property over random positions: the stored value is one of the bands and nothing finer).
- [ ] A site's outside rule starts at flag. At flag, outside or rough is kept and flagged "Outside <site>", never refused. At block, a clock-in the owner's choice refuses is answered with its sentence, writes no record and no entry, and a clock-out is never refused (`test/attendance/location.test.ts`, "flag", "block", by result).
- [ ] The first clock-in with the check shows what is checked, when, what is kept, for how long and who sees it, and the purpose in one sentence, before any position is asked for; a person who had already refused the browser's permission is told how to allow it and what happens if they do not (`e2e/clock.spec.ts`, "first use", "permission already refused").
- [ ] A person sees each of their results on their record, and is told there how to object and to whom: their organisation, which is the controller.
- [ ] Results and bands are cleared after the period the owner states, with the record kept (`test/compliance/keeping.test.ts`, Compliance's duty, "location results").
- [ ] `/privacy` and the data processing agreement gain the paragraph, never calling the basis consent, and `DPA_VERSION` is new; a fact sheet for the customer's own impact assessment (what is collected, when, what is stored, who sees it, how long, what is never done) is a public page linked from the switch (`test/pages/privacy.test.ts`; `test/claims.test.ts`, each statement of the fact sheet held to the code).
- [ ] No location is asked for at a kiosk (TS-146), and none is stored for a correction.
- [ ] `e2e/clock.spec.ts`: "clocking in outside the site is kept and flagged", and "clocking in outside a site that blocks is refused", with Playwright's geolocation, axe at 390px in both schemes.
- [ ] The question joins `START_QUESTIONS` (TS-167); the export of everything includes the result and band (`test/exports/job.test.ts`).
- [ ] Every new route joins the cross-organisation 404 test of TS-009.

### Drop `clients_enabled` (after TS-115a)

From TS-115a (decision 67). Waits until the release with migration 0034 has run in production long enough that no Worker of an earlier release can be rolled back to.

- [ ] A migration that ships alone drops `organisations.clients_enabled`, which nothing reads since 0034 (`hasClients(work_model)` decides), and `changeGeneral` and `startWorkModel` in `app/workspace/general.server.ts` stop writing it; `docs/architecture.md` and `docs/security.md` lose their lines about it, and `test/db/work-model-migration.test.ts` stops reading it.

### Save Planned as a report (after TS-116)

From TS-116 (decision 78). `SAVED_VIEWS` in `app/reports/saved.ts` now holds Planned beside Time, Utilisation, Profitability and Leave, through the same storage, list, rename, share and delete; no migration.

- [x] Reports › Planned offers "Save report" like Utilisation, and a saved Planned report reopens at Planned with its range and person; opened by someone with narrower rights, now or later, it shows only the people they can see, and one naming someone they can't is listed without a link and answers 404 (`test/pages/report-views.test.ts` "Saved and shared reports › Planned", `e2e/report-views.spec.ts` "Planned is saved and opened from Saved", with screenshots in `cmux-assets/browser/timesifier/planned-report/`).

### TS-113b · Fast at company size, the rest

From TS-113 (`research/corporate/scale-test.md`, D8 and D9, and its "After TS-113" section). Waits for TS-111d and TS-111e, which change Approvals, Time off and Work schedules; the lines below are at `ts-113-scale` (a3d335a) and will move.

- [ ] **The shorter day index goes.** A migration that ships alone takes away `time_entries_organisation_id_spent_on_idx`, which the wider `(organisation_id, spent_on, started_at, id)` of 0028 makes redundant (decision 58), with `EXPLAIN QUERY PLAN` showing the same plans without it.
- [ ] **Page Approvals, Time off and Work schedules** at 50 people with a name or address search, as Team and Default rates do (decision 58): Approvals sends 491 KB for an owner of 300, Work schedules 450 KB.
- [ ] **Uninvoiced's date bound.** `uninvoicedTime` and `uninvoicedExpenses` (`app/invoices/sources.server.ts:137` and `:226`) read every uninvoiced entry and expense of the chosen projects, of all time, and the approved periods that hold them (`:197`): 13,953 rows on Invoices → Uninvoiced, and 2,814 entries and 8,935 periods of an owner's Dashboards (22,713 rows).
- [ ] **Expenses' limits.** `expensesOf` (`app/expenses/expenses.server.ts:404`) and `expenseTotalsOf` (`:468`) read every expense in the range with no limit; the list grows by about 7,000 a year.
- [ ] **Page the console's lists.** Organisations (108 KB at 121 organisations) and Log (193 KB) list everything (`app/routes/platform/organisations.tsx`, `app/routes/platform/log.tsx`).
- [ ] **Repeated reads in one request** (not through `remembered`, so the memo of decision 58 does not serve them):
  - Leave (Time off): the schedule book and places, three times for a decider (`app/routes/app/time-off.tsx:124` `timetableFor`, `app/leave/leave.server.ts:221` `myLeave`, `:639` `requestsToDecide`, through `app/schedules/schedules.server.ts:40` `scheduleBookOf` and `:99` `placesOf`); `leave_kinds` three times (`leave.server.ts:220`, `:638`, `:849`); `public_holidays` three times (`time-off.tsx:125`, `leave.server.ts:222`, `:655`); the viewer's `team_members` twice (`leave.server.ts:494` `someoneElseDecides`, `:834` `teamLeaveAhead`); the viewer's time zone twice (`time-off.tsx:111`, `app/teams/people.server.ts:67`).
  - Approvals: the schedule book and places twice (`leave.server.ts:163` `leaveContext`, `:639`); `leave_kinds` twice (`:162`, `:638`); `public_holidays` twice (`:164`, `:655`); `memberships` of the same people (`app/approvals/approvals.server.ts:81`, `schedules.server.ts:105` twice); names by id twice (`approvals.server.ts:92`, `leave.server.ts:659`); the viewer's time zone twice (`app/routes/app/approvals.tsx:129`, `people.server.ts:67`).
  - Work schedules: every membership twice (`schedules.server.ts:105` `placesOf`, `people.server.ts:62`); every team twice (`schedules.server.ts:107`, `app/routes/app/schedules.tsx:136`); the viewer's time zone twice (`schedules.tsx:137`, `people.server.ts:67`).
  - Reports: every project and client twice (`app/reports/sums.server.ts:114`, `app/projects/money.server.ts:75`).
- [ ] **The reads TS-111d, TS-111e and TS-111f added.** For a manager of 120 of 150 people, Timesheet day reads 55 statements (50 before them) and Team 35 (33): the dated rules, leave and weeks for the day's limits, the people's zones, and the lock date as it reaches the person, twice (`test/organisations/request-memo.test.ts`). None reads memberships or teams again; read each once a request and bring the counts back down.

### TS-056 · Timesheet as Harvest has it: Track time, the week's days, submit from the day, getting started

Depends on: TS-012a, TS-013, TS-046, TS-052. From `docs/harvest-comparison.md`, observed in Harvest's application with rea on 2026-11-11.

- [ ] "Track time" is the Day view's one primary action. Its sheet asks for the project, a description and hours; with no hours its action is "Start timer", with hours (`1.5`, `1,5`, `1:30`) "Save entry", which places the entry with `gridEntryStart` on the day shown. A locked day refuses it (tests).
- [ ] Above the day, the period's seven days, each a link to its day with its total, the day shown marked, and the period's total (test, and totals equal the Week view's).
- [ ] The Day view's foot holds the period's status and its one submission action, the same action as the Week view's (test).
- [ ] Getting started on Timesheet: add a project, track an entry, open the week, "n of 3"; each step ticks from what the database holds; "Put away" hides it for that person; it is gone once all three are done (tests).
- [ ] Keyboard alone and axe with WCAG 2.2 AA at 390px and 1280px in both schemes (browser test).

### TS-057 · Projects and Clients as Harvest has them: search, grouped by client, hours spent

Depends on: TS-011a, TS-011b. From `docs/harvest-comparison.md`.

- [ ] Projects has a search field, by project or client name, kept in the address (`?q=`), that narrows the list on the server (test).
- [ ] Projects are listed under their client's name, clients in name order, then "No client"; while Clients is off there are no groups (test).
- [ ] Each project shows the hours tracked on it to date, finished and running entries alike, summed in one query (test, and a property test that it equals the entries' sum).
- [ ] Clients has a filter field by name, kept in the address (test).
- [ ] Keyboard alone and axe at 390px and 1280px (browser test).

### TS-058 · Team's week and Approvals as Harvest has them: totals, filter, status and grouping

Depends on: TS-045, TS-047. From `docs/harvest-comparison.md`.

- [ ] Team > This week shows the week's total hours above the people and a filter by name, kept in the address (test).
- [ ] Approvals has a status choice, Pending, Approved, Returned and Not submitted, in the address (`?status=`), replacing its tabs, and a grouping by person or by project (`?group=`), each with the period's total hours (tests per role).
- [ ] Keyboard alone and axe at 390px and 1280px (browser test).

### TS-059 · Reports stepped by range

Depends on: TS-014a. From `docs/harvest-comparison.md`.

- [ ] Beside the range, "Previous" and "Next" move it by its own length: a week by a week, a month by a calendar month, a custom range by its number of days; the address changes and the report follows (tests, including a month that ends on the 31st).
- [ ] Keyboard alone and axe at 390px and 1280px (browser test).

### TS-046 · Timesheet periods and submission

Depends on: TS-012b, TS-013.

- [ ] An organisation has a timesheet period (a week by default); a person's entries for a period can be submitted once, after which they cannot be edited unless the submission is withdrawn before a decision or the period is returned (tests).
- [ ] The Week view has "Submit week" at its foot, with a confirmation, and its header shows Not submitted, Submitted, Approved or Returned (test).
- [ ] A person withdraws a submission that has not been decided, and can edit again; the withdrawal is recorded (test).
- [ ] The Today destination is renamed Timesheet, with Day and Week views and a History tab; History lists each past period with its status (draft, submitted, approved, returned) (test).
- [ ] A returned period shows the reason and can be corrected and submitted again (test).
- Open for the owner: the default period, and whether a submission requires a full set of expected hours.

### TS-049b · Each organisation's reminders on a Queue

Depends on: TS-049.

Decision 69 bounds the reminders: at most 300 of an invocation's 1,000 D1 queries a run, every minute, one pass over every organisation with work, from where the last run stopped. That pass is shared: at about 750 organisations with work in an hour (about 17,000 queries), a reminder can come an hour late. The long-term fix is a Queue per organisation, so each has an invocation, and its 1,000 queries, of its own.

- [ ] The hourly run reads which organisations have work (`remindableOrganisations` and the deadlines due within 25 hours) and sends one message per organisation to a Cloudflare Queue; the consumer runs that organisation's reminders, and `reminder_pass` and the every-minute run of the reminders are removed. The keys still make each reminder once in its period, and each is still due at or after its moment (tests).
- [ ] A message that fails is retried by the Queue and then goes to a dead-letter queue that is logged; a retry sends nothing twice (test).
- [ ] The running timers of an organisation are checked against their days' rules in a fixed number of queries, not about 10 each (a test that counts the queries for 1 and for 50 running timers).
- [ ] A test of the consumer with 200 organisations with work, each in its own message, shows no invocation over 1,000 queries, each counted by `countedDatabase` (`app/db/budget.ts`).
- [ ] `docs/decisions.md` entry 69 gains the Queue's evidence; `wrangler.jsonc` binds the queue and its dead-letter queue in each environment.

### TS-050 · Help and support

Depends on: nothing beyond what is built. Replaced by TS-165 (2026-12-25), which holds these two criteria with the answer time; this card is not pulled.

- [ ] A help page reachable from the profile menu, with the questions a person asks in the first week, and a way to report a problem that reaches the owner (test that the link resolves and the report is received).
- [ ] The page answers each flow of `docs/navigation.md`, "Flows", that is built: first sign-in, tracking time, submitting a week, approving or returning, a report and its export, inviting a person.

### TS-051 · The timer in the navigation

Depends on: TS-012a.

From the check against Harvest in `docs/navigation.md`: Harvest's sidebar starts with a Timer button, and a running timer is stopped from the navigation on any page.

- [ ] On every page of an organisation, the navigation holds the timer's control before its first link. With nothing running it is "Start timer", which opens the Day view with the timer's form; with an entry running it shows the project, the time elapsed and "Stop" (test).
- [ ] "Stop" in the navigation stops the person's running entry through TS-012a's `stop`, and the person stays on the page they were on (browser test).
- [ ] The navigation and the Day view show the same elapsed time to the second, and the control reads its state again as the Day view does, when the window gains focus and every 30 seconds (browser test with a controlled clock).
- [ ] The control is worked with the keyboard alone, has an accessible name and is not announced every second; axe with WCAG 2.2 AA tags reports no violations at 390px and 1280px (browser test).

### TS-052 · A week's hours typed in a grid

Depends on: TS-012b; for locked periods TS-046.

From the check against Harvest in `docs/navigation.md`: Harvest's Week view is a grid of projects by days, with a row added per project and hours typed into each day.

Decided by the owner on 2026-11-11: an hour typed into a cell becomes one entry, which starts when the last entry of that day ends, or at 09:00 in the person's time zone when the day has none, and lasts the hours typed. A Timesifier entry has a start and an end (TS-012a) and a cell holds only a number of hours; Harvest offers its grid only to accounts that track durations, not start and end times. The rule is `gridEntryStart` in `app/time/` (TS-053).

- [ ] The Week view shows a row for each project with time that week, and "Add row" adds one. Hours typed into a day's cell are saved, and a cell emptied removes that project's time on that day (tests).
- [ ] A cell that holds more than one entry, or a running one, shows its total and is changed in the Day view (test).
- [ ] "Copy last week's rows" adds the projects of the week before with empty cells; no hours are copied (test).
- [ ] A day in a submitted or approved period cannot be changed from the grid (test).
- [ ] Each day's total and the week's total equal the sums of their cells (property test).
- [ ] The grid is worked with the keyboard alone, from cell to cell, and axe with WCAG 2.2 AA tags reports no violations (browser test).

### TS-037 · The signed-in product in the landing page's direction

Depends on: TS-030 and TS-036. Asked for by the owner on 2026-11-11. It enters Ready when TS-036 is pulled. It builds no timer and no feature card: Today, Reports and Projects stay empty until their own cards.

- [ ] `docs/design-direction.md` holds the written convention for the shell, a form page, a list page, and an empty or error state.
- [ ] One page, Settings, is built to the convention and seen by the owner before any other page is changed.
- [ ] The shell follows the convention at 390px and 1280px in both schemes (browser test, and screenshots the owner has accepted).
- [ ] The organisation chooser at `/app` and the page that creates an organisation at `/app/new` follow it.
- [ ] Members and invitations at `/app/:organisation/settings/members` follow it.
- [ ] The invitation page and its "no longer valid" state follow it.
- [ ] The not-found page and the error page each have a heading, one sentence and one way out (test).
- [ ] Today, Reports and Projects are honest empty states: each says what will be there and offers nothing that does not work (test).
- [ ] A test follows every link a signed-in owner and a signed-in member can reach, and each answers 200 or leads to an element on the page.
- [ ] The existing behaviour and tests of navigation, focus and transitions are kept: `e2e/shell-navigation.spec.ts`, `e2e/shell-transitions.spec.ts`, `e2e/shell-accessibility.spec.ts` and `e2e/reduced-motion.spec.ts` pass, changed only where a name on the page changed.

### TS-022a · Recovery and one alert

Depends on: TS-003. Done before TS-012a is pulled. The 5% figure and the one hour below are proposals; the owner confirms them by approving this board. Since 2026-12-25 the restore of production's export is TS-163 and the alert is TS-164; the criteria below stay here and are ticked with those cards' evidence.

- [ ] An in-place Time Travel restore has been rehearsed on `timesifier-preview`, and an export of that database has been imported into a scratch database. The steps and the date are on this card.
- [ ] The pipeline prints `wrangler d1 time-travel info timesifier` before it applies migrations to production, so the log of every deploy holds the point to return to.
- [ ] The smoke test makes one check through D1: `POST /api/auth/sign-in/email-otp` with a well-formed wrong code answers 400, not 500.
- [ ] When more than 5% of requests are answered 5xx over 5 minutes, or one `email: send failed` line is logged, an email reaches the owner. Each has been triggered once on purpose, and the date is on this card.
- [ ] No log line holds an entry's description (test).
- [ ] `docs/architecture.md` states the recovery point (any minute of the last 30 days) and the recovery time (one hour).
- [ ] `docs/security.md`, "Known gaps and accepted risks", says that the only copy of the data is the database's own history until TS-022b.

From TS-027: an unexpected error is now logged as its name and the path, and nothing else. That keeps addresses and tokens out of the log, and it also keeps out what a person needs to find the fault. This card adds the stack without its message line, and a request id, to that line.

### TS-043 · A ceiling on the email the application sends

This card was TS-032 until 2026-11-11, when that number went to the card that took the deployment's settings out of the code.

Depends on: nothing. Done before TS-030 is deployed: anyone may make an account, and today nothing bounds the total number of messages.

- [ ] One client address is sent at most a fixed number of sign-in codes a day, whatever addresses it names; the next request is answered like a served one and nothing is sent (test). The number is written in `docs/architecture.md`.
- [ ] The application sends at most a fixed number of messages a day in all, set below the Email Service quota; above it nothing is sent and one line is logged (test). The number is written in `docs/architecture.md`.
- [ ] Both counts are kept under a keyed hash or a fixed name, never an address (test).

### TS-021a · Account deletion

Depends on: TS-012a. Moved ahead of reports by the owner on 2026-11-11, because anyone may make an account.

- [ ] A signed-in person can delete their account from Settings. The confirmation is a sheet in which they type the account's email address.
- [ ] Deleting an account ends every session of the person and removes their memberships, and the invitations they sent.
- [ ] Time entries keep their `user_id`. The `users` row stays; its name becomes "Deleted person" and its address becomes a value that identifies nobody and can receive no mail. A test lists every table with a column that refers to a person and checks each; it fails when a table is added and not listed.
- [ ] The last owner of an organisation with other members must hand it over first; the sheet says so and nothing is deleted (test).
- [ ] The privacy page says how to delete an account, in the words of the Settings page.

### TS-012b · Manual entries

Depends on: TS-013.

Not Ready. One decision is open, and it is the owner's: whether `style` attributes stay banned by the Content Security Policy. React Aria's date and time components write them. Either the policy gains `style-src-attr 'unsafe-inline'` and the components are used as shipped, or the ban stays and this card builds date and time fields on React Aria's hooks. The answer becomes decision 28 before this card enters Ready. TS-014a's date range waits on the same answer.

- [ ] A person can add, edit and delete their own entries by hand; an end before its start is rejected (test).
- [ ] An owner or admin can see another member's entries and cannot change them (a test for every cell of this card's role table).
- [ ] An entry can be added from the keyboard alone, without the pointer (browser test).
- [ ] A day and a time typed by a person are read in the person's time zone (decision 26); a time that does not exist on that day, in the hour a clock change skips, is rejected (test).

### TS-039 · Month and year views

Refined on 2026-12-25 to meet the Definition of Ready (`docs/ways-of-working.md`), with its goldfish review answered below.

**What it adds.** Two things to a person's own Timesheet: under the month calendar, a sheet of that month's totals by project; and a year view, one calendar year with a total for each month, each project and the year. The owner asked for advanced calendar features in the product's own look and never a generic one. That look is "the departure sheet", the name `docs/design-direction.md` gives the design direction: ink rules on paper, tabular figures, rows like a departure board.

**What is already there.** TS-062 built the month as Timesheet's calendar. It shows each day's total, each week's and the month's. A week's total is the Week view's, the whole week, so a week that crosses the end of the month is counted whole in its row; the month's total counts the month's own days only.

**Before it is pulled.** Every card under "Depends on" is Done, and the owner has said that the screen under "Reference for the screen" is the one wanted. Silence is not a yes. Nothing else is open.

**Depends on:** TS-013 (the Day and Week views), TS-062 (the calendar this card extends) and TS-161 (the drag on the month, which changed `CalendarMonth.tsx`). All three are merged (#34, TS-062's pull request and #154). TS-161's criteria are ticked; TS-013 and TS-062 wait only for the owner to accept their screenshots.

**Reference for the screen:** the month calendar as built by TS-062, and `docs/design-direction.md`, "For the product screens". From that section this card uses `Ledger` (`app/components/Ledger.tsx`: one 2px ink frame; a heading line with what the sheet is at the left and one word at the right; rows of a title, at most one quieter line under it in `body-medium`, and a figure at the row's end; at most one total line), "Totals and figures" (a figure a person might compare is tabular and condensed), "Empty states", and "The amber band, and where it is allowed", whose rule 3 keeps amber for today's column. Below, "sheet" means one `Ledger` on the screen. Nothing here is a new pattern.

- _The month, by project._ Under the month's grid, 40px below it, one sheet. Its heading line reads "By project" at the left and the number of projects at the right: "3 projects", "1 project", "No projects". A row's title is the project as `ProjectName` names it, its code first, an archived one still named; its figure is the project's total on the month's own days. A project has a row if it has an entry on those days, whatever the total. The rows run from the most time to the least; two equal totals keep the order of `projects` in `TimesheetBase`, which is by name. The total line reads "Month total". It is added up in the browser from the entries the month already has and the same `now` its header uses, so the two "Month total" figures are one number, with a timer running too.
- _The year._ The calendar's header row as the month has it: the title is the year ("2026") and the total reads "Year total" with its figure. Under it two sheets, 40px apart.
  - "Months": the heading line reads "Months" at the left and the year at the right. Twelve rows, January to December, always all twelve. A row's title is the month's name without the year ("January"), its figure the month's total, 0:00 where it has none or is still to come. The whole row is a link to that month's calendar, named "January 2026, 12:30". The month that holds today has the row's one quieter line, "This month", and `aria-current="date"`; it is not amber. The total line reads "Year total".
  - "By project": as the month's, over the year's days, with the total line "Year total".
- _Empty._ A month or a year with no entry keeps its "By project" sheet: the heading line with "No projects", then one sentence where the rows would be, "The projects you track time to in November 2026 are listed here, each with its total." (for a year, "in 2026"), then the total line at 0:00. The sentence is the same for a month past, present or to come. It has no button: the calendar above it and the navigation's Track time are how the first row is made. A month with a running entry is not empty.
- _Figures._ Each total is added up from the entries' own lengths in milliseconds (`totalOf`) and written once by `formatDuration` (`app/time/format.ts`), hours not capped at a day ("1204:30"), as every view of Timesheet does. A total counts regular time and overtime together, as the month's total does. The year's figures are those of the server's last answer; they do not tick, and the page reads them again on focus and every 30 seconds, as every page does (`app/timesheet/live.ts`).
- _The zoom._ The control that today runs Month, Week, Week in detail, Day gains "Year" as its farthest level (`ZOOM_LABELS`). At the year its step out is unavailable, exactly as its step in is at the Day view today.

**Owns:**

- `app/timesheet/views.ts`: `CALENDAR_SCALES` gains `"year"`.
- `app/timesheet/views.server.ts`: `chosenView` reads `scale=year`.
- `app/timesheet/calendar-sheets.ts`: `calendarDays` for a year, and `ZOOM_LEVELS`, `ZOOM_LABELS`, `zoomLevel` and `zoomPath` with the year.
- `app/timesheet/aim.ts`, which works out in the browser the range an address aims at and its Previous and Next before the server answers: the year's.
- `app/timesheet/timesheet.server.ts`: the calendar's case of `timesheetData`, and the type `CalendarData`.
- `app/timesheet/CalendarView.tsx` and `app/timesheet/CalendarMonth.tsx`: the year's place in the view, and the month's sheet.
- New: `app/timesheet/CalendarYear.tsx`; `app/timesheet/year-sheet.ts` (the arithmetic, no DOM); `test/timesheet/year-sheet.test.ts`.
- `test/timesheet/calendar.test.ts`, `test/pages/timesheet.test.ts`, `e2e/calendar.spec.ts`.
- In the documents: the Timesheet row of `docs/navigation.md`, and the row "Day, week, month and year" of `docs/product.md`.

It changes no file under `app/teams/`, `app/leave/`, `app/routes/` or `app/shell/`.

**Interfaces:** takes `entriesOn` and `ProjectName` from `app/timesheet/timesheet.server.ts`; `SheetEntry`, `durationOf` and `totalOf` from `app/timesheet/sheets.ts`; `monthSheet`, `monthOf`, `monthAfter`, `calendarDays`, `zoomStep` and `zoomPath` from `app/timesheet/calendar-sheets.ts`; `calendarPath` from `app/timesheet/views.ts`; `Ledger`; `formatDuration`. It gives, from `app/timesheet/year-sheet.ts`, two functions in which `now` is the instant a running entry is counted up to:

- `projectTotals(entries, first, last, now)`: each project's total over the entries whose stored day is from `first` to `last`, most first.
- `yearSheet(entries, year, now)`: the twelve months with their totals, the projects' totals and the year's.

`ZOOM_LEVELS` gains `"year"` as its first level. Its only readers are `zoomStep`, `zoomLevel` and `zoomPath`, called from `CalendarView.tsx`; none reads it by position. `ZOOMS`, the values `zoom=` takes, is another list and does not change, so `zoom=year` stays a 400. TS-041, the team calendar, takes nothing from this card and gives it nothing.

**Routes:** no new route and no new module. Both views are addresses of Timesheet itself, `/app/:organisation`, module `routes/app/timesheet.tsx`, read by its loader. Its action gains no intent.

| Level          | Address after `/app/<slug>`                           |
| -------------- | ----------------------------------------------------- |
| Year           | `?view=calendar&scale=year&date=YYYY-MM-DD`           |
| Month          | `?view=calendar&scale=month&date=YYYY-MM-DD`, as now  |
| Week           | `?view=calendar&date=YYYY-MM-DD&zoom=compact`, as now |
| Week in detail | `?view=calendar&date=YYYY-MM-DD`, as now              |
| Day view       | `?day=YYYY-MM-DD`, as now                             |

- The year is the calendar year, 1 January to 31 December, that holds `date`, or the one that holds today in the person's zone when `date` is left out. The year view takes `view`, `scale` and `date` and no other field: `zoom` beside `scale=year` answers 400, as it does beside `scale=month`, and so does any other field, `person=` among them. A `date` that is not a day the calendar has (`2026-02-30`, `x`) answers 400 through `Day`, as it does for the month. `scale=year` answers 400 today (`test/pages/timesheet.test.ts`, "answers an address it cannot read with 400"); that line of the test changes with this card.
- The zoom's control and the keys `-` and `+` step between the levels. Out from the month is the year that holds its `date`, with `date` kept; in from the year is the month that holds its `date`. Previous and Next step one year, with no limit, and write `date` as that year's 1 January, so in from there is January; they are named as `aim.ts` names the month's, with "year". Today leaves `date` out. A month's row leads to `calendarPath(slug, { scale: "month", date })` with the month's first day.

**Tables:** none, and no migration. Both views read `time_entries` alone, through `entriesOn`: the person's rows whose stored day is in the month or the year, one statement answered from the index `time_entries_organisation_id_user_id_spent_on_idx`; and the projects' names, which every view of Timesheet already reads. The stored day, `spent_on`, is the day in the person's zone on which the entry started, written when it was tracked (TS-111; decision 26 in `docs/decisions.md`). It alone decides which month and year an entry is in, here as on the month calendar, so the views cannot disagree if a person later changes zone. Every entry has a project (`project_id` is never null) and no project is ever deleted (TS-011a), so the totals by project always add up to the whole. For the year the loader sends the browser the totals only, never the entries; it reads no locks, day rules, leave or submitted weeks. Nothing is stored: every figure is added up on each request.

**Who may**

The roles are those of `docs/security.md`, "Organisations and roles"; a manager is a person of any role who manages a team. Timesheet is every member's and is always the person's own, so the columns are alike; the table is here because every feature card has one and a test reads each cell. Another person's time is read on Team and Reports, which this card does not change.

| Action                                                            | owner | admin | Finance | manager | member |
| ----------------------------------------------------------------- | ----- | ----- | ------- | ------- | ------ |
| See their own month's totals by project                           | yes   | yes   | yes     | yes     | yes    |
| See their own year: each month, each project and the year         | yes   | yes   | yes     | yes     | yes    |
| See another person's month by project or year at these addresses  | no    | no    | no      | no      | no     |
| Have another person's entries counted in any total on these views | no    | no    | no      | no      | no     |
| Change anything from the year view's own content                  | no    | no    | no      | no      | no     |

**Acceptance criteria**

Page tests set the clock with `clockAt` (TS-124), so each request has one `now`. "Both schemes" is light and dark. "Every week start" is each weekday an organisation may start its week on.

- [ ] The month's totals by project, in the person's time zone, and their sum, which is the month's (test). Test: `test/pages/timesheet.test.ts`, "shows the month's totals by project under the month, most time first, an archived project named, and their total the month's", with a person in Auckland whose entry late on the last day of the month by London's clock is in the next month.
- [ ] The year view shows one calendar year: a total for each month, each project, and one for the year (test). Test: `test/pages/timesheet.test.ts`, "shows a calendar year: twelve months each with its total, each project's total, and the year's".
- [ ] For random sets of entries, the month's total equals the sum of its day totals and the sum of its project totals; the year's total equals the sum of its month totals and the sum of its project totals; and a month's total in the year view equals the month view's total for that month (property test). Test: `test/timesheet/year-sheet.test.ts`, "for random sets of entries, every total is the sum of its parts", on the lengths in milliseconds before they are written, in London and Auckland, for every week start, with a running entry among them, against `monthSheet` and `totalOf` at the same `now`.
- [ ] An entry belongs whole to the local day it starts in (decision 26): one from 23:30 on the last day of a month to 00:30 is counted in the first month only (test). Test: `test/timesheet/year-sheet.test.ts`, "counts an entry across midnight on 31 January in January alone, and one across midnight on 31 December in the first year alone, a running one too", and "follows the stored day where it differs from the start in the person's zone now".
- [ ] With two members in one organisation, neither view shows the other's entries or counts them in a total (test). Test: `test/pages/timesheet.test.ts`, "neither the month by project nor the year shows or counts another member's entries".
- [ ] Every cell of this card's role table. Test: `test/pages/timesheet.test.ts`, "the month by project and the year are %s's own" over owner, admin, Finance, a manager and a member: each opens both addresses with status 200 and reads their own figures and none of a colleague's; an address with `person=` naming a colleague answers 400 to each; and the year's `main` holds no form.
- [ ] The address: `scale=year` with and without `date` is read; `scale=year&zoom=compact`, `zoom=year`, `scale=decade`, `scale=year&date=2026-02-30` and `scale=year&person=x` answer 400. Test: `test/pages/timesheet.test.ts`, "answers an address it cannot read with 400", changed; `test/timesheet/calendar.test.ts`, "is the calendar year of the day on the year's scale".
- [ ] The year and "This month" are the person's own: at 11:30 UTC on 31 December a person in Auckland, with no `date`, is shown the new year with January marked, and a person in London the old one with December marked; a year that does not hold today marks no month. Test: `test/pages/timesheet.test.ts`, "opens on the year of the person's today, and marks this month in that year alone".
- [ ] The zoom, the steps and the links; the steps between month, week, week in detail and the Day view are as they were. Browser test: `e2e/calendar.spec.ts`, "zooms out from the month to the year and back by its control and by - and +; Previous, Next and Today step by year; a month's row opens that month", and the existing "zooms from the week in detail out to the week and the month, and in to the Day view…" still passes.
- [ ] A month and a year with no entry say what will be listed, in the words of the Reference, with "No projects" and a total of 0:00, and the year still lists twelve months. Test: `test/pages/timesheet.test.ts`, "says what a month and a year with no time will list".
- [ ] A year of 5,000 entries is answered with its totals, and the answer holds no entry: no description and no entry id. Test: `test/pages/timesheet.test.ts`, "answers a year of 5,000 entries with totals alone".
- [ ] With the keyboard alone a person reaches the year from the month, moves through the months with Tab and opens one with Enter; axe with WCAG 2.2 AA finds nothing on the month with its sheet and on the year, at 390px and 1280px in both schemes, and nothing overflows the window at 390px. Browser tests: `e2e/calendar.spec.ts`, "with the keyboard alone: out to the year, to a month and into it", and "axe finds nothing on the month by project and on the year; nothing overflows the window" for each width and scheme.
- [ ] Every new route joins the cross-organisation 404 test of TS-009: there is none, and "the list of an organisation's routes" in `test/pages/isolation.test.ts` passes unchanged.
- [ ] No migration: `git diff --stat origin/main...HEAD -- migrations app/db` prints nothing.
- [ ] `docs/navigation.md` (the Timesheet row) describes the year and the month's sheet, and `docs/product.md` no longer says the month and the year are only on the board.
- [ ] typecheck, lint, the tests and the browser tests pass in the pipeline.

Screenshots of the month with its sheet and of the year, at 390px and 1280px in both schemes, go to the owner before merge.

**Not in this card:** another person's month or year (Team and Reports); a bar or chart of the months; a table of projects by months; totals by client, task or work package; overtime set apart in the totals by project; a CSV of either view (Reports exports); a year other than the calendar year; events from an outside calendar (TS-016).

**Goldfish review (2026-12-25).** Four reviewers who had this card and nothing else each read it through one lens. What they found, and the answer, which is now in the text above:

- _More than was asked._ Cut: the bar of each month's share of the busiest month, which nobody asked for and which left its place, size and empty case to the builder. Kept, with the reason: the year as a level of the zoom, because the zoom is the calendar's one way between its scales; a month's row as a link, as a day and a week already open theirs; the count on the heading line, which is `Ledger`'s own; the role table, which the Definition of Ready asks for; "This month", as every calendar marks today. The criterion that the route tests pass unchanged became the one line the rules ask of a feature card.
- _Built without deciding design._ Settled: every entry has a project; the count's three wordings; the order of equal totals; which projects have a row; where "This month" sits; the months' names and the link's name; the "Months" sheet's heading and total; the empty sheet line by line; the zoom's word and its end; a bad date; that the month's sheet is added up beside its header so the two never differ, and that the year does not tick.
- _What breaks._ Fixed: "no form or button that writes" was false of the month, which has the drag, and now reads the year's `main` alone. The stored day alone decides the month and the year, with a test where it differs from the zone. `ZOOM_LEVELS` has no reader by position and `zoom=year` stays 400. Totals are compared before they are written, so rounding cannot fail the property. The clock is fixed in page tests, with the new-year case in Auckland. The year sends totals only, with a test at 5,000 entries. The no-migration command compares with the branch's own base.
- _A newcomer can follow it._ The card now opens with what it adds and what must be true before it is pulled; "the departure sheet", `Ledger`, rule 3, the stored day, `aim.ts`, `now`, the schemes and TS-041 are each said in a clause; the levels of the zoom have a table of addresses.

**Open decisions (owner):** one, and it does not change what is built: the owner's yes to the screen under "Reference for the screen" before the card is pulled. It is made only of patterns `docs/design-direction.md` already holds.

### TS-020 · Audit log

Depends on: TS-009.

- [ ] A table `audit_records` with the columns `id`, `organisation_id` (null for an event outside any organisation), `actor_user_id` (null when nobody was signed in), `action`, `subject`, `created_at`.
- [ ] Sign-in, role change, invitation, export and deletion each write a record. A failed sign-in is recorded without an organisation, under a keyed hash of the address.
- [ ] Records cannot be changed or deleted through the application (test).
- [ ] An owner or admin can read their organisation's records and no other organisation's; a member cannot (test).
- [ ] No record contains a secret, a session token or entry text (test).
- [ ] Audit records keep their user id. Account deletion removes the person's name and address, and the id then shows as "Deleted person". This is the one exception in TS-021a's table test.
- [ ] A record is kept for a fixed period, written in `docs/security.md`; older records are deleted by TS-033's job.

### TS-021b · Export of personal data

Depends on: TS-014b, TS-020 and TS-018. Which of the last two stays in release 1 is an open question for the owner; this line follows the answer.

- [ ] A person can download everything held about them as JSON.
- [ ] `docs/data-protection.md` lists what personal data is held, why, where, and for how long.

### TS-015 · AI category suggestions

Depends on: TS-012a.

Not Ready: the model, the accuracy it must reach, the daily spend limit and what a person sees when the model fails are not decided.

- [ ] For an entry with a description, the application suggests a project; the suggestion is applied only when the person accepts it.
- [ ] A labelled set of at least 30 example entries is committed; `pnpm eval:categories` reports accuracy, and the threshold it must meet is written on this card before the first run.
- [ ] A description that contains instructions ("ignore the above and…") produces a project suggestion or none, never different behaviour (test with at least 5 such inputs).
- [ ] Requests go through AI Gateway with a daily spend limit; the limit is written in `docs/architecture.md`.
- [ ] The model receives the description and the organisation's project names, nothing else (test inspects the request).

### TS-016a · A person adds a calendar by its address, and Timesifier reads it

Refined on 2026-12-25, with its goldfish review answered below. TS-016 (calendar import) is split in two so that each part is one working session and one pull request: this card reads and keeps a calendar's events, and TS-016b shows them on Timesheet. No criterion of TS-016 is dropped: its first is shared between the two, and its other three are here. **Not Ready:** it waits on two decisions of the owner's, the first two listed at its end. The three things TS-016 said were not decided (the key, the defence against an address that resolves somewhere else, and how often a calendar is read again) each have a proposal below; the first of them is one of the two decisions.

**What it adds.** On the page below My account where a person makes calendar feeds, a second section: "Calendars you bring in". A person pastes the secret address in iCal format (ICS) that Google Calendar, Outlook or Apple Calendar gives for a calendar, and names it. Timesifier reads that address from the server, keeps each event's time and title for that person alone, and reads it again every hour. Nothing shows on Timesheet until TS-016b.

**What is already there.** Calendar feeds (TS-089) go the other way: Timesifier publishes a person's leave and entries as ICS at a secret address (`app/integrations/feeds.server.ts`, `app/integrations/ics.ts`, the page `routes/app/calendar-feeds.tsx` at `account/calendar`). Webhooks (TS-087) are the one place the Worker already calls an address a person typed: `webhookAddressProblem` refuses anything but `https` to a public host by name, and a delivery follows no redirect. `app/organisations/dns.server.ts` already asks Cloudflare's resolver over HTTPS. Nothing in the product encrypts a value today: every secret it keeps is a keyed hash, which cannot be read back, and an address must be.

**Words.** A card is Ready when nothing about it is left to decide, and is pulled when it leaves Ready to be built. "The owner" is the owner of the product, except in the role table, where an owner is the role of that name in an organisation. A sheet with a heading line is a `Ledger` on the page (`app/components/Ledger.tsx`: one 2px ink frame, a heading line, rows of a title with at most one quieter line, at most one total line); a form that a button opens is called a form. "The sentence" is the one of TS-016's last criterion: "This calendar could not be read. The events already imported are unchanged." The export of everything is the ZIP of an organisation's records an owner asks for (TS-126).

**Before it is pulled.** A condition, not a report: every card under "Depends on" is Done (merged is not Done), the two decisions that block Ready are entries in `docs/decisions.md`, the owner has set the new secret in production, and the owner has said that the screen under "Reference for the screen" is the one wanted. Silence is not a yes.

**Depends on:** TS-089 (the page and its sheet for a secret; built), TS-087 (the address check; built) and TS-049 (the every-minute scheduled run; in Review). TS-013, which TS-016 named, is TS-016b's.

**Reference for the screen:** the Calendar feeds page as built: its heading and lead, its section "Your feeds" as a `Ledger`, and `SecretFormSheet`. `docs/design-direction.md`, "For the product screens" ("Empty states"). Nothing here is a new pattern.

- _The section._ Under "Your feeds", 40px below it, a section headed "Calendars you bring in" with one sentence, "Show your meetings beside your time. Only you see them.", and a sheet. Its heading line reads "Calendars" at the left and how many at the right ("2 calendars", "1 calendar"). The rows are in the order of their names, then of when they were added; two may share a name. A row's title is the name the person gave. Its one quieter line is one of three: "calendar.google.com, not read yet"; the host and when it was last read, "calendar.google.com, read 25 December 2026 at 14:05" (`formatDayAndTime`, in the person's zone, as "Your feeds" writes a time); or, where the last read failed, the sentence alone. At the row's end the button "Remove", a text button. Under the sheet "Add calendar", outlined; with three calendars it is replaced by the line "You have three calendars. Remove one to add another."
- _The form to add._ Titled "Add calendar". "Name", required, at most 80 characters; refused with "Give the calendar a name of at most 80 characters." "Address", required, with under it "The secret address in iCal format from your calendar's settings. It is kept encrypted and is never shown again."; one that rule 1 refuses, an empty one and one too long among them, is said at the field: "The address must start https:// and name a public host." Then "Add calendar", filled, and "Cancel". The form closes, and the page's status line says "Calendar added. It is read within a minute."
- _Removing._ "Remove" asks once, in a dialog headed "Remove this calendar?": "Its events are deleted from Timesifier. Your calendar itself is not changed.", with "Remove" and "Cancel". The status line then says "Calendar removed."
- _Empty._ The sheet keeps its heading with "No calendars" at the right, then "Calendars you add are listed here, with when each was last read."
- _The page's lead_ becomes "Subscribe Google Calendar, Outlook or Apple Calendar to your approved time off, and bring your own calendar's meetings in beside your time.", with its clause about a team's time off kept for a manager; the page's name, "Calendar feeds", and its address stay.

**The rules.**

1. **The address, judged when it is added.** At most 2,048 characters. `webcal://` is read as `https://`, since Outlook and Apple give it. Then it must be `https`, on port 443, with no user name or password, and name a host by name, with a dot in it and no address written as numbers, that is not this application's and is not `localhost`, `.local` or `.internal`: `webhookAddressProblem`'s rule, moved to a module both use. Nothing is asked of the network when a calendar is added, so the form's answer says nothing about where a name leads.
2. **Where it resolves, judged at every read.** The host's A and AAAA records are asked of Cloudflare's resolver over HTTPS. The read fails where there is none, or where any is not a public unicast address: `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.0.0.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `224.0.0.0/3`, `::`, `::1`, `fc00::/7`, `fe80::/10`, `ff00::/8`, and an IPv4 address carried inside an IPv6 one (`::ffff:0:0/96`, `64:ff9b::/96`, `2002::/16`), which is judged as that IPv4 address.
3. **Redirects.** The read follows none by itself (`redirect: "manual"`). On a status of 301, 302, 303, 307 or 308 it follows at most three by hand, each new address put through rules 1 and 2 first. The host shown on the row stays the one the person typed.
4. **An address that passes and then resolves somewhere else.** The Worker cannot choose the address `fetch` connects to, so the check and the connection are two lookups, and a name could be pointed elsewhere between them. Three things answer that. Cloudflare's runtime lets a Worker reach only the public internet ([Fetch](https://developers.cloudflare.com/workers/runtime-apis/fetch/)), and this application has no binding to a private network, which a test of `wrangler.jsonc` holds. What comes back is used only if it is a calendar: it must begin `BEGIN:VCALENDAR`, and only each event's times and title are kept. And the person is told nothing about the answer but the sentence, the same for every failure, on a row read by a scheduled run and not by their own request: no status, no body, no time taken. So a request that reaches somewhere it should not yields nothing to whoever typed the address. What is left, that such a request is made at all in the moment between the two lookups, is a row of `docs/security.md`, "Known gaps and accepted risks".
5. **The read.** `GET`, with `Accept: text/calendar` and `User-Agent: Timesifier-Calendar/1`, no cookie and no other header. Ten seconds in all, the lookups and the redirects included. The body is read as a stream and given up at the first byte past 5 MB, which is 5 × 1,024 × 1,024 bytes. Only a status of 200 with a calendar is a read that succeeds.
6. **What is kept.** For each event that is not cancelled and overlaps, itself or by an occurrence, the days from 31 before today to 92 after it in the person's zone: the event's identifier and, for an occurrence of one that repeats, that occurrence's own start, which together tell rows apart; its start and end as instants, or its first and last day where it is an all-day event; and its title cut to 200 characters, empty where it has none. An event with no end has no length; an all-day one with no end is one day; an all-day event's last day is the day before the end its file gives, which a calendar writes one day late. A time with no zone is read in the person's zone. Nothing else of an event is kept: no description, place, guest, organiser or link. A read that would keep more than 2,000 is a failed read. A successful read replaces all of that calendar's events, written in statements of 14 rows as D1's limit on bound values asks, in one batch; a failed one changes none. Whatever a read does, the daily scheduled run deletes every event whose last day is more than 31 days before today, so nothing of a calendar that has stopped answering is kept longer than one that answers.
7. **How often.** A calendar is due as soon as it is added, and 60 minutes after each attempt, whether that attempt succeeded or failed. The every-minute scheduled run takes the ten that have been due longest by moving each one's due time on in the statement that picks it, so no calendar is read twice at once; it fetches them side by side and reads their text one after another. That is 600 calendars an hour. Past that, reads fall behind in order, each row still saying when it was last read, and the run logs how many are more than two hours overdue; the figure of ten is one constant.
8. **The key.** The address is encrypted with AES-256-GCM (Web Crypto) under a key of its own, the secret `CALENDAR_ADDRESS_KEY`, 32 random bytes in base64, with a fresh 12-byte nonce for each write and the calendar's id and organisation as additional data, so a row's value put in another row does not decrypt. The row keeps which key it was written under (`key_id`, the first 8 hexadecimal characters of the key's SHA-256). To replace the key: the new one is set as `CALENDAR_ADDRESS_KEY` and the one before as `CALENDAR_ADDRESS_KEY_BEFORE`; the scheduled run writes a row again under the new key when it takes it, before the read and whatever the read then does; `pnpm calendars:keys` reports how many rows are under the old key, which is none within two hours at ten a minute; then the old secret is deleted. A missing or malformed key fails the request and the run with the setting named in the log, and has no default.
9. **Whose they are.** A calendar and its events are the person's own in that organisation. No other role reads them on any page, in any report, export, feed, webhook or API answer, and the activity log records nothing about them. They are left out of the export of everything by name, with the reason: that export is the organisation's, and a person's own copy of their data is TS-021b's. They are deleted when the person removes the calendar, leaves the organisation or deletes their account.
10. **Three at most.** A person has at most three calendars in an organisation. Each takes one of three places, and the table refuses a fourth even when two are added at once.
11. **What leaves.** The request goes from Cloudflare to the host the person named, carrying the address and nothing of Timesifier's. That host is the person's own calendar provider and no sub-processor of the company's, as a webhook's receiver is not (`SUB_PROCESSORS` in `app/landing/trust.tsx`, the list of who else handles data). The privacy notice says what is kept, and that an event is kept until 31 days after it.

**Owns:** `app/db/schema.ts` and one migration; `app/db/everything.ts` (the two tables withheld by name); new `app/integrations/outside-address.ts` (rule 1, taken out of `webhooks.server.ts`, which then imports it); `app/organisations/dns.server.ts` (`addressesOf`); new `app/integrations/calendars.server.ts` (adding, removing, the read, the due list), `app/integrations/address-cipher.server.ts` (rule 8) and `app/integrations/ics-read.ts` (events from ICS text, no network and no database); `app/routes/app/calendar-feeds.tsx`; `workers/scheduled.ts`; new `scripts/calendar-keys.ts` and its line in `package.json`; `.dev.vars.example`, `scripts/deploy-config.ts` and its test; `app/routes/privacy.tsx`; tests: new `test/integrations/calendars.test.ts`, `test/integrations/ics-read.test.ts` and `test/integrations/fixtures/calendars/` (ICS files as Google, Outlook and Apple write them), `test/integrations/webhooks.test.ts`, `test/pages/isolation.test.ts`, `test/action-validation.test.ts`, `e2e/integrations.spec.ts`; `docs/security.md` (a section "Calendars read from outside", "Every secret and variable", "Known gaps"), `docs/operations.md` (replacing the key), `docs/decisions.md` (the two entries), `docs/navigation.md`, `docs/product.md`.

It changes no file under `app/timesheet/`.

**Interfaces:** takes `webhookAddressProblem`; `txtRecords`'s way of asking the resolver; `membershipContext` (who is asking, and in which organisation) and `zoneOfMember` (their time zone); `organisationScope` (`scope` below), the one way to an organisation's rows; the form of the page as built; and the scheduled run's every-minute and daily hooks. It gives the two cards that show a person's events, TS-016b (Timesheet) and TS-017 (focus blocks), one read, `calendarEventsOn(scope, userId, first, last)`: the person's events whose stored days touch those days, each `{ id, calendar, title, allDay, start, end, firstDay, lastDay }` with instants in milliseconds; and `hasCalendars(scope, userId)`, so that a person with none costs TS-016b no read of events.

**Routes:** no new address. `/app/<slug>/account/calendar`, module `routes/app/calendar-feeds.tsx`, as now; its loader also lists the person's calendars, and its action gains:

| Intent            | Fields                                              | Answers                                                                                                  |
| ----------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `calendar-add`    | `name` (1 to 80 characters), `address` (1 to 2,048) | Refused at the field by rule 1, or with the line about three calendars; otherwise stored and due at once |
| `calendar-remove` | `calendarId`                                        | 404 for a calendar that is not the person's                                                              |

No answer of the loader or of any action holds the address or any part of it but the host.

**Tables:** one migration, which only adds.

- New `outside_calendars`: `id`; `organisation_id`; `user_id` (with the organisation a foreign key to `memberships`, deleted with the membership, which is how leaving an organisation and deleting an account remove it); `place` (integer, CHECK 1 to 3, unique with the organisation and the person: rule 10); `name` (text, CHECK 1 to 80 characters); `host` (text, the address's host, in clear); `address_cipher` (text, base64 of the nonce and the ciphertext); `key_id` (text); `last_read_at` (timestamp of the last read that succeeded, null until one has); `failed` (integer as a boolean: whether the last attempt failed); `next_read_at` (timestamp, not null); `created_at`. Indexes: unique (`organisation_id`, `id`); unique (`organisation_id`, `user_id`, `place`); (`next_read_at`), which the due list reads across organisations and is named in `app/db/unscoped.ts`, the file of the few reads that cross organisations on purpose.
- New `outside_calendar_events`: `id`; `organisation_id`; `calendar_id` (with the organisation a foreign key to `outside_calendars`, deleted with it); `user_id`; `uid` (text); `occurrence` (text, empty for an event that does not repeat); `all_day` (boolean); `starts_at` and `ends_at` (timestamps, null for an all-day event); `first_day` and `last_day` (text, the days it touches in the person's zone when it was read, both always set); `title` (text, CHECK at most 200 characters). Indexes: unique (`organisation_id`, `id`); (`organisation_id`, `user_id`, `first_day`); (`organisation_id`, `calendar_id`); (`last_day`), for the daily deletion.

**Who may**

Every member is shown My account. "own" is the person's own calendars and no other's. Nobody has a column of "another person's": no role reaches them.

| Action                                                  | owner | admin | Finance | manager | member |
| ------------------------------------------------------- | ----- | ----- | ------- | ------- | ------ |
| Add a calendar, and remove it                           | own   | own   | own     | own     | own    |
| See a calendar's name, host and when it was read        | own   | own   | own     | own     | own    |
| See a calendar's address after it is saved              | no    | no    | no      | no      | no     |
| See another person's calendars or events, or count them | no    | no    | no      | no      | no     |

**Acceptance criteria**

Tests answer the resolver and the calendar at `fetch`, and set the clock with `clockAt` (TS-124).

- [ ] A person can add a calendar by its ICS address (TS-016's first criterion, its first half; the second half is TS-016b's). After adding, the events of the fixture are stored for that person with their times and titles, for a timed event, an all-day event, one that repeats weekly with one occurrence moved and one removed, and one in a named time zone, in London and in Auckland. Tests: `test/integrations/calendars.test.ts`, "adds a calendar and keeps its events"; `test/integrations/ics-read.test.ts`, "reads %s as its own calendar shows it", over the Google, Outlook and Apple fixtures.
- [ ] The address is fetched by the server only if it is `https` and resolves to a public address; private, loopback and link-local addresses are refused (test). Tests: `test/integrations/calendars.test.ts`, "refuses %s when it is added, and stores nothing", over `http://`, a user name, a port, an address in numbers, `localhost` and this application's host; "does not fetch a name that resolves to %s, and shows the sentence", over each range of rule 2, in IPv4, in IPv6 and as IPv4 inside IPv6, and a name with no address; "checks again on every read: a name that turns private is not fetched"; "follows three redirects, each checked, and refuses a fourth and one to a private address".
- [ ] The calendar address is stored encrypted and never returned to the browser after saving. Tests: `test/integrations/calendars.test.ts`, "the row does not hold the address, and decrypts to it only as its own row"; "no answer of the page or of an action holds the address", which searches every response after saving, the page's data address among them, for the path and the query of the address; "a row under the key before is under the new key after the run takes it, though its read fails"; "a missing key fails the request and names the setting".
- [ ] A feed that fails or exceeds 5 MB shows the text "This calendar could not be read. The events already imported are unchanged." and leaves existing events in place (test). Test: `test/integrations/calendars.test.ts`, "%s shows the sentence and leaves the events", over a status of 404, of 500 and of 304, no answer in ten seconds, a body of 5 MB and one byte, a body that is not a calendar, a calendar of 2,001 events, and a name that no longer resolves; the row's text is exactly that sentence in each, and the same for a calendar whose first read fails, which has no events to leave.
- [ ] A calendar is read within a minute of being added and 60 minutes after each attempt, by the scheduled run, ten a run, the longest due first, and never by two runs at once. Test: `test/integrations/calendars.test.ts`, with a fake clock, "reads what is due, oldest first, ten a run, and a failed calendar waits its hour like any other", and "two runs at once read a calendar once".
- [ ] Only what rule 6 names is kept, and for no longer. Tests: `test/integrations/ics-read.test.ts`, "keeps times and a title, and nothing else of an event": a fixture whose events have a description, a place, guests and a link, none of which is in any column afterwards; and "%s is read as rule 6 says", over an event with no title, one with no end, an all-day event of three days, a time with no zone, and one that repeats past the days kept. `test/integrations/calendars.test.ts`, "the daily run deletes events more than 31 days old, of a calendar that still answers and of one that does not".
- [ ] A person has three calendars at most. Test: `test/integrations/calendars.test.ts`, "a fourth calendar is refused, and two added at once leave three".
- [ ] They are the person's alone, and each cell of the role table holds. Tests: `test/integrations/calendars.test.ts`, "%s adds and removes their own, and is answered 404 for another person's", over an owner, an admin, a Finance person, a manager and a member, each trying the calendar of each of the others; "no page of another person holds a calendar's name or how many there are"; "the export of everything holds no calendar and no event"; "removing the calendar, leaving the organisation and deleting the account each delete the events".
- [ ] Every new route joins the cross-organisation 404 test of TS-009, the test that an address or a form of one organisation is a 404 to a member of another: there is no new route; the two intents join `test/pages/isolation.test.ts` and `test/action-validation.test.ts`.
- [ ] This application is bound to no private network. Test: `scripts/deploy-config.test.ts`, "wrangler.jsonc binds no tunnel and no private network".
- [ ] `CALENDAR_ADDRESS_KEY` is in `.dev.vars.example`, `docs/security.md` ("Every secret and variable") and `scripts/deploy-config.ts`, with no default. `docs/security.md` has the section "Calendars read from outside" and the known gap of rule 4; `docs/operations.md` says how the key is replaced; the privacy notice says what is kept of a calendar and for how long.
- [ ] With the keyboard alone a person adds a calendar and removes it; axe with WCAG 2.2 AA tags finds nothing on the page with no calendar, with two, with one that failed, and on the form, at 390px and 1280px in both schemes (light and dark), and nothing overflows the window at 390px. Browser test: `e2e/integrations.spec.ts`, "adds and removes a calendar with the keyboard".
- [ ] typecheck, lint, the tests and the browser tests pass in the pipeline.

Screenshots of the section empty, with calendars, with one that failed, and of the sheet, at 390px and 1280px in both schemes, go to the owner before merge.

**Not in this card:** events on Timesheet (TS-016b); signing in to Google or Microsoft (the secret address needs no sign-in, as `docs/research/harvest-b2b.md` chose for the feed); a calendar that asks for a password; writing to an outside calendar; a calendar shared by a team; making a time entry from an event; events further off than rule 6's days; a word for a private event in place of its title; a button to read a calendar at once; reading less often a calendar that keeps failing, or telling the person of it other than on its row; asking the calendar only whether it has changed.

**Goldfish review (2026-12-25).** Four reviewers who had this card and nothing else each read it through one lens. What they found, and the answer, which is now in the text above:

- _More than was asked._ Cut: "Read again", with its intent, its limit and its words; the question to the calendar of whether it has changed, with its column; and the slower reading of a calendar that keeps failing, with its count. Kept, each with its reason. Replacing the key: TS-016 named "how it is replaced" as one of the three things to decide. Three redirects: a calendar's published address may be served from another host than the one it names, and a reader that follows none would then read nothing; the builder checks an address of each of the three providers on the day, and if none redirects the figure becomes none, as a webhook's is. 92 days ahead: it is what TS-016b's week calendar and TS-017's planning look at, and it is the owner's figure to shorten (decision 3). `hasCalendars`: it is what keeps a person with no calendar from costing TS-016b a read.
- _Built without deciding design._ Settled: a first read that fails; every refusal's sentence and where it is said; the row's line in its three states; the rows' order; the dialog that removes; the lead's new words; what the page says after adding and removing; each edge of what is kept (an event with no title, no end, no zone, an all-day event's last day, how occurrences are told apart, and that "falls" is "overlaps"); the reader's name to the calendar and the statuses that redirect.
- _What breaks._ Fixed. Adding read the calendar in the person's own request, so the answer's time and its two different refusals said where a name led: a calendar is now only stored when added, and read by the scheduled run. A calendar that answered "unchanged" was never read again, so its days never moved on: that question is gone. Events of a calendar that stopped answering were kept for ever: the daily run deletes by age. A row whose read failed was never written under a new key: the run now writes it before the read. Two reads of one calendar could overwrite each other: the run takes a calendar in the statement that picks it. A calendar that failed kept the front of the queue: an attempt, failed or not, waits its hour. Two forms at once made four calendars: the table refuses. The ranges gained the two ways an IPv4 address hides in an IPv6 one. The limits are said in bytes and in rows a statement. Accepted and said: past 600 calendars an hour reads fall behind, in order, and the log says so.
- _A newcomer can follow it._ The card now has its words, among them Ready and pulled, the sentence, and the two kinds of sheet; rule 4 says what is left over; each name taken from the code says what it is for; and the head no longer calls the key settled.

**Open decisions (owner):** four. The first two block Ready.

1. **Blocks Ready.** The key: a secret of its own, `CALENDAR_ADDRESS_KEY`, replaced as rule 8 says, which the owner creates and sets in production. The other way is a key derived from `BETTER_AUTH_SECRET` with a purpose, as the keyed hashes are: no new secret, and no way to replace it without signing everybody out. Recommended: its own. It needs an entry in `docs/decisions.md`.
2. **Blocks Ready.** What reads the ICS text. Recommended: the library `ical.js` (Mozilla's, with no dependency of its own), checked on the day that it runs in the Workers runtime and that its licence suits; it expands events that repeat and reads the time zones a calendar names, which is where a reader written here would go wrong. The other way is a reader of our own that keeps events that do not repeat alone. A new library needs an entry in `docs/decisions.md` (`AGENTS.md`).
3. Does not block: the figures of rules 6 and 7 (three calendars a person, 31 days back and 92 ahead, every 60 minutes). Built as written unless the owner says otherwise.
4. Does not block, before the card is pulled: the owner's yes to the screen under "Reference for the screen".

### TS-016b · A person's calendar events beside their tracked time

Refined on 2026-12-25 to meet the Definition of Ready (`docs/ways-of-working.md`), with its goldfish review answered below. It is the second half of TS-016's first criterion: "its events appear beside tracked time in Today and Week".

**What it adds.** A person who has added a calendar (TS-016a) sees that day's events under the day's entries in the Day view, and each event as a quiet block on the hour axis of the week calendar, under their entries. A person who has added none sees nothing new. The owner asked for advanced calendar features in the product's own look and never a generic one. That look is "the departure sheet", the name `docs/design-direction.md` gives the design direction: ink rules on paper, tabular figures, rows like a departure board.

**What "Today and Week" are now.** TS-016 was written before Timesheet had its views. "Today" is the Day view, which opens on today (TS-013). "Week" is the week calendar, `?view=calendar` (TS-062), because it is the one view of a week that has hours to set an event against. The Week view, the grid of projects by days that hours are typed into, has no time of day and shows no event; the month and the year show none.

**Words.** An entry is a stretch of a person's tracked time. Track time is the form that makes one. A sheet is one `Ledger` on the page (`app/components/Ledger.tsx`: one 2px ink frame, a heading line, rows of a title with at most one quieter line and a figure at the row's end, at most one total line). The week calendar has two zooms, compact and in detail, which set how tall an hour is. The person's zone is the time zone stored on their account (`zoneOfMember`), in which every day of their Timesheet is reckoned. A card is pulled when it leaves Ready to be built. "Both schemes" is light and dark.

**Before it is pulled.** A condition, not a report: every card under "Depends on" is Done (merged is not Done), and the owner of the product has said that the screen under "Reference for the screen" is the one wanted. Silence is not a yes.

**Depends on:** TS-016a (the events, through `calendarEventsOn`; not built), TS-013 (the Day view; merged, waits for the owner to accept its screenshots), TS-062 (the week calendar; in Review), TS-161 (the drag on the week calendar, which changed `CalendarWeek.tsx`; merged) and TS-039 (the month by project and the year view, in Backlog; it changes `timesheet.server.ts` first, so this card is built after it).

**Reference for the screen:** the Day view and the week calendar as built; `Ledger`; and `docs/design-direction.md`, "For the product screens" ("Totals and figures", "Empty states", and "The amber band, and where it is allowed", whose rule 3 keeps amber for today's column and what is running). An event is never amber and never ink: it is the quietest thing on the screen, because it is not the person's time.

- _The Day view._ Below whatever the Day view shows for the day's entries, its own empty state included, and 40px from it, one sheet. Its heading line reads "Calendar" at the left and how many rows at the right ("3 events", "1 event"). A row is the part of an event that falls on this day. Its title is the event's title, or "Untitled" where it has none. Its one quieter line is that part's span, written as an entry's span is in the person's clock format (`useClockFormat`): "09:30 to 10:15"; for an event from 23:30 to 00:30, "23:30 to 00:00" on the first day and "00:00 to 00:30" on the second; "All day" for an all-day event and for a part that fills the day; and the start alone, "09:30", for an event of no length. Its figure is that part's length, "0:45", by `formatDuration`; "All day" and an event of no length have none. "All day" rows come first, then by start, then by title, then by the event's id. There is no total line: events are not added up. A row is not a link and has no button.
- _The Day view, empty._ A person with a calendar and no event on that day reads the heading with "No events" at the right and the sentence "Nothing in your calendars on this day." A person with no calendar has no sheet.
- _The week calendar._ An event with times is a block in its day's column from its start to its end, cut at midnight as an entry is. Events are placed among themselves alone, by their real times: those that overlap each other share the column's width side by side, as entries do among themselves (`placeSegments`). A block is drawn no shorter than the least height an entry takes at that zoom, so a short one may run a little past its end. Entries are drawn as they are today, at the width they have today, in front of the events; so an entry over an event covers it, and once the time is tracked the entry is what is seen. An event is drawn on the paper's next quiet surface (`surface-container`), with a 1px rule in `outline-variant` and its title in `label-small` in `on-surface-variant` on one line, cut with an ellipsis and left out where the block is too small to hold a line. An event of no length is drawn at the least height.
- _All-day events in the week._ Under a day's total at the head of its column, in `label-small` in `on-surface-variant`, cut with an ellipsis, in the order of their titles: with one, its title; with two, both, a line each; with three or more, the first title and then "and 2 more", the number being the rest. A day with none keeps no room for them. The day's head already leads to the Day view, which lists them all.
- _It takes nothing._ A press or a drag on an event lands on what is under or over it as if the event were not there: the free slot, or the entry. The keyboard's arrows do not stop on it. A screen reader reads a day's events in the day's cell, before its entries, all-day ones first and none left out, each by `eventName`: "Calendar: Design review, 09:30 to 10:15", "Calendar: Company day, all day", "Calendar: Untitled, 09:30".

**Owns:** `app/timesheet/timesheet.server.ts` (`DayData` and `CalendarData` gain `events`, read only where `hasCalendars` is true); new `app/timesheet/events.ts` (which day an event is on, its span, its order and its name for a screen reader; no DOM); `app/timesheet/DayView.tsx`; `app/timesheet/CalendarWeek.tsx` and `app/timesheet/calendar-sheets.ts` (an event as a segment); tests: new `test/timesheet/events.test.ts`, `test/pages/timesheet.test.ts`, `test/timesheet/calendar.test.ts`, `e2e/calendar.spec.ts`, `e2e/timesheet.ts`; `docs/navigation.md` (the Timesheet row), `docs/product.md`.

It changes no file under `app/integrations/`, and no migration.

**Interfaces:** takes `calendarEventsOn(scope, userId, first, last)` and `hasCalendars` (TS-016a), the first always called with the signed-in person's own id; `daySegments`, `placeSegments` and `ZOOM_GEOMETRY` (`app/timesheet/calendar-sheets.ts`); `Ledger`; `formatDuration`; `useClockFormat`. It gives `events` on `DayData` and `CalendarData`, the viewer's own and nobody else's, and `eventsOfDay(events, day, zone)`. TS-017, the card of focus blocks, reads both to say that a block overlaps a meeting.

**Routes:** no new route. The events are in the answer of Timesheet's own loader, `/app/<slug>`, module `routes/app/timesheet.tsx`, for the Day view and for the calendar at the scale of a week. Its action gains no intent.

**Tables:** none, and no migration. The loader reads `outside_calendar_events` through `organisationScope`: the person's rows whose `first_day` and `last_day` touch the days shown and one day either side, in one statement, from the index (`organisation_id`, `user_id`, `first_day`). The stored days are those of the person's zone when the calendar was read, so the day either side covers a person who has since changed zone, and `eventsOfDay` decides the day from the instants and the zone now. A person holds at most 6,000 such rows (TS-016a), so the read is bounded. A person with no calendar costs one statement, the read of `outside_calendars` that says so, and none of events.

**Who may**

| Action                                                       | owner | admin | Finance | manager | member |
| ------------------------------------------------------------ | ----- | ----- | ------- | ------- | ------ |
| See their own events on their own Day view and week calendar | yes   | yes   | yes     | yes     | yes    |
| See another person's events anywhere                         | no    | no    | no      | no      | no     |

The two rows hold for every role alike. A manager, an admin or an owner who opens a person's week from Team reads that person's time and never their events: `calendarEventsOn` is called with the viewer's own id, and only by the viewer's own Timesheet.

**Acceptance criteria**

- [ ] A calendar's events appear beside tracked time in Today and Week (TS-016's first criterion, its second half). Test: `test/pages/timesheet.test.ts`, "lists a day's events under its entries, and sends the week calendar its events": the Day view's answer holds the day's events in the Reference's order with spans and lengths, and the week calendar's answer holds each event of the week.
- [ ] An event is on the day it falls on where the person is: one at 23:30 that runs an hour is on two days, cut at midnight; an all-day event of three days is on each of the three, whatever the zone; a person who has changed zone since the calendar was read sees each event on its day in the new zone. Tests: `test/timesheet/events.test.ts`, "property: for random events with times, the parts on each day come to the event's length, and no part is longer than its day", a day being 23, 24 or 25 hours as its zone has it, in London and in Auckland across a change of the clocks; "an all-day event is on each of its days and no other"; and "names and orders a day's rows as the Reference says", which holds the row of each case there, the two with the same start and title among them.
- [ ] A person with no calendar has no sheet, no block and no read of events: their Timesheet reads one statement more than it did before this card, and that one is of `outside_calendars`. One with a calendar and an empty day reads the Reference's sentence. Test: `test/pages/timesheet.test.ts`, "a person with no calendar sees nothing of calendars, at the cost of one statement"; the count before is taken on the card's own base, after TS-039.
- [ ] Nobody sees another person's events. Test: `test/pages/timesheet.test.ts`, "%s sees their own events and nobody else's", for each of the five roles as the viewer: their own Day view and week calendar carry their events; and every address that shows another person's time to that role (a person's week from Team, for an owner, an admin and a manager) carries no event of that person and none of the viewer's.
- [ ] An event takes no press: with an event from 09:00 to 10:00 and no entry, pressing 09:00 opens Track time at 09:00, and a drag from 09:00 to 10:00 selects the hour (TS-161); with an entry over the event, a press opens the entry. Browser test: `e2e/calendar.spec.ts`, "tracks time on a slot that has a calendar event over it, and opens an entry that covers one".
- [ ] All-day events at a day's head read as the Reference says for one, two and five events. Test: `test/timesheet/events.test.ts`, "heads a day with one title, with two, and with the first and how many more".
- [ ] A screen reader's words for an event are `eventName`'s. Test: `test/timesheet/events.test.ts`, "names an event with times, an all-day one, one with no title and one of no length"; and the browser test below finds each event of the week by that name in its day's cell.
- [ ] axe with WCAG 2.2 AA tags finds nothing on the Day view with events and on the week calendar with events alone and with an entry over one, at 390px and 1280px in both schemes; an event's title is measured at 4.5:1 or more on its surface in both, and if the two tokens named do not reach it the builder stops and asks, since the look is the owner's; nothing overflows the window at 390px; the keyboard test of TS-062 passes unchanged. Browser test: `e2e/calendar.spec.ts`, "axe finds nothing on a day and a week with calendar events".
- [ ] Every new route joins the cross-organisation 404 test of TS-009, the test that one organisation's address is a 404 to a member of another. This card adds no route, and "the list of an organisation's routes" in `test/pages/isolation.test.ts` passes unchanged.
- [ ] No migration: `git diff --stat origin/main...HEAD -- migrations app/db` prints nothing.
- [ ] `docs/navigation.md` (the Timesheet row) and `docs/product.md` say where events are shown.
- [ ] typecheck, lint, the tests and the browser tests pass in the pipeline.

Screenshots of the Day view with events and with none, and of the week calendar with events, at 390px and 1280px in both schemes, go to the owner before merge.

**Not in this card:** events in the Week view's grid, the month or the year; another person's events, and events on the team calendar (TS-041); a time entry made from an event; hiding one calendar or one event; a colour for each calendar; an event's place, guests or description, which are never kept (TS-016a).

**Goldfish review (2026-12-25).** Four reviewers who had this card and nothing else each read it through one lens. What they found, and the answer, which is now in the text above:

- _More than was asked._ Kept, each with its reason. An event's length as a figure: a person reads it to decide how much of the meeting to track. Events side by side: two meetings at once are common, and one drawn over the other hides it. The third and fourth keys of the order: without them a test of the order cannot hold. Two zones and a change of the clocks: the midnight cut is where this goes wrong. The criteria that there is no route and no migration: the first is the line the rules ask of a feature card, and the second is what lets it be built beside a card that has one. Changed: the screen reader's words and the all-day lines each have a test now, where they were promises.
- _Built without deciding design._ Settled: a row for an event cut at midnight, on each of its days; a part that fills a day; an event of no length, in the list and in the week; how events and entries are placed, each among their own; a title with no room; the all-day lines for one, two and more, their order and their colour; the screen reader's words for every kind; the 12-hour clock, which is the entry's own; where "No events" stands; and where the sheet sits on a day with no entries.
- _What breaks._ Fixed. The property spoke of an all-day event's length, which it has not, and of a day's length without saying a day may be 23 or 25 hours: it is now of events with times, against the zone's real days. The stored days are those of the zone at the time of reading: the read takes a day either side and the day is decided from the instants. "Under and beside entries" contradicted "an entry covers it": events are placed among themselves and entries drawn in front. The role test named two cells of ten and a Team page two roles cannot open: it now names what each role can reach. "One statement more" did not say than what. A press on an event under an entry now has its answer. Accepted and said: an event wholly under an entry is not seen, and is still read out; the contrast of the two tokens is measured by the test, and a failure goes to the owner.
- _A newcomer can follow it._ The card now has its words; "Before it is pulled" is a condition, and each dependency says where it stands and what TS-039 is; "under" is "below" on the Day view and "behind" in the week.

**Open decisions (owner):** one. It is not a choice between ways of building it: the owner's yes to the screen under "Reference for the screen", before the card is pulled. That yes includes reading "Week" as the week calendar and not the grid.

### TS-017 · Focus blocks

Refined on 2026-12-25, with its goldfish review answered below. **Not Ready:** the owner's three questions of 2026-11-11 about the rhythm are still the owner's. Each has a proposal below, and the card is written so that it is Ready the day they are answered.

The owner, 2026-11-11: a focus rhythm in the Pomodoro manner, stretches of work and breaks. Open for the owner: how long a stretch and a break are, whether a person can change them, and whether a break is planned like a block or only timed.

**What it adds.** A person plans a stretch of a day to work without interruption, a focus block: a start and an end. It is listed on the Day view and drawn on the week calendar. If it overlaps a meeting from their calendar they are told before saving, and may save all the same. When the day's last block has ended, the Day view sets the focus time planned beside the time actually tracked inside those blocks. A focus block is a plan and not time: it is in no total, no report, no approval and no invoice, and no lock refuses it.

**What is already there.** The Day view and the week calendar (TS-013, TS-062), the drag that selects slots (TS-161), and, after TS-016b, a person's calendar events on both. Nothing plans a day today.

**Words.** "The owner" who answers is the owner of the product; in the role table an owner is the role of that name in an organisation. A card is Ready when nothing about it is left to decide, and is pulled when it leaves Ready to be built. The Day view and the week calendar are what TS-017's first criterion calls "Today" and "Week" (TS-016b says why). An entry is a stretch of a person's tracked time; Track time is the form that makes one. A sheet is one `Ledger` on the page (`app/components/Ledger.tsx`: one 2px ink frame, a heading line, rows of a title with at most one quieter line and a figure at the row's end, at most one total line); a form that a button opens is called a form. A week that is submitted, and a day before the organisation's lock date, take no more time. "Both schemes" is light and dark.

**Before it is pulled.** A condition, not a report: every card under "Depends on" is Done (merged is not Done), the owner has answered the three questions, and the owner has said that the screen under "Reference for the screen" is the one wanted. Silence is not a yes.

**Depends on:** TS-016a and TS-016b (the events a block may overlap, and `events` on the Day view's data; neither built), TS-013 and TS-062 (the views; merged and in Review), TS-161 (merged) and TS-039 (the month by project and the year view, in Backlog; it changes `timesheet.server.ts` first).

**Reference for the screen:** the Day view and the week calendar as built, the Track time sheet for a form with a day and two times, `Ledger`, and `docs/design-direction.md`, "For the product screens" ("Totals and figures", "Empty states", "The amber band, and where it is allowed"). A focus block is never amber.

- _The button._ On the Day view, below the day's entries and above the "Calendar" sheet of TS-016b, the text button "Plan focus". It is the one thing a person who plans nothing sees of this card. It is not shown on a day before today.
- _The form._ Titled "Plan focus". "Day", the day in view, as text and not a field; "From" and "To", times typed as the Track time form takes them, in the person's clock format; then, where the times overlap an event, the status line of the second criterion; then "Plan focus", filled, and "Cancel". "From" starts at the next whole half hour after now where the day is today, and at 09:00 on a later day, moved to the end of any block it would fall in; "To" is 50 minutes after it, two stretches of the rhythm proposed below; where that would pass the end of the day both start empty.
- _The form, from a block._ A row of the "Focus" sheet opens it. For a block that has not started it is titled "Focus block", holds that block's times, and has "Save", filled, "Delete", a text button in the danger colour, and "Cancel". For a block that has started or is over it holds the times as text, with "Delete" and "Cancel" alone. "Delete" asks nothing: a block is one press to plan again.
- _The Day view._ Once the day has a block, a sheet between the entries and "Calendar". Its heading line reads "Focus" at the left and the planned total at the right, "2:00 planned". The rows are in the order of their starts. A row's title is the block's span, "09:00 to 11:00", written as an entry's span is; its figure its length; its quieter line, once the block has ended, the person's time inside it, "1:35 tracked", or "0:00 tracked". The row opens the form. From the end of the day's last block, the total line reads "Tracked in focus" with its figure, so the two figures of the third criterion stand at the top and the foot of one sheet. Before then, and again if a later block is planned, there is no total line.
- _The week calendar._ A block is drawn in its day's column from its start to its end, at the column's full width: no fill, a 2px rule in ink down its left edge, and the word "Focus" in `label-small` at its top, left out where the block is too short to hold it. It is in front of a calendar event and behind an entry and the selection of TS-161, so an entry that covers it hides it. Like an event it takes no press there: the slot or the entry at that place is pressed and dragged over as if it were not there. A screen reader reads it in the day's cell, after the events and before the entries: "Focus, 09:00 to 11:00".
- _Empty._ A day with no block has no "Focus" sheet; the button is how the first is made.

**The rules.**

1. **What a block is.** A day and two times of day on it, by the clock in the person's zone: it is stored as the day and the minutes from midnight of its start and its end, never as instants, so a change of zone or of the clocks does not move it. It starts and ends on a whole five minutes, lasts from 15 minutes to 8 hours, and ends at 23:55 at the latest. Refused with: "Times are on the five minutes.", "A focus block lasts from 15 minutes to 8 hours.", "A focus block ends by 23:55."
2. **No two at once.** A person's blocks of a day do not overlap each other; one that ends as the next starts is allowed. One that would overlap is refused with "You already have a focus block then.", and a trigger refuses it too, so two forms sent at once leave one.
3. **Only what is to come.** A block is planned, or changed, to start at or after now, as the server's clock has it in the person's zone: "A focus block starts now or later." One that has started or is over is deleted or left, never changed.
4. **A plan, not time.** A block may overlap an event, leave, a public holiday, a day the person does not work, a submitted week and a locked day.
5. **Time tracked in a block** is, over the person's entries of any project, regular and overtime alike, the part of each entry that lies between the block's start and its end, those two read as instants in the person's zone on that day; where the clocks go back the first of the two is meant. It is shown only once the block has ended, so it does not tick. Every entry has a start and an end; one typed as hours has the times Timesheet placed it at, and counts where it was placed.
6. **Whose they are.** Blocks are the person's own: no other role reads them, and they are in no report, feed, webhook, API answer or activity record. They are left out of the export of everything by name, which is the organisation's; a person's own copy of their data is TS-021b's. They go when the person leaves the organisation or deletes their account, with the membership.

**The rhythm, proposed and waiting for the owner.** A stretch is 25 minutes and a break 5, the usual figures of the Pomodoro manner. A person changes them in My account, in a section "Focus" with two whole-number fields, "Stretch (minutes)" from 10 to 90 and "Break (minutes)" from 1 to 30, saved by "Save" with the intent `focus-rhythm`; outside those the field says "A stretch is 10 to 90 minutes." or "A break is 1 to 30 minutes." A change is used from then on, by a block in progress too. A break is only timed, never planned: from its start a block is a stretch, a break, a stretch and so on, each of its full length, and the piece its end falls in is cut short there, whichever it is. While its block is in progress the "Focus" row says, in place of its quieter line, which piece it is in: "Focus until 09:25, then a break of 5 minutes"; "Break until 09:30"; and in the last piece "Focus until 10:00" or "Break until 10:00". The sentence is that of the page's last read, and the page reads again on focus and every 30 seconds as every page does (`app/timesheet/live.ts`). Nothing sounds, and no notification is sent. Its criterion is below, marked as waiting.

**Owns:** `app/db/schema.ts` and one migration; new `app/timesheet/focus.ts` (the arithmetic: overlap, time tracked, the rhythm; no DOM and no database) and `app/timesheet/focus.server.ts`; `app/timesheet/timesheet.server.ts` (`DayData` and `CalendarData` gain `focus`); `app/timesheet/actions.server.ts` and `app/routes/app/timesheet.tsx` (three intents); `app/timesheet/DayView.tsx`, `app/timesheet/CalendarWeek.tsx`; new `app/timesheet/PlanFocus.tsx`; `app/db/everything.ts` (the table withheld by name); if the rhythm may be changed, `app/routes/app/account.tsx`; tests: new `test/timesheet/focus.test.ts`, `test/pages/focus.test.ts` and `test/db/focus-migration.test.ts`, `test/pages/isolation.test.ts`, `test/action-validation.test.ts`, `test/pages/finance.test.ts`, `e2e/calendar.spec.ts`, new `e2e/focus.spec.ts`; `docs/navigation.md`, `docs/product.md`, `docs/security.md` ("Whose time").

**Interfaces:** takes `events` and `eventsOfDay` (TS-016b); `SheetEntry` and `durationOf` (`app/timesheet/sheets.ts`); `placeSegments`; `Ledger`; `formatDuration`; `useClockFormat`. It gives nothing to another card.

**Routes:** no new address. Timesheet's own, `/app/<slug>`, module `routes/app/timesheet.tsx`; its action gains:

| Intent         | Fields                                   | Answers                                                           |
| -------------- | ---------------------------------------- | ----------------------------------------------------------------- |
| `focus-plan`   | `day` (a day), `from` and `to` (`HH:MM`) | Refused by rules 1 to 3 with a sentence at the field              |
| `focus-change` | `blockId`, `from`, `to`                  | 404 for a block that is not the person's; refused by rules 1 to 3 |
| `focus-delete` | `blockId`                                | 404 for a block that is not the person's                          |

**Tables:** one migration, which only adds. New `focus_blocks`: `id`; `organisation_id`; `user_id` (with the organisation a foreign key to `memberships`, deleted with the membership); `planned_on` (text, a day); `from_minutes` and `to_minutes` (integers, minutes from midnight; CHECK each a multiple of 5, `from_minutes` at least 0, `to_minutes` at most 1,435, and `to_minutes` less `from_minutes` from 15 to 480); `created_at`; `updated_at`. Indexes: unique (`organisation_id`, `id`); (`organisation_id`, `user_id`, `planned_on`). A trigger, `focus_blocks_do_not_overlap`, before insert and before update, holds rule 2. If a person may change the rhythm, `memberships` gains `focus_stretch_minutes` and `focus_break_minutes` (integers, null for 25 and 5; CHECK 10 to 90 and 1 to 30), and My account's action gains the intent `focus-rhythm` with those two fields.

**Who may**

| Action                                             | owner | admin | Finance | manager | member |
| -------------------------------------------------- | ----- | ----- | ------- | ------- | ------ |
| Plan, change and delete their own focus blocks     | yes   | yes   | yes     | yes     | yes    |
| See their own blocks, and the time tracked in them | yes   | yes   | yes     | yes     | yes    |
| See or change another person's blocks, anywhere    | no    | no    | no      | no      | no     |

**Acceptance criteria**

- [ ] A person can plan a focus block on a day; it appears in Today and Week. Tests: `test/pages/focus.test.ts`, "plans a block, and the Day view and the week calendar both carry it", and "refuses %s" for each case of rules 1 to 3; browser test `e2e/focus.spec.ts`, "plans a focus block on the Day view and sees it on the week calendar".
- [ ] A block that overlaps a calendar event shows the text "This block overlaps" followed by the event's title before it is saved, and it can still be saved (test). The line is a status, said as the times change: "This block overlaps Design review"; with more than one, the one that starts first, then by title, and how many others, "This block overlaps Design review and 1 more"; an event with no title is "Untitled". Only events with times count, and one that only touches the block's start or end does not. Tests: `test/timesheet/focus.test.ts`, "names the events a block overlaps, earliest first, and none that only touch its ends or last all day"; `e2e/focus.spec.ts`, "says what a block overlaps before saving, and saves it".
- [ ] At the end of the day the view shows planned focus time beside the time actually tracked during those blocks; the two figures are covered by a test. "The end of the day" is the end of the day's last block, and every later moment. Tests: `test/timesheet/focus.test.ts`, "property: time tracked in a block is never more than the block, never more than the entries, and the sum over blocks that do not overlap is the entries' time inside them", in London and Auckland; `test/pages/focus.test.ts`, "sets 2:00 planned beside 1:35 tracked once the last block has ended, and only the planned figure before".
- [ ] A block is no time: with a block and no entry, the day's total, the week's, Reports and an invoice's uninvoiced time are what they were. Test: `test/pages/focus.test.ts`, "a focus block changes no total".
- [ ] Nobody sees another person's blocks, and each cell of the role table holds. Test: `test/pages/focus.test.ts`, "%s plans their own and is answered 404 for another's", over the five roles; "another person's week never carries their blocks"; "the export of everything holds no focus block"; "leaving the organisation deletes a person's blocks".
- [ ] The database holds rules 1 and 2 whoever writes, and a block keeps its day and its times when the person's zone changes. Tests: new `test/db/focus-migration.test.ts`, "the database refuses %s", over a block that overlaps another, one off the five minutes, one of 10 minutes and one past 23:55; `test/pages/focus.test.ts`, "two forms at once leave one block", and "a block planned in London reads the same times after a move to Auckland".
- [ ] A block takes no press on the week calendar: Track time opens from a slot inside it, and a drag selects through it. Browser test: `e2e/calendar.spec.ts`, "tracks time on a slot inside a focus block".
- [ ] Waiting for the owner's answer: the rhythm. A block is cut into stretches and breaks of the person's lengths from its start; the row of a block in progress says which it is in and when it ends. Tests: `test/timesheet/focus.test.ts`, "property: the pieces of a block fill it exactly, a stretch first and then by turns, each of its full length but the last, which is no longer than its length", with blocks of 15, 30, 58 and 60 minutes at 25 and 5 among the cases; `test/pages/focus.test.ts`, "says the stretch or the break a block is in, and what follows", and, if a person may change the lengths, "saves a rhythm within its limits and refuses one outside them with its sentence".
- [ ] Every new route joins the cross-organisation 404 test of TS-009: there is no new route; the three intents join `test/pages/isolation.test.ts`, `test/action-validation.test.ts` and the Timesheet row of `test/pages/finance.test.ts`.
- [ ] With the keyboard alone a person plans, changes and deletes a block; axe with WCAG 2.2 AA tags finds nothing on the Day view with blocks, on the week calendar with a block, an event and an entry together, and on the sheet with its overlap line, at 390px and 1280px in both schemes; nothing overflows the window at 390px. Browser test: `e2e/focus.spec.ts`, "with the keyboard alone" and "axe finds nothing".
- [ ] `docs/navigation.md` (the Timesheet row), `docs/product.md` and `docs/security.md` ("Whose time") say what a focus block is and who reads it.
- [ ] typecheck, lint, the tests and the browser tests pass in the pipeline.

Screenshots of the Day view with blocks before and after the last has ended, of the week calendar, and of the sheet with its overlap line, at 390px and 1280px in both schemes, go to the owner before merge.

**Not in this card:** a timer that counts a stretch down outside the row's sentence; a sound or a notification at a break; a block that repeats; a block planned by dragging on the calendar; a block on the month or the year; a block sent to an outside calendar or put in a calendar feed; starting the timer from a block; focus time in Reports or seen by a manager.

**Goldfish review (2026-12-25).** Four reviewers who had this card and nothing else each read it through one lens. What they found, and the answer, which is now in the text above:

- _More than was asked._ Cut: "a running entry counts up to now", which changed no figure the card shows; and the sentence that changed "on the minute", which needed a clock of its own where the page's own reading again does. Kept, each with its reason. Changing a block: a plan that cannot be moved is planned twice. The time tracked in each block, not only in the day: it is what says which block held. The lengths a person may change: it is the owner's second question, and the card is written for either answer. "And 1 more": naming one meeting of three reads as if there were one. `planned_on`: it is now the block itself, with its two times.
- _Built without deciding design._ Settled: each refusal's sentence; the form's defaults on today, on a later day, late in the day and beside another block; "Day" as text; the form of a block that has started; the button's word when a block is changed, and "Delete"; the rows' order and "0:00 tracked"; the overlap line for one, two and more, with ties, all-day events and no title; a block too short for its word, and one under an entry; the rhythm's place in My account, its fields, its sentences and its intent; the last piece of a block and its sentence.
- _What breaks._ Fixed. "The last stretch takes what is left" and "none is longer than its length" could not both hold: the pieces now run at full length and the end cuts whichever it falls in, with the cases that showed it in the test. Two forms at once made two blocks at one time: a trigger holds the rule. A block stored as instants moved when a person changed zone or the clocks did: it is stored as a day and two times of day. The default times could cross midnight or land in another block. A block could be planned in the morning that had gone: it starts now or later, and one that has started is not changed. The total line could come and go without the card saying so: it says so. Leaving the organisation was said to delete blocks and not tested: it is. Accepted and said: an entry typed as hours counts where Timesheet placed it; the export of everything, which is the organisation's, holds no block.
- _A newcomer can follow it._ The card now has its words, among them which owner is asked, Ready and pulled, and the two names of each view; "Before it is pulled" is a condition; TS-039 is said for what it is; "sheet" is the `Ledger` and "form" the form.

**Open decisions (owner):** four. The first three block Ready, and are the questions the owner of the product left open on 2026-11-11.

1. **Blocks Ready.** How long a stretch and a break are. Proposed: 25 minutes and 5.
2. **Blocks Ready.** Whether a person can change them. Proposed: yes, in My account, within 10 to 90 and 1 to 30 minutes. If no, the two columns on `memberships` are not added.
3. **Blocks Ready.** Whether a break is planned like a block or only timed. Proposed: only timed, shown in the row's sentence.
4. Before the card is pulled: the owner's yes to the screen under "Reference for the screen".

### TS-041 · The team calendar

Refined on 2026-12-25 to meet the Definition of Ready (`docs/ways-of-working.md`), with its goldfish review answered below.

**What it adds.** A sixth tab on Team, "Calendar": the people a viewer may see as rows, the days of a week or a month as columns, and in each cell that person's tracked time and what the day is for them: approved leave, a public holiday or a day they do not work. The owner asked for advanced calendar features in the product's own look and never a generic one. That look is "the departure sheet", the name `docs/design-direction.md` gives the design direction: ink rules on paper, tabular figures, rows like a departure board.

**What is already there.** TS-062 built a person's own calendar on Timesheet, by week and by month, with a place on each day for a status, and since TS-061 merged that place is filled from leave. So the first criterion below, about a person's own calendar, is met by code already on `main`. This card builds nothing for it and adds the tests that prove it.

**Before it is pulled.** Every card under "Depends on" is Done, and the owner has said that the screen under "Reference for the screen" is the one wanted. Silence is not a yes. Nothing else is open.

Settled by the owner on 2026-11-11, on TS-061: everyone may be told that a colleague is on leave; the person, the managers of their teams, owners and admins see the kind.

**Depends on:** six cards, all merged. This card is pulled only when each is Done.

| Card   | What this card needs from it                             | Where it stands                                             |
| ------ | -------------------------------------------------------- | ----------------------------------------------------------- |
| TS-061 | Leave, public holidays and the days a person works       | Review: its criteria are not yet ticked on the board        |
| TS-013 | The Week view, whose day totals the calendar must equal  | Merged (#34); waits for the owner to accept its screenshots |
| TS-038 | Teams and their managers                                 | Review: two criteria left, neither read here                |
| TS-045 | Team's tabs, and a person's week to read                 | Review: one criterion left, expected hours, not read here   |
| TS-062 | A person's calendar, and the one-stop focus of its grids | Review: waits for the owner to accept its screenshots       |
| TS-113 | People listed 50 a page                                  | Done (`docs/board-done.md`)                                 |

It does not need TS-016: events read from an outside calendar are that card's. It does not need TS-141: shifts and the rota are that card's, and nothing here plans a day.

**Reference for the screen:** four things already built, and `docs/design-direction.md`, "For the product screens" ("Headings", "Totals and figures", "Empty states", and "The amber band, and where it is allowed", whose rule 3 keeps amber for today's column).

1. The Week view's grid of TS-013: rows of names, a column for each day, a total at each row's end, the names staying in view while the days scroll. This table is that grid with people where it has projects, to read and not to type into.
2. The day statuses of a person's calendar (TS-062, TS-061): how a day nothing is expected on is muted.
3. The hatching of leave on the meter of Team > This week (`app/teams/CapacityMeter.tsx`).
4. The header of Timesheet's calendar: its range, and its Previous, Today and Next.

The places named here: Team is the destination; its tabs today are This week, Allocation, Teams, Members and Invitations; Time off and Approvals are other destinations. "Both schemes" is light and dark.

- _The page._ Team's heading and sentence, then the tabs in this order: This week, Calendar, Allocation, Teams, Members, Invitations. Under them one header row. At the left the range, "9–15 November 2026" or "November 2026" (`formatRange`, `formatMonth`). At the right, in this order: the Team field; the scale, two links "Week" and "Month" drawn as Timesheet draws its Day, Week and Calendar links, the current one with `aria-current="page"`; then Previous, Today and Next, the same controls with the same names as Timesheet's calendar has, Today always shown. Under 600px the right-hand controls wrap below the range in that order. There is no filled button on the page.
- _The Team field._ A `Select` labelled "Team". Its first choice is "All teams", which is `team` left out; then the teams the viewer may see, by name. It applies as it is changed, as the Sort field of This week does. It is shown only where the viewer may see more than one team.
- _The table._ One 2px ink frame with 8px corners, paper inside, no shadow. A row for each person, in the order This week lists them, one row a person however many teams they share with the viewer. The first column is headed "Person" and holds the name as plain text, nothing beside it; it is sized, fixed in view and cut short as the Week view's grid does its project names. Then the days. On the week's scale they are the seven days from the organisation's week start, headed "Mon 9", sharing the width left and never narrower than 44px. On the month's they are the month's own days, the 1st to the last, each 44px wide, headed by the weekday's letter above the day of the month, with the whole day ("Monday 9 November") as the heading's accessible name. The last column is headed "Total" and holds the person's total for the range, "0:00" where there is none; it scrolls with the days. There is no row of totals at the foot.
- _A cell._ Every day cell is a link, an empty one too, to that person's week on Team, the week that holds the day, which is read-only; the viewer's own cells lead to their own week there, read-only like any other. The cell shows the person's total for that day in tabular figures (`formatDuration`); a day with no time shows no figure. The figure is that of the server's answer and does not tick; the page reads again on focus and every 30 seconds, as every page does.
- _What the day is._ One thing a day, in the order leave's own `dayStatus` gives it: a public holiday first, then a day the person's schedule does not work, then approved leave. A public holiday or a day not worked mutes the cell, as on a person's calendar. Approved leave hatches it as the meter of This week hatches leave: the whole cell for a whole day, its lower half for a half day, whichever half of the day it is. The figure, where there is time on such a day, is drawn over the hatching in the meter's colours. On the week's scale from 840px the cell also shows the status in words under the figure, wrapping inside the cell: the kind of leave ("Annual leave", "Annual leave (half day)"), the holiday's name, or "Not a working day". Under 840px and on the month's scale it shows no words. Under the table one line always says what the marks are: "Hatched: on leave. Muted: a public holiday or not a working day."
- _The kind of leave._ Everyone listed is someone whose kind of leave the viewer may see: an owner or admin sees everyone's, a manager their teams' people's. The words still come from `leaveOfPeople`, which writes "On leave" for anyone whose kind the viewer may not see, so the rule is not worked out a second time here.
- _Today._ Today's column is the viewer's today, in their zone, marked as the week calendar marks today's on the week's scale and as the month calendar marks today on the month's. A range without today has no amber. A colleague far ahead of the viewer may show time in the column after today's: that is their day, and it is left so.
- _Scrolling._ At 390px nothing overflows the window: the days scroll sideways inside the frame beside the fixed names. On opening, a script puts today's column first after the names, as far as the scroll allows; a range without today, or a page before its script has run, opens at its first day. A cell that takes the focus is scrolled clear of the fixed names.
- _Pages._ 50 people a page with This week's pager, under the line about the marks. `page` is read as This week reads it (`pageNumberOf`, `pageOf`): anything that is not a whole number from 1 is the first page, and a page past the last is the last.
- _Empty._ One case: `team=` names a team with nobody in it, which only an owner or admin can reach. The header row stays; in place of the table the frame holds "Nobody is in this team yet. Add people on Teams.", with "Teams" a link to that tab, and the line about the marks is not shown. A range in which nobody tracked time or is away still lists the people, with empty cells.

**Owns:**

- New: `app/routes/app/team.calendar.tsx`; `app/teams/calendar.server.ts` (what it reads); `app/teams/calendar.ts` (the arithmetic and the reading of the query, no DOM); `app/teams/TeamCalendar.tsx`.
- `app/teams/TeamTabs.tsx`: the sixth tab.
- `app/shell/destinations.ts`: `TEAM_CALENDAR_SEGMENT` and `teamCalendarPath`, beside `ALLOCATION_SEGMENT`. `app/routes.ts`: one line.
- New tests: `test/teams/calendar.test.ts`, `test/pages/team-calendar.test.ts`, `test/pages/calendar-leave.test.ts`, `e2e/team-calendar.spec.ts`.
- `test/pages/isolation.test.ts` and `test/pages/finance.test.ts` (the new route's row in each), `test/pages/team.test.ts` ("links the tabs").
- In the documents: the Team row of `docs/navigation.md`; in `docs/security.md`, "Whose time", the sentence that lists the pages showing another person's leave; the row "The calendar" of `docs/product.md`.

It changes no file under `app/timesheet/` or `app/leave/`. If a test of the first criterion shows a defect there, the defect is written on this card as its blocker and fixed first, in a pull request of its own from a branch named `fix-…`, by whoever the integrator names (`docs/ways-of-working.md`, "New cards"); the card does not close without that criterion.

**Interfaces:** it imports the following and changes none.

- Who is listed: `accessOf` (`app/organisations/access.server.ts`), which reads the viewer's role and whom they manage on every request; `isAdministrator` (`app/organisations/access.ts`); `teamPeopleOf` and `Person` (`app/teams/people.server.ts`), the current members the viewer sees on Team, each once; `managedTeams` and `teamsWithMembers` (`app/teams/teams.server.ts`), for the Team field and `team=`.
- Leave: `leaveOfPeople` and `PersonLeave` (`app/leave/leave.server.ts`), each person's `DayStatus` for each day, from approved requests alone.
- Time: `toSheetEntry` (`app/timesheet/timesheet.server.ts`) and `totalOf` (`app/timesheet/sheets.ts`), so a day's figure is added exactly as the Week view adds it; `among` (`~/db`), which passes a list of ids to the database as one value.
- The range: `calendarDays`, `monthOf` and `monthAfter` (`app/timesheet/calendar-sheets.ts`); `Day` (`app/time/calendar.ts`), which refuses a date the calendar does not have.
- The screen: `useRovingFocus` and `focusItem` (`app/timesheet/calendar-focus.ts`); `personWeekPath` (`app/teams/PersonTabs.tsx`); `PAGE_SIZE`, `pageNumberOf` and `pageOf` (`app/lib/paging.ts`); `formatDuration`, `formatRange`, `formatMonth`, `formatWeekday` and `formatDayOfMonth` (`app/time/format.ts`).
- In its tests alone: `weekSheet` (`app/timesheet/sheets.ts`), the Week view's own sums.

It gives `teamCalendarPath(slug, { scale, date, team })`, which leaves a default out so each view has one address, and from `app/teams/calendar.ts` `dayTotals(entries, days, now)`: each person's total on each day, `now` being the instant a running entry is counted up to. TS-039, the month's totals by project and the year view on Timesheet, takes nothing from this card and gives it nothing.

**Routes:** one, with a loader and no action: `/app/:organisation/team/calendar`, module `routes/app/team.calendar.tsx`. It is below Team, so the organisation's layout answers 404, before the loader reads anything, to whoever is not shown Team; a member who sends a bad query gets that 404 and never a 400.

| Field   | Takes                                | Left out                         | Otherwise                                                                                       |
| ------- | ------------------------------------ | -------------------------------- | ----------------------------------------------------------------------------------------------- |
| `scale` | `week`, `month`                      | the week                         | 400                                                                                             |
| `date`  | `YYYY-MM-DD`, a day the calendar has | today in the viewer's zone       | 400 (`2026-02-30`, `tomorrow`)                                                                  |
| `team`  | the id of a team the viewer may see  | everyone the viewer sees on Team | empty: 400. Another organisation's, one that does not exist, one a manager does not manage: 404 |
| `page`  | a whole number from 1                | the first page                   | read as the first page; past the last, the last                                                 |
| other   | nothing                              |                                  | 400                                                                                             |

The 404 for a team is the one another organisation's address gets. What each control writes, a default always left out:

| Control        | `scale`        | `date`                                                 | `team`                                     | `page`          |
| -------------- | -------------- | ------------------------------------------------------ | ------------------------------------------ | --------------- |
| Previous, Next | kept           | the first day of the week or the month before or after | kept                                       | dropped         |
| Today          | kept           | dropped                                                | kept                                       | dropped         |
| Week, Month    | the one chosen | kept                                                   | kept                                       | dropped         |
| The Team field | kept           | kept                                                   | the one chosen, or dropped for "All teams" | dropped         |
| The pager      | kept           | kept                                                   | kept                                       | the page chosen |

So `/app/acme/team/calendar?scale=month&date=2026-11-01&team=<id>` is November for one team; Next from it is `date=2026-12-01`; Week from it is the week that holds 1 November.

**Tables:** none, and no migration; no index is added. The loader reads, through `organisationScope`, the one way to an organisation's rows: `team_members` and `teams` (whom the viewer may see, and the Team field); `memberships` and `users` (names and zones); `time_entries`, in one statement, the rows of the page's people whose stored day is in the range, the people passed with `among`, answered from the index `time_entries_organisation_id_user_id_spent_on_idx`; and what `leaveOfPeople` reads in one go for all of them, `leave_requests`, `leave_kinds`, `public_holidays` and the work schedules. The stored day, `spent_on`, is the day in the person's own zone on which the entry started, written when it was tracked; it decides the cell. A page is at most 50 people over at most 31 days. Who is listed is who is a member now: a person who has left the organisation or the team is not listed for a past range, and their time stays in Reports. Nothing is stored.

**Who may**

The roles are those of `docs/security.md`, "Organisations and roles". A manager is a person of any role who manages a team; a Finance person who manages one is shown Team as a manager is (`canSee`, `docs/security.md`, "Destinations by role") and is a manager here, for their teams alone. In a cell, "yes" is allowed and shown, "no" is not offered and refused, and "404" is the status of the page and of its data, the `.data` address React Router reads the loader by.

| Action                                                              | owner    | admin    | Finance | manager                            | member |
| ------------------------------------------------------------------- | -------- | -------- | ------- | ---------------------------------- | ------ |
| Open Team > Calendar                                                | yes      | yes      | 404     | yes                                | 404    |
| Who is listed with `team` left out                                  | everyone | everyone | nobody  | their teams' people                | nobody |
| See a person who is in no team the viewer manages                   | yes      | yes      | no      | no                                 | no     |
| Narrow to a team with `team=`                                       | any team | any team | 404     | a team they manage; another is 404 | 404    |
| See each listed person's time by day, and the kind of their leave   | yes      | yes      | no      | yes                                | no     |
| Open a listed person's week from a cell, to read                    | yes      | yes      | no      | yes                                | no     |
| Change an entry, a request for leave or anything else from the page | no       | no       | no      | no                                 | no     |
| See their own entries and approved leave on Timesheet's calendar    | yes      | yes      | yes     | yes                                | yes    |

The last row is the first criterion, proved and not built.

**Acceptance criteria**

Page tests set the clock with `clockAt` (TS-124), so each request has one `now`.

- [ ] Proof only, of what TS-062 and TS-061 built: a person's calendar shows, for a chosen week or month in their time zone, their tracked entries and their approved leave, each on the local day it belongs to (test). Test: `test/pages/calendar-leave.test.ts`, "a person's week and month calendars show their entries and their approved leave on its days, a half day said, in Auckland as in London", and "a request that is pending, refused, withdrawn or cancelled is not on the calendar".
- [ ] A team's calendar shows the same for every member of the team, to a manager of that team and to an owner or admin (a test for every cell of this card's role table). Test: `test/pages/team-calendar.test.ts`, "shows %s what the role table says", over six viewers: owner, admin, Finance, a Finance person who manages a team (who reads the manager's column), a manager and a member. For each: the status of the page and of its data; who is listed; the kind of leave named; a cell's link to the person's week answering 200, the viewer's own among them; and no form in the page's `main`. And `test/pages/finance.test.ts` gains the row `"routes/app/team.calendar": { page: by(200, 200, 404, 200, 404) }`, whose five places are owner, admin, Finance, manager and member.
- [ ] A manager's calendar shows nobody from a team they do not manage (test with two teams). Test: `test/pages/team-calendar.test.ts`, "shows a manager of one team nobody of the other, with `team=` or without, and answers 404 for the other team's id"; and "lists a person once who is in two of the viewer's teams".
- [ ] The hours shown for a person's day on the calendar equal that day's total in their week view (property test). Test: `test/teams/calendar.test.ts`, "for random sets of entries, each person's day is their Week view's day and each row's total the sum of its days", against `weekSheet`, on the lengths before they are written, in London and Auckland, for every weekday a week may start on, with a running entry counted up to the same `now` and an entry across midnight whole on the day it starts.
- [ ] The calendar can be moved through with the keyboard alone, and axe with WCAG 2.2 AA tags reports no violations (browser test). The table takes one stop of Tab, on today's cell of the first person, or their first day where the range has no today. The arrow keys move between the day cells alone, across a person's days and between people, and stop at the edges; Home and End go to the first and the last day of the row; Enter opens the person's week. A focused cell is never under the fixed names. Each cell's name says the person, the day, the total and the status where there is one: "Grace Hopper, Monday 9 November, 7:30, Annual leave (half day)", "Grace Hopper, Tuesday 10 November, 0:00". Browser tests: `e2e/team-calendar.spec.ts`, "with the keyboard alone: into the table, along a person's days to the last, to another person, and into their week, the focused cell always clear of the names", and "axe finds nothing on the week and on the month; nothing overflows the window" at 390px and 1280px in both schemes.
- [ ] The address is read as the table under "Routes" says. Test: `test/pages/team-calendar.test.ts`, "answers an address it cannot read with 400, and a team it may not show with 404": `scale=year`, `date=tomorrow`, `date=2026-02-30`, `team=` empty and `colour=red` each 400 to an owner; another organisation's team and an unknown id each 404; `scale=year` from a member 404; `page=0` the first page and `page=9` of two the last.
- [ ] A day is the person's own: an entry is on the day stored with it, in its person's zone, whatever the viewer's; today's column is the viewer's today. Test: `test/pages/team-calendar.test.ts`, "puts an Auckland colleague's Monday entry on Monday for a viewer in London, and marks the viewer's today either side of their midnight".
- [ ] What a day is, is drawn and said, one thing a day: approved leave on its days, a half day said; a public holiday; a day not worked; a holiday before leave where both fall on a day; a request that is pending, refused, withdrawn or cancelled not shown; leave never added to a total. Test: `test/pages/team-calendar.test.ts`, "marks approved leave, a half day, a public holiday and a day not worked, a holiday first, and nothing that is not approved".
- [ ] On the week's scale at 1280px a day of leave shows its kind in words, and at 390px and on the month's scale it does not, the kind staying in the cell's name. Browser test: `e2e/team-calendar.spec.ts`, "says the kind of leave in the cell on the week at 1280px, and in its name alone at 390px and on the month".
- [ ] The Team field lists the teams the viewer may see, "All teams" first, and appears only where there is more than one; 51 people are two pages; each control writes what the table under "Routes" says. Tests: `test/pages/team-calendar.test.ts`, "offers a manager their teams and an owner every team", "lists 50 people a page, a page past the last the last"; `test/teams/calendar.test.ts`, "each control's address keeps and drops what it should"; browser test: `e2e/team-calendar.spec.ts`, "steps by week and by month, switches the scale, and narrows to a team".
- [ ] What a team gave is gone on the next request. Test: `test/pages/team-calendar.test.ts`, "a manager of one team gets 404 once it is taken from them; a manager of two loses that team's rows and its `team=`; a person taken out of a team is no longer in its rows".
- [ ] A team with nobody in it says so, in the words of the Reference. Test: `test/pages/team-calendar.test.ts`, "says a team has nobody yet, with the way to Teams".
- [ ] The new route joins the cross-organisation 404 test of TS-009: `/app/acme/team/calendar` is in the list of `test/pages/isolation.test.ts`, whose "the page … is 404" and "the data of … is 404" then cover it; Team's tabs name it (`test/pages/team.test.ts`, "links the tabs", changed).
- [ ] At 390px today's column is first after the names when the table opens, on the week and on the month, and the names stay in view while the days scroll. Browser test: `e2e/team-calendar.spec.ts`, "at 390px the week and the month open at today and the names stay beside the days".
- [ ] No migration: `git diff --stat origin/main...HEAD -- migrations app/db` prints nothing.
- [ ] `docs/navigation.md` (the Team row) describes the tab, `docs/security.md` ("Whose time") names it among the pages that show another person's leave, and `docs/product.md` says the calendar is built.
- [ ] typecheck, lint, the tests and the browser tests pass in the pipeline.

Screenshots of the week and the month, at 390px and 1280px in both schemes, go to the owner before merge.

**Not in this card:** events from an outside calendar (TS-016); shifts, a rota or any planned day (TS-141); asking for, deciding or cancelling leave from the calendar (Time off and Approvals); the entries themselves as blocks on an hour axis for more than one person; a row of totals by day; people who have left; a calendar of colleagues for a member (Time off already lists their team's leave to come, TS-090); a feed or an export of the calendar.

**Goldfish review (2026-12-25).** Four reviewers who had this card and nothing else each read it through one lens. What they found, and the answer, which is now in the text above:

- _More than was asked._ Kept, each with its reason. Public holidays and days not worked: `leaveOfPeople` gives them with the leave, and a person's own calendar shows them, which is "the same" the second criterion asks for. Everyone the viewer sees as the default and `team=` to narrow: the tab then matches This week beside it, and one team is one choice away. A cell as a link: it is where "tracked entries" are, one press away, and it gives the keyboard something to open. Pages of 50 and a query read strictly: both are how every list of people and every view already behave (TS-113, TS-013), and the card now says they are inherited. The two widths and two schemes, and the corrected documents, are the Definition of Done. Changed: the words in a cell are tied to the scale and the 840px breakpoint, which a test can decide, and no longer to a width in pixels.
- _Built without deciding design._ Settled: the Team field's label, first choice, order and how it applies; the scale's two links; the order and wrapping of the header's controls; the two tables of what the address takes and what each control writes; the pager's place and a page past the last; the headings "Person" and "Total", the month's day headings and the columns' widths; the half day's hatching, time on a day of leave, and one status a day in `dayStatus`'s order; the cell's name with and without a status; the row total at 0:00; that nothing ticks; where the Tab stop lands and where the arrows stop; where the table opens with and without today, and before its script runs; the one empty case and what stays around it; the tabs in full.
- _What breaks._ Fixed: who is listed is who is a member now, each once, and the card says where a leaver's time is; a Finance person who manages a team is a sixth viewer of the role test; the viewer's own cell has a destination; the viewer's today against a colleague's later day is stated and tested; the layout's 404 comes before any 400; a focused cell is kept clear of the fixed names, which axe would not catch, and the keyboard test asserts it; the no-migration command compares with the branch's own base; the index the read relies on is named; the criterion about a team taken away now says what a manager of one team and of two each lose; a defect found by the first criterion is a blocker fixed first, and the card does not close without it.
- _A newcomer can follow it._ The card now opens with what it adds, what is already there and what must be true before it is pulled; the dependencies are a table with where each stands; the role table says what "yes", "no" and "404" mean, and its rows no longer read from a manager's seat; the order of `by`'s five places is given; the places on the screen and the tabs are listed; each import has its purpose, `weekSheet` is named, and `periodContaining`, which nothing used, is gone.

**Open decisions (owner):** two, and neither changes what is built. First, the owner's yes to the screen under "Reference for the screen" before the card is pulled; it is made of things already built and of `docs/design-direction.md`. Second, who else opens it: the card keeps to its criteria and to `docs/security.md`, "Destinations by role", so a member, and Finance who manage no team, get 404. A calendar of who is away for every member would be a new card.

### TS-065 · B22 · Deadline and lock date

Depends on: TS-064, TS-046, TS-047.

- [x] An owner or admin sets a timesheet deadline (weekly on a day and time, or monthly on a date, in the organisation's time zone) (test). Workspace settings › Timesheet locking (`app/locks/LockSettings.tsx`, `lockAction`); Finance, a manager and a member get the 404 of Workspace settings and nothing changes (`test/pages/lock-date.test.ts`, "lets %s set the lock date: %s", "sets a weekly or a monthly deadline, with auto-lock and auto-submit, in the organisation's zone"; `test/locks/deadline.test.ts`, "the deadline"; `e2e/governance.spec.ts`, "a weekly deadline with auto-lock is set on Timesheet locking").
- [x] An owner or admin sets a lock date up to today. No entry, expense or leave on or before it can be created, edited or deleted by anyone, owner included, until the lock date is moved back, which is recorded in the activity log (test per role, Finance included). Time and leave: the lock date is set up to today and moved back or removed only with a reason, kept in the activity log (`test/pages/lock-date.test.ts`, "refuses a lock date after today, in the organisation's zone", "moves the date back, or removes it, only with a reason, which the activity log keeps"); every role, Finance included, "can neither add, change nor delete time on or before it, and can after it"; leave "refuses leave asked for on or before it, and deciding or withdrawing leave that reaches it"; the Day view "tells the person why" (and `e2e/governance.spec.ts`, set with the keyboard alone). Expenses (TS-092): every write calls `lockReasonsOn` and `invoicedIds` (`lockOfWrite` in `app/expenses/expenses.server.ts`), the refusal names the date and the owner's reason, and the Expenses page shows the lock notice (`test/pages/expenses.test.ts`, "refuses recording, changing and deleting on or before it for every role, naming the reason", owner, admin, Finance, manager and member; "refuses deleting an expense on an invoice, and Approvals still totals the week").
- [x] Optional auto-lock: N days after each deadline, the lock date moves forward to the deadline. It never moves backward (test with a fake clock). `deadline.ts` with the hourly Cron Trigger in `workers/scheduled.ts` (`test/locks/deadline.test.ts`, "auto-lock"; `test/pages/lock-date.test.ts`, "auto-locks N days after each deadline, never backward, and submits as the system when asked").
- [x] Optional auto-submit at lock: every unsubmitted period up to the lock date becomes submitted, recorded as "submitted by the system" (test). Its `period_events` row has a null actor (migration `0013_lock_date`) and its activity record source `system` (`test/pages/lock-date.test.ts`, "submits every unsubmitted week up to the new lock date, as the system").

### TS-070 · B9 · Expenses

Depends on: TS-064, TS-011a, TS-046, TS-047.

Builder: an AI session on branch `ts-b2b-expenses`, migration `0012_expense_category_prices` (a unit price from a date). Receipts need the R2 buckets `timesifier-receipts` and `timesifier-receipts-preview`, created with `--jurisdiction eu`, before it deploys.

- [x] An owner or admin keeps expense categories (name, optional unit price and unit); archive and restore. Changing a unit price applies to expenses dated from the change (test). (`test/pages/expenses.test.ts`, "expense categories in Workspace settings")
- [x] A person records an expense: date, project, category, amount or quantity, note, billable (defaulting from the project), "reimburse me". Amounts are stored in minor units of the project's currency (test). (`test/pages/expenses.test.ts`, "recording an expense"; `test/expenses/expenses.test.ts`)
- [x] A receipt (PDF, PNG or JPEG, up to 10 MB) is stored in R2 under an organisation-scoped key. It is served only to people who may see the expense; anyone else gets 404, including people in another organisation (test). (`test/pages/expenses.test.ts`, "receipts")
- [x] Expenses in a period are submitted, withdrawn, approved and returned with the period's time, and are locked with it and by the lock date (test). (`test/pages/expenses.test.ts`, "locks", with an invoice too; Approvals shows them, "Approvals")
- [x] A person sees and changes their own expenses; a manager sees their teams' people's, an owner, admin or Finance everyone's, and only the person changes them (`maySeeExpensesOf`, `mayChangeExpensesOf`; role table). (`test/pages/expenses.test.ts`, "who sees whose expenses")
- [x] Reports include an Expenses view and CSV by person, project and category, with billable and reimbursable totals (test). (`test/pages/expenses.test.ts`, "the Expenses view of Reports"; `e2e/expenses.spec.ts`)
- [x] Out of scope, said on the card: paying reimbursements.

### TS-072 · B17 · Activity log

Depends on: TS-064, TS-020, TS-046. It extends TS-020, which keeps the security events; TS-064 lays the writer and the table.

- [x] Creating, editing (with the changed fields' old and new values), deleting, starting and stopping a timer on a time entry, and every period action each write a record with actor, owner of the entry, organisation and source (web, import, API) (test per action). The web and the system: `test/activity/activity.test.ts`, "a timer started, by and about the person, without its description", "an entry changed, with what it was and what it is, but no description", "a week submitted, by and about the person"; `test/pages/activity.test.ts`, "a timer stopped, a week submitted, withdrawn, approved, reopened and returned", "lists each change with old and new values, and stays after the entry is deleted". The import and API sources (TS-092): `test/integrations/import.test.ts`, "records each imported entry, client, project and task, and each reverted entry, as from the import"; `test/integrations/api.test.ts`, "writes: a person's own entries only, via API in the activity log, and locked days refused".
- [x] Projects, clients, rates, budgets, leave decisions, the lock date, and (with TS-073) invoices, payments and sends write records (test per kind). Projects, clients, leave and the lock date: `test/activity/activity.test.ts`, "a project created, by the person, about the organisation", "a client created, by the person, about the organisation"; `test/pages/activity.test.ts`, "leave asked for, approved, refused, withdrawn and cancelled, by who took each step", "the lock date, shown in the log with its reason". The rest (TS-092), each in the same batch as its change and once only when two arrive together (`recordStatementWhen`), money records belonging to nobody so a manager never sees them: `test/activity/business.test.ts`, per role "a billable rate and a cost rate, set and changed, are each recorded once, as nobody's", "a budget set and removed is recorded on the project's budget", "an expense category created, priced again, archived and restored is recorded each time", "a payment recorded on an invoice's page is recorded as theirs, never with its note"; "a draft made is recorded as created", "issuing is recorded once; a second issue is refused and records nothing", "voiding is recorded once; voiding a void one records nothing", "a payment and a write-off recorded, and a payment deleted, are each recorded", "sending by email records the send with the sent time, and the new billing contact on the client", "created, sent from its page and accepted on the client's link: one record each", "a recurring invoice set up, changed, given a line and stopped is recorded each time, stopping once", "a retainer opened is recorded".
- [x] Review > Activity log shows records for a range, filtered by kind, project, "performed by" and "owned by", with CSV. Owners, admins and Finance see all; a manager sees records about their teams' people and their own; a member sees the history of their own entries, on the entry (`activityScopeOf`; role table). The filters apply as they change (`FilterBar`); an entry's History is on the Day view's Actions menu (`test/pages/activity.test.ts`, "who reads what", "narrows by kind, project, performed by, owned by and range", "exports the same records as CSV, never their descriptions", "is read by the entry's person, their manager and those who read everything, and nobody else"; `test/pages/finance.test.ts`; `e2e/governance.spec.ts`, "the Activity log holds the lock date's change, narrows to its kind, and downloads it", "an entry's History opens from the Day view's Actions menu", and no WCAG 2.2 AA problem at 390 and 1280 in either scheme).
- [x] Entry text (descriptions) is never copied into a record, as TS-020 says. Edits record that the description changed, not what it said (test). `test/activity/activity.test.ts`, "records a changed description, note or comment as a marker, never its text", "never stores free text, even from a summary built by hand". The lock date's reason is the one stated exception, an administrator's statement about the organisation (`docs/security.md`, "Locks").
- [x] Records are kept 730 days (by retention class since TS-150, decision 86), as `docs/security.md` says, then deleted by TS-033's daily job; no record can be changed (test). The daily job is the Worker's `scheduled` handler at 03:17 UTC (`workers/scheduled.ts`), which TS-033 extends with its other tables (`test/pages/lock-date.test.ts`, "deletes activity records older than two years once a day, and no record can be changed"; `test/activity/activity.test.ts`, "retention").

### TS-075 · B16 · Finance role: its column in every role test, and its pages

Depends on: TS-064, TS-073. The role itself exists from TS-064 (owner's decision); this card proves it everywhere.

- [x] Finance sees all time and expenses (read-only), all rates, all invoices, estimates and payments, every report, Dashboards and the Activity log. It cannot manage members, teams, leave policies, tasks, Integrations or workspace settings, and decides no period unless it manages a team (a test for every cell of the extended role table). Every rule of `access.ts` for an owner, admin, Finance, Finance who manages a team, manager and member; Reports and its CSV hold everyone's time for Finance; Timesheet stays its own and another person's entry is refused; Team, Members, Invitations, Workspace settings, Tasks and Integrations 404 with their forms refused; Approvals 404 until Finance manages a team, then that team's periods and leave alone and never its own; Clients read-only, its forms and giving a project a client refused 403 (`mayManageClients`, new: the Clients action let Finance change clients, against `docs/security.md`); the Activity log shows another person's records (`test/pages/finance.test.ts`). Payments are recorded on Invoices, which TS-073 builds.
- [x] Every existing route's role test gains a Finance column (test inventory). The role table in `test/pages/finance.test.ts` has a row for every route of an organisation, read from the built routes, with each role's page and data status and, for every action, a form each role is allowed or refused with nothing changed; a route without a row or an action without a form fails it.
- [x] Each page Finance is shown works for Finance end to end: Invoices, Estimates, Clients, Reports, Dashboards, Activity log (browser test signed in as Finance). A new owner invites a new person as Finance through Team > Invitations, who joins from the email's link and opens each page from the navigation with the keyboard; Reports narrowed to the owner and back to Everyone, and its CSV downloaded; no WCAG 2.2 AA problem at 390 and 1280 in either scheme (`e2e/finance.spec.ts`). Invoices, Estimates and Dashboards are other cards' pages, empty states on this branch, so the check there covers opening and reading them only.

### TS-076 · B19 · Import time from a CSV, and revert it

Depends on: TS-064, TS-066, TS-014b. After invoicing, by the owner's decision.

- [x] An owner or admin uploads a CSV with Harvest's 8 columns (Harvest's own "Export all time" is accepted as is). Each row is matched to a member by email or name. Missing clients, projects and tasks are created. Unmatched people are listed with their rows and nothing from them is imported (test with a fixture of Harvest's export: `test/integrations/import.test.ts`, `test/integrations/fixtures/harvest-time-export.csv`). The Harvest preset chooses the columns by Harvest's headings; others are chosen on the preview.
- [x] A preview shows the rows to import and the rows to skip, with reasons, before anything is written (`test/integrations/import.test.ts`, `e2e/integrations.spec.ts`).
- [x] Each import has an id. "Revert" deletes exactly that import's entries unless one is in an approved, locked or invoiced period, in which case it refuses and names those entries (`test/integrations/import.test.ts`; locks by `app/locks`, which also holds a submitted period).
- [x] Rows already present (same person, date, project, task, hours and notes) are skipped (`test/integrations/import.test.ts`).
- [x] Clients and projects import from a CSV, linked from their own pages for owners and admins (`test/integrations/import.test.ts`).
- [x] TS-014b, amended: an owner or admin can export all of the organisation's time (Integrations › Export all time, `test/integrations/import.test.ts`), and all invoices as one ZIP of PDFs (TS-092: Integrations › "Export all invoices as PDFs", every invoice, drafts and void ones too, each entry byte for byte the invoice's own PDF; `app/lib/zip.ts`, `app/invoices/export.server.ts`; `test/integrations/invoice-export.test.ts`, "gives an owner a ZIP of every invoice's own PDF…", "names two invoices whose numbers read the same in a file name apart", "is an empty ZIP for an organisation with no invoices", "is for owners and admins only…"; `e2e/integrations.spec.ts`, "every invoice as a PDF in one ZIP, downloaded with the keyboard").

### TS-079 · B15 · Contractors

Depends on: TS-064, TS-071.

Builder: an AI session in the governance slice, on branch `ts-b2b-governance`. Harvest flags any person Contractor at any role, and Reports › Contractor (admins only) shows each contractor's unrounded hours and cost for a range, with archived contractors who tracked in it (`docs/research/harvest-b2b.md`, section 8). The tests below are written; the slice's run of the worker tests and the Chromium project is what proves them.

- [x] An owner or admin marks a member as employee or contractor (test). Team › Members' Actions menu gains "Mark as contractor" or "Mark as employee", and the row says "Contractor" beside the role. An owner marks anyone, themselves included; an admin anyone whose role they may change. Finance, a member and a manager are refused (404 of Team, or 403) and nothing changes. Each change is `membership.contractor_changed` in the activity log with `isContractor` before and after, about the member; a removal and a leaving (now recorded, from My account) keep `isContractor` in `before` (`app/routes/app/members.tsx`, `app/routes/app/account.tsx`, `mayMarkContractor` in `app/contractors/contractors.ts`; `test/pages/contractors.test.ts`, "marking a member as an employee or a contractor"; `e2e/contractors.spec.ts`, by keyboard alone).
- [x] A Contractors report lists each contractor's unrounded hours and cost for a range, including people who left the organisation if they tracked in it, with CSV. Owners, admins and Finance only (role table). At `reports/contractors` and `reports/contractors/export`, with Reports' ranges and Previous and Next; a member, a manager and another organisation get the organisation's 404. Hours are whole seconds; cost is each entry's seconds at the cost rate in force on the day it starts in the person's zone (`resolveRate`), added exactly and rounded half up once per person and currency, one total per currency; time with no cost rate counts 0 and says "Missing rate for h:mm". A person who left is listed when their last `membership.removed` record says they were a contractor; their entries stay when their membership goes. The CSV has seconds and hours to six places, one row per currency and one for time without a rate (`app/contractors/`, `app/routes/app/contractors.tsx`, `contractors.export.ts`; `test/pages/contractors.test.ts`, "the Contractors report": a rate change mid-range, a missing rate, a project rate in euros, a departed contractor in and a departed employee out, a day in Auckland, the CSV's headers and rows; `test/pages/destinations.test.ts`, `test/pages/isolation.test.ts`; `e2e/contractors.spec.ts`: time tracked on the Timesheet shows with "Missing rate", the download, axe at 390px and 1280px in both schemes).
- [x] Reports links to the Contractors report for those who see rates: Contractors is a tab of Reports beside Expenses (TS-092, `REPORT_VIEWS` in `app/reports/views.ts`), shown to owners, admins and Finance and 404 to others (`test/pages/expenses.test.ts`, "for the %s, Contractors shown: %s", per role; `e2e/contractors.spec.ts`).

### TS-081 · B20 · Public API with organisation tokens

Depends on: TS-064, TS-020, TS-072 (for "via API").

- [x] An owner or admin creates and revokes API tokens on Integrations. A token is shown once, starts `tsf_`, is stored as a keyed hash, carries the scopes chosen at creation and shows when it was last used (`test/integrations/api.test.ts`, `e2e/integrations.spec.ts`).
- [x] Read endpoints for projects, clients, tasks, time entries and leave, and write endpoints for time entries, obey the same role rules as the pages (shared role-table test). Writes appear in the activity log "via API" (`test/integrations/api.test.ts`: owner, admin, Finance, manager, member, contractor). Users, expenses and invoices are read too; `docs/api.md` and `docs/openapi.yaml` describe it.
- [x] A rate limit per token. Exceeding it returns 429 with Retry-After (`test/integrations/api.test.ts`: 100 requests in any 15 seconds).

**Daily use: the order, the migrations and what may be built side by side (refined 2026-12-25).** The owner's order of 2026-12-24 is credit notes, TS-082, TS-041 with TS-039, then TS-016 with TS-017. Refined for Ready that makes seven cards: TS-168 (credit notes), TS-082 split in three by what each can prove (TS-082a the client's link, TS-082b online payment, TS-082c the UBL file), TS-016 split in two (TS-016a reads a calendar, TS-016b shows its events) and TS-017. Each of them is in every plan and is off until chosen, as the owner's instruction of 2026-12-25 asks: an organisation that issues no credit note, makes no client link, connects no Stripe account and whose people add no calendar and plan no focus sees one new button on an issued invoice, one on a client and two on a person's own pages, and nothing else.

Migrations, one open at a time (`docs/ways-of-working.md`), each numbered by the integrator when its card is pulled:

| Card    | Migration                                                                                     | Its slot                                                                                                                                 |
| ------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| TS-168  | Yes: three tables, one column, and triggers, one of them replaced                             | Needs nothing from TS-162, TS-140, TS-143a or TS-145. It may take the slot that is free between TS-160 and TS-162, while TS-166 is built |
| TS-082a | Yes: two columns on `clients`                                                                 | After TS-168. Needs nothing from the clocking cards, so it may go before TS-140                                                          |
| TS-082b | Yes: four columns on `organisations`, one on `payments`, one trigger replaced                 | After TS-160, TS-162 (it changes the terms' neighbours `/dpa` and `/privacy`), TS-168 and TS-082a                                        |
| TS-082c | Yes, if the owner agrees the fields a Peppol invoice needs; none otherwise                    | After TS-082b; not before its open decisions are settled                                                                                 |
| TS-016a | Yes: two tables                                                                               | Needs nothing from any card above. Any free slot                                                                                         |
| TS-016b | No                                                                                            |                                                                                                                                          |
| TS-017  | Yes: one table, and two columns on `memberships` if the owner lets a person change the rhythm | After TS-016a                                                                                                                            |
| TS-039  | No                                                                                            |                                                                                                                                          |
| TS-041  | No                                                                                            |                                                                                                                                          |

So, with TS-160, TS-162, TS-140, TS-143a and TS-145 keeping their order among themselves, the migrations run: TS-160, TS-168, TS-162, TS-082a, TS-082b, TS-140, TS-143a, TS-145, TS-016a, TS-017, with TS-082c wherever its decisions land. Where two are ready at once the integrator opens the one higher in the owner's order first.

Side by side: TS-168 with TS-039, TS-041 and TS-016a, none of which shares a file with it but `app/db/schema.ts`, which the one-migration rule already keeps apart. TS-041 with every card here. TS-016a with TS-039 and TS-041. One after another: TS-168, TS-082a, TS-082b and TS-082c, which all change `app/invoices/`; TS-039, TS-016b and TS-017, which all change `app/timesheet/CalendarView.tsx` and `app/timesheet/timesheet.server.ts`, in that order.

### TS-168 · A credit note against an issued invoice

Written on 2026-12-25 to meet the Definition of Ready (`docs/ways-of-working.md`), with its goldfish review answered below. Asked for by the owner on 2026-12-24 ("invoice creation, billing ... credit notes"), second in the owner's order of that day.

**What it adds.** An owner, an admin or a Finance person reduces what a client owes on an invoice that has been issued, in whole or in part, by issuing a credit note against it. The credit note is a document of its own, numbered in its own sequence, with a PDF. The invoice is never edited and never deleted: its lines, its number and its total stay as issued, and the credit note is shown beside them. Where the client has already paid more than is then owed, the page says how much is to refund, and a person records the refund once they have made it at their bank or their payment provider. Timesifier moves no money.

**What is already there.** TS-073 and TS-074 built invoices: a draft, issuing, a PDF, sending, payments and write-offs, voiding, and the three billing reports. An issued invoice's lines are fixed by triggers; the only way to take one back is to void it, which is refused once it has a payment or a write-off. A write-off is a part of an invoice the organisation gives up collecting; it is a row of `payments` of another kind. A retainer's funds invoice is the invoice that, once paid, puts money into a client's retainer. TS-074's third criterion ("it can only be voided, which releases its entries, or credited") is unticked for the credit note alone, and this card closes it. `invoice_lines` already says "a line may be negative, as a credit": that is a line typed on a draft, and is not this.

**Before it is pulled.** This is a condition, not a report. A card is pulled when it leaves Ready to be built. This one is pulled only when every card under "Depends on" is Done, with one exception written there, and the owner of the product has said that the screen under "Reference for the screen" is the one wanted. Silence is not a yes. Merged is not Done.

**Depends on:**

| Card   | What this card needs from it                                              | Where it stands                                             |
| ------ | ------------------------------------------------------------------------- | ----------------------------------------------------------- |
| TS-073 | Invoices, their lines and their number sequence                           | Done (#46)                                                  |
| TS-074 | Issuing, tax, the PDF, payments, write-offs and the three billing reports | Review: every criterion ticked but the one this card closes |
| TS-072 | The activity log's writer, `recordStatement`                              | Built and ticked on this board                              |
| TS-075 | The Finance column of every role test                                     | Built and ticked on this board                              |

The exception: TS-074 cannot be Done before this card, since its last criterion is this card's work. It is enough that every other criterion of TS-074 is ticked. It needs nothing from TS-160: that is the organisation paying Timesifier, and this is the organisation's own invoices to its clients. TS-082a, the client's page, comes after this card and reads from it.

**Reference for the screen:** the page of one invoice as built (`routes/app/invoices.$invoice.tsx`): its printed sheet (`PrintedSheet`), its "Payments" list, and its "Record payment" sheet (`FormSheet`); `Ledger` (`app/components/Ledger.tsx`: one 2px ink frame, a heading line, rows of a title with at most one quieter line and a figure at the row's end, at most one total line); and `docs/design-direction.md`, "For the product screens". That look is "the departure sheet": ink rules on paper, tabular figures, rows like a departure board. Nothing here is a new pattern. "Both schemes" is light and dark.

Two things are called a sheet here, as in the code. A sheet with a heading line is a `Ledger` on the page. A sheet that a button opens is a form in a panel (`FormSheet`); it shows a refusal inside itself, as "Record payment" does, and closes when the write succeeds.

- _The button._ On an issued invoice that is not void, beside "Record payment": "Issue credit note", outlined. It is not shown on a draft, on a void invoice, on a retainer's funds invoice, on an invoice with a write-off, or once nothing is left to credit.
- _The form._ Titled "Credit invoice 12". In this order: a radio group "Credit" with "All of it" (which reads "All that is left" once the invoice has a credit note), chosen when the form opens, and "Part of it"; with "Part of it", one money field for each line of the invoice that is above nothing and has something left, empty to begin with, labelled with the line's description and saying under it what is left of that line ("Up to £400.00"); "Reason", a text field, required, at most 500 characters, with under it "Printed on the credit note. Leave personal details out."; then the figure "Credit note total" with the tax in it, worked out in the browser by `invoiceTotals` (`app/money/money.ts`), the function the server uses; then one sentence, "A credit note is dated today and cannot be changed or deleted once it is issued."; then "Issue credit note", filled, and "Cancel". Afterwards the page says, in its status line, "Credit note 3 issued."
- _On the invoice, after._ The printed sheet's rows after "Total" read, each only where it is not nothing and in this order: "Credited" (less), "Paid" (less), "Refunded" (added back), "Written off" (less), then one last row: "To refund" where the client has paid more than is owed, and otherwise "Balance due". Under the printed sheet a `Ledger` headed "Credit notes" with how many at the right ("2 credit notes", "1 credit note"), oldest first: a row's title is "Credit note 3", its quieter line the date, a comma and the reason, on one line, cut with an ellipsis (the PDF holds it whole), its figure the total; the row links to the PDF; the total line reads "Credited". The state reads "Credited" where credit notes come to the invoice's whole total.
- _A refund._ Where something is to refund, above the "Payments" list the page says "£30.00 to refund. Record the refund when you have made it." with the button "Record refund", outlined. Its form is "Record payment"'s: titled "Record refund", with "Amount" (filled with what is to refund), "Refunded on" (today), "Method" (as a payment's, the same one chosen first) and "Note", then "Record refund", filled. A recorded refund is a row of the "Payments" list, in that list's order by date: its title "Refund", its quieter line the date and the method, its figure the amount, with "Delete" as a payment has and no question asked, as a payment's has none. The status line says "Refund recorded." and "Refund deleted."
- _Empty._ An invoice with no credit note shows no "Credit notes" sheet and no "Credited" row. There is no empty sentence: the button is how the first is made.

**Owns:**

- `app/db/schema.ts` and one migration; `app/db/everything.ts` (the two tables join the export of everything).
- New: `app/invoices/credit-notes.server.ts` (issuing, reading, the printed credit note); `app/invoices/credit.ts` (the arithmetic, no database); `app/routes/app/invoices.$invoice.credit-note.pdf.ts`.
- `app/invoices/status.ts` (`Settled`, `balanceOf`, `settledStatus`, `stateOf`, the label "Credited"); `app/invoices/invoices.server.ts` (`settledOf`, `settleStatement`, `voidInvoice`, `recordPayment`, `deletePayment`, and the refund's two writes); `app/invoices/view.server.ts` (the rows after the total, the credit notes and refunds of an invoice); `app/invoices/receivables.server.ts`, `app/invoices/billing-reports.server.ts`, `app/invoices/overview.server.ts`, `app/invoices/retainers.server.ts` and `app/invoices/schedule.server.ts` (each reads what is owed through `settledOf`, or in SQL by the same rule); `app/invoices/pdf.ts` and `app/invoices/documents.server.ts` (the title "Credit note", the sequence `credit-note`); `app/invoices/paths.ts`; `app/routes.ts`.
- `app/routes/app/invoices.$invoice.tsx`.
- `app/activity/actions.ts`, `app/activity/log.ts` and `app/activity/log.server.ts` (three actions and their words).
- Tests: new `test/billing/credit-notes.test.ts` and `test/db/credit-notes-migration.test.ts`; `test/billing/receivables.test.ts`, `test/billing/overview.test.ts`, `test/billing/documents.test.ts`, `test/activity/business.test.ts`, `test/pages/finance.test.ts`, `test/pages/isolation.test.ts`, `test/action-validation.test.ts`, `e2e/billing.spec.ts`.
- In the documents: `docs/security.md`, "Invoices, estimates and payments" (the new rules the database holds); `docs/architecture.md`, "Rollback"; `docs/product.md` and `docs/harvest-comparison.md` (credit notes are built); `docs/api.md` where it says what an invoice's `status` means.

It changes no file under `app/plans/`, `app/timesheet/`, `app/teams/` or `app/integrations/`.

**Interfaces:** takes `invoiceTotals` (`app/money/money.ts`); `totalsOf`, `storedTotals`, `printedDocument`, `nextNumber`, `raiseSequence`, `inOneBatch`, `taxesOf` and `invoiceDetailsOf` (`app/invoices/documents.server.ts`); `findInvoice`, `linesOf` and `settledOf` (`app/invoices/invoices.server.ts`); `pdfOf` and `pdfFilename` (`app/invoices/pdf.ts`); `recordStatement` and `recordStatementWhen` (`app/activity/activity.server.ts`); `mayInvoice` (`app/organisations/access.ts`). It gives:

- `Settled` with two more sums, `creditedMinor` and `refundedMinor`, and `balanceOf(total, settled)` as the rule below. Every reader of what is owed already goes through these two, so each follows without a rule of its own.
- `toRefundOf(total, settled)`: what the client has paid beyond what is owed, never below nothing.
- `creditNotesOf(scope, invoiceIds)` and `refundsOf(scope, invoiceIds)`: the credit notes and the refunds of those invoices, oldest first. TS-082a reads both for the client's page.
- `OpenInvoice` (`receivables.server.ts`) with `creditedMinor`, so a list of what a client owes can say how much of each invoice was credited.

**The rules.** In an invoice's currency, in minor units, as every amount of an invoice is.

1. **What is owed.** Balance = total, less credit notes, less payments, less write-offs, plus refunds. Below nothing, its size is what is "to refund".
2. **What may be credited.** An invoice that is issued and not void: open, partly paid or paid. Never a draft (it is edited) or a void invoice ("Only an issued invoice is credited."); never a retainer's funds invoice (`invoices.retainer_id` is set), refused with "A retainer's funds invoice cannot be credited. Void it, or record a refund outside Timesifier."; never an invoice with a write-off, refused with "Part of that invoice was written off. Delete the write-off, then credit it." What is left to credit is the total less the invoice's credit notes. A credit note of more is refused with "That is more than is left to credit on this invoice."
3. **All of it.** The credit note's subtotal, discount, tax and total are the invoice's stored ones less the sums of its earlier credit notes, and each of its lines is the invoice's line less what was credited of it before. So the credit notes of an invoice credited in full add up to it exactly, to the penny, however many there were. "All that is left" is offered while what is left to credit is above nothing.
4. **Part of it.** A person types, for any of the invoice's lines that are above nothing, an amount before discount and tax, above nothing and no larger than what is left of that line ("At most £400.00 is left of that line."). A line below nothing, a discount typed as a line, is credited only with all of it. The credit note carries the invoice's discount, and each of its lines bears the taxes of the invoice line it credits; its totals are `totalsOf` over those lines, the arithmetic and the one rounding rule of an invoice. A part with no amount typed is refused with "Type an amount for at least one line.", and one whose total comes to nothing with "That comes to nothing once discount and tax are counted." Because each credit note rounds its own tax, parts may leave a penny that no line accounts for; rule 3 is what takes it.
5. **Tax.** A credit note adds no tax of its own. An organisation that has set no tax in Invoices › Settings has none on its invoices and so none on its credit notes; one whose invoice lines bear a tax has that tax credited in proportion, by rule 4. Timesifier charges no VAT of its own today (decision 94 of `docs/decisions.md`), and that is about its own price, not about an organisation's invoices.
6. **Its number and its date.** The next of the organisation's credit-note sequence, read inside the batch that stores the credit note and raises the sequence, as an invoice's is: two issued at once never share one, and none is given twice. The sequence starts at 1 and is printed as a bare number, as an invoice's is, with no prefix. Its date is today in the organisation's zone and is never typed, so no credit note changes a period already reported.
7. **Never changed.** A credit note and its lines are never updated or deleted: the application has no such write, and triggers refuse one. One that was too small is followed by another. One that was too large is put right by a new invoice with a line typed for the difference.
8. **The stored status.** `paid` when the balance is 0 or below; `partially_paid` when something is owed and payments and write-offs less refunds are above nothing; otherwise `sent`. A credit note alone never makes an invoice "Partly paid". A person reads "Credited" where credit notes come to the whole total, and otherwise what they read today. So the stored `paid`, which the public API gives, means that nothing is owed, not that money came in; `docs/api.md` says so.
9. **A paid invoice.** It may be credited. What was paid beyond what is then owed is "to refund". A person records a refund: an amount above nothing and at most what is to refund ("That is more than is to refund on this invoice."), a day from the invoice's issue date to today, a method and a note. Recording moves no money and tells nobody; it says that the organisation has sent the money back. A refund may be deleted, which leaves its amount to refund again.
10. **What it stops.** An invoice with a credit note cannot be voided ("That invoice has a credit note, so it stays."). A payment or a write-off is still at most the balance, now by rule 1. A payment cannot be deleted where the refunds would then be more than was overpaid ("Part of that payment has been refunded. Delete the refund first.").
11. **What it leaves alone.** The time and expenses the invoice billed for stay invoiced on it, whatever is credited. A retainer's balance is not changed by a credit note.
12. **Sent twice.** The form carries a key made when it opens. A second post with the same key stores nothing and answers as the first did, so a double press issues one credit note.

**Routes:**

| Address after `/app/<slug>`                         | Module                                                 | What it takes                                                                  |
| --------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `invoices/<invoice>`                                | `routes/app/invoices.$invoice.tsx`, as now             | Its action gains the intents `credit`, `refund` and `delete-refund`            |
| `invoices/<invoice>/credit-notes/<credit note>/pdf` | new, `routes/app/invoices.$invoice.credit-note.pdf.ts` | A loader and no action: the PDF, as an attachment, as an invoice's PDF is sent |

| Intent          | Fields                                                                                                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `credit`        | `credit` (`all` or `part`); `reason` (1 to 500 characters); `key` (the form's own, rule 12); with `part`, `amount:<line id>` for each line credited, as money typed |
| `refund`        | `amount` (money typed), `refundedOn` (a day), `method` (the five a payment takes), `note` (at most 500 characters, optional)                                        |
| `delete-refund` | `refundId`                                                                                                                                                          |

A field the schema does not know, or an `intent` it does not know, is 400, as the page answers today. Another organisation's invoice, credit note or refund is the 404 of one that does not exist. A credit note's id under another invoice's address is 404.

**Tables:** one migration. It adds three tables, a column and triggers, and it replaces one trigger. The release before it does not count credit notes, so once a credit note exists that release must not be put back: `docs/architecture.md`, "Rollback", gains that sentence, and until the first credit note is issued a rollback is as safe as any.

- `invoice_settings` gains `next_credit_note_number`, integer, not null, default 1.
- New `credit_notes`: `id`; `organisation_id` (the organisation, deleted with it); `number` (text, not null, unique with the organisation); `invoice_id` (not null, with `organisation_id` a foreign key to `invoices`, which refuses deleting an invoice that has one); `issued_on` (text, a day, not null); `reason` (text, not null, CHECK 1 to 500 characters); `request_key` (text, not null, unique with the organisation: rule 12); `discount_basis_points`, `subtotal_minor`, `discount_minor`, `tax_minor` and `total_minor` (integers, not null; CHECK `total_minor > 0`); `created_by` (a user, not null; a deleted account's row stays, as "Deleted person"); `created_at`. Indexes: unique (`organisation_id`, `id`); unique (`organisation_id`, `number`); unique (`organisation_id`, `request_key`); (`organisation_id`, `invoice_id`); (`organisation_id`, `issued_on`).
- New `credit_note_lines`: `id`; `organisation_id`; `credit_note_id` (with the organisation a foreign key to `credit_notes`, deleted with it, which happens only when the organisation is deleted); `invoice_line_id` (with the organisation a foreign key to `invoice_lines`); `position` (integer, from 0); `description` (text, the invoice line's as it was); `amount_minor` (integer, not null, CHECK not 0); `tax_id` and `second_tax_id` (the invoice line's). Indexes: unique (`organisation_id`, `id`); (`organisation_id`, `credit_note_id`, `position`); (`organisation_id`, `invoice_line_id`).
- New `refunds`: `id`; `organisation_id`; `invoice_id` (with the organisation a foreign key to `invoices`); `amount_minor` (integer, CHECK above 0); `refunded_on` (text, a day); `method` (text, one of a payment's five); `note` (text, null allowed); `recorded_by` (a user, not null); `created_at`. Indexes: unique (`organisation_id`, `id`); (`organisation_id`, `invoice_id`); (`organisation_id`, `refunded_on`).
- Triggers, each holding one rule that two requests at once could break. `credit_notes_within_invoice`, before insert: the invoice is of the same organisation, its status is `sent`, `partially_paid` or `paid`, it is no funds invoice, it has no write-off, and the new total with the earlier credit notes is at most the invoice's total. `credit_notes_never_change` and `credit_note_lines_never_change`, before update and before delete, while the invoice is still there to be asked about, as `invoice_lines_fixed_once_issued_on_delete` is written, so that deleting an organisation still deletes them. `refunds_within_overpayment`, before insert on `refunds` and before delete on `payments` (a payment or a write-off, which are both its rows): refunds never come to more than payments, write-offs and credit notes less the total. `payments_within_balance` is dropped and made again with rule 1 in place of "total less payments"; it covers a write-off as it does a payment.

Three tables are more than a column would be. The other way, a row of `payments` with a new kind, needs the table's CHECK changed, which SQLite does only by rebuilding the table under its triggers and its foreign keys.

**Who may**

The roles are those of `docs/security.md`, "Organisations and roles". A manager is a person of any role who manages a team. "yes" is offered and allowed. "404" is the answer of the page, its data and its form alike, the one a stranger gets, because Invoices is not shown to that role (`docs/security.md`, "Destinations by role"). "no" is a page the role is shown, without these records on it. "nobody" is a thing the application has no way to do.

| Action                                                             | owner  | admin  | Finance | manager | member |
| ------------------------------------------------------------------ | ------ | ------ | ------- | ------- | ------ |
| Issue a credit note against an issued invoice                      | yes    | yes    | yes     | 404     | 404    |
| Read an invoice's credit notes and refunds on its page             | yes    | yes    | yes     | 404     | 404    |
| Download a credit note's PDF                                       | yes    | yes    | yes     | 404     | 404    |
| Record a refund, and delete a recorded one                         | yes    | yes    | yes     | 404     | 404    |
| Change or delete a credit note                                     | nobody | nobody | nobody  | nobody  | nobody |
| Read credit notes and refunds in the billing reports and their CSV | yes    | yes    | yes     | 404     | 404    |
| Read "credited" and "refund recorded" in the Activity log          | yes    | yes    | yes     | no      | no     |

A manager is shown the Activity log and reads there the records about their teams' people. A record about money is about no person, so a manager reads none of this card's records (`activityScopeOf`, TS-072). What the log says: "Credited invoice 12 with credit note 3", "Recorded a refund on invoice 12" and "Deleted a refund on invoice 12".

**Acceptance criteria**

Tests that read a date set the clock with `clockAt` (TS-124).

- [ ] A credit note is issued against one issued invoice, in whole or in part, and reduces what is owed by its total; a draft, a void invoice and a funds invoice are refused with their sentences and nothing is stored. Test: `test/billing/credit-notes.test.ts`, "credits an open invoice in whole and in part, and refuses a draft, a void invoice and a funds invoice".
- [ ] For random invoices (one to twelve lines, a negative line among them, no tax, one tax, a simple and a compound tax, a discount) and random runs of up to four part credit notes followed by "All that is left": each credit note stored has subtotal less discount plus tax equal to its total and a total above nothing; a part that would pass what is left, or come to nothing, is refused and stores nothing; and after "All that is left" the totals come to the invoice's total exactly and nothing more can be credited. Property test: `test/billing/credit-notes.test.ts`, "property: credit notes never pass the invoice, and with all that is left they add up to it to the penny"; it holds the case of five lines of £0.01 at a tax of 50%.
- [ ] Balance = total, less credit notes, less payments, less write-offs, plus refunds, for random histories of those five; what is to refund is never below nothing and never more than was paid. Property test: `test/billing/receivables.test.ts`, "property: balance = total − credit notes − payments − write-offs + refunds", which takes the place of the property TS-074 named.
- [ ] The database holds the rules a race could break, whoever writes: a credit note past what is left, one against a draft, one against an invoice with a write-off, a refund past what is to refund, a payment and a write-off past the balance, deleting a payment or a write-off that a refund rests on, and any update or delete of a credit note or its line are each refused by a trigger. Test: `test/db/credit-notes-migration.test.ts`, "the database refuses %s", one case each; and "runs over a copy with invoices, payments and write-offs, and leaves every balance as it was".
- [ ] Two credit notes issued at once take two numbers, and a number is never given twice; the sequence is the credit notes' own, so invoice 3 and credit note 3 may both exist; and the same form posted twice issues one. Tests: `test/billing/credit-notes.test.ts`, "two issued at once never share a number", and "a form sent twice issues one credit note and records it once".
- [ ] Each refusal of the rules is said in its own sentence, in the form, and stores nothing. Test: `test/billing/credit-notes.test.ts`, "refuses %s with its sentence", one case for each sentence quoted in rules 2, 4, 9 and 10.
- [ ] The invoice is not edited: after any credit note its row, but for `status` and `updated_at`, and every one of its lines are byte for byte what they were, and what it billed for is still invoiced on it. Test: `test/billing/credit-notes.test.ts`, "leaves the invoice, its lines and what they bill for as issued".
- [ ] A paid invoice may be credited: the page says what is to refund; a refund of at most that is recorded and may be deleted; more is refused; no request leaves the Worker (the test fails on any `fetch`). Test: `test/billing/credit-notes.test.ts`, "a paid invoice credited leaves that much to refund, which is recorded and never sent".
- [ ] An invoice with a credit note is not voided, and a payment whose refund is recorded is not deleted, each with its sentence. Test: `test/billing/credit-notes.test.ts`, "refuses voiding a credited invoice, and deleting a payment that was refunded".
- [ ] Tax follows the invoice: with no tax set, a credit note has no tax row; with UK VAT at 20% on a line of £100.00, crediting £40.00 of it credits £8.00 of VAT; with a compound tax, the credit's tax is what `totalsOf` gives the credited lines. Test: `test/billing/credit-notes.test.ts`, "bears the taxes of the lines it credits, and none where the organisation has none".
- [ ] It shows on the invoice: the page and the invoice's PDF carry the rows of the Reference after the total, in its order, and the page lists each credit note and each refund; the state reads "Credited" where credit notes come to the whole. Test: `test/billing/documents.test.ts`, "an invoice prints what was credited, paid, refunded and written off, and what is owed or to refund", for GBP and for de-DE in EUR.
- [ ] It has a PDF, laid out as an invoice's by the same function: titled "Credit note", with its number; the facts "Issued" (the date), "For invoice" (the invoice's number) and, where the client has one, "Client code"; the reason where an invoice has its subject; a line for each line credited, with its description and its amount, written above nothing; then "Subtotal", the discount and each tax as an invoice names them, and "Total credited (GBP)". Its file is named as an invoice's is, with "credit-note" for "invoice". Its numbers equal the page's (extracted text compared, as TS-074 does). Test: `test/billing/documents.test.ts`, "a credit note's PDF prints the numbers the page shows".
- [ ] It shows on the reports and their CSV. Invoiced gains a row for each credit note dated in the range, among the invoices by its day: where an invoice's row reads its number, this reads "Credit note 3" and links to the invoice it credits; its client is that invoice's; its amount is below nothing; and the report's total is net of them. Payments received gains a row for each refund in the same way, reading "Refund", below nothing. Receivables, the overview's Outstanding and a late reminder's amount are balances by rule 1. Each CSV keeps its columns, in which `invoice_number` is the invoice credited or refunded, and gains two last ones: `kind` (`invoice`, `credit_note`, `payment` or `refund`) and `credit_note_number` (empty but for a credit note). Tests: `test/billing/receivables.test.ts`, "the reports and their CSV count a credit note and a refund"; `test/billing/overview.test.ts`, "Outstanding is the receivables report's total with credit notes".
- [ ] It shows on the client's statement. The product has no statement today: TS-082a, which comes after this card, builds the client's page and reads `creditNotesOf`, `refundsOf` and `OpenInvoice.creditedMinor` from this card. What this card proves is the read. Test: `test/billing/receivables.test.ts`, "what a client owes on each open invoice says what was credited".
- [ ] It is in the activity log, in the batch that makes the change, one record for each credit note and each refund: `invoice.credited` (the credit note's number and total), `invoice.refund_recorded` and `invoice.refund_deleted` (the amount), each about the invoice, so each is in the invoice's history, is kept as long as an invoice's other records are (decision 86) and reaches a webhook that hears about invoices. The reason and the note are never copied into a record. Test: `test/activity/business.test.ts`, "a credit note issued, a refund recorded and a refund deleted are each recorded once, without their words".
- [ ] A test for every cell of this card's role table. Test: `test/billing/credit-notes.test.ts`, "%s may do what the role table says", over owner, admin, Finance, a manager and a member; and `test/pages/finance.test.ts` gains the row `"routes/app/invoices.$invoice.credit-note.pdf": { page: by(200, 200, 200, 404, 404) }` and the three intents on the invoice's row.
- [ ] Every new route joins the cross-organisation 404 test of TS-009: `test/pages/isolation.test.ts` lists the PDF's route and the three intents, and `test/action-validation.test.ts` sends each a body it cannot read.
- [ ] The sheet's "Credit note total" is the stored total for the same amounts. With the keyboard alone a person issues a part credit note and records a refund; axe with WCAG 2.2 AA tags finds nothing on the invoice with its credit notes and on both sheets, at 390px and 1280px in both schemes, and nothing overflows the window at 390px. Browser tests: `e2e/billing.spec.ts`, "credits part of an invoice with the keyboard, and the page, the total in the sheet and the PDF agree", "records a refund on a paid invoice", and "axe finds nothing on a credited invoice and its sheets".
- [ ] TS-074's third criterion is ticked with this card's evidence.
- [ ] `docs/security.md`, "Invoices, estimates and payments", names each rule the new triggers hold; `docs/architecture.md`, "Rollback", has the sentence under "Tables"; `docs/api.md` says what `paid` means; `docs/product.md` and `docs/harvest-comparison.md` say credit notes are built.
- [ ] typecheck, lint, the tests and the browser tests pass in the pipeline.

Screenshots of an invoice with a credit note and something to refund, of both sheets and of the PDF's first page, at 390px and 1280px in both schemes, go to the owner before merge.

**Not in this card:** sending a credit note by email (it is downloaded and sent as the organisation sends any file; a card of its own if the owner asks); a credit note that stands alone, against no invoice; changing, voiding or deleting a credit note; making the refund at a bank or at Stripe; putting a credit into a retainer or against another invoice; letting go of the time and expenses a credited invoice billed for; a list of all credit notes on a page of its own (the Invoiced report lists them); the sequence's first number set by hand; credit notes in the Xero file, in the ZIP of every invoice's PDF and as a resource of the public API (an invoice the API lists keeps its fields, and its `status` follows rule 8); a UBL credit note (TS-082c is the invoice alone).

**Goldfish review (2026-12-25).** Four reviewers who had this card and nothing else each read it through one lens. What they found, and the answer, which is now in the text above:

- _More than was asked._ Cut: the date a person chose, which let a credit note land in a month already reported; and the part credit of a line below nothing, which raised what was owed. Kept, each with its reason. The refund that is recorded: the owner's instruction for this card says what happens for a paid invoice, and without the record a credited paid invoice would say "to refund" for ever. A part credit by line and not by one amount: lines may bear different taxes, and one amount could not say which tax it credits. The triggers that refuse a change to a credit note: "never changed" is the point of the document, and a later card or a statement run by hand is what they guard against. The `kind` column of the CSV: a credit note told from an invoice by its sign alone is a trap in a spreadsheet. The reads for TS-082a: the instruction asks that a credit note shows on the client's statement, and the read is the part of that this card can prove.
- _Built without deciding design._ Settled: every refusal's sentence; what the Activity log says; which fields a part credit shows, that they start empty and which choice is made when the form opens; the refund's form, its defaults and its row; the PDF's facts, its total's name and its file's name; where the "to refund" sentence stands; what the page says after each write and where a refusal is shown; what a credit note's and a refund's row reads in each report and each CSV column; and that the last row after the total is one of "To refund" and "Balance due", never both.
- _What breaks._ Fixed. Tax rounded by each credit note could leave a line with a penny and nothing to credit it by: "all that is left" is now defined by the total and always closes it, and the property test holds the case that showed it. A write-off beside a credit note could refund money never paid: an invoice with a write-off is not credited until the write-off is deleted, and the triggers cover write-offs made or deleted afterwards. "Only adds" was false, since one trigger is replaced: the card now says what a rollback may not do once a credit note exists. A form sent twice issued two credit notes that could never be removed: it carries a key. A fully credited invoice is stored `paid`: the card says what that word means to the API. Accepted and said: a wrong credit note is not undone; one that was too small is followed by another, and one too large by an invoice typed by hand, with the time it billed still on the first invoice.
- _A newcomer can follow it._ The card now says what "pulled", a write-off and a funds invoice are, that "Before it is pulled" is a condition, why TS-074 is the one dependency that cannot be Done first, where TS-082a stands, what "no" means in the role table, and which of the two things called a sheet each passage means; it no longer counts its triggers.

**Open decisions (owner):** two. Neither is a choice between ways of building it, and only the first holds the card back. First, the owner's yes to the screen under "Reference for the screen", before the card is pulled; it is made of the invoice's page as built and of `Ledger`. Second, built as written unless the owner says otherwise: a credit note is not emailed from Timesifier in this card, it cannot be voided, and it is always dated the day it is issued.

### TS-082a · A client opens a link and sees what it owes

Refined on 2026-12-25 to meet the Definition of Ready (`docs/ways-of-working.md`), with its goldfish review answered below. It is the first criterion of TS-082 (B14 of `docs/research/harvest-b2b.md`), which is split in three so that each part is one working session and one pull request: this card, TS-082b (online payment) and TS-082c (the UBL file). No criterion of TS-082 is dropped.

**What it adds.** For each client, a secret address that the organisation sends to that client. Whoever holds it reads, without signing in, that client's open invoices with what is owed on each, and its recent payments, credit notes and refunds: the client's statement. They read nothing of any other client. The organisation takes the address away at any time, and the old one then answers as one that never existed.

**What is already there.** An estimate has such a link (`routes/estimate.$id.$token.tsx`, TS-077): its token is a keyed hash of the estimate's id, never stored, and a wrong token is the 404 of an estimate that does not exist. The page is the organisation's: its logo, name and colour lead (`OrganisationHeader`), and the product keeps one line at the foot (`MadeWith`). This card makes the same kind of page for a client. An organisation that works by "Internal work" alone has chosen to have no clients, so Clients, Invoices and Estimates are hidden from it (`hasClients`).

**Words.** An invoice is open while it is issued, not void, and something is owed on it; an overdue or a partly paid one is open, and one paid, credited or written off in full is not. What is owed on it is its balance: its total, less credit notes, less payments, less write-offs, plus refunds (TS-168, rule 1). A write-off is a part the organisation gives up collecting. A sheet with a heading line is a `Ledger` on the page (`app/components/Ledger.tsx`: one 2px ink frame, a heading line, rows of a title with at most one quieter line and a figure at the row's end, at most one total line); a form that a button opens is called a form here.

**Before it is pulled.** This is a condition, not a report. A card is pulled when it leaves Ready to be built. This one is pulled only when every card under "Depends on" is Done and the owner of the product has said that the screen under "Reference for the screen" is the one wanted. Silence is not a yes. Merged is not Done.

**Depends on:** TS-074 (invoices, payments and the PDF; in Review for the one criterion TS-168 closes), TS-077 (the estimate's link and its page; built), TS-100 (the organisation's brand on what its clients read; in Review) and TS-168 (credit notes and refunds, and what is owed with them; not built).

**Reference for the screen:** the estimate's link as built, for the frame (`OUTSIDE_FRAME`, `OUTSIDE_MAIN`, `OrganisationHeader`, `MadeWith`); `Ledger`; and `docs/design-direction.md`, "For the product screens" ("Totals and figures", "Empty states"). The Clients page as built, for the organisation's side.

- _The client's page._ The organisation's header. The heading "Your account with Acme Ltd", Acme Ltd being the organisation; under it one sentence, "What Globex owes Acme Ltd, as of 25 December 2026.", Globex being the client and the day today in the organisation's zone. Then the sheets, each 40px below the one before.
  - "Open invoices", with how many at the right ("2 invoices", "1 invoice"). The rows run from the earliest due date, then by number. A row's title is "Invoice 12"; its quieter line "Due 14 January 2027" up to and on that day, and "Overdue, was due 14 December 2026" after it; its figure what is owed on it, written with its currency as every amount on the page is (`formatMoney`). A partly paid invoice says nothing more: the activity below holds the payment. The row links to the invoice's PDF. The total line reads "Total owed". Where open invoices are in more than one currency there is a sheet a currency, in the order of the currencies' codes, each headed "Open invoices (EUR)" and counting its own; currencies are never added together.
  - "Recent activity", one sheet whatever the currencies, at most 20 rows of the last 365 days, the newest first by date and then by when it was recorded: "Payment, invoice 12" by the day it was paid, "Credit note 3, invoice 12" by the day it was issued (a link to its PDF; the other two are not links) and "Refund, invoice 12" by the day it was refunded, each with its date as the quieter line and its amount as the figure, written above nothing. A write-off is the organisation's own book-keeping and is not listed, so an invoice written off in part shows what is still owed and no row for the rest.
- _Empty._ With nothing owed, one "Open invoices" sheet keeps its heading with "No invoices" at the right, then the sentence "Nothing is owed. Invoices from Acme Ltd that are waiting to be paid are listed here.", then "Total owed" at 0.00 in the client's currency, which is `clients.currency` or, where that is not set, the organisation's. With no activity the second sheet says "Payments, credit notes and refunds of the last year are listed here."
- _What the page never shows._ A draft, a void invoice, an invoice on which nothing is owed among the open ones, money that is to refund, an estimate, time, people, rates, another client, or a note written on a payment. A PDF under it is the invoice or the credit note exactly as the organisation issued it, with whatever its lines say, and nothing more.
- _The organisation's side._ On Clients, a client's menu gains "Client link", for an archived client too. Its form is titled "Client link" and says "Anyone with this address can read what Globex owes and what it has paid. Send it only to Globex." With no link: the button "Make link", filled. With one: the address in a read-only field labelled "Address", with "Copy", which reads "Copied" for two seconds and selects the field where the browser refuses the clipboard; the line "Made 25 December 2026" (`formatDayWithYear`); and "Take link away", outlined in the danger colour. Pressed, it asks once, in a dialog headed "Take this link away?", "The address stops working at once. A new link has a new address.", with "Take link away" and "Cancel". Afterwards the form shows "Make link" again.

**Owns:** `app/db/schema.ts` and one migration; new `app/clients/link.server.ts` (the token, making and taking away, the read of a client's account); `app/db/unscoped.ts` (one read across organisations, named: a client by id for its link, as an estimate has); new `app/routes/client.$client.$token.tsx`, `client.$client.$token.logo.ts`, `client.$client.$token.invoice.pdf.ts` and `client.$client.$token.credit-note.pdf.ts`; `app/routes.ts`; new `app/clients/link.ts` (the addresses, read by `app/routes.ts`); `app/routes/app/clients.tsx` (the menu item, the sheet and two intents); `app/activity/actions.ts`, `log.ts` and `log.server.ts` (two actions); `app/routes/privacy.tsx` and `app/landing/trust.tsx` where they say who reads an organisation's data; tests: new `test/billing/client-link.test.ts`, `test/pages/clients.test.ts`, `test/pages/finance.test.ts`, `test/pages/isolation.test.ts`, `test/action-validation.test.ts`, new `e2e/client-link.spec.ts`; `docs/security.md` (a section "A client's link"), `docs/navigation.md`, `docs/product.md`, `docs/harvest-comparison.md`.

It changes no file under `app/invoices/` but reads them.

**Interfaces:** takes `keyedHash` and `isKeyedHash` (`app/auth/keyed-hash.server.ts`); `openInvoicesOf`, `creditNotesOf`, `refundsOf` and `paymentsIn` (`app/invoices/`, the last three from TS-168 and TS-074); `invoiceView` and `pdfOf`; `organisationBrandOf`; `mayInvoice`. It gives `clientLinkPath(clientId, token)` and `clientAccountOf(scope, clientId, today)`, the open invoices and the activity of one client, which TS-082b reads to offer "Pay" on a row.

**Routes:**

| Address                                              | Module                                            | What it does                                                                 |
| ---------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------- |
| `/client/<client id>/<token>`                        | `routes/client.$client.$token.tsx`                | A loader and no action: the client's page                                    |
| `/client/<client id>/<token>/logo`                   | `routes/client.$client.$token.logo.ts`            | The organisation's logo, as the estimate's link serves it                    |
| `/client/<client id>/<token>/invoices/<invoice>/pdf` | `routes/client.$client.$token.invoice.pdf.ts`     | The PDF of an issued invoice of that client that is not void; any other, 404 |
| `/client/<client id>/<token>/credit-notes/<id>/pdf`  | `routes/client.$client.$token.credit-note.pdf.ts` | The PDF of a credit note of that client; any other, 404                      |
| `/app/<slug>/clients`                                | `routes/app/clients.tsx`, as now                  | Its action gains `link-make` and `link-take-away`, each with `clientId`      |

The four public addresses take no query; any is ignored. Each answers the one 404 page the estimate's link answers with, for a client that does not exist, a wrong token, a link taken away, a client for whom no link was ever made, and an organisation that works by Internal work alone. The route proves two things, both on every request: that `link_made_at` is set, and that the token is the one for the client's `link_version` now (`isKeyedHash`, which compares in constant time). The token alone is never enough, since one can be worked out for version 0 of every client. An archived client's link still works, since it may still owe. An invoice's PDF is served for any issued invoice of that client that is not void, a paid one included: each was sent to the client, and an id (a UUIDv7) is not guessed from another. The pages carry `noindex`, are `private, no-store` as every page is, and send `Referrer-Policy: no-referrer`, so the address is not passed on by a link the page holds.

**Tables:** one migration, which only adds. `clients` gains `link_version` (integer, not null, default 0) and `link_made_at` (a timestamp, null while the client has no link). The token is the keyed hash, under `BETTER_AUTH_SECRET` with the purpose `client-link`, of the client's id, a full stop and `link_version`: 64 hexadecimal characters, never stored, worked out again whenever an owner, admin or Finance person opens the form. Making a link sets `link_made_at`, and changes and records nothing for a client that has one. Taking it away raises `link_version` by one and sets `link_made_at` to null, in one statement, and changes and records nothing for a client that has none; so two presses do one thing, and an address taken away does not work again. Two things are outside that promise and go to `docs/security.md`: replacing `BETTER_AUTH_SECRET` ends every client's link, as it ends every estimate's; and a database restored to a moment before a link was taken away has that link again.

**Who may**

| Action                                               | owner | admin | Finance | manager | member | whoever holds the address |
| ---------------------------------------------------- | ----- | ----- | ------- | ------- | ------ | ------------------------- |
| Make a client's link, read its address, take it away | yes   | yes   | yes     | 404     | 404    | no                        |
| Open the client's page and the PDFs under it         | yes   | yes   | yes     | yes     | yes    | yes, signed in or not     |
| Read another client's invoices through it            | no    | no    | no      | no      | no     | no                        |
| Change anything from the client's page               | no    | no    | no      | no      | no     | no                        |

The first row is `mayInvoice`: those who send a client its invoices. Finance is refused Clients' other forms with 403 (`mayManageClients`, TS-075) and is allowed these two. A manager and a member are not shown Clients, so their 404 is the layout's. The second row has no role: the address is the proof, and a member who has been given it reads what the client reads. The last two rows hold for everybody because of how the page is made, and the tests that prove them are the first criterion and the routes' having no action; they need no test a role.

**Acceptance criteria**

- [ ] A per-client secret link, revocable, shows that client's open invoices and recent payments, and nothing of any other client (test). Test: `test/billing/client-link.test.ts`, "shows a client its open invoices and its activity, and nothing of another client": two clients with invoices in every state; the page of the first names every open invoice of the first with its balance and none of the second's numbers, amounts or name; a draft, a void and a paid invoice are not among the open ones.
- [ ] Taking the link away makes the old address answer 404 at once, for the page and for every PDF under it, and a link made afterwards has another address. Test: `test/billing/client-link.test.ts`, "a link taken away never works again".
- [ ] A wrong token, an unknown client, a client for whom no link was made (with the token of its version 0), an organisation of Internal work, and, under a good link, an invoice or credit note of another client, a draft and a void invoice are each the same 404, for the page, the logo and both PDFs. Test: `test/billing/client-link.test.ts`, "answers %s with the 404 of a client that does not exist".
- [ ] What is owed on each invoice is the balance of TS-168's rule 1, and "Total owed" is the receivables report's total for that client, in each currency. Test: `test/billing/client-link.test.ts`, "the total owed is the receivables report's for the client", with a part payment, a credit note and a refund.
- [ ] The activity lists payments, credit notes and refunds of the last 365 days, newest first, at most 20, and no write-off and no payment's note. Test: `test/billing/client-link.test.ts`, "lists what was paid, credited and refunded, and never a write-off or a note".
- [ ] A test for every cell of the first two rows of this card's role table. Test: `test/pages/clients.test.ts`, "%s may make and take away a client's link as the role table says", and "a member who holds the address reads the client's page"; `test/pages/finance.test.ts` gains the two intents on the Clients row.
- [ ] Making and taking away are in the activity log, about the client, each once however often its button is pressed: `client.link_made` and `client.link_taken_away`. No record holds the address. Test: `test/activity/business.test.ts`, "a client's link made twice and taken away twice is recorded once each, never with its address".
- [ ] The address is in no line the application writes to its log and in no error it reports, and the page sends `Referrer-Policy: no-referrer`. Cloudflare's own log of each request may hold the path; that is a row of `docs/security.md`, "Known gaps and accepted risks", beside the one TS-160 wrote for its return address. Test: `test/billing/client-link.test.ts`, "the application never logs the address, and the page passes it to no other site".
- [ ] Every new route joins the cross-organisation 404 test of TS-009: the two intents join `test/pages/isolation.test.ts` and `test/action-validation.test.ts`; the four public routes are outside an organisation, and the test of the wrong token stands for them, as the estimate's does.
- [ ] With the keyboard alone a person makes a link, copies it and takes it away; the client's page is read from top to bottom with headings in order; axe with WCAG 2.2 AA tags finds nothing on the client's page, filled and empty, and on the sheet, at 390px and 1280px in both schemes, and nothing overflows the window at 390px. Browser tests: `e2e/client-link.spec.ts`, "makes a client's link, opens it signed out, and takes it away", and "axe finds nothing on the client's page and the sheet".
- [ ] `docs/security.md` has the section "A client's link": what the address proves, what the page shows and never shows, that anyone who holds it reads it, and the two things under "Tables" that end or bring back a link; the privacy notice says so in the organisation's words. `docs/navigation.md`, `docs/product.md` and `docs/harvest-comparison.md`, which today say the client's page is only on the board, say it is built.
- [ ] typecheck, lint, the tests and the browser tests pass in the pipeline.

Screenshots of the client's page, filled and empty, and of the sheet, at 390px and 1280px in both schemes, go to the owner before merge.

**Not in this card:** paying from the page (TS-082b); the link put into the email that sends an invoice; a client signing in, or a password on the link; a link that ends on a date; a count of how often it was opened; paid invoices older than the activity shows; estimates on the page; a hirer confirming weeks through it (`research/workforce/pay-rules.md` names that for an agency's rota, a later card).

**Goldfish review (2026-12-25).** Four reviewers who had this card and nothing else each read it through one lens. What they found, and the answer, which is now in the text above:

- _More than was asked._ Kept, each with its reason. Credit notes and refunds among the activity, and a credit note's PDF: the owner's instruction for TS-168 asks that a credit note shows on the client's statement, and a balance that falls with no row to say why is a question to the organisation every time. The invoice's PDF: "Invoice 12" and an amount do not say what it was for. The two activity records: who opened a client's account to an address, and who closed it, is what an organisation asks after a mistake. The day the link was made: the column is needed anyway to say there is one. Twenty rows and 365 days: one bounds the page and the other the read. Changed: "the same time taken" is gone, since no test could hold it; the test for every cell is now for the two rows a role decides.
- _Built without deciding design._ Settled: the form's title, the dialog's heading and its two buttons, and what the form shows afterwards; the field's label, "Copied" and a refused clipboard; "Made" and its date; the order of the open invoices, of the currencies and of the activity, with its tie; "1 invoice"; an invoice due today; which date each kind of activity goes by, that amounts are written above nothing with their currency, and which rows are links; the client's currency for an empty page; an archived client; a button pressed twice.
- _What breaks._ Fixed. A token could be worked out for every client at version 0: the route now also asks that a link was made, and a test tries exactly that. "What it never shows" denied what an invoice's own PDF shows: the sentence is now about the page, and says what a PDF is. A link on the page could pass the address on: the page sends no referrer. The promise that an address never works twice did not survive a new secret or a restore: both are said, and go to `docs/security.md`. A paid invoice's PDF is served under the link: said, with why. Accepted and said: an invoice written off in part shows less owed and no row; money that is to refund is not shown to the client.
- _A newcomer can follow it._ The card now says what open, owed, a write-off, Internal work and the two kinds of sheet are, that "Before it is pulled" is a condition, and which file holds the addresses; "their number" is "how many".

**Open decisions (owner):** one. It is not a choice between ways of building it: the owner's yes to the screen under "Reference for the screen", before the card is pulled.

### TS-082b · A client pays an open invoice online

Refined on 2026-12-25, with its goldfish review answered below. It is the second criterion of TS-082. **Not Ready:** it waits on two decisions of the owner's, listed at its end, each of which would be costly to reverse and so needs an entry in `docs/decisions.md` first.

**What it adds.** An organisation that chooses to connects its own Stripe account. From then on the client's page (TS-082a) offers "Pay" on each open invoice; the client pays on Stripe's page; the money goes to the organisation's Stripe account and never to Timesifier's; and the payment is recorded on the invoice once. An organisation that connects nothing sees one line in Invoices › Settings and no other trace.

**Words.** "The company" is the company that runs Timesifier. "The owner", where a decision is asked, is the owner of the product; in a role table an owner is the role of that name in an organisation. A client's link is the secret address of TS-082a, and its page the client's page. What is owed on an invoice is its balance, and what a client has paid beyond it is "to refund" (TS-168, rules 1 and 9). A retainer's funds invoice is the invoice that, once paid, puts money into a client's retainer. A card is pulled when it leaves Ready to be built.

**How it relates to TS-160.** They are two different things that both say "Stripe".

|                        | TS-160, an organisation pays for its plan                  | This card                                                                                                    |
| ---------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Who pays whom          | An organisation pays the company for its plan              | A client pays an organisation for its invoice                                                                |
| Whose Stripe account   | The company's                                              | The organisation's own, connected to the company's as a platform                                             |
| Stripe product         | Checkout in `subscription` mode, the customer portal       | Connect, with direct charges: Checkout in `payment` mode made on the connected account                       |
| Whose money            | The company's                                              | The organisation's. The company takes no fee and holds no balance                                            |
| What Timesifier stores | A customer id, a subscription id, a status and three dates | The connected account's id, whether it takes charges and who connected it; on a payment, Stripe's payment id |
| The key                | `STRIPE_SECRET_KEY`                                        | The same key, with the header `Stripe-Account`. One more secret, the Connect webhook's own                   |

What this card takes from TS-160: `ask`, `stripeKey`, `StripeError` and `isSignedByStripe` in `app/plans/stripe.server.ts`, the only module that holds the key or names Stripe's addresses; the table `stripe_events`; and decision 93's rule that Stripe is the source, so nothing a browser sends and nothing an event carries decides a payment.

**The decision this card waits on, with a recommendation.**

| Option                                                                               | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stripe Connect: the organisation's own account, direct charges, no fee (recommended) | Stripe's own way for software whose customers take payments ([direct charges](https://docs.stripe.com/connect/direct-charges)). The organisation is the merchant: its name is on the client's statement, the payout, the refund and the dispute are its own, in its own Dashboard. Timesifier stores an account id, which is no secret. One webhook for every organisation. Harvest does the same ("Connect Stripe", `docs/research/harvest-b2b.md`). It makes the company a Connect platform, with Stripe's platform agreement to accept |
| The organisation pastes its own restricted key and its own webhook secret            | No platform agreement. Timesifier would hold a key that can take money from each organisation's account, encrypted under a key of its own that it does not have today, and each organisation would set up a webhook by hand. A leak is every organisation's money                                                                                                                                                                                                                                                                         |
| A payment link the organisation makes at Stripe and pastes on the invoice            | No code that talks to Stripe. The payment is never recorded on the invoice, which is the criterion                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| The company takes the payment and pays the organisation out                          | The company would hold clients' money, which is a regulated activity. Not considered further                                                                                                                                                                                                                                                                                                                                                                                                                                              |

How the account is connected is part of the same decision. Stripe recommends that a platform makes the connected account itself and sends its owner to Stripe's hosted onboarding ([Standard connected accounts](https://docs.stripe.com/connect/standard-accounts)): the account has Stripe's full Dashboard, Stripe collects what the law asks of it and bears the losses. Connecting an account the organisation already has uses OAuth, which Stripe keeps for exactly that case and does not recommend for a new platform ([OAuth with Standard accounts](https://docs.stripe.com/connect/oauth-standard-accounts)). Recommended: hosted onboarding, and the builder reads both pages again on the day, since the rule of `AGENTS.md` is that a quickly changing API is checked before it is used.

**What it adds to the data processing agreement, the second decision.** Today Stripe is a sub-processor for one purpose, "taking the payment for the plan an owner chooses" (decision 94, `SUB_PROCESSORS` in `app/landing/trust.tsx`). This card gives Stripe, for an organisation that connects an account and for no other: the organisation's name and its identifier in Timesifier; and for each payment a client starts, the invoice's number and its identifier, the amount and currency owed, and the address of the client's page to return to, which holds the client's link. The client's name is not sent. What the client types on Stripe's page (a name, an email address, a card, a billing address) stays with Stripe and never reaches Timesifier. So:

- the agreement's purpose gains "taking a client's payment of an organisation's invoice, where the organisation has connected its Stripe account", and its data gains the list above;
- `DPA_VERSION` changes, so every organisation's owners are asked to accept the new version (decision 60), and an owner who connects an account accepts it first;
- the organisation has its own agreement with Stripe for its own account, and Invoices › Settings says so beside "Connect Stripe": for what Stripe does with the client's card it answers to the organisation, not through Timesifier;
- `/security`, `/privacy` and `/dpa` say the same, from the one list, and `test/claims.test.ts` holds them to it;
- whether the agreement's 30 days' notice of a new sub-processor applies to a new purpose of one already named is the owner's to say. Proposed: it does not, because nothing is sent for an organisation until its owner connects an account, which is its own act and comes after accepting the new version.

**Before it is pulled.** A condition, not a report: every card under "Depends on" is Done (merged is not Done), the two decisions that block Ready are entries in `docs/decisions.md`, the owner has made the company a Connect platform in Stripe and set the new secret in production, and the owner has said that the screen under "Reference for the screen" is the one wanted.

**Depends on:** TS-160 (Stripe by REST, the event table; in progress, not merged), TS-162 (the terms; it changes `/terms`' neighbours and carries the migration before this one; not built), TS-168 (what is owed, and "to refund"; not built), TS-082a (the client's page; not built) and the two decisions.

**Reference for the screen:** the client's page of TS-082a; Invoices › Settings as built, its sections ruled off; Workspace settings' Plan section as TS-160 builds it, for how a button that leaves for Stripe is worded. Payment itself is on Stripe's page, so no card field is drawn and the Content Security Policy does not change.

- _Invoices › Settings._ A new last section, "Online payment". An owner, an admin and a Finance person read the same sentences; the buttons are an owner's alone.
  - Not connected: "Let clients pay an invoice by card from their client link. The money goes to your own Stripe account, under your own agreement with Stripe. Timesifier takes no fee; Stripe charges its own." An owner has "Connect Stripe", outlined; anyone else reads "An owner connects Stripe."
  - Connected, and Stripe says the account takes charges: "Connected to Stripe. Clients can pay from their client link." An owner has "Open Stripe", a link to `https://dashboard.stripe.com/`, and "Disconnect", outlined in the danger colour, which asks once in a dialog headed "Disconnect Stripe?": "Clients can no longer pay online. Payments already recorded stay. Your Stripe account is not closed.", with "Disconnect" and "Cancel".
  - Connected, and not yet taking charges: "Stripe still needs details from you before clients can pay." An owner has "Finish at Stripe", outlined, and "Disconnect".
  - Where Stripe cannot be asked, the form says "Stripe could not be reached. Try again in a moment." and nothing is changed.
- _The client's page._ A row of "Open invoices" gains, at its end, the button "Pay £1,200.00", outlined, where rule 7 allows. There is no filled button on the page. Back from Stripe after paying, one line at the top of the page, a status, shown while the address carries `paid=<invoice>`: "Thank you. Invoice 12 is paid." where the payment is recorded by then, and "Thank you. Your payment is being confirmed." where it is not yet. Back without paying: nothing is said.
- _On the invoice._ An online payment is a row of "Payments" as any other: its date the day Stripe says it was paid, in the organisation's zone; its method "Card"; its quieter line "Paid online"; its amount what Stripe says was paid. It has no "Delete". It is undone by a refund the organisation makes at Stripe and then records as TS-168's rule 9 says.

**Owns:** `app/plans/stripe.server.ts` (Connect's requests: an account, an account link, a Checkout session and its read on a connected account, each through `ask` with the header `Stripe-Account`; nothing else of it changes); new `app/invoices/online-payment.server.ts`; `app/db/schema.ts` and one migration; `app/db/payment.ts` (the event table's one writer); new `app/routes/api.stripe.connect.ts`; new `app/routes/client.$client.$token.pay.ts`; `app/routes/client.$client.$token.tsx`; `app/routes/app/invoices.settings.tsx`; `app/routes/app/invoices.$invoice.tsx` (the row's words, and no "Delete"); `app/invoices/invoices.server.ts` (`deletePayment` refuses an online payment with "A payment made online is not deleted. Record its refund."); `app/landing/trust.tsx`, `app/routes/dpa.tsx`, `app/routes/privacy.tsx`, `app/routes/security.tsx`; `.dev.vars.example`, `scripts/deploy-config.ts` and its test, `wrangler.jsonc`; tests: new `test/billing/online-payment.test.ts`, `test/plans/stripe.ts` (the stand-in for Stripe), `test/claims.test.ts`, `test/documents.test.ts`, `test/pages/finance.test.ts`, `test/pages/isolation.test.ts`, `test/action-validation.test.ts`, `e2e/client-link.spec.ts`; `docs/security.md` ("Payment", "Every secret and variable", "Known gaps"), `docs/decisions.md` (the entry, written before the code), `docs/architecture.md`.

**Interfaces:** takes what "How it relates to TS-160" lists; `clientAccountOf` and the proof of a client's link (TS-082a); `balanceOf` and `settleStatement`, the statement that sets an invoice's stored status from what is owed (TS-168). It gives nothing to another card.

**Routes:**

| Address                                     | Module                                | What it does                                                                                                                                                            |
| ------------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/client/<client id>/<token>/pay/<invoice>` | `routes/client.$client.$token.pay.ts` | An action alone: makes a Checkout session for what is owed now and answers 303 to Stripe's page, or 303 back to the client's page where rule 7 refuses                  |
| `/client/<client id>/<token>`               | `routes/client.$client.$token.tsx`    | As TS-082a built it. Its loader also reads `paid=<invoice>`, which Stripe returns with, and says the line for that invoice from the database, asking Stripe nothing     |
| `/api/stripe/connect`                       | `routes/api.stripe.connect.ts`        | An action alone: Stripe's Connect events, signed under `STRIPE_CONNECT_WEBHOOK_SECRET`. It is the one writer of an online payment                                       |
| `/app/<slug>/invoices/settings`             | `routes/app/invoices.settings.tsx`    | Its action gains `stripe-connect`, `stripe-finish` and `stripe-disconnect`, none with a field; its loader, back from Stripe's onboarding, reads the account from Stripe |

**The rules.**

1. **Connecting.** `stripe-connect`, for an organisation with no account: the organisation must have accepted the data processing agreement's version in force, and is otherwise refused with "Accept the data processing agreement in Workspace settings first."; an account is made at Stripe with Stripe's full Dashboard, under an idempotency key of the organisation's id so that two presses make one; its id and the owner who pressed are stored; an account link is made and the answer is 303 to Stripe's hosted onboarding. Stripe returns to Invoices › Settings, whose loader then asks Stripe whether the account takes charges and stores the answer. `stripe-finish` makes a new account link for the stored account, for an owner who left onboarding half way.
2. **The session.** Made on the connected account, in `payment` mode, for cards alone, for exactly the balance at that moment, in the invoice's currency, with one line described "Invoice 12 from Acme Ltd", Acme Ltd being the organisation. It carries the invoice's id as `client_reference_id` and the organisation's and the invoice's ids as metadata. It ends after 30 minutes, the shortest Stripe allows. No fee of the company's is set. It returns to the client's page with `paid=<invoice>`, and on cancelling to the client's page with nothing.
3. **Stripe is the source.** An event names a session and an account. The organisation is the one whose stored account that is; an event about an account no organisation holds is answered 200 and does nothing. The session is read from Stripe on that account, and must be complete, paid, in the invoice's currency, and carry an invoice of that organisation. The amount recorded is the amount Stripe says was paid, in that currency's minor units as an invoice holds them.
4. **The events.** `checkout.session.completed` records a payment. `account.updated` stores whether the account takes charges. `account.application.deauthorized`, sent when the organisation removes Timesifier at Stripe, disconnects as rule 8 does. Any other is answered 200.
5. **Once.** An event's id is taken in `stripe_events` before it is acted on, as TS-160 does; if Stripe cannot then be asked, the id is given back and the answer is 500, so Stripe's next delivery is acted on. And the payment row carries Stripe's payment id under a unique index, so two different events about one payment record it once.
6. **Money that arrives is always recorded.** If the invoice was paid another way while the client was on Stripe's page, or two people who hold the link each paid, the online payment is still recorded, the invoice is overpaid, and its page says what is to refund (TS-168). The trigger that keeps a payment within the balance lets through a row that carries Stripe's payment id, and no other.
7. **When "Pay" is offered, and when it is refused.** The organisation has an account, it is connected, Stripe says it takes charges (kept on the organisation and corrected by `account.updated`), something is owed on the invoice, and it is no funds invoice. Where that has stopped being so between the page and the press, the client is back on the page as it now is. Where Stripe refuses the session (a currency the account does not take, an amount below Stripe's least) or cannot be reached, the client is back on the page with "Online payment is not available for this invoice just now. Pay as the invoice says."
8. **Disconnecting** stops "Pay" at once: `stripe_account_charges` is cleared and `stripe_account_off_at` is set. The account's id is kept, so that a client who was already on Stripe's page is still recorded by rules 3 and 6. Connecting again within 30 minutes connects the same account; after that an owner may connect another, which takes the id's place. Payments already recorded stay. The account at Stripe is the organisation's and is not closed.
9. **Who recorded it.** `payments.recorded_by` must name a user, and the table is not rebuilt to change that. An online payment names the owner who connected the account, whose row stays, as "Deleted person", even if they delete their own account. The activity record has no actor and the source `system`, and the page reads "Paid online", never that person's name.
10. **What Timesifier does not hear.** A refund or a dispute at Stripe changes nothing here: the invoice stays as paid until a person records the refund. That is a row of `docs/security.md`, "Known gaps and accepted risks", and the Settings section says "Record a refund here when you make one at Stripe."
11. **Keys.** `STRIPE_CONNECT_WEBHOOK_SECRET` is required in production and has no default; missing, every Connect event is answered 500 and the log names the setting. A live key is still refused outside production (`stripeKey`), so no preview, machine or test takes a real payment.

**Tables:** one migration. It adds columns and replaces one trigger, as TS-168's did, and the same line of `docs/architecture.md`, "Rollback", covers it. `organisations` gains `stripe_account_id` (text, null, unique), `stripe_account_charges` (integer as a boolean, not null, default 0), `stripe_account_off_at` (a timestamp, null while connected or never connected) and `stripe_account_connected_by` (a user, null while there is no account). `payments` gains `stripe_payment_id` (text, null), with a unique index on (`organisation_id`, `stripe_payment_id`). `payments_within_balance` is dropped and made again with rule 6's exception. `stripe_events` is used as it is.

**Who may**

| Action                                                   | owner | admin | Finance | manager | member |
| -------------------------------------------------------- | ----- | ----- | ------- | ------- | ------ |
| Connect, finish connecting or disconnect Stripe          | yes   | 403   | 403     | 404     | 404    |
| Read whether Stripe is connected, in Invoices › Settings | yes   | yes   | yes     | 404     | 404    |
| Delete an online payment                                 | 403   | 403   | 403     | 404     | 404    |

Connecting the account that receives the organisation's money is an owner's alone, as paying for the plan is (TS-160). An admin and a Finance person are shown Invoices › Settings, so they are answered 403 and Stripe is asked nothing. Starting a payment has no row because it asks no role: whoever holds a client's link may start one, signed in or not, and nobody without the link may, as TS-082a's 404 already proves. Recording a refund is TS-168's row.

**Acceptance criteria**

- [ ] Stripe Checkout on an open invoice (TS-082's criterion, first half). From a client's link, "Pay" answers 303 to a Checkout session made on the organisation's connected account for exactly what is owed, with the header `Stripe-Account`; Stripe is answered at `fetch`, and the test reads the request. Test: `test/billing/online-payment.test.ts`, "sends the client to Checkout on the organisation's own account, for what is owed".
- [ ] A verified webhook records the payment once, even if delivered twice (TS-082's criterion, second half; idempotency test). Tests: `test/billing/online-payment.test.ts`, "an event delivered twice, and a second event about the same payment, record one payment", and "gives an event back when Stripe cannot be asked, and records it on the next delivery".
- [ ] A body whose signature does not verify under the Connect secret is answered 400 before it is parsed, as is one signed under the plan's secret; one signed more than five minutes before or after now is refused. Test: `test/billing/online-payment.test.ts`, "the Connect webhook refuses %s".
- [ ] The session is read from Stripe: an event that names an account no organisation holds, a session whose invoice is another organisation's (the case of one organisation's owner naming another's invoice on their own account), a session in another currency, and one that is open or unpaid each record nothing. Test: `test/billing/online-payment.test.ts`, "records nothing for %s".
- [ ] Paid another way meanwhile, or paid twice from two browsers, each online payment is still recorded and the invoice says what is to refund. Test: `test/billing/online-payment.test.ts`, "money that arrives is recorded past the balance, and is to refund"; new `test/db/online-payment-migration.test.ts`, "the trigger lets a payment with Stripe's id past the balance, and no other".
- [ ] "Pay" is offered only as rule 7 says; a press where it no longer holds, and a session Stripe refuses or cannot be asked for, each put the client back as rule 7 says. Test: `test/billing/online-payment.test.ts`, "offers Pay only where the account takes charges and something is owed", and "puts the client back with the sentence when Stripe refuses".
- [ ] Connecting follows rule 1: refused before the agreement is accepted; two presses make one account; back from onboarding the account's state is Stripe's. Disconnecting follows rule 8: "Pay" stops at once; a payment completed within the session's 30 minutes is still recorded; and Stripe's `account.application.deauthorized` disconnects too. Test: `test/billing/online-payment.test.ts`, "connects once, reads the account from Stripe, and still records a payment that was under way when Stripe was disconnected".
- [ ] The client's page says, back from Stripe, the line for the state the invoice is in, and says nothing without `paid=` or for an invoice that is not that client's. Test: `test/billing/online-payment.test.ts`, "says paid or being confirmed from the database".
- [ ] An organisation that has connected nothing sends Stripe nothing and shows no "Pay": the test fails on any request to Stripe. Test: `test/billing/online-payment.test.ts`, "an organisation that connects nothing asks Stripe nothing".
- [ ] A test for every cell of this card's role table. Test: `test/billing/online-payment.test.ts`, "%s may connect and disconnect as the role table says"; `test/pages/finance.test.ts` gains the three intents.
- [ ] Connecting, disconnecting and each online payment are in the activity log, once each: `organisation.stripe_connected`, `organisation.stripe_disconnected` and `payment.recorded` with the source `system`. An online payment is not deleted: the form is not offered, and the action answers 403 with its sentence. Test: `test/activity/business.test.ts`, "Stripe connected and disconnected, and a payment made online, are each recorded once"; `test/billing/online-payment.test.ts`, "an online payment is not deleted".
- [ ] `STRIPE_CONNECT_WEBHOOK_SECRET` is in `.dev.vars.example`, `docs/security.md` ("Every secret and variable") and `scripts/deploy-config.ts`; a missing one fails the request, with no default. Test: `scripts/deploy-config.test.ts`.
- [ ] No test and no preview takes a live payment. Test: `test/billing/online-payment.test.ts`, "a live key outside production is refused before Stripe is asked".
- [ ] Stripe's entry on `/security`, `/dpa` and `/privacy` names the new purpose and the data of this card, from the one list, and the agreement has a new version. What is sent is what that list says and no more: the test reads every request to Stripe and finds no client's name in any. Tests: `test/claims.test.ts`, `test/documents.test.ts`, and `test/billing/online-payment.test.ts`, "sends Stripe what the agreement lists".
- [ ] `docs/security.md`, "Known gaps and accepted risks", has the rows of rule 10 and of the client's link held in the address Stripe returns to.
- [ ] A failure of Stripe's is logged as its status and Stripe's code; no log line holds an invoice's number, a client's name, a client's link or an event's body. Test: `test/billing/online-payment.test.ts`, "logs Stripe's code and nothing sent".
- [ ] Every new route joins the cross-organisation 404 test of TS-009: the three intents join `test/pages/isolation.test.ts` and `test/action-validation.test.ts`, which also sends the webhook a body that is not an event.
- [ ] axe with WCAG 2.2 AA tags finds nothing on Invoices › Settings in its three states and on the client's page with "Pay" and with each line said after Stripe, at 390px and 1280px in both schemes. Browser test: `e2e/client-link.spec.ts`, "pays an invoice from the client's link", with Stripe's page stood in for as `e2e/plan-payment.spec.ts` does.
- [ ] One payment made by the owner in the sandbox from a client's link is recorded on its invoice; the card says the invoice and the day.
- [ ] typecheck, lint, the tests and the browser tests pass in the pipeline.

**Not in this card:** a fee for the company; refunds made at Stripe from Timesifier, or heard of from Stripe; disputes; saving a client's card; paying several invoices at once or a part of one; ending an earlier session when a new one is made; bank debits and other methods that are confirmed days later; the "Pay" link in the email that sends an invoice; Stripe's tax; the name of the connected account, or anything of it but whether it takes charges.

**Goldfish review (2026-12-25).** Four reviewers who had this card and nothing else each read it through one lens. What they found, and the answer, which is now in the text above:

- _More than was asked._ Cut: the second writer, the address Stripe returns to, which recorded a payment from an unsigned request; the webhook alone records now, and the page reads its line from the database. Cut: the client's name in what Stripe is given; "Connected to Stripe as Acme Ltd.", which needed a read the card forbids; the function exported for a later card; and the rows of the role table that no role decides. Kept: the ids as metadata, which are what ties a session to an invoice in rule 3; and one version of the agreement for every organisation, which is decision 60's rule and the owner's to change.
- _Built without deciding design._ Settled: connecting, step by step, and where the agreement is accepted; the three events acted on and the answer to any other; the Settings section's sentences in each state, what a person who is not an owner reads, where "Open Stripe" leads and the dialog that disconnects; every refusal's sentence, to the client and to the owner; where Stripe returns to and how the line is said; an online payment's date and amount; the status of a refused delete.
- _What breaks._ Fixed. Disconnecting forgot the account while a client could still be paying: the id is kept, and another account is connected only after the 30 minutes a session lives. An event's id was taken and then lost when Stripe could not be asked: it is given back, as TS-160 does. An organisation's owner could have named another organisation's invoice in a session on their own account: the invoice must be of the organisation whose account the event names, with a test. The owner who connected could have had no row left to name: a deleted account's row stays. Stripe removing the connection from its side now disconnects. Accepted and said: two holders of a link may both pay, and the second is to refund; a refund or a dispute at Stripe is not heard of; the address Stripe returns to holds the client's link, which the agreement's list now says.
- _A newcomer can follow it._ The card now has its words, its "Before it is pulled", one count of decisions, "before or after now", and a rule for connecting; TS-160 is said to be in progress in both places.

**Open decisions (owner):** four. The first two block Ready.

1. **Blocks Ready.** Which Stripe product: recommended, Connect with direct charges on the organisation's own account, made by Stripe's hosted onboarding, with no fee. It makes the company a Connect platform, which the owner accepts in the Stripe Dashboard. It needs an entry in `docs/decisions.md`.
2. **Blocks Ready.** The new version of the data processing agreement, with the purpose and the data above, and whether the 30 days' notice applies. Proposed: a new version, accepted before connecting, and no wait.
3. Does not block: whether an admin or Finance may connect Stripe. Built as an owner's alone.
4. Does not block, before the card is pulled: the owner's yes to the screen under "Reference for the screen".

### TS-082c · An issued invoice as a UBL file

Refined on 2026-12-25. It is the third criterion of TS-082. **Not Ready:** the criterion cannot be met with what an invoice holds today, and what must be added is the owner's to agree.

**What it adds.** "Download UBL" on an issued invoice: the invoice as UBL 2.1 XML that passes the rules of Peppol BIS Billing 3.0, for a client whose own system reads such a file. Sending through the Peppol network is out of scope, as the criterion says.

**Why it is not Ready.** Peppol BIS Billing 3.0 is not one schema. A file passes it when it is valid against the UBL 2.1 Invoice schema (an XSD) and against two sets of Schematron rules, those of the European standard EN 16931 and Peppol's own. Those rules require things no invoice here holds:

| What the rules require                                                                                             | What is held today                                         |
| ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| The seller's country, as a code                                                                                    | `invoice_settings.address`, free text                      |
| The buyer's address with its country                                                                               | A client has a name, a code and a currency, and no address |
| An electronic address for seller and for buyer, each with its scheme                                               | Nothing                                                    |
| A VAT category for each line and each tax subtotal (standard, zero, exempt, outside scope) and, for some, a reason | A tax has a name and a rate                                |
| The buyer's VAT number where the category asks for it                                                              | Nothing                                                    |
| A buyer reference or an order reference                                                                            | `po_number`, optional                                      |

So the card is one of two things, and the owner chooses:

- **A file that passes (the criterion as written).** One migration: `invoice_settings` gains `country`, `endpoint_scheme` and `endpoint_id`; `clients` gains `address`, `country`, `tax_number`, `endpoint_scheme` and `endpoint_id`; `taxes` gains `category`, one of Peppol's codes, `S` by default. Invoices › Settings and Clients each gain those fields. "Download UBL" is offered only where every required field is filled, and otherwise says which are missing. This is more screens than the criterion names, and it is what the criterion needs.
- **Leave it until a client asks.** No organisation has asked for it. The criterion stays on the board, unticked, on this card.

**If it is built.** Route: `/app/<slug>/invoices/<invoice>/ubl`, new module `routes/app/invoices.$invoice.ubl.ts`, a loader alone, `application/xml` as an attachment, for an issued invoice that is not void; a draft or a void invoice is 404. Owns: new `app/invoices/ubl.ts` (the document from an `InvoiceView`, no database), the route, `app/invoices/paths.ts`, `app/routes.ts`, the settings and Clients pages for the fields, the migration, and `test/node/ubl.test.ts`. Who may: owner, admin and Finance yes; manager and member 404, as every address under Invoices. The amounts are the invoice's stored ones, and the file's total equals the PDF's.

- [ ] UBL 2.1 XML export of an issued invoice validates against the PEPPOL BIS 3.0 schema (test). Peppol sending is out of scope. Test: `test/node/ubl.test.ts`, "an issued invoice's UBL passes the UBL 2.1 schema and both rule sets of Peppol BIS Billing 3.0", for an invoice with no tax, with UK VAT at 20% and with a discount, against the schema and the rules committed under `test/billing/fixtures/peppol/` at a named release.
- [ ] The file's payable amount is the invoice's stored total, and each tax subtotal the PDF's (test). Test: `test/node/ubl.test.ts`, "the UBL's totals are the PDF's".
- [ ] "Download UBL" is offered only where every field the rules require is filled, and says which is missing otherwise (test). Test: `test/billing/documents.test.ts`, "names what an invoice lacks for UBL".
- [ ] A test for each cell of the role line above, and the route joins the cross-organisation 404 test of TS-009.

**Goldfish review.** Not held: a review comes when the owner has chosen, since the card's size depends on the choice.

**Open decisions (owner):** three, and all block Ready.

1. Build the fields a Peppol invoice needs, or leave the criterion until a client asks. Recommended: leave it. It is the one part of TS-082 nobody has asked for, and it is the largest.
2. If built: the validator, which runs in the Node tests alone and never in the Worker. Proposed: the UBL 2.1 schema with an XSD validator and the two rule sets compiled to XSLT, as development dependencies, by a new entry in `docs/decisions.md`.
3. If built: whether a credit note (TS-168) gets a UBL file too. Proposed: not in this card.

### TS-083 · B21 · Xero connection

Depends on: TS-064, TS-074, TS-088. A connector card per provider follows the same shape.

- [ ] An owner or admin connects Xero by OAuth. Issuing an invoice in Timesifier creates the same invoice (contact, lines, tax, currency, number) in Xero once, and a retry never duplicates it (idempotency test against a recorded fixture).
- [ ] A payment recorded in Xero is read back and recorded on the Timesifier invoice (test).

### TS-087 · Webhooks

Depends on: TS-064, TS-081, TS-072. Asked for by the owner.

- [x] An owner or admin adds a webhook on Integrations: an `https` address and the events it receives (entries, periods, expenses, invoices, payments) (`test/integrations/webhooks.test.ts`).
- [x] Each delivery is signed `t=…,v1=…` with HMAC-SHA-256 under a secret derived from `BETTER_AUTH_SECRET`, the webhook's id and its version, shown once and never stored; rotating raises the version and the old secret stops working (`test/integrations/webhooks.test.ts`).
- [x] A failed delivery is retried with backoff; after repeated failures the webhook is switched off and its owner told; its last status and failures are shown (test with a fake clock: `test/integrations/webhooks.test.ts`; the cron trigger runs the dispatcher every minute).
- [x] A delivery holds what the reader's role would see through the API, and no entry description unless the scope allows it (`test/integrations/webhooks.test.ts`).

### TS-089 · Calendar feed

Depends on: TS-064, TS-061, TS-012a. Asked for by the owner; carries B3's ICS feed.

- [x] A person subscribes to an ICS feed of their approved time off and their entries; a manager to one per team they manage, of approved leave only (role table: `test/integrations/feeds.test.ts`).
- [x] The feed's address is secret, stored as a keyed hash, and revocable; revoking it makes the old address answer 404 (`test/integrations/feeds.test.ts`, `e2e/integrations.spec.ts`).
- [x] Entries appear on the local day they start, in the person's time zone, and descriptions only on the person's own feed (`test/integrations/feeds.test.ts`).

### TS-018 · Weekly summary

Depends on: TS-017.

Not Ready: what the summary is (a page, an email or both) is not decided. When it is, the job is an hourly Cron Trigger that serves every person whose local time is between 07:00 and 07:59.

- [ ] Each Monday at 07:00 in the person's time zone, a summary of the previous week is produced: total time, the three largest projects, focus time planned and achieved.
- [ ] The figures equal those of the report for the same week (test).
- [ ] The job can be run again for the same week without producing a second summary (test).
- [ ] A person can turn the summary off, and it then stops.

### TS-019 · Threat model

Depends on: TS-014a, once a real person has used reports.

- [ ] `docs/threat-model.md` has one section for each row of "Parts" in `docs/architecture.md`, with its assets, entry points and threats; a test fails when a part has no section.
- [ ] Every threat is rated high, medium or low and names either a control already in place, a card that will add it, or the date the owner accepted it.
- [ ] No threat rated high is left without a control or a card.

### TS-023 · Accessibility audit

Depends on: the last card that builds a page in release 1.

- [ ] axe with WCAG 2.2 AA tags runs in the pipeline on every route in the route configuration, read from it as `test/auth/guard.test.ts` reads it, and reports no violations.
- [ ] Every task in "What success looks like" in `docs/product.md` has been completed by keyboard alone, and with VoiceOver in Safari; findings are listed on this card and fixed.

### TS-024 · Performance budget

Depends on: the last card that builds a page in release 1, and TS-014a used by a real person. The conditions below are proposals; the owner confirms them by approving this board.

- [ ] The pipeline measures the home page, Today and Reports with Lighthouse, on its mobile profile (simulated slow 4G, CPU slowed four times), against the production build the browser tests serve, signed in as a seeded person whose organisation holds 500 entries over 8 weeks. It takes the median of 5 runs.
- [ ] It fails when Largest Contentful Paint exceeds 2.5 s or Cumulative Layout Shift exceeds 0.1 on any of the three pages.
- [ ] Interaction to Next Paint is measured by a browser test that starts and stops the timer on Today five times under the same CPU slowdown; it fails when the slowest interaction exceeds 200 ms.
- [ ] The budget and these conditions are written in `docs/architecture.md`.
- [ ] Whether to turn on smart placement, join the membership queries into one, or set a limit on queries per request is decided here, from the measurements.

### TS-025 · Public pages: metadata, and links from every page

Depends on: TS-030, which took this card's home page, privacy page and terms page.

- [ ] Each public page has a title, a description and a social preview image, and is server rendered (a test finds each in the HTML the server sends).
- [ ] The privacy page and the terms page are linked from every page, signed-in pages included (a test walks the route configuration).

### TS-022b · A nightly copy of the database

Depends on: TS-022a.

- [ ] A nightly export of the production database is written to an R2 bucket created with `--jurisdiction eu`, and one export has been imported into a scratch database.
- [ ] Exports older than a fixed period, written in `docs/architecture.md`, are deleted.

### TS-033 · Delete expired rows every day

Depends on: TS-013.

- [ ] A daily Cron Trigger deletes rows of `verifications`, `sessions` and `invitations` that expired more than a fixed period ago; the period for each is written in `docs/architecture.md`, "Tables" (test with a fixed clock).
- [ ] The job can run twice in a day without error (test).

### TS-034 · Rehearse cancelling a preview that is still being created

Depends on: nothing. Left over from TS-026.

- [ ] A pull request is closed while its `preview` job is running; the job is cancelled, and no preview exists afterwards. The run numbers are on this card.

### TS-035 · Show the secret scan failing

Depends on: nothing. Left over from TS-002.

- [ ] A throwaway pull request that adds a made-up value in the shape of a real key shows a failed `secret scan`; it is then closed and its branch deleted.

## Done

The newest first. Each card, with its criteria and their evidence, is in `docs/board-done.md`.

- TS-113 · Fast at company size. Done 2026-11-23, pull request #84.
- TS-111e · The rules hold together, part 3: leave, the day's rules and their records. Done 2026-11-23, pull request #80.
- TS-111f · The rules hold together, part 4: the writers and invoices. Done 2026-11-23, pull request #81.
- TS-120 · The console's Brand page. Done 2026-11-23, pull request #74.
- TS-099 · The platform console. Done 2026-11-23, pull requests #60 and #62.
- TS-093 · Taste: the timesheet as Harvest makes it feel. Done 2026-11-23, pull request #55.
- TS-111d · The rules hold together, part 2: locks, approvals and who decides. Done 2026-11-23, pull request #82.
- TS-114 · The Timesheet answers the press. Done 2026-11-23, pull request #69.
- TS-111b · The rules hold together, part 1: every writer stores an entry's day. Done 2026-11-23, pull request #67.
- TS-111a · The rules hold together, part 1: room for an entry's day. Done 2026-11-23, pull request #66.
- TS-112 · Lists of any length. Done 2026-11-22, pull request #70.
- TS-119 · Expense categories from day one, and Invoices opening on what's owed. Done 2026-11-22, pull request #72.
- TS-097 · Work schedules. Done 2026-11-13, pull request #59.
- TS-096 · Loading and motion like Royal London. Done 2026-11-13, pull request #57.
- TS-095 · Expected hours as a ceiling, overtime recorded as such. Done 2026-11-12, pull request #58.
- TS-092 · Wiring between the business features. Done 2026-11-12, pull request #56.
- TS-073 · B10 · Invoices from tracked time and expenses (draft and issue). Done 2026-11-12, pull request #46.
- TS-077 · B12 · Estimates. Done 2026-11-12, pull request #46.
- TS-078 · B13 · Recurring invoices and retainers. Done 2026-11-12, pull request #46.
- TS-088 · Xero CSV export of invoices. Done 2026-11-12, pull request #46.
- TS-068 · B8 · Utilisation report. Done 2026-11-12, pull request #52.
- TS-071 · B6 · Cost rates and profitability. Done 2026-11-12, pull request #52.
- TS-080 · B18 · Saved and shared reports. Done 2026-11-12, pull request #52.
- TS-086 · Dashboards. Done 2026-11-12, pull request #52.
- TS-066 · B4 · Tasks and billable time. Done 2026-11-12, pull request #48.
- TS-067 · B5 · Project types and billable rates. Done 2026-11-12, pull request #48.
- TS-085 · Tags. Done 2026-11-12, pull request #48.
- TS-090 · Leave and time together: limits, notice, overtime and weekend work. Done 2026-11-12, pull request #45.
- TS-091 · The audit's fixes, first pass. Done 2026-11-12, pull request #44.
- TS-063 · The profile menu. Done 2026-11-11, pull request #40.
- TS-055 · A signed-in person never sees the home page. Done 2026-11-11, pull request #31.
- TS-053 · Foundation for the heading features. Done 2026-11-11, pull request #29.
- TS-032 · Nothing of one deployment in the code. Merged 2026-11-11, pull request #23; the integrator is checking its production deploy.
- TS-008 · Authentication. Done 2026-11-11, pull request #17.
- TS-009 · Organisations and roles. Done 2026-11-11, pull request #20.
- TS-029 · Remove passkeys: the emailed code is the one way in. Done 2026-11-11, pull request #21.
- TS-028 · A text field's label covers what a person types, in Safari. Done 2026-11-11, pull request #19.
- TS-002 · Pipeline: checks on every pull request. Done 2026-11-11, pull request #2.
- TS-027 · Close the findings of the authentication security review. Done 2026-11-11, pull request #18.
- TS-006 · Application shell. Done 2026-11-11, pull request #16.
- TS-005 · Component foundation. Done 2026-11-11, pull request #13.
- TS-026 · Close the findings of the foundation security review. Done 2026-11-11, pull requests #9 and #10.
- TS-004 · Design tokens. Done 2026-11-11, pull request #7.
- TS-007 · Database foundation. Done 2026-11-11, pull request #6.
- TS-010 · Security headers and request checks. Done 2026-11-11, pull request #5.
- TS-003 · Pipeline: preview and production deploys to timesifier.com. Done 2026-11-11, pull request #4.
- TS-001 · Scaffold the application on Cloudflare. Done 2026-11-11, pull request #1.

## Later

Not refined; no acceptance criteria yet. See "After release 1" in `docs/product.md`.

- Paid plans and billing
- Desktop app and browser extension for passive tracking
- iOS and Android apps
- Two-way calendar sync and meeting scoring
- Integrations with chat, task and billing tools
- Team analytics and workload balancing
- The company's name in the emails. The messages name no company (TS-121): the owner decided that emails carry no company name or address until they say otherwise.
- A way to the terms and the privacy notice, and so to the company's details, from the pages that have none: the signed-in application, the unsubscribe page, an invitation's page and an estimate's page (found on TS-121).
