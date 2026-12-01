import { LinkTabs } from "~/components/LinkTabs";
import {
	allocationPath,
	destinationPath,
	invitationsPath,
	membersPath,
	workingTimePath,
} from "~/shell/destinations";

// The pages of Team as a row of tabs (TS-045): This week, Allocation (TS-116),
// Working time (TS-152), Teams, Members and Invitations. Each is an address
// of its own, so a tab is a link. The row sits under the page's heading and
// the sentence under it, as every page's tabs do, and is drawn as every row
// of tabs is (TS-091, W20).

export type TeamTab = "week" | "allocation" | "working-time" | "teams" | "members" | "invitations";

/** The address of Team's `tab`. */
export function teamTabPath(slug: string, tab: TeamTab): string {
	switch (tab) {
		case "week":
			return destinationPath(slug, "team");
		case "allocation":
			return allocationPath(slug);
		case "working-time":
			return workingTimePath(slug);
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
	{ id: "allocation", label: "Allocation" },
	{ id: "working-time", label: "Working time" },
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
				// Five tabs since Allocation: below 840px they are wider than the page beside the rail.
				wraps="medium"
			/>
		</div>
	);
}
