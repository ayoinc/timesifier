import { env } from "cloudflare:workers";
import { useState } from "react";
import * as z from "zod";
import {
	ABSENCE_KEEP_YEARS,
	ACTIVITY_KEEP_YEARS,
	HOLD_REASON_MAX_LENGTH,
	PAY_CLASS_KEEP_YEARS,
} from "~/compliance/keeping";
import { holdablePeople, holdsOf, liftHold, placeHold } from "~/compliance/keeping.server";
import { Button } from "~/components/Button";
import { Ledger, LedgerRow, LedgerRows } from "~/components/Ledger";
import { Select } from "~/components/Select";
import { TextField } from "~/components/TextField";
import { organisationScope } from "~/db";
import { parseRequest } from "~/lib/validate";
import { isAdministrator } from "~/organisations/access";
import { type Membership, membershipContext, notFound } from "~/organisations/membership.server";
import { declined, done } from "~/organisations/outcome.server";
import { EmptySheet, PageHeading, PageLead, Section } from "~/shell/PageHeading";
import { now } from "~/time/clock";
import { formatDayAndTime } from "~/time/format";
import { zoneOfMember } from "~/time/zones.server";
import type { Route } from "./+types/records";
import { FormSheet } from "./FormSheet";

// Records kept (TS-150, decision 86): how long the organisation's records are
// kept before the daily job deletes them for their age, and holds that stop
// it for one person, such as during a tribunal claim. Owners and admins open
// this page, below Workspace settings; anybody else meets the 404 a page they
// may not open answers.

const TITLE = "Records kept";

export function meta() {
	return [{ title: `${TITLE} · Timesifier` }];
}

/** The membership, when it is an owner's or an admin's; a 404 for anybody else. */
function administratorOnly(membership: Membership): Membership {
	if (!isAdministrator(membership.role)) throw notFound();
	return membership;
}

export async function loader({ context }: Route.LoaderArgs) {
	const membership = administratorOnly(context.get(membershipContext));
	const scope = organisationScope(env.DB, membership.organisation.id);
	const [holds, people, zone] = await Promise.all([
		holdsOf(scope),
		holdablePeople(scope),
		zoneOfMember(membership),
	]);
	// Times are written out here, in the person's own zone, so the page reads
	// the same on the server and in the browser.
	const when = (at: Date) => formatDayAndTime(at.getTime(), zone);
	const held = new Set(holds.filter((h) => h.liftedAt === null).map((h) => h.userId));
	return {
		holds: holds.map((h) => ({
			id: h.id,
			person: h.person,
			reason: h.reason,
			placed: `Placed by ${h.placedBy} on ${when(h.placedAt)}.`,
			lifted: h.liftedAt ? `Lifted by ${h.liftedBy} on ${when(h.liftedAt)}.` : null,
		})),
		people: people
			.filter((p) => !held.has(p.id))
			.map((p) => ({ id: p.id, label: p.isMember ? p.name : `${p.name} (left)` })),
	};
}

const form = z.discriminatedUnion("intent", [
	z.object({
		intent: z.literal("place"),
		userId: z.string().min(1),
		reason: z.string().trim().min(1).max(HOLD_REASON_MAX_LENGTH),
	}),
	z.object({ intent: z.literal("lift"), holdId: z.string().min(1) }),
]);

export async function action({ request, context }: Route.ActionArgs) {
	// The role is checked before the form is read, so nobody else learns even what it would accept.
	const membership = administratorOnly(context.get(membershipContext));
	const input = await parseRequest(request, form);
	const scope = organisationScope(env.DB, membership.organisation.id);
	const at = new Date(now());
	switch (input.intent) {
		case "place": {
			const placed = await placeHold(scope, membership.user.id, input.userId, input.reason, at);
			if (placed.ok)
				return done("Held. Nothing of theirs is deleted for its age until you lift it.");
			return placed.reason === "held"
				? declined("Their records are already held.", 409)
				: declined("Choose somebody whose records the organisation keeps.", 404);
		}
		case "lift":
			return (await liftHold(scope, membership.user.id, input.holdId, at))
				? done("Lifted. Their records are kept for their usual time again.")
				: declined("That hold was already lifted.", 409);
	}
}

type Task = { kind: "place" } | { kind: "lift"; holdId: string; person: string };

export default function Records({ loaderData }: Route.ComponentProps) {
	const { holds, people } = loaderData;
	const [task, setTask] = useState<Task | null>(null);
	const [said, setSaid] = useState<string | null>(null);
	const close = () => setTask(null);

	return (
		<>
			<PageHeading>{TITLE}</PageHeading>
			<PageLead>
				Records are kept for as long as the law asks of an employer, then deleted by a job that runs
				every day. A hold keeps everything of one person's while it is open.
			</PageLead>
			{/* What the last task did. Always here, so what is put in it is read out. */}
			<p role="status" className="mt-4 text-body-medium text-on-surface-variant empty:hidden">
				{said}
			</p>

			<Section id="how-long" heading="How long they are kept" className="max-w-200">
				<Ledger heading="Deleted for their age">
					<LedgerRows>
						<LedgerRow
							title="Contracts, leave and requests for work"
							detail={`Until 5 April, ${PAY_CLASS_KEEP_YEARS} years after the end of the tax year they relate to: a contract by the day it ended, a request by its last day, a change to a leave balance by its leave year. These are pay, holiday and minimum wage records.`}
						/>
						<LedgerRow
							title="Sick and parental leave"
							detail={`Until 5 April, ${ABSENCE_KEEP_YEARS} years after the end of the tax year of its last day, as HMRC asks of absence records.`}
						/>
						<LedgerRow
							title="The activity log"
							detail={`Records of time, leave, requests for work, contracts, expenses, invoices, payments, members and holds are kept as long as pay records. Any other record is kept for ${ACTIVITY_KEEP_YEARS} years.`}
						/>
						<LedgerRow
							title="Time, expenses and invoices"
							detail="Never deleted for their age. A person's time and expenses stay when they leave."
						/>
					</LedgerRows>
				</Ledger>
			</Section>

			<Section
				id="holds"
				heading="Holds"
				lead="Hold a person's records while a claim or a dispute about them is open. Nothing of theirs is deleted for its age until you lift it."
				className="max-w-200"
			>
				<div className="flex flex-col items-start gap-4">
					<Button onPress={() => setTask({ kind: "place" })} isDisabled={people.length === 0}>
						Hold someone's records
					</Button>
				</div>
			</Section>

			{holds.length === 0 ? (
				<EmptySheet heading="No holds">
					Each hold you place is listed here, with its reason, until and after it is lifted.
				</EmptySheet>
			) : (
				<Section id="held" heading="Holds placed" className="max-w-200">
					<Ledger heading="Open holds first, then newest first">
						<LedgerRows>
							{holds.map((h) => (
								<LedgerRow
									key={h.id}
									title={h.lifted ? h.person : `${h.person}: held`}
									detail={`${h.reason} ${h.placed}${h.lifted ? ` ${h.lifted}` : ""}`}
									action={
										!h.lifted && (
											<Button
												variant="text"
												onPress={() => setTask({ kind: "lift", holdId: h.id, person: h.person })}
											>
												Lift
											</Button>
										)
									}
								/>
							))}
						</LedgerRows>
					</Ledger>
				</Section>
			)}

			<FormSheet
				title="Hold someone's records"
				intent="place"
				submitLabel="Hold"
				isOpen={task?.kind === "place"}
				onClose={close}
				onDone={setSaid}
			>
				<Select label="Whose records" name="userId" isRequired options={people} />
				<TextField
					label="Reason"
					name="reason"
					autoComplete="off"
					isRequired
					maxLength={HOLD_REASON_MAX_LENGTH}
					description="Such as a tribunal claim and its number. Owners, admins and Finance read it in the activity log."
				/>
			</FormSheet>

			<FormSheet
				title={
					task?.kind === "lift" ? `Lift the hold on ${task.person}'s records?` : "Lift the hold?"
				}
				intent="lift"
				submitLabel="Lift"
				isOpen={task?.kind === "lift"}
				onClose={close}
				onDone={setSaid}
			>
				<input type="hidden" name="holdId" value={task?.kind === "lift" ? task.holdId : ""} />
				<p>
					Their records are kept for their usual time again. What is already past it is deleted by
					the next daily job.
				</p>
			</FormSheet>
		</>
	);
}
