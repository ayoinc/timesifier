import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { useEffect, useMemo, useState } from "react";
import { Link, redirect, replace, useFetcher, useRouteLoaderData } from "react-router";
import * as z from "zod";
import { changes, record } from "~/activity/activity.server";
import { changeName } from "~/auth/auth.server";
import { PERSON_NAME_MAX, PersonName } from "~/auth/person-name";
import { decisionLine, findingSentence, findingSpan } from "~/compliance/findings";
import { findingsOf } from "~/compliance/findings.server";
import { Button } from "~/components/Button";
import { Ledger, LedgerRow, LedgerRows } from "~/components/Ledger";
import { Radio, RadioGroup } from "~/components/Radio";
import { Select } from "~/components/Select";
import { Switch } from "~/components/Switch";
import { TextField } from "~/components/TextField";
import { OPT_OUT_NOTICE_LABELS } from "~/contracts/contracts";
import { endOptOut } from "~/contracts/contracts.server";
import { contractsOf } from "~/contracts/read.server";
import { spanOn } from "~/contracts/spans";
import { contractsView } from "~/contracts/view";
import {
	notificationChoicesOf,
	organisationScope,
	platformData,
	setNotificationChoice,
} from "~/db";
import { calendarFeedsPath } from "~/integrations/paths";
import { PRIVACY_EMAIL } from "~/landing/Site";
import { leaveYearSettingsOf } from "~/leave/entitlement.server";
import { parseRequest } from "~/lib/validate";
import {
	KIND_WORDS,
	type KindAudience,
	NOTIFICATION_KINDS,
	NotificationKind,
} from "~/notifications/kinds";
import { NOTIFICATIONS_ANCHOR } from "~/notifications/paths";
import { leaveOrganisation, listOrganisations } from "~/organisations/api.server";
import { membershipContext } from "~/organisations/membership.server";
import { nameProblem } from "~/organisations/name";
import { declined, done, refused } from "~/organisations/outcome.server";
import { AS_ROLE } from "~/organisations/people";
import { type Outcome, SOMETHING_WENT_WRONG } from "~/organisations/problems";
import { PERSONAL_DATA_SEGMENT } from "~/platform/paths";
import type { loader as rootLoader } from "~/root";
import { SignOutEverywhere } from "~/routes/auth/AccountSettings";
import { scheduleView, versionOn } from "~/schedules/schedules";
import { formerPlace, placesOf, scheduleBookOf } from "~/schedules/schedules.server";
import {
	type ColorSchemeChoice,
	colorSchemeCookie,
	colorSchemeForm,
} from "~/shell/color-scheme.server";
import {
	APP_PATH,
	destinationPath,
	membersPath,
	NEW_ORGANISATION_PATH,
	organisationPath,
} from "~/shell/destinations";
import { ACTION_LINK, TEXT_LINK } from "~/shell/links";
import { PageHeading, Section } from "~/shell/PageHeading";
import { addDays, dayOf } from "~/time/calendar";
import * as clock from "~/time/clock";
import { formatDayWithYear } from "~/time/format";
import { isTimeZone, TimeZone } from "~/time/zones";
import { ownZoneOf, setTimeZone, zoneOfMember } from "~/time/zones.server";

import type { Route } from "./+types/account";
import { FormSheet } from "./FormSheet";
import { useOrganisation } from "./useOrganisation";

// My account: what is the person's own, opened from the profile menu in every
// organisation they belong to and by every role (docs/navigation.md, "Utility
// items"). Their name, the colour scheme, signing out everywhere, the way to
// their other organisations, and leaving the one on screen. Signing out of this
// browser alone is in the profile menu.

const TITLE = "My account";

export function meta() {
	return [{ title: `${TITLE} · Timesifier` }];
}

/** The person, and whether there is another organisation to switch to. The checks on the layouts have already run. */
export async function loader({ request, context }: Route.LoaderArgs) {
	const membership = context.get(membershipContext);
	const { role, user, organisation } = membership;
	const scope = organisationScope(env.DB, organisation.id);
	// A year back from today, for their working time findings: a day either way is no matter.
	const yearAgo = addDays(dayOf(clock.now(), organisation.timeZone), -365);
	const [
		organisations,
		ownZone,
		zone,
		book,
		places,
		owners,
		mail,
		choices,
		contracts,
		leaveYear,
		findings,
	] = await Promise.all([
		listOrganisations(request),
		ownZoneOf(membership),
		zoneOfMember(membership),
		scheduleBookOf(scope),
		placesOf(scope, [user.id]),
		// The only owner cannot leave (the auth server refuses it), so is not offered to.
		role === "owner"
			? organisationScope(env.DB, organisation.id).memberships.select((m) => eq(m.role, "owner"))
			: [],
		platformData.mailChoices(env.DB, user.id),
		notificationChoicesOf(env.DB, user.id),
		contractsOf(scope, [user.id]),
		leaveYearSettingsOf(organisation.id),
		// Their own working time findings (TS-152): those still open, and those of the past year.
		findingsOf(scope, [user.id], yearAgo, addDays(yearAgo, 365)),
	]);
	const today = dayOf(clock.now(), zone);
	// Their own contracts in full, pay included (TS-098a).
	const contract = contractsView(
		contracts.get(user.id) ?? [],
		book,
		today,
		true,
		leaveYear.holidaysFromAllowance,
		// The names of the categories their expense limits are on (TS-098e).
		new Map((await scope.expenseCategories.select()).map((c) => [c.id, c.name] as const)),
	);
	// The kinds that can reach this person here: those for deciders and budgets
	// only for an owner, an admin, a manager of a team (TS-049) or a delivery
	// manager (TS-117); those of the export of everything only for an owner (TS-126b).
	const decides =
		role === "owner" || role === "admin" || membership.managesTeams || membership.leadsProjects;
	const reaches: Record<KindAudience, boolean> = {
		everyone: true,
		deciders: decides,
		budgets: decides,
		owners: role === "owner",
	};
	return {
		role,
		hasOthers: organisations.ok && organisations.data.length > 1,
		onlyOwner: owners.length === 1,
		person: { name: user.name?.trim() || null, email: user.email },
		timeZone: { own: ownZone, organisation: organisation.timeZone },
		/** Their work schedule today, why it is theirs, and the next change due (TS-097). */
		schedule: scheduleView(book, places.get(user.id) ?? formerPlace(user.id), today, true),
		/** Their contract today or the next to begin, its changes, and their others (TS-098a). */
		contract: { current: contract.current, others: contract.others },
		/** Their opt-out of the 48-hour week today, which they may give notice to end (TS-153); null for none. */
		optOut: (() => {
			const holding = spanOn(contracts.get(user.id) ?? [], today);
			const terms = holding ? versionOn(holding, today) : null;
			return terms?.optedOutOf48On
				? {
						signedOn: formatDayWithYear(terms.optedOutOf48On),
						notice: OPT_OUT_NOTICE_LABELS[terms.optOutNotice ?? "7d"],
					}
				: null;
		})(),
		/** What the working time checks found in their hours (TS-152). */
		workingTime: findings.map((f) => ({
			id: f.id,
			sentence: findingSentence(f, null),
			span: findingSpan(f),
			decision: decisionLine(f),
			note: f.note,
		})),
		/** Which kinds of mail from Timesifier the person takes (TS-099). */
		mail: mail ?? { newsletter: false, announcements: false },
		/** Each kind of notification that can reach them, and whether its email is on (TS-049). */
		notifications: NOTIFICATION_KINDS.filter((kind) => reaches[KIND_WORDS[kind].audience]).map(
			(kind) => ({ kind, email: choices.get(kind) ?? true }),
		),
	};
}

/**
 * Each thing this page can ask for. A form says which with its `intent`; the
 * colour-scheme form has none and is told by its one field.
 */
const form = z.union([
	z.discriminatedUnion("intent", [
		// A person's name is trimmed here and then held to the one rule for it.
		z.object({ intent: z.literal("name"), name: z.string().trim().pipe(PersonName) }),
		z.object({ intent: z.literal("leave") }),
		// The zone the person chose (TS-012a). An unknown name answers 400.
		z.object({ intent: z.literal("time-zone"), timeZone: TimeZone }),
		// The zone the browser reported, stored only while the person has none. A
		// name this server does not know is answered, not thrown, so the page it
		// was sent from is not replaced by an error.
		z.object({ intent: z.literal("time-zone-detected"), timeZone: z.string().max(64) }),
		// One kind of mail from Timesifier turned on or off (TS-099).
		z.object({
			intent: z.literal("mail"),
			kind: z.enum(["announcement", "newsletter"]),
			on: z.enum(["on", "off"]).transform((on) => on === "on"),
		}),
		// One kind of notification's email turned on or off, for the person alone (TS-049).
		z.object({
			intent: z.literal("notification"),
			kind: NotificationKind,
			on: z.enum(["on", "off"]).transform((on) => on === "on"),
		}),
		// The person's written notice to end their opt-out of the 48-hour week, given today (TS-153).
		z.object({ intent: z.literal("end-opt-out") }),
	]),
	colorSchemeForm,
]);

/**
 * The colour scheme, the person's name, and leaving the organisation in the
 * address, as the layout read it; no form names one.
 */
export async function action({ request, url, context }: Route.ActionArgs) {
	const input = await parseRequest(request, form);

	// Stores the chosen colour scheme in its cookie and sends the browser back
	// to this page. The page it then loads is rendered by the root loader from
	// the new cookie: with script, React Router follows the redirect and loads
	// the data without leaving the page; without, the browser loads the page
	// again. `url` is this page's address even when script sent the form to its
	// data address.
	if (!("intent" in input)) {
		return replace(url.pathname, {
			status: 303,
			headers: { "Set-Cookie": colorSchemeCookie(input.scheme) },
		});
	}

	switch (input.intent) {
		case "name":
			return (await changeName(request, input.name))
				? done(`Your name is now ${input.name}.`)
				: declined(SOMETHING_WENT_WRONG, 500);

		case "time-zone": {
			const { user } = context.get(membershipContext);
			await setTimeZone(user.id, input.timeZone);
			return done(`Your time zone is now ${input.timeZone}.`);
		}

		case "time-zone-detected": {
			if (!isTimeZone(input.timeZone)) return declined("Not a known time zone.");
			const { user } = context.get(membershipContext);
			await setTimeZone(user.id, input.timeZone, { onlyIfUnset: true });
			return done("");
		}

		case "mail": {
			const { user } = context.get(membershipContext);
			await platformData.setMailChoice(env.DB, user.id, input.kind, input.on);
			const { said } = MAIL_CHOICES[input.kind];
			return done(input.on ? `You will get ${said}.` : `You will no longer get ${said}.`);
		}

		case "notification": {
			// The person's own choice, the same in every organisation: no other person's is reachable from here.
			const { user } = context.get(membershipContext);
			await setNotificationChoice(env.DB, user.id, input.kind, input.on);
			const { label } = KIND_WORDS[input.kind];
			return done(
				input.on
					? `You will get an email for “${label}”.`
					: `You will no longer get an email for “${label}”. It still shows in the bell.`,
			);
		}

		case "leave": {
			const { organisation, user } = context.get(membershipContext);
			const scope = organisationScope(env.DB, organisation.id);
			const [membership] = await scope.memberships.select((m) => eq(m.userId, user.id), {
				limit: 1,
			});
			const left = await leaveOrganisation(request, organisation.id);
			if (!left.ok) return refused(left);
			// Recorded as a removal of the person by themselves, with what they
			// were, so a contractor who left is still known as one (TS-079).
			if (membership) {
				await record(
					scope,
					user.id,
					"membership.removed",
					{ type: "membership", id: membership.id, ownerId: user.id },
					changes(membership, null, ["role", "isContractor"]),
				);
			}
			return redirect(APP_PATH);
		}

		case "end-opt-out": {
			const membership = context.get(membershipContext);
			const today = dayOf(clock.now(), await zoneOfMember(membership));
			const ending = await endOptOut(
				organisationScope(env.DB, membership.organisation.id),
				membership.user.id,
				membership.user.id,
				today,
				today,
			);
			if (ending.ended !== "done") {
				return declined("Your contract has no opt-out of the 48-hour week to end today.", 409);
			}
			return done(
				`Your notice is given. Your opt-out ends on ${formatDayWithYear(ending.on)}; until then it stands.`,
			);
		}
	}
}

/** The two kinds of mail from Timesifier, as My account names them (TS-099). */
const MAIL_CHOICES = {
	announcement: {
		title: "Product announcements",
		detail: "A short note when something in Timesifier changes the way you work.",
		said: "product announcements",
		field: "announcements",
	},
	newsletter: {
		title: "Newsletter",
		detail: "News from Timesifier, now and then.",
		said: "the newsletter",
		field: "newsletter",
	},
} as const;

/** Light first: it is what a person who has chosen nothing has. */
const SCHEMES: { value: ColorSchemeChoice; label: string }[] = [
	{ value: "light", label: "Light" },
	{ value: "dark", label: "Dark" },
	{ value: "system", label: "Match my device" },
];

/** The sheets of this page. One is open at a time. */
type Task = "name" | "time-zone" | "leave" | "end-opt-out";

export default function Account({ loaderData }: Route.ComponentProps) {
	const { person, role, hasOthers, onlyOwner, timeZone, schedule, contract, optOut, workingTime } =
		loaderData;
	const organisation = useOrganisation();
	const [task, setTask] = useState<Task | null>(null);
	const [said, setSaid] = useState<string | null>(null);
	const close = () => setTask(null);

	return (
		<>
			<PageHeading>{TITLE}</PageHeading>
			{/* What the last task did. Always here, so what is put in it is read out. */}
			<p role="status" className="mt-4 text-body-medium text-on-surface-variant empty:hidden">
				{said}
			</p>

			<Section
				id="account"
				heading="Your account"
				lead="The same in every organisation you belong to."
				className="max-w-200"
			>
				{/* One ledger for the details, and every other part a ruled section (audit W25). */}
				<Ledger heading="Your details">
					<LedgerRows>
						<LedgerRow
							title="Name"
							detail={
								<span className="wrap-anywhere">
									{person.name ?? `Not set. People see your address, ${person.email}.`}
								</span>
							}
							action={
								<Button variant="text" onPress={() => setTask("name")}>
									{person.name ? "Change name" : "Add name"}
								</Button>
							}
						/>
						<LedgerRow
							title="Time zone"
							detail={
								timeZone.own ??
								`${timeZone.organisation}, your organisation's, until you choose one`
							}
							action={
								<Button variant="text" onPress={() => setTask("time-zone")}>
									Change time zone
								</Button>
							}
						/>
					</LedgerRows>
				</Ledger>
			</Section>

			<Appearance />
			<SignOutEverywhere />

			<Section
				id="work-schedule"
				heading="Your work schedule"
				lead={`${schedule.name}: ${schedule.weekLabel}. ${schedule.reason}. Owners and admins set schedules in Workspace settings.`}
				className="max-w-200"
			>
				<Ledger heading={schedule.name} note={schedule.reason}>
					<LedgerRows label="Your work schedule">
						{schedule.days.map((day) => (
							<LedgerRow key={day.name} title={day.name} value={day.hours} />
						))}
					</LedgerRows>
				</Ledger>
				{schedule.next && (
					<p className="mt-4 text-body-medium text-on-surface-variant">
						From {formatDayWithYear(schedule.next.from)}: {schedule.next.name},{" "}
						{schedule.next.weekLabel}.
					</p>
				)}
			</Section>

			<Section
				id="contract"
				heading="Your contract"
				lead={
					contract.current
						? "The terms you work on here, pay included, and each change from its day. Owners and admins change it."
						: "You have no contract here. Your hours come from your team, role or the organisation's default."
				}
				className="max-w-200"
			>
				{contract.current && (
					<div className="flex flex-col gap-6">
						<Ledger heading={contract.current.heading}>
							<LedgerRows label="Your contract">
								{contract.current.lines.map((line) => (
									<LedgerRow key={line} title={line} />
								))}
							</LedgerRows>
						</Ledger>
						{contract.current.changes.length > 0 && (
							<Ledger heading="Its changes">
								<LedgerRows label="Its changes">
									{contract.current.changes.map((line) => (
										<LedgerRow key={line} title={line} />
									))}
								</LedgerRows>
							</Ledger>
						)}
					</div>
				)}
				{contract.others.length > 0 && (
					<div className="mt-6 flex flex-col gap-6">
						{contract.others.map((each) => (
							<Ledger key={each.id} heading={each.heading}>
								<LedgerRows label={each.heading}>
									{[...each.lines, ...each.changes].map((line) => (
										<LedgerRow key={line} title={line} />
									))}
								</LedgerRows>
							</Ledger>
						))}
					</div>
				)}
				{optOut && (
					<div className="mt-4">
						<Button variant="text" onPress={() => setTask("end-opt-out")}>
							End my opt-out
						</Button>
					</div>
				)}
			</Section>

			<Section
				id="working-time"
				heading="Your working time"
				lead={
					workingTime.length > 0
						? "What the working time checks found in your hours this past year, and what was done about it."
						: "The working time checks found nothing in your hours this past year."
				}
				className="max-w-200"
			>
				{workingTime.length > 0 && (
					<Ledger heading="Findings">
						<LedgerRows label="Your findings">
							{workingTime.map((f) => (
								<LedgerRow
									key={f.id}
									title={f.sentence}
									detail={
										<>
											<span className="block">{f.span}</span>
											{f.decision && <span className="block">{f.decision}</span>}
											{f.note && <span className="block wrap-anywhere">“{f.note}”</span>}
										</>
									}
								/>
							))}
						</LedgerRows>
					</Ledger>
				)}
			</Section>

			<Section
				id="calendar-feeds"
				heading="Calendar feeds"
				lead="Subscribe your own calendar to your approved time off, and your entries if you like."
				className="max-w-200"
			>
				<Link to={calendarFeedsPath(organisation.slug)} className={ACTION_LINK}>
					Your calendar feeds
				</Link>
			</Section>

			<Section
				id={NOTIFICATIONS_ANCHOR}
				heading="Notifications"
				lead="Every notification shows in the bell at the top of the page. These choose which also come by email, the same in every organisation you belong to."
				className="max-w-200"
			>
				<Ledger heading="Email me about">
					<LedgerRows>
						{loaderData.notifications.map(({ kind, email }) => (
							<ChoiceRow
								key={kind}
								intent="notification"
								kind={kind}
								title={KIND_WORDS[kind].label}
								detail={KIND_WORDS[kind].description}
								isOn={email}
								onDone={setSaid}
							/>
						))}
					</LedgerRows>
				</Ledger>
			</Section>

			<Section
				id="mail"
				heading="Mail from Timesifier"
				lead="Sign-in codes always come. These two are up to you, and each message has a link that stops it."
				className="max-w-200"
			>
				<Ledger heading="What we may send you">
					<LedgerRows>
						{(Object.keys(MAIL_CHOICES) as (keyof typeof MAIL_CHOICES)[]).map((kind) => (
							<ChoiceRow
								key={kind}
								intent="mail"
								kind={kind}
								title={MAIL_CHOICES[kind].title}
								detail={MAIL_CHOICES[kind].detail}
								isOn={loaderData.mail[MAIL_CHOICES[kind].field]}
								onDone={setSaid}
							/>
						))}
					</LedgerRows>
				</Ledger>
			</Section>

			<Section
				id="your-data"
				heading="Your data"
				lead="A copy of what Timesifier holds about you, as one ZIP file you can open with any spreadsheet."
				className="max-w-200"
			>
				<div className="flex flex-col items-start gap-4 text-body-large">
					<p>
						It holds your account, when and from which browser you signed in, and your own time,
						expenses, leave, contracts and working time findings in every organisation you belong
						to. Nobody else's is in it.
					</p>
					<a
						href={`${organisationPath(organisation.slug)}/${PERSONAL_DATA_SEGMENT}`}
						download
						className={ACTION_LINK}
					>
						Download my data
					</a>
					<p>
						To have your account deleted, write to{" "}
						<a href={`mailto:${PRIVACY_EMAIL}`} className={TEXT_LINK}>
							{PRIVACY_EMAIL}
						</a>{" "}
						from the address you sign in with.
					</p>
				</div>
			</Section>

			<Section
				id="organisations"
				heading="Your organisations"
				lead={
					<>
						You are {AS_ROLE[role]} of {organisation.name}.
					</>
				}
				className="max-w-200"
			>
				<ul className="flex flex-col items-start gap-3">
					{hasOthers && (
						<li>
							<Link to={APP_PATH} className={TEXT_LINK}>
								Switch organisation
							</Link>
						</li>
					)}
					<li>
						<Link to={NEW_ORGANISATION_PATH} className={TEXT_LINK}>
							Create another organisation
						</Link>
					</li>
				</ul>
			</Section>

			{/* Leaving is last, under its own rule. The only owner is told what to do instead. */}
			<Section
				id="leave"
				heading="Leave organisation"
				lead={
					onlyOwner ? (
						<>
							You are the only owner of {organisation.name}. Make someone else an owner on{" "}
							<Link to={membersPath(organisation.slug)} className={TEXT_LINK}>
								Members
							</Link>
							, or delete the organisation in{" "}
							<Link to={destinationPath(organisation.slug, "settings")} className={TEXT_LINK}>
								Workspace settings
							</Link>
							.
						</>
					) : (
						<>
							You stop being a member of {organisation.name} and can no longer open it. Your account
							stays.
						</>
					)
				}
				className="max-w-200"
			>
				{!onlyOwner && (
					<Button variant="outlined" onPress={() => setTask("leave")}>
						Leave organisation
					</Button>
				)}
			</Section>

			{optOut && (
				<FormSheet
					title="End your opt-out of the 48-hour week"
					intent="end-opt-out"
					submitLabel="Give notice"
					isOpen={task === "end-opt-out"}
					onClose={close}
					onDone={setSaid}
				>
					<p>
						You opted out on {optOut.signedOn}. Giving notice today ends it after {optOut.notice}{" "}
						notice; until then your opt-out stands. Your organisation sees that you gave it.
					</p>
				</FormSheet>
			)}

			<FormSheet
				title="Your name"
				intent="name"
				submitLabel="Save"
				isOpen={task === "name"}
				onClose={close}
				onDone={setSaid}
			>
				<p>Shown to the people in your organisations, in place of your email address.</p>
				<TextField
					label="Name"
					name="name"
					defaultValue={person.name ?? ""}
					autoComplete="name"
					autoFocus
					isRequired
					maxLength={PERSON_NAME_MAX}
					validate={nameProblem}
				/>
			</FormSheet>

			<FormSheet
				title="Your time zone"
				intent="time-zone"
				submitLabel="Save"
				isOpen={task === "time-zone"}
				onClose={close}
				onDone={setSaid}
			>
				<TimeZoneChoice defaultValue={timeZone.own ?? timeZone.organisation} />
			</FormSheet>

			<FormSheet
				title={`Leave ${organisation.name}?`}
				intent="leave"
				submitLabel="Leave"
				isOpen={task === "leave"}
				onClose={close}
			>
				<p>
					You will no longer be able to open {organisation.name}. To come back, an owner or an admin
					has to invite you.
				</p>
			</FormSheet>
		</>
	);
}

/**
 * One choice of what reaches the person by email, a kind of mail from
 * Timesifier (TS-099) or of notification (TS-049): a switch that takes effect
 * at once, posting `intent` and `kind` with "on" or "off".
 */
function ChoiceRow({
	intent,
	kind,
	title,
	detail,
	isOn,
	onDone,
}: {
	intent: "mail" | "notification";
	kind: string;
	title: string;
	detail: string;
	isOn: boolean;
	onDone: (said: string) => void;
}) {
	const fetcher = useFetcher<Outcome>();
	// While the change is on its way, the switch shows what was asked for.
	const on = fetcher.formData ? fetcher.formData.get("on") === "on" : isOn;
	const answer = fetcher.state === "idle" ? fetcher.data : undefined;
	// The answer to one change is told once.
	useEffect(() => {
		if (answer?.ok) onDone(answer.said);
	}, [answer, onDone]);

	return (
		<LedgerRow
			title={
				<Switch
					isSelected={on}
					onChange={(selected) =>
						fetcher.submit({ intent, kind, on: selected ? "on" : "off" }, { method: "post" })
					}
				>
					{title}
				</Switch>
			}
			detail={
				<>
					{detail}
					{answer && !answer.ok && (
						<span role="alert" className="block text-error">
							{answer.problem}
						</span>
					)}
				</>
			}
		/>
	);
}

/** The colour scheme: a choice saved as it is made. */
function Appearance() {
	const stored = useRouteLoaderData<typeof rootLoader>("root")?.colorScheme ?? "light";
	const fetcher = useFetcher();
	// The choice being saved shows as chosen at once; the page follows when the server answers.
	const chosen = fetcher.formData?.get("scheme")?.toString() ?? stored;

	return (
		<Section id="appearance" heading="Appearance" className="max-w-200">
			<fetcher.Form method="post" className="flex flex-col items-start gap-2">
				<RadioGroup
					label="Colour scheme"
					name="scheme"
					value={chosen}
					onChange={(scheme) => fetcher.submit({ scheme }, { method: "post" })}
				>
					{SCHEMES.map((scheme) => (
						<Radio key={scheme.value} value={scheme.value}>
							{scheme.label}
						</Radio>
					))}
				</RadioGroup>
				{/* With script a choice is saved as it is made. Without, this button submits the form. */}
				<noscript>
					<Button type="submit">Save</Button>
				</noscript>
			</fetcher.Form>
		</Section>
	);
}

/**
 * The zones a person chooses from: the browser's list, which is the one `Intl`
 * holds, and UTC. Drawn only inside a sheet, which opens in the browser, so the
 * server never renders a list the browser's might differ from.
 */
function TimeZoneChoice({ defaultValue }: { defaultValue: string }) {
	const options = useMemo(
		() =>
			["UTC", ...Intl.supportedValuesOf("timeZone").filter((zone) => zone !== "UTC")].map(
				(zone) => ({ id: zone, label: zone.replaceAll("_", " ") }),
			),
		[],
	);
	return (
		<Select
			label="Time zone"
			name="timeZone"
			options={options}
			defaultValue={defaultValue}
			isRequired
		/>
	);
}
