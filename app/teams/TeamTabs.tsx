import { LinkTabs } from "~/components/LinkTabs";
import {
	allocationPath,
	destinationPath,
	invitationsPath,
	membersPath,
	teamCalendarPath,
} from "~/shell/destinations";

// The pages of Team as a row of tabs (TS-045): This week, Calendar (TS-041),
// Allocation (TS-116), Teams, Members and Invitations. Each is an address of its own, so a tab is a
// link. The row sits under the page's heading and the sentence under it, as
// every page's tabs do, and is drawn as every row of tabs is (TS-091, W20).

export type TeamTab = "week" | "calendar" | "allocation" | "teams" | "members" | "invitations";

/** The address of Team's `tab`. */
export function teamTabPath(slug: string, tab: TeamTab): string {
	switch (tab) {
		case "week":
			return destinationPath(slug, "team");
		case "calendar":
			return teamCalendarPath(slug);
		case "allocation":
			return allocationPath(slug);
		case "teams":
			return `${destinationPath(slug, "team")}?show=teams`;
		case "members":
			return membersPath(slug);
		case "invitations":
			return invitationsPath(slug);
	}
}

const TABS: { id: TeamTab; label: string }[] = [
	{ id: "week", label: "This week" },
	{ id: "calendar", label: "Calendar" },
	{ id: "allocation", label: "Allocation" },
	{ id: "teams", label: "Teams" },
	{ id: "members", label: "Members" },
	{ id: "invitations", label: "Invitations" },
];

export function TeamTabs({ slug, current }: { slug: string; current: TeamTab }) {
	return (
		<div className="mt-6 max-w-200">
			<LinkTabs
				label="Team pages"
				tabs={TABS.map(({ id, label }) => ({ id, to: teamTabPath(slug, id), label }))}
				current={current}
				// Six tabs since Calendar: below 840px they are wider than the page beside the rail.
				wraps="medium"
			/>
		</div>
	);
}
