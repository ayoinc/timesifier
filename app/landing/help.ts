// Relative, not `~`: the browser tests read this module too (tsconfig.e2e.json).
import { NOTICE_DAYS, PLAN_DETAILS, TRIAL_DAYS, TRIAL_PLAN } from "../plans/plans";

// The help pages (TS-165): how soon a person is answered, and the topics, each
// a flow of docs/navigation.md, "Flows", that is built, or a question about
// plans. The pages are `/help` and `/help/<topic>` (routes/help.tsx and
// routes/help.$topic.tsx); the public foot and the profile menu lead to them.
//
// A help page describes the product as it is. So every control a line names
// is written in double quotation marks, by the words on the page it is on,
// and the line says which modules draw those words (`on`): a test reads each
// quoted label against them, and a renamed button fails it
// (test/claims.test.ts, "every control a help page names exists"). Nothing
// else on these pages is in double quotation marks.

export const HELP_PATH = "/help";

/**
 * How soon the company answers a person who writes to it. Every page that
 * states the time reads this, and no page or email states another
 * (test/claims.test.ts, "the answer time is said once"). One time for every
 * plan: the owner has promised paying plans no shorter one.
 */
export const ANSWER_TIME = {
	/** Working days, at the most, from a message arriving to its answer. */
	workingDays: 2,
	sentence: "We answer within two working days.",
	/** Which days count. */
	workingDaysAre: "Working days are Monday to Friday in England, bank holidays apart.",
} as const;

/**
 * One sentence or step of a help page. `{support}`, `{privacy}`, `{security}`,
 * `{pricing}`, `{privacy notice}` and `{terms}` stand for links the page puts
 * in their place (`HelpWords`).
 */
export interface HelpLine {
	text: string;
	/** The modules, below `app/`, that draw the controls the line names in quotation marks. */
	on?: readonly string[];
}

export interface HelpTopic {
	/** The topic's address below `/help`. */
	slug: string;
	title: string;
	/** What the topic answers, in a sentence: the page's lead and its description. */
	summary: string;
	/** The flow of docs/navigation.md, "Flows", it describes; none for a question about plans. */
	flow?: number;
	/** Whose steps these are, where not everybody's. */
	who?: string;
	steps: readonly HelpLine[];
	/** What is worth knowing beside the steps. */
	notes: readonly HelpLine[];
}

const NAVIGATION = "shell/destinations.ts";
const SETTINGS = "routes/app/settings.tsx";
const TRACK_TIME = "timesheet/TrackTime.tsx";
const SUBMISSION = "timesheet/Submission.tsx";
const APPROVALS = "routes/app/approvals.tsx";
const INVITATIONS = "routes/app/invitations.tsx";
const TEAM_TABS = "teams/TeamTabs.tsx";
const PAYMENT = "plans/PaymentSettings.tsx";

/** The flows of docs/navigation.md that are built, in its order. */
const USING: readonly HelpTopic[] = [
	{
		slug: "first-sign-in",
		title: "Signing in for the first time",
		summary:
			"From your email address to your own organisation with its first project. There is no password to choose or remember.",
		flow: 1,
		steps: [
			{
				text: 'Open the sign-in page, type your address under "Email" and press "Continue".',
				on: ["routes/sign-in.tsx", "routes/auth/SendCodeForm.tsx"],
			},
			{
				text: 'We email you a code. Type it under "Code" and press "Continue".',
				on: ["routes/auth/CodeStep.tsx"],
			},
			{
				text: 'If you are new, the next page asks for an "Organisation name", for "How you work" and for "Who tracks time to a project". Answer them and press "Create organisation". You are its owner.',
				on: ["routes/app/new.tsx"],
			},
			{
				text: 'You arrive on "Timesheet". Time is tracked against a project, so open "Projects" and press "Create project" to make your first.',
				on: [NAVIGATION, "routes/app/projects.tsx"],
			},
		],
		notes: [
			{
				text: "One page signs in new and returning people alike. If you arrive at an empty account, you may have used a different address from last time.",
			},
			{
				text: "If you were invited to an organisation, open the link in the invitation instead, so that you join it and do not create another.",
			},
			{ text: "If you belong to several organisations, you choose one after signing in." },
		],
	},
	{
		slug: "tracking-time",
		title: "Tracking time",
		summary:
			"Start a timer and stop it, write down hours afterwards, or fill in a whole week at once.",
		flow: 2,
		steps: [
			{
				text: 'Open "Timesheet" and press "Track time".',
				on: [NAVIGATION, "timesheet/DayView.tsx"],
			},
			{
				text: 'Choose a "Project" and, if you like, type a "Description".',
				on: ["projects/ProjectPicker.tsx", TRACK_TIME],
			},
			{
				text: 'To start a timer, leave "Hours" empty and press "Start timer". A timer runs today only.',
				on: [TRACK_TIME],
			},
			{
				text: 'To stop it, press "Stop" beside the running timer, above the menu. It is there on every page while a timer runs.',
				on: ["shell/NavigationTimer.tsx"],
			},
			{
				text: 'To write down time afterwards, type the "Hours", as 1.5 or 1:30, choose the "Date" and press "Save entry".',
				on: [TRACK_TIME],
			},
			{
				text: 'To fill in a week at once, choose "Week", pick a project, press "Add row" and type the hours under each day.',
				on: ["timesheet/views.ts", "timesheet/WeekView.tsx"],
			},
		],
		notes: [
			{
				text: "Time on a day you are not expected to work counts as overtime, which an owner or admin has to allow first. A new organisation works Monday to Friday.",
			},
			{ text: "A week that is submitted or approved is locked, and so is its time." },
		],
	},
	{
		slug: "submitting-a-week",
		title: "Submitting a week",
		summary:
			"Send a finished week to be approved, take it back while nobody has decided it, and correct one that was returned.",
		flow: 3,
		steps: [
			{
				text: 'Open "Timesheet" and choose "Week".',
				on: [NAVIGATION, "timesheet/views.ts"],
			},
			{
				text: 'Check the hours on each day, then press "Submit week".',
				on: [SUBMISSION],
			},
			{
				text: 'A sheet asks "Submit this week?". Press "Submit week" in it to confirm.',
				on: [SUBMISSION],
			},
			{
				text: "The week now says it is submitted. Its entries are locked until it is approved or returned.",
			},
			{
				text: 'To change something before it is decided, press "Withdraw submission", correct the week and submit it again.',
				on: [SUBMISSION],
			},
		],
		notes: [
			{ text: "Stop a running timer first: a week with a timer running cannot be submitted." },
			{
				text: "A week that is returned shows the reason above its hours. Correct it and submit it again.",
			},
			{
				text: "If nobody else can approve your week, as when you are the only person in the organisation, it is approved as you submit it.",
			},
		],
	},
	{
		slug: "approving-or-returning",
		title: "Approving or returning a week",
		summary: "Read what a person submitted, approve it, or send it back with what needs changing.",
		flow: 4,
		who: "For owners, admins and managers.",
		steps: [
			{
				text: 'Open "Approvals". It lists the timesheets waiting for you, a week at a time, under "Pending".',
				on: [NAVIGATION, "approvals/choices.ts"],
			},
			{ text: "Choose a person's name to read their entries for the week." },
			{
				text: 'Press "Approve" beside their timesheet and confirm.',
				on: [APPROVALS],
			},
			{
				text: 'To send it back, press "Return", type "What needs changing" in at most 500 characters and confirm. The person reads it with their timesheet.',
				on: [APPROVALS],
			},
			{
				text: 'To see who has yet to submit the week, choose "Not submitted" under "Status".',
				on: ["approvals/choices.ts", APPROVALS],
			},
		],
		notes: [
			{
				text: "You approve exactly what was submitted: the entries are locked from the moment the person submits them.",
			},
			{
				text: "A week you return goes back to its person with your reason, and they submit it again when it is right.",
			},
		],
	},
	{
		slug: "reports-and-exports",
		title: "Running a report and exporting it",
		summary:
			"Add up time over any range of days, grouped as you choose, and download the entries as a spreadsheet file.",
		flow: 5,
		steps: [
			{ text: 'Open "Reports".', on: [NAVIGATION] },
			{
				text: 'Choose a "Range" of days, and what to "Group by".',
				on: ["reports/ReportChoice.tsx"],
			},
			{
				text: 'If you may see other people\'s time, choose a "Person" to narrow the report to one of them.',
				on: ["reports/ReportChoice.tsx"],
			},
			{
				text: 'Choose "Export as CSV" under the totals to download the entries the report lists.',
				on: ["routes/app/reports.tsx"],
			},
		],
		notes: [
			{
				text: "A member sees their own time. A person who manages others sees as much more as their role allows.",
			},
			{ text: "A CSV file opens in any spreadsheet." },
		],
	},
	{
		slug: "inviting-a-person",
		title: "Inviting a person",
		summary: "Bring a colleague into your organisation by a link sent to their email address.",
		flow: 6,
		who: "For owners and admins.",
		steps: [
			{
				text: 'Open "Team" and choose "Invitations".',
				on: [NAVIGATION, TEAM_TABS],
			},
			{ text: 'Press "Invite a person".', on: [INVITATIONS] },
			{
				text: 'Type their "Email address", choose their "Role" and press "Send invitation".',
				on: [INVITATIONS, "routes/app/RoleChoice.tsx"],
			},
			{
				text: 'They get an email with a link. It works once, for that address, for 7 days. They open it, sign in with a code and press "Join".',
				on: ["routes/invitations.$id.tsx"],
			},
		],
		notes: [
			{
				text: "An invitation that is not yet accepted holds a seat on your plan, as a member does.",
			},
			{
				text: "An invitation cannot be sent a second time. Cancel it on the same page and send a new one.",
			},
		],
	},
];

/** How to free a seat, which is the same whether or not paying for a plan is open. */
const FREE_A_SEAT: HelpLine = {
	text: 'To free a seat, open "Team". Under "Invitations", cancel an invitation nobody has accepted. Under "Members", press "Actions" beside a person and choose "Remove from organisation".',
	on: [NAVIGATION, TEAM_TABS, "routes/app/members.tsx"],
};

/** Leaving, closing an organisation and deleting an account: the same in both states. */
const LEAVING: readonly HelpLine[] = [
	{
		text: 'To leave an organisation yourself, open the menu under your initials, choose "Account settings" and press "Leave organisation" at the foot of the page. Your account stays.',
		on: ["shell/ProfileMenu.tsx", "routes/app/account.tsx"],
	},
	{
		text: 'To close an organisation for everybody, an owner opens "Workspace settings" and presses "Delete organisation" at the foot of the page.',
		on: [NAVIGATION, SETTINGS],
	},
	{
		text: 'A sheet asks for the "Organisation name". Type it exactly as it is shown and press "Delete organisation". This cannot be undone.',
		on: [SETTINGS],
	},
	{
		text: "To have your account deleted, write to {privacy} from the address you sign in with.",
	},
];

/**
 * What an owner asks about plans where paying for one is open on the
 * deployment (`paymentOpen` in ~/lib/deployment): the same three addresses as
 * `PAYING_CLOSED` has, saying what Workspace settings' Plan then does.
 */
const PAYING_OPEN: readonly HelpTopic[] = [
	{
		slug: "choosing-a-plan",
		title: "Choosing a plan",
		summary:
			"Which plan your organisation is on, how its trial runs, and how an owner chooses a plan and pays for it.",
		who: "For owners.",
		steps: [
			{
				text: 'Open "Workspace settings" and find "Plan". Under "Your plan" you read the plan your organisation is on, how many of its seats are used and when a trial ends.',
				on: [NAVIGATION, SETTINGS],
			},
			{ text: 'Press "Choose a plan".', on: [PAYMENT] },
			{
				text: 'Choose a "Plan", and whether it is "Billed" monthly or yearly. The sheet says what each costs, and the day before which nothing is charged.',
				on: [PAYMENT],
			},
			{
				text: 'Press "Continue to payment". You pay by card on Stripe\'s page, and come back to "Workspace settings".',
				on: [PAYMENT, NAVIGATION],
			},
			{
				text: 'Back under "Your plan", the plan now says how it is billed and the day of its first or next invoice.',
				on: [SETTINGS],
			},
		],
		notes: [
			{
				text: `A new organisation tries ${PLAN_DETAILS[TRIAL_PLAN].label} for ${TRIAL_DAYS} days, and no card is asked for. Without a paid plan it is then on ${PLAN_DETAILS.free.label}, with ${PLAN_DETAILS.free.seats} seats, and nothing it holds is deleted.`,
			},
			{
				text: "A plan starts with one seat for each person the organisation holds on the day it is chosen. You can add more afterwards.",
			},
			{
				text: `Each organisation is told at least ${NOTICE_DAYS} days before its first charge: one that chooses a plan sooner pays nothing until those days have passed.`,
			},
			{
				text: "An organisation that was here before payment opened cannot choose a plan at once. Until it can, the same place says from which day.",
			},
			{
				text: "Only an owner is shown the button. An admin reads how the plan stands. Every plan has every part of Timesifier, and the prices are on the {pricing} page.",
			},
		],
	},
	{
		slug: "changing-seats",
		title: "Changing seats",
		summary:
			"How many people your plan holds, how to free a seat, and how an owner pays for more or fewer of them.",
		who: "For owners.",
		steps: [
			{
				text: 'Open "Workspace settings" and find "Plan". It says how many seats are used, and how many the plan has.',
				on: [NAVIGATION, SETTINGS],
			},
			{
				text: 'Press "Change seats", type the number you want under "Seats" and press "Change seats" in the sheet. The page then says how many seats the plan pays for, and what the next invoice will carry.',
				on: [PAYMENT],
			},
			FREE_A_SEAT,
		],
		notes: [
			{ text: "Each member holds a seat, and so does each invitation not yet accepted." },
			{
				text: "The button is there once the organisation pays for a plan. Before that, choosing a plan sets its seats.",
			},
			{
				text: "Each seat is charged at the plan's price. A seat added part way through a period is charged for the days left, on the next invoice.",
			},
			{
				text: "A plan cannot have fewer seats than the people who hold one now. Free a seat first.",
			},
			{
				text: "When every seat is taken, no further invitation can be sent until a seat is free or the plan has more.",
			},
		],
	},
	{
		slug: "cancelling",
		title: "Cancelling",
		summary:
			"How an owner stops paying for a plan, and how to leave an organisation or close one for everybody.",
		steps: [
			{
				text: 'To stop paying, an owner opens "Workspace settings", finds "Plan" and presses "Manage payment".',
				on: [NAVIGATION, SETTINGS, PAYMENT],
			},
			{
				text: 'Press "Continue to Stripe". Stripe\'s page shows your invoices and your card. Open your plan there and cancel it: Stripe names the day until which the plan stays.',
				on: [PAYMENT],
			},
			{
				text: `Come back from Stripe's page. Once Timesifier has heard from Stripe, the plan says the day it ends. The organisation is then on ${PLAN_DETAILS.free.label}, and nothing is deleted.`,
			},
			...LEAVING,
		],
		notes: [
			{
				text: "Deleting an organisation that pays for a plan ends the plan too. Its subscription is cancelled at once, and nothing more is charged. What was already paid for the period it was in is not refunded.",
			},
			{
				text: "The button is there once the organisation has chosen a plan. An organisation that has never paid has nothing to cancel.",
			},
			{
				text: "An organisation's only owner cannot leave it. Make somebody else an owner first, or delete the organisation.",
			},
			{ text: "Take a copy of your data before you delete anything. The topic on data says how." },
		],
	},
];

/** The same three where paying for a plan is closed, as every deployment starts: each says so. */
const PAYING_CLOSED: readonly HelpTopic[] = [
	{
		slug: "choosing-a-plan",
		title: "Choosing a plan",
		summary: "Which plan your organisation is on today, and how to ask for another one.",
		who: "For owners and admins.",
		steps: [
			{
				text: 'Open "Workspace settings" and find "Plan".',
				on: [NAVIGATION, SETTINGS],
			},
			{
				text: 'Under "Your plan" you read the plan your organisation is on and how many of its seats are used.',
				on: [SETTINGS],
			},
			{
				text: "Plans are set by Timesifier for now. To move to another plan, write to {support} from an owner's address and name your organisation.",
			},
		],
		notes: [
			{
				text: `A new organisation is on ${PLAN_DETAILS.free.label}, with ${PLAN_DETAILS.free.seats} seats. Every plan has every part of Timesifier: the plans differ only in the people they hold.`,
			},
			{
				text: `Timesifier is free until payment opens, and no card is asked for. Each organisation is told at least ${NOTICE_DAYS} days before its first charge. The prices are on the {pricing} page.`,
			},
		],
	},
	{
		slug: "changing-seats",
		title: "Changing seats",
		summary:
			"How many people your plan holds, how to free a seat, and how to ask for more of them.",
		who: "For owners and admins.",
		steps: [
			{
				text: 'Open "Workspace settings" and find "Plan". It says how many seats are used, and how many the plan has.',
				on: [NAVIGATION, SETTINGS],
			},
			FREE_A_SEAT,
			{
				text: "To hold more people, write to {support} from an owner's address, and say how many seats you need.",
			},
		],
		notes: [
			{ text: "Each member holds a seat, and so does each invitation not yet accepted." },
			{
				text: "When every seat is taken, no further invitation can be sent until a seat is free.",
			},
		],
	},
	{
		slug: "cancelling",
		title: "Cancelling",
		summary:
			"Nothing is charged today, so there is no payment to cancel. How to leave an organisation, or close one for everybody.",
		steps: LEAVING,
		notes: [
			{
				text: "An organisation's only owner cannot leave it. Make somebody else an owner first, or delete the organisation.",
			},
			{ text: "Take a copy of your data before you delete anything. The topic on data says how." },
		],
	},
];

/** What happens to data: the same in both states. */
const YOUR_DATA: HelpTopic = {
	slug: "your-data",
	title: "What happens to your data",
	summary:
		"What stays and what goes when a trial ends, when a person leaves and when an organisation is deleted, and how to take a copy first.",
	steps: [
		{
			text: 'An owner takes a copy of everything: open "Workspace settings", find "Plan", choose "Export everything" and confirm on the page it opens. It makes one ZIP file of all the organisation holds, kept for 7 days.',
			on: [NAVIGATION, SETTINGS],
		},
		{
			text: 'Anybody takes a copy of their own: choose "Account settings" in the menu under your initials, then "Download my data".',
			on: ["shell/ProfileMenu.tsx", "routes/app/account.tsx"],
		},
		{
			text: 'A report\'s entries download from "Reports", with "Export as CSV".',
			on: [NAVIGATION, "routes/app/reports.tsx"],
		},
	],
	notes: [
		{
			text: `When a trial ends, the organisation is on ${PLAN_DETAILS.free.label}. Nothing is deleted, and its time stays where it is.`,
		},
		{
			text: "When a person leaves an organisation, or is removed from it, the time and expenses they recorded stay with the organisation.",
		},
		{
			text: "When an owner deletes an organisation, everything in it goes with it, for everybody, and it cannot be brought back.",
		},
		{
			text: "The {privacy notice} says what is stored, who sees it, where and for how long. The {terms} say whose it is.",
		},
	],
};

/**
 * The topics in the two groups `/help` lists them in, for a deployment where
 * paying for a plan is open or closed (`paymentOpen` in ~/lib/deployment). The
 * pages read the deployment's setting, never a session: everybody is shown
 * the same.
 */
export function helpGroups(paymentOpen: boolean) {
	return [
		{
			id: "using",
			title: "Using Timesifier",
			lead: "What most people do in their first week, a step at a time.",
			topics: USING,
		},
		{
			id: "paying",
			title: "Plans and paying",
			lead: paymentOpen
				? "How an organisation chooses a plan, pays for it and stops paying."
				: "Timesifier is free until payment opens. These say how plans stand today.",
			topics: [...(paymentOpen ? PAYING_OPEN : PAYING_CLOSED), YOUR_DATA],
		},
	] as const;
}

/** Every topic, in the order `/help` lists them. */
export function helpTopics(paymentOpen: boolean): readonly HelpTopic[] {
	return helpGroups(paymentOpen).flatMap(({ topics }) => topics);
}

/** The topics' addresses below `/help`, which are the same in both states. */
export const HELP_TOPIC_SLUGS: readonly string[] = helpTopics(false).map(({ slug }) => slug);

/** The address of one topic's page. */
export function helpTopicPath(slug: string): string {
	return `${HELP_PATH}/${slug}`;
}

/** What a person reporting a problem is asked to say, so that one message is enough. */
export const REPORT_INCLUDE: readonly HelpLine[] = [
	{ text: "The address of the page you were on, copied from the top of your browser." },
	{ text: "What you did, what you expected, and what happened instead." },
	{ text: "The words of any message the page showed you." },
	{ text: "The day and the time it happened, and your organisation's name." },
	{ text: "Your browser, and whether you were on a phone or a computer." },
];

/** What nobody at the company needs, and no message should hold. */
export const REPORT_NEVER: readonly HelpLine[] = [
	{ text: "A password of any kind. Timesifier has none, and we never ask for one." },
	{ text: "A sign-in code, even one that has expired. We never ask for those either." },
	{
		text: "Other people's personal data: a screenshot of a colleague's timesheet, pay, leave or address. Describe it in words.",
	},
];

/** Where two kinds of message go instead of the support address, and what an owner may grant. */
export const REPORT_ELSEWHERE: readonly HelpLine[] = [
	{ text: "A security weakness you have found goes to {security}." },
	{ text: "A request about your personal data goes to {privacy}." },
	{
		text: 'We cannot read your organisation unless one of its owners lets us. If we need to look, we ask an owner to grant it under "Support access", in "Workspace settings".',
		on: [SETTINGS, NAVIGATION],
	},
];
