import { env } from "cloudflare:workers";
import { useState } from "react";
import { Button as AriaButton } from "react-aria-components";
import { Link, type ShouldRevalidateFunctionArgs, useSearchParams } from "react-router";
import * as z from "zod";

import { Button } from "~/components/Button";
import { Checkbox } from "~/components/Checkbox";
import { cx } from "~/components/cx";
import { FilterBar, FilterField } from "~/components/FilterBar";
import { Ledger, LedgerRow, LedgerRows } from "~/components/Ledger";
import { Select } from "~/components/Select";
import { TextField } from "~/components/TextField";
import { organisationScope } from "~/db";
import { CODE_MAX_LENGTH, codedName, codeProblem } from "~/lib/codes";
import { RECORD_NAME_MAX_LENGTH, recordNameProblem } from "~/lib/names";
import { parseRequest } from "~/lib/validate";
import { maySeeRates } from "~/organisations/access";
import { accessOf } from "~/organisations/access.server";
import { membershipContext, notFound } from "~/organisations/membership.server";
import { declined, done } from "~/organisations/outcome.server";
import { NOT_ALLOWED } from "~/organisations/problems";
import { ArchiveTabs } from "~/projects/ArchiveTabs";
import { keptTab, onlyTabChanged, SEARCH_PARAM, searchIn } from "~/projects/projects";
import { destination, destinationPath } from "~/shell/destinations";
import { ACTION_LINK, TEXT_LINK } from "~/shell/links";
import { PageHeading, PageLead } from "~/shell/PageHeading";
import { mayKeep } from "~/shell/revalidation";
import { mayManageSites } from "~/sites/access";
import { SITE_ADDRESS_MAX_LENGTH, SITE_POSTCODE_MAX_LENGTH } from "~/sites/sites";
import {
	changeSite,
	createSite,
	listSites,
	type SiteResult,
	setSiteArchived,
	setSitePeople,
	setSiteProjects,
} from "~/sites/sites.server";
import { peopleOf } from "~/teams/people.server";
import { zoneLabel } from "~/workspace/general";
import { timeZones } from "~/workspace/general.server";
import { inTerms, termsOf } from "~/workspace/work-model";

import type { Route } from "./+types/sites";
import { FormSheet } from "./FormSheet";
import { useOrganisation, useTerms } from "./useOrganisation";

// Workspace settings › Sites (TS-140, attendance.md sections 2.2 and 5): the
// places the organisation's people work at, a list like Clients. It is there
// only while the organisation works at sites: off, the layout answers
// everyone the stranger's 404. Owners and admins add, change, archive and
// restore sites, link each to the projects worked at it, and name the people
// whose home site it is. A person who manages a team opens it too, and sets
// the home sites of the people in their teams and nobody else's; the action
// answers every other form of theirs 403. Nobody else is shown it. A site is
// never deleted: an archived site is offered to no entry, and the entries
// that have it keep it. Nothing here shows money; a site's labour cost is on
// Reports, for owners, admins and Finance.

const settings = destination("settings");
const label = "Sites";

/** The value of the time zone field that means the organisation's own. No zone is called this. */
const ORGANISATION_ZONE = "organisation";

export function meta() {
	return [{ title: `${label} · Timesifier` }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
	const membership = context.get(membershipContext);
	const { organisation, role } = membership;
	const query = searchIn(new URL(request.url).searchParams);
	const scope = organisationScope(env.DB, organisation.id);
	const canManage = mayManageSites(role);
	const [sites, people, access] = await Promise.all([
		listSites(scope, query),
		peopleOf(scope, organisation),
		accessOf(membership),
	]);
	const nameOf = new Map(people.map((person) => [person.id, person.name]));
	// Whose home sites the viewer sets: everyone's for an owner or admin, their teams' people for a manager.
	const theirs = people.filter((person) => canManage || access.managed.has(person.id));
	return {
		sites: sites.map((site) => ({
			...site,
			people: site.people
				.filter((id) => nameOf.has(id))
				.map((id) => ({ id, name: nameOf.get(id) ?? "" }))
				.sort((a, b) => a.name.localeCompare(b.name, "en")),
		})),
		query,
		canManage,
		/** The people whose home sites the viewer may set. */
		people: theirs.map(({ id, name }) => ({ id, name })),
		/** Every project, for the projects' sheet: only for those who link them. */
		projects: canManage
			? (await scope.projects.select())
					.map(({ id, name, code, archivedAt }) => ({
						id,
						name: codedName(code, name),
						archived: archivedAt !== null,
					}))
					.sort((a, b) => a.name.localeCompare(b.name, "en"))
			: [],
		// Only those who may choose a zone are sent the list.
		zones: canManage ? timeZones() : [],
		organisationZone: organisation.timeZone,
		/** Where a site's labour cost is read, for those who see it. */
		costPath: maySeeRates(role)
			? `${destinationPath(organisation.slug, "reports")}?range=this-month&group=site`
			: null,
	};
}

/** Moving between the tabs reads nothing again: the loader sent both lists. */
export function shouldRevalidate({
	currentUrl,
	nextUrl,
	formMethod,
	defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs) {
	if (mayKeep(!formMethod && onlyTabChanged(currentUrl, nextUrl))) return false;
	return defaultShouldRevalidate;
}

const Id = z.string().min(1).max(64);
// Each is checked by the server's own rule, in the server's words; a body is at most 64 KB.
const Typed = z.string().max(2000);
const Ids = z
	.union([Id, z.array(Id).max(5000)])
	.optional()
	.transform((value) => (value === undefined ? [] : Array.isArray(value) ? value : [value]));
const fields = {
	name: Typed,
	code: Typed.optional(),
	address: Typed.optional(),
	postcode: Typed.optional(),
	timeZone: z
		.string()
		.max(64)
		.optional()
		.transform((zone) => (zone === ORGANISATION_ZONE ? "" : zone)),
};

/** The things this page can ask for. A form says which with its `intent`. */
const form = z.discriminatedUnion("intent", [
	z.object({ intent: z.literal("create"), ...fields }),
	z.object({ intent: z.literal("change"), siteId: Id, ...fields }),
	z.object({ intent: z.literal("archive"), siteId: Id }),
	z.object({ intent: z.literal("restore"), siteId: Id }),
	// The projects worked at the site: those ticked.
	z.object({ intent: z.literal("projects"), siteId: Id, projectIds: Ids }),
	// The people whose home site it is: those ticked.
	z.object({ intent: z.literal("people"), siteId: Id, userIds: Ids }),
]);

/**
 * Changes the sites of the organisation in the address. Owners and admins do
 * all of it. A person who manages a team sets their own people's home sites
 * and nothing else: any other form of theirs is answered 403. A site of
 * another organisation is no site here, so it answers 404 and nothing changes.
 */
export async function action({ request, context }: Route.ActionArgs) {
	const input = await parseRequest(request, form);
	const membership = context.get(membershipContext);
	const { organisation, user, role } = membership;
	const scope = organisationScope(env.DB, organisation.id);
	const canManage = mayManageSites(role);
	if (input.intent === "people") {
		// A manager's ticks reach the people in their teams alone; everyone else's home site stays as it is.
		const only = canManage ? undefined : (await accessOf(membership)).managed;
		if (only !== undefined && only.size === 0) return declined(NOT_ALLOWED, 403);
		const set = await setSitePeople(scope, user.id, input.siteId, input.userIds, only);
		if (set === null) throw notFound();
		if (!set.ok) return declined(set.problem, only === undefined ? 400 : 403);
		const count = "count" in set ? set.count : 0;
		return done(
			count === 0
				? `${set.name} is nobody's home site.`
				: `${set.name} is the home site of ${count === 1 ? "1 person" : `${count} people`}.`,
		);
	}
	if (!canManage) return declined(NOT_ALLOWED, 403);
	switch (input.intent) {
		case "create":
			return answer(await createSite(scope, user.id, input), (name) => `Site added: ${name}.`);
		case "change":
			return answer(
				await changeSite(scope, user.id, input.siteId, input),
				(name) => `Site saved: ${name}.`,
			);
		case "archive":
			return answer(
				await setSiteArchived(scope, user.id, input.siteId, true),
				(name) => `${name} is archived. Its time keeps it, and no new time is offered it.`,
			);
		case "restore":
			return answer(
				await setSiteArchived(scope, user.id, input.siteId, false),
				(name) => `${name} is restored. Time can be recorded at it again.`,
			);
		case "projects": {
			const set = await setSiteProjects(scope, user.id, input.siteId, input.projectIds);
			if (set === null) throw notFound();
			if (!set.ok) return declined(set.problem);
			const count = "count" in set ? set.count : 0;
			return done(
				inTerms(
					count === 0
						? `No project is worked at ${set.name}.`
						: count === 1
							? `1 project is worked at ${set.name}.`
							: `${count} projects are worked at ${set.name}.`,
					termsOf(organisation.workModel, organisation.internalTerm),
				),
			);
		}
	}
}

/** What the page is told: what was done, why nothing was, or 404 for a site that is not here. */
function answer(result: SiteResult, said: (name: string) => string) {
	if (result === null) throw notFound();
	return result.ok ? done(said(result.name)) : declined(result.problem);
}

type Site = Route.ComponentProps["loaderData"]["sites"][number];

/** The sheets of this page. One is open at a time. */
type Task = "create" | "change" | "archive" | "restore" | "projects" | "people";

export default function Sites({ loaderData }: Route.ComponentProps) {
	const { sites, query, canManage, people } = loaderData;
	const organisation = useOrganisation();
	const terms = useTerms();
	const [task, setTask] = useState<Task | null>(null);
	// Which site the open sheet is about. Kept after it closes, so the sheet
	// goes on saying the same thing while it leaves.
	const [site, setSite] = useState<Site | null>(null);
	const [said, setSaid] = useState<string | null>(null);
	const close = () => setTask(null);
	const [search] = useSearchParams();
	const open = (to: Task, of: Site | null) => {
		setSite(of);
		setTask(to);
	};

	const create = canManage ? <Button onPress={() => open("create", null)}>Add site</Button> : null;
	const zoneOptions = [
		{
			id: ORGANISATION_ZONE,
			label: `The organisation's (${zoneLabel(loaderData.organisationZone)})`,
		},
		...loaderData.zones.map((zone) => ({ id: zone, label: zoneLabel(zone) })),
	];
	/** A site's fields, the same in the sheet that adds one and the sheet that changes one. */
	const siteFields = (of: Site | null) => (
		<>
			<TextField
				key={`name-${of?.id}`}
				label="Site name"
				name="name"
				defaultValue={of?.name}
				autoComplete="off"
				autoFocus
				isRequired
				maxLength={RECORD_NAME_MAX_LENGTH}
				validate={recordNameProblem}
			/>
			<TextField
				key={`code-${of?.id}`}
				label="Code"
				name="code"
				defaultValue={of?.code ?? ""}
				autoComplete="off"
				maxLength={CODE_MAX_LENGTH}
				validate={codeProblem}
				description="Optional, for example LDS. Shown first wherever the site appears."
			/>
			<TextField
				key={`address-${of?.id}`}
				label="Address"
				name="address"
				defaultValue={of?.address ?? ""}
				autoComplete="off"
				maxLength={SITE_ADDRESS_MAX_LENGTH}
				description="Optional."
			/>
			<TextField
				key={`postcode-${of?.id}`}
				label="Postcode"
				name="postcode"
				defaultValue={of?.postcode ?? ""}
				autoComplete="off"
				maxLength={SITE_POSTCODE_MAX_LENGTH}
				description="Optional."
			/>
			<Select
				key={`zone-${of?.id}`}
				label="Time zone"
				name="timeZone"
				options={zoneOptions}
				defaultValue={of?.timeZone ?? ORGANISATION_ZONE}
			/>
		</>
	);

	const rows = (shown: Site[], archived: boolean) =>
		shown.length === 0 ? (
			<p className="border-t border-outline-variant px-4 py-6 text-body-large text-on-surface-variant @sm:px-5">
				{query !== ""
					? `No ${archived ? "archived" : "active"} site has “${query}” in its name or code.`
					: archived
						? "No archived sites. A site that is archived is kept here, with its time, and can be restored."
						: canManage
							? "No active sites. Restore one from Archived, or add one."
							: "No active sites. Owners and admins add and restore them."}
			</p>
		) : (
			// A site's name opens its sheet, which changes it and leads to its
			// projects, its people and Archive or Restore. A manager changes no
			// site, so its name is text and the one thing they do is beside it.
			<LedgerRows label={archived ? "Archived sites" : "Active sites"}>
				{shown.map((each) => (
					<LedgerRow
						key={each.id}
						title={
							canManage ? (
								// React Aria's button presses on key up, as every button that opens a
								// sheet here does, so the sheet's field keeps the focus it is given.
								<AriaButton
									aria-haspopup="dialog"
									className={cx(ACTION_LINK, "cursor-pointer text-start wrap-anywhere")}
									onPress={() => open("change", each)}
								>
									{codedName(each.code, each.name)}
								</AriaButton>
							) : (
								<span className="wrap-anywhere">{codedName(each.code, each.name)}</span>
							)
						}
						detail={
							<span className="wrap-anywhere">
								{[each.address, each.postcode].filter(Boolean).join(", ") || "No address"}
								<span className="block">
									{each.projects.length === 0
										? inTerms("No projects", terms)
										: each.projects
												.map((project) => {
													const named = codedName(project.code, project.name);
													return project.archived ? `${named} (archived)` : named;
												})
												.join(", ")}
								</span>
								<span className="block">
									{each.people.length === 0
										? "Nobody's home site"
										: `Home site of ${each.people.map((person) => person.name).join(", ")}`}
								</span>
							</span>
						}
						action={
							!canManage &&
							!archived &&
							people.length > 0 && (
								<Button
									variant="text"
									aria-label={`Change who works at ${each.name}`}
									onPress={() => open("people", each)}
								>
									Change people
								</Button>
							)
						}
					/>
				))}
			</LedgerRows>
		);

	const active = sites.filter((each) => !each.archived);
	const archived = sites.filter((each) => each.archived);

	return (
		<>
			<PageHeading>{label}</PageHeading>
			<PageLead>
				The places your people work at.{" "}
				{canManage ? (
					<Link to={destinationPath(organisation.slug, "settings")} className={TEXT_LINK}>
						Back to {settings.label}
					</Link>
				) : (
					"You set the home sites of the people in your teams."
				)}
			</PageLead>
			{/* What the last task did. Always here, so what is put in it is read out. */}
			<p role="status" className="mt-4 text-body-medium text-on-surface-variant empty:hidden">
				{said}
			</p>

			<div className="mt-10 max-w-200">
				{sites.length === 0 && query === "" ? (
					<Ledger heading="Sites" note={0}>
						<div className="flex flex-col items-start gap-4 border-t border-outline-variant px-4 py-6 @sm:px-5">
							<h2 className="text-title-large">No sites yet</h2>
							<p className="max-w-160 text-body-large text-on-surface-variant">
								{inTerms(
									"A site is a place people work at: a shop, a ward, a building site. Link a site to the projects worked at it, and their time is recorded there.",
									terms,
								)}
								{canManage ? "" : " Owners and admins add them."}
							</p>
							{create}
						</div>
					</Ledger>
				) : (
					<>
						{create}
						{loaderData.costPath && (
							<Link className={cx(canManage && "ml-4", ACTION_LINK)} to={loaderData.costPath}>
								Labour cost by site
							</Link>
						)}
						<div className="mt-6">
							<FilterBar name="Filter sites" keep={keptTab(search)}>
								<FilterField label="Search sites" param={SEARCH_PARAM} />
							</FilterBar>
						</div>
						<div className="mt-6">
							<ArchiveTabs
								label="Sites"
								active={
									<Ledger heading="Active sites" note={active.length}>
										{rows(active, false)}
									</Ledger>
								}
								archived={
									<Ledger heading="Archived sites" note={archived.length}>
										{rows(archived, true)}
									</Ledger>
								}
							/>
						</div>
					</>
				)}
			</div>

			<FormSheet
				title="Add a site"
				intent="create"
				submitLabel="Add the site"
				isOpen={task === "create"}
				onClose={close}
				onDone={setSaid}
			>
				<p>{inTerms("Then link it to the projects worked at it.", terms)}</p>
				{siteFields(null)}
			</FormSheet>

			<FormSheet
				title={`Change ${site?.name ?? "this site"}`}
				intent="change"
				submitLabel="Save"
				isOpen={task === "change"}
				onClose={close}
				onDone={setSaid}
			>
				<input type="hidden" name="siteId" value={site?.id ?? ""} />
				{siteFields(site)}
				{/* Its projects, its people and archiving each have a sheet of their own, which says what it does. */}
				<div className="flex flex-col items-start gap-2 border-t border-outline-variant pt-4">
					<p className="text-body-medium text-on-surface-variant">
						{inTerms(
							site?.projects.length
								? `Worked at it: ${site.projects.map((project) => codedName(project.code, project.name)).join(", ")}.`
								: "No project is worked at it yet.",
							terms,
						)}
					</p>
					<Button variant="outlined" onPress={() => setTask("projects")}>
						{inTerms("Change projects", terms)}
					</Button>
				</div>
				<div className="flex flex-col items-start gap-2 border-t border-outline-variant pt-4">
					<p className="text-body-medium text-on-surface-variant">
						{site?.people.length
							? `Home site of ${site.people.map((person) => person.name).join(", ")}.`
							: "Nobody's home site yet."}
					</p>
					<Button variant="outlined" onPress={() => setTask("people")}>
						Change people
					</Button>
				</div>
				<div className="flex flex-col items-start gap-2 border-t border-outline-variant pt-4">
					<p className="text-body-medium text-on-surface-variant">
						{site?.archived
							? "Archived. Restore it and time can be recorded at it again."
							: "No longer working there? Archive it; its time keeps it."}
					</p>
					<Button
						variant="outlined"
						onPress={() => setTask(site?.archived ? "restore" : "archive")}
					>
						{site?.archived ? "Restore site" : "Archive site"}
					</Button>
				</div>
			</FormSheet>

			<FormSheet
				title={`Archive ${site?.name ?? "this site"}?`}
				intent="archive"
				submitLabel="Archive site"
				isOpen={task === "archive"}
				onClose={close}
				onDone={setSaid}
			>
				<input type="hidden" name="siteId" value={site?.id ?? ""} />
				<p>
					It moves to Archived and no new time can be recorded at it. The time already recorded
					there keeps it, and stays in every report. Nothing is deleted.
				</p>
			</FormSheet>

			<FormSheet
				title={`Restore ${site?.name ?? "this site"}?`}
				intent="restore"
				submitLabel="Restore site"
				isOpen={task === "restore"}
				onClose={close}
				onDone={setSaid}
			>
				<input type="hidden" name="siteId" value={site?.id ?? ""} />
				<p>It moves back to Active and time can be recorded at it again.</p>
			</FormSheet>

			<FormSheet
				title={inTerms(`Projects worked at ${site?.name ?? "this site"}`, terms)}
				intent="projects"
				submitLabel="Save"
				isOpen={task === "projects"}
				onClose={close}
				onDone={setSaid}
			>
				<input type="hidden" name="siteId" value={site?.id ?? ""} />
				<p>
					{inTerms(
						"Time on a project with one site is recorded at that site. A project with two or more asks which. Time already recorded keeps its site.",
						terms,
					)}
				</p>
				<fieldset className="flex flex-col" key={`projects-${site?.id}`}>
					<legend className="pb-1 text-title-medium">{terms.Projects}</legend>
					{loaderData.projects
						.filter(
							(project) => !project.archived || site?.projects.some((p) => p.id === project.id),
						)
						.map((project) => (
							<Checkbox
								key={project.id}
								name="projectIds"
								value={project.id}
								defaultSelected={site?.projects.some((p) => p.id === project.id) ?? false}
							>
								{project.archived ? `${project.name} (archived)` : project.name}
							</Checkbox>
						))}
				</fieldset>
			</FormSheet>

			<FormSheet
				title={`People who work at ${site?.name ?? "this site"}`}
				intent="people"
				submitLabel="Save"
				isOpen={task === "people"}
				onClose={close}
				onDone={setSaid}
			>
				<input type="hidden" name="siteId" value={site?.id ?? ""} />
				<p>
					A person's home site is where they usually work. A person can have more than one.
					{canManage ? "" : " You choose among the people in your teams."}
				</p>
				<fieldset className="flex flex-col" key={`people-${site?.id}`}>
					<legend className="pb-1 text-title-medium">People</legend>
					{people.map((person) => (
						<Checkbox
							key={person.id}
							name="userIds"
							value={person.id}
							defaultSelected={site?.people.some((p) => p.id === person.id) ?? false}
						>
							{person.name}
						</Checkbox>
					))}
				</fieldset>
			</FormSheet>
		</>
	);
}
