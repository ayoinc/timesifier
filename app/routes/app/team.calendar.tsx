import { data } from "react-router";

import { membershipContext, notFound } from "~/organisations/membership.server";
import { destination } from "~/shell/destinations";
import { PageHeading, PageLead } from "~/shell/PageHeading";
import { teamCalendarQuery } from "~/teams/calendar";
import { teamCalendar } from "~/teams/calendar.server";
import { TeamCalendar } from "~/teams/TeamCalendar";
import { TeamTabs } from "~/teams/TeamTabs";
import * as clock from "~/time/clock";

import type { Route } from "./+types/team.calendar";
import { useOrganisation } from "./useOrganisation";

// Team › Calendar (TS-041): each person the viewer may see, by day, over a
// week or a month: their tracked time, and what the day is for them. Owners
// and admins see everyone; a manager the people of the teams they manage; a
// member, and Finance who manage no team, get the 404 of Team from the
// organisation's layout before anything here is read. The address holds the
// scale, the day, the team and the page (`app/teams/calendar.ts`); one it
// cannot read answers 400, and a team the viewer may not see 404. There is
// nothing to change here, so there is no action.

const { label } = destination("team");

export function meta() {
	return [{ title: `Calendar · ${label} · Timesifier` }];
}

// `url` is the page's own address: a move between pages asks at `.data` with
// the router's `_routes`, which `request.url` still holds.
export async function loader({ url, context }: Route.LoaderArgs) {
	const query = teamCalendarQuery(url.searchParams);
	if (!query) throw data("Bad Request", { status: 400 });
	const view = await teamCalendar(context.get(membershipContext), query, clock.now());
	if (!view) throw notFound();
	return view;
}

export default function TeamCalendarPage({ loaderData }: Route.ComponentProps) {
	const organisation = useOrganisation();
	return (
		<>
			<PageHeading>{label}</PageHeading>
			<PageLead>
				Each person's time by day, with their leave, public holidays and days they do not work.
			</PageLead>
			<TeamTabs slug={organisation.slug} current="calendar" />
			<TeamCalendar data={loaderData} slug={organisation.slug} />
		</>
	);
}
