// The destinations of the application shell: the one list that the routes
// (app/routes.ts), the navigation, the direction of a route change, the check
// of who may open which (app/routes/app/organisation.tsx) and the browser tests
// all read. Nothing else writes one of these paths.
//
// Every destination belongs to an organisation, and the organisation is in the
// address: `/app/<slug>` is Timesheet, `/app/<slug>/reports` is Reports. A
// destination's address is therefore a function of the slug.
//
// The list is `docs/navigation.md`, "The navigation, top to bottom": each
// destination sits under a heading or under none, and is shown to the people
// its audience names. A person who is not shown a destination gets 404 at its
// address and at every address below it.
//
// This module imports nothing, so the route config (Node) and the browser tests
// (Playwright) can read it as well as the application.

/** Where the shell is mounted. An organisation's slug comes after it. */
export const APP_PATH = "/app";

/** What follows `/app` in the address of the page that creates an organisation: a word no slug can be. */
export const NEW_ORGANISATION_SEGMENT = "new";
export const NEW_ORGANISATION_PATH = `${APP_PATH}/${NEW_ORGANISATION_SEGMENT}`;

/** The name of the route parameter that holds the organisation's slug. */
export const ORGANISATION_PARAM = "organisation";

/**
 * The query on the address a person arrives at straight after creating their
 * first organisation. Timesheet marks the moment once and takes it off the address.
 */
export const WELCOME_PARAM = "welcome";

/** The headings the navigation groups its links under, in their order. */
export const HEADINGS = ["Track", "Organize", "Bill", "Review"] as const;
export type Heading = (typeof HEADINGS)[number];

/**
 * Who is shown a destination. `everyone` is every member of the organisation;
 * `managers` adds, to owners and admins, a person who manages at least one
 * team (TS-038); `administrators` is owners and admins alone; `finance` is
 * owners, admins and Finance (TS-064); `oversight` is owners, admins, Finance
 * and a person who manages a team; `approvers` adds, to `managers`, a
 * delivery manager of a project, who approves its time (TS-117).
 */
export type Audience =
	| "everyone"
	| "managers"
	| "approvers"
	| "administrators"
	| "finance"
	| "oversight";

const LIST = [
	{ id: "timesheet", label: "Timesheet", segment: "", heading: "Track", audience: "everyone" },
	{
		id: "time-off",
		label: "Time off",
		segment: "time-off",
		heading: "Track",
		audience: "everyone",
	},
	{
		id: "expenses",
		label: "Expenses",
		segment: "expenses",
		heading: "Track",
		audience: "everyone",
	},
	{ id: "team", label: "Team", segment: "team", heading: "Organize", audience: "managers" },
	{
		id: "clients",
		label: "Clients",
		segment: "clients",
		heading: "Organize",
		audience: "finance",
		// Hidden for everyone when the organisation turns Clients off (TS-048).
		needsClients: true,
	},
	{
		id: "projects",
		label: "Projects",
		segment: "projects",
		heading: "Organize",
		audience: "everyone",
	},
	{
		id: "tasks",
		label: "Tasks",
		segment: "tasks",
		heading: "Organize",
		audience: "administrators",
	},
	{
		id: "invoices",
		label: "Invoices",
		segment: "invoices",
		heading: "Bill",
		audience: "finance",
		// Hidden under Internal work while there is none (TS-115a).
		needsBilling: true,
	},
	{
		id: "estimates",
		label: "Estimates",
		segment: "estimates",
		heading: "Bill",
		audience: "finance",
		needsBilling: true,
	},
	{
		id: "approvals",
		label: "Approvals",
		segment: "approvals",
		heading: "Review",
		audience: "approvers",
	},
	{ id: "reports", label: "Reports", segment: "reports", heading: "Review", audience: "everyone" },
	{
		id: "dashboards",
		label: "Dashboards",
		segment: "dashboards",
		heading: "Review",
		audience: "oversight",
	},
	{
		id: "activity",
		label: "Activity log",
		segment: "activity",
		heading: "Review",
		audience: "oversight",
	},
	{
		id: "integrations",
		label: "Integrations",
		segment: "integrations",
		heading: null,
		audience: "administrators",
	},
	{
		id: "settings",
		label: "Workspace settings",
		// Shorter in the bar under 600px, should it ever stand there (TS-061).
		barLabel: "Settings",
		segment: "settings",
		heading: null,
		audience: "administrators",
	},
] as const;

export type DestinationId = (typeof LIST)[number]["id"];

export interface Destination {
	/** Also the name of its route module: `routes/app/<id>.tsx`. */
	id: DestinationId;
	/** Its link's words. Its page's heading and title say the same. */
	label: string;
	/** What follows the organisation in its address; empty for the destination the organisation's own address shows. */
	segment: string;
	/** The heading its link sits under in the navigation, or null for none. */
	heading: Heading | null;
	audience: Audience;
	/** Whether it is shown only while the organisation has clients: hidden under Internal work (TS-115a). */
	needsClients?: boolean;
	/**
	 * Whether it is shown only while the organisation bills: it has clients, or,
	 * under Internal work, still holds an invoice or an estimate, which stays
	 * reachable (TS-115a, decision 67).
	 */
	needsBilling?: boolean;
	/** The shorter words its link shows in the bar under 600px; its label is still what is read out. */
	barLabel?: string;
}

/** In the order they are shown: a later one is "forward" of an earlier one. */
export const destinations: readonly Destination[] = LIST;

/** The destination with this id. */
export function destination(id: DestinationId): Destination {
	const found = destinations.find((candidate) => candidate.id === id);
	if (!found) throw new Error(`No destination is called ${id}.`);
	return found;
}

/** The destination's label in the organisation's words: Projects is its term under Internal work (TS-115a, `termsOf`). */
export function destinationLabel(each: Destination, terms: { Projects: string }): string {
	return each.id === "projects" ? terms.Projects : each.label;
}

/** What decides which destinations a person is shown in one organisation. */
export interface Viewer {
	role: "owner" | "admin" | "finance" | "member";
	/** Whether they manage at least one of the organisation's teams. */
	managesTeams: boolean;
	/** Whether they are, or have been, a delivery manager of a project (TS-117). */
	leadsProjects: boolean;
	/** Whether the organisation has clients: it does not work internally (`hasClients`). */
	clientsEnabled: boolean;
	/** Whether it has clients or holds any invoice or estimate: Invoices and Estimates are there (`keepsBilling`). */
	keepsBilling: boolean;
}

/** Whether `viewer` is shown the destination `id`, and so may open it and every page below it. */
export function canSee(viewer: Viewer, id: DestinationId): boolean {
	const { audience, needsClients, needsBilling } = destination(id);
	if (needsClients && !viewer.clientsEnabled) return false;
	if (needsBilling && !viewer.keepsBilling) return false;
	const administrator = viewer.role === "owner" || viewer.role === "admin";
	const finance = administrator || viewer.role === "finance";
	switch (audience) {
		case "everyone":
			return true;
		case "managers":
			return administrator || viewer.managesTeams;
		case "approvers":
			return administrator || viewer.managesTeams || viewer.leadsProjects;
		case "administrators":
			return administrator;
		case "finance":
			return finance;
		case "oversight":
			return finance || viewer.managesTeams;
	}
}

/** The ids of the destinations `viewer` is shown, in the list's order. */
export function visibleDestinations(viewer: Viewer): DestinationId[] {
	return destinations.filter(({ id }) => canSee(viewer, id)).map(({ id }) => id);
}

/** A heading of the navigation and the links under it, or the links under no heading. */
export interface NavigationGroup {
	heading: Heading | null;
	destinations: Destination[];
}

/**
 * The navigation as drawn for a person shown `visible`: each heading with
 * the links under it, in the list's order. A heading with no link shown is
 * left out, so a member sees Track, Organize and Review, and no Bill.
 */
export function navigationGroups(visible: readonly DestinationId[]): NavigationGroup[] {
	const groups: NavigationGroup[] = [];
	for (const each of destinations) {
		if (!visible.includes(each.id)) continue;
		const last = groups.at(-1);
		if (last && last.heading === each.heading) last.destinations.push(each);
		else groups.push({ heading: each.heading, destinations: [each] });
	}
	return groups;
}

/**
 * The destinations the bar under 600px keeps for everyone who is shown them,
 * in this order: what a person opens most from a phone (docs/navigation.md,
 * "The navigation under 600px").
 */
export const BAR: readonly DestinationId[] = ["timesheet", "time-off", "expenses", "projects"];

/** The navigation under 600px: the links in the bar, and what "More" holds, under their headings. */
export interface CompactNavigation {
	bar: DestinationId[];
	more: NavigationGroup[];
}

/**
 * Splits what a person is shown between the bar and "More". The bar holds the
 * destinations of `BAR` that the person is shown; More holds the rest. A More
 * that would hold one destination holds none: that one sits in the bar, so a
 * member, shown four or five, has every link in the bar and no More.
 */
export function compactNavigation(visible: readonly DestinationId[]): CompactNavigation {
	const bar = visible.filter((id) => BAR.includes(id));
	const rest = visible.filter((id) => !BAR.includes(id));
	if (rest.length <= 1) return { bar: [...visible], more: [] };
	return { bar, more: navigationGroups(rest) };
}

/** The address of the organisation with this slug, which is also the address of its first destination. */
export function organisationPath(slug: string): string {
	return `${APP_PATH}/${slug}`;
}

/** The address of a destination in the organisation with this slug. */
export function destinationPath(slug: string, id: DestinationId): string {
	const { segment } = destination(id);
	return segment ? `${organisationPath(slug)}/${segment}` : organisationPath(slug);
}

/** What follows the organisation in the address of its members: a page of Team. */
export const MEMBERS_SEGMENT = `${destination("team").segment}/members`;
/** What follows the organisation in the address of its invitations: a page of Team. */
export const INVITATIONS_SEGMENT = `${destination("team").segment}/invitations`;
/** What follows the organisation in the address of the people import (TS-108): below Invitations, for owners and admins. */
export const PEOPLE_IMPORT_SEGMENT = `${INVITATIONS_SEGMENT}/import`;
/**
 * What follows the organisation in the address of Team › Allocation (TS-116):
 * a page of Team that a delivery manager or a client's account manager opens
 * too, who is not shown Team; the page decides who sees what.
 */
export const ALLOCATION_SEGMENT = `${destination("team").segment}/allocation`;

/** The address of Team › Allocation of the organisation with this slug. */
export function allocationPath(slug: string): string {
	return `${organisationPath(slug)}/${ALLOCATION_SEGMENT}`;
}

/**
 * What follows the organisation in the address of Team › Calendar (TS-041):
 * a page of Team, for whoever is shown Team.
 */
export const TEAM_CALENDAR_SEGMENT = `${destination("team").segment}/calendar`;

/**
 * The address of Team › Calendar: the week or the month that holds `date`, or
 * today when there is none, of one team or of everyone the viewer sees. A
 * default is left out, so each view has one address.
 */
export function teamCalendarPath(
	slug: string,
	{
		scale = "week",
		date,
		team,
		page = 1,
	}: {
		scale?: "week" | "month";
		date?: string | null;
		team?: string | null;
		page?: number;
	} = {},
): string {
	const query = new URLSearchParams();
	if (scale !== "week") query.set("scale", scale);
	if (date) query.set("date", date);
	if (team) query.set("team", team);
	if (page > 1) query.set("page", String(page));
	const path = `${organisationPath(slug)}/${TEAM_CALENDAR_SEGMENT}`;
	return query.size === 0 ? path : `${path}?${query}`;
}

/** What follows the organisation in the address of its work schedules (TS-097): a page of Workspace settings, for owners and admins. */
export const SCHEDULES_SEGMENT = `${destination("settings").segment}/schedules`;

/** The address of the work schedules page of the organisation with this slug. */
export function schedulesPath(slug: string): string {
	return `${organisationPath(slug)}/${SCHEDULES_SEGMENT}`;
}

/**
 * What follows the organisation in the address of its sites (TS-140): a page
 * of Workspace settings, there only while the organisation works at sites.
 * Owners and admins change sites on it; a person who manages a team opens it
 * too, to set their people's home sites, and the layout lets them through to
 * it alone.
 */
export const SITES_SEGMENT = `${destination("settings").segment}/sites`;

/** The address of the sites page of the organisation with this slug. */
export function sitesPath(slug: string): string {
	return `${organisationPath(slug)}/${SITES_SEGMENT}`;
}

/** What follows the organisation in the address of Settings › Sign-in (TS-104): a page of Workspace settings, for owners and admins. */
export const SIGN_IN_SETTINGS_SEGMENT = `${destination("settings").segment}/sign-in`;

/** The address of Settings › Sign-in of the organisation with this slug. */
export function signInSettingsPath(slug: string): string {
	return `${organisationPath(slug)}/${SIGN_IN_SETTINGS_SEGMENT}`;
}

/** The address of the members page of the organisation with this slug. */
export function membersPath(slug: string): string {
	return `${organisationPath(slug)}/${MEMBERS_SEGMENT}`;
}

/**
 * Clock (TS-143a): where a person who clocks in and out does so. It is no
 * destination: the timer's control at the top of the navigation leads to it,
 * in the place of Track time, for a person who clocks; nobody else is shown
 * a way to it, and where the organisation does not clock it answers 404.
 */
export const CLOCK_SEGMENT = "clock";

/** The address of Clock in the organisation with this slug. */
export function clockPath(slug: string): string {
	return `${organisationPath(slug)}/${CLOCK_SEGMENT}`;
}

/** The address of the invitations page of the organisation with this slug. */
export function invitationsPath(slug: string): string {
	return `${organisationPath(slug)}/${INVITATIONS_SEGMENT}`;
}

/** The address of the people import of the organisation with this slug, at one import if given. */
export function peopleImportPath(slug: string, importId?: string): string {
	const path = `${organisationPath(slug)}/${PEOPLE_IMPORT_SEGMENT}`;
	return importId ? `${path}?${new URLSearchParams({ import: importId })}` : path;
}

/** The address parameter that names the person of a contract page. */
export const CONTRACT_PERSON_PARAM = "person";

/**
 * What follows the organisation in the address of a person's contracts
 * (TS-098a): a page of Team, which Finance also reads, as it reads pay. The
 * page decides who sees it; the layout lets Finance through to it alone.
 */
export const CONTRACT_SEGMENT = `${destination("team").segment}/people/:${CONTRACT_PERSON_PARAM}/contract`;

/** The address of `personId`'s contracts in the organisation with this slug. */
export function contractPath(slug: string, personId: string): string {
	return `${organisationPath(slug)}/${destination("team").segment}/people/${encodeURIComponent(personId)}/contract`;
}

/**
 * What follows the organisation in the address the Give and Change sheets read
 * their balance preview from: a read of its own, beside the page, so that
 * asking it is no submission and the page is not read again after it.
 */
export const CONTRACT_PREVIEW_SEGMENT = `${CONTRACT_SEGMENT}/preview`;

/** The address of the balance preview for `personId`'s contracts, with the sheet's fields as its query. */
export function contractPreviewPath(
	slug: string,
	personId: string,
	fields: URLSearchParams,
): string {
	return `${contractPath(slug, personId)}/preview?${fields}`;
}

/**
 * What follows the organisation in the address of My account: the person's
 * own name, colour scheme, sign-out and leaving. It is a utility item, not a
 * destination: every member opens it, and the navigation has no link to it.
 */
export const ACCOUNT_SEGMENT = "account";

/** The address of My account in the organisation with this slug. */
export function accountPath(slug: string): string {
	return `${organisationPath(slug)}/${ACCOUNT_SEGMENT}`;
}

/**
 * Addresses that have moved, by what follows the organisation: each answers
 * with a redirect to its new place. They belong to no destination.
 */
export const MOVED: Readonly<Record<string, string>> = {
	"settings/members": MEMBERS_SEGMENT,
};

/**
 * The position in the list of the destination a path belongs to in the
 * organisation with this slug, or -1 when it belongs to none. A page below a
 * destination, such as the members under Team, belongs to it. Pass
 * `:organisation` as the slug to ask about a route's pattern.
 */
export function destinationIndex(slug: string, pathname: string): number {
	const home = organisationPath(slug);
	const path = pathname.replace(/\/+$/, "");
	if (path !== home && !path.startsWith(`${home}/`)) return -1;

	const below = path.slice(home.length + 1);
	if (Object.hasOwn(MOVED, below)) return -1;
	return destinations.findIndex(({ segment }) =>
		segment === "" ? below === "" : below === segment || below.startsWith(`${segment}/`),
	);
}
