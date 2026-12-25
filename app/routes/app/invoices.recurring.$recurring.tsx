import { useState } from "react";
import { Link } from "react-router";
import * as z from "zod";

import { Button } from "~/components/Button";
import { Checkbox } from "~/components/Checkbox";
import { Ledger, LedgerRow, LedgerRows } from "~/components/Ledger";
import { Select } from "~/components/Select";
import { TextField } from "~/components/TextField";
import { ActionForm, LineFields } from "~/invoices/ActionForm";
import { BillingTabs } from "~/invoices/BillingTabs";
import { billingOf } from "~/invoices/context.server";
import { percentText, taxesOf } from "~/invoices/documents.server";
import { answered, lineRefusal, outcomeOf, readForm, refuse } from "~/invoices/form.server";
import { LineFields as LineFieldSchema, parseLine } from "~/invoices/line-input";
import { quantityText } from "~/invoices/lines";
import { recurringListPath } from "~/invoices/paths";
import { FREQUENCY_LABELS, Frequency } from "~/invoices/recurring";
import {
	addRecurringLine,
	changeRecurring,
	findRecurring,
	removeRecurringLine,
	stopRecurring,
} from "~/invoices/recurring.server";
import { FREQUENCY_OPTIONS, RecurringFields } from "~/invoices/recurring-form";
import { sourcesFor } from "~/invoices/sources.server";
import { formatMoney, lineAmount } from "~/money/money";
import { moneyText } from "~/money/typed";
import { notFound } from "~/organisations/membership.server";
import { ACTION_LINK } from "~/shell/links";
import { PageHeading, PageLead, Section } from "~/shell/PageHeading";
import { Day } from "~/time/calendar";
import { formatDay, formatDayAndTime } from "~/time/format";

import type { Route } from "./+types/invoices.recurring.$recurring";
import { FormSheet } from "./FormSheet";

// One recurring invoice (TS-078): its schedule and terms, the lines each
// invoice is made with, and stopping it. The invoices already made keep what
// they were made with.

export function meta() {
	return [{ title: "Recurring invoice · Timesifier" }];
}

const Form = z.discriminatedUnion("intent", [
	z.object({ intent: z.literal("change"), nextIssueOn: Day, ...RecurringFields }),
	z.object({ intent: z.literal("add-line"), ...LineFieldSchema }),
	z.object({ intent: z.literal("remove-line"), lineId: z.string().min(1).max(64) }),
	z.object({ intent: z.literal("stop") }),
]);

export async function loader({ request, context, params }: Route.LoaderArgs) {
	const { scope, organisation, locale, now } = await billingOf(context, request);
	const [found, taxes] = await Promise.all([
		findRecurring(scope, params.recurring),
		taxesOf(scope),
	]);
	if (!found) throw notFound();
	const { recurring, lines, clientName } = found;
	// What the next invoice's uninvoiced time leaves out, as it would be made now.
	const leftOut =
		recurring.includeUninvoicedTime && recurring.stoppedAt === null
			? (
					await sourcesFor(
						scope,
						organisation,
						{
							clientId: recurring.clientId,
							days: null,
							projectIds: [],
							grouping: "project",
							fixedMinor: new Map(),
						},
						now,
					)
				).leftOut
			: [];
	const frequency = Frequency.parse(recurring.frequency);
	const currency = recurring.currency;
	return {
		slug: organisation.slug,
		clientName,
		leftOut,
		recurring: {
			currency,
			frequency,
			frequencyLabel: FREQUENCY_LABELS[frequency],
			nextIssueOn: recurring.nextIssueOn,
			nextIssueText: formatDay(recurring.nextIssueOn),
			endsOn: recurring.endsOn ?? "",
			sendAutomatically: recurring.sendAutomatically,
			includeUninvoicedTime: recurring.includeUninvoicedTime,
			paymentTermsDays: String(recurring.paymentTermsDays),
			subject: recurring.subject ?? "",
			notes: recurring.notes ?? "",
			stopped: recurring.stoppedAt
				? formatDayAndTime(recurring.stoppedAt.getTime(), organisation.timeZone)
				: null,
		},
		lines: lines.map((line) => ({
			id: line.id,
			description: line.description,
			detail: `${quantityText(line.quantityMilli)} × ${moneyText(line.unitPriceMinor, currency)}`,
			amount: formatMoney(lineAmount(line.quantityMilli, line.unitPriceMinor), currency, locale),
		})),
		taxes: taxes
			.filter((tax) => tax.archivedAt === null)
			.map((tax) => ({ id: tax.id, label: `${tax.name} (${percentText(tax.rateBasisPoints)})` })),
	};
}

export async function action({ request, context, params }: Route.ActionArgs) {
	const { scope, now, membership } = await billingOf(context, request);
	const actor = membership.user.id;
	const form = await readForm(request, Form);
	if ("refusal" in form) return form.refusal;
	const { input } = form;
	const id = params.recurring;
	const found = await findRecurring(scope, id);
	if (!found) throw notFound();

	switch (input.intent) {
		case "change": {
			const { intent: _, ...change } = input;
			if (change.endsOn !== null && change.endsOn < change.nextIssueOn) {
				const problem = "The last date cannot be before the next.";
				return refuse(problem, { endsOn: [problem] });
			}
			const changed = await changeRecurring(scope, actor, id, change, new Date(now));
			return changed
				? answered("The recurring invoice is saved.")
				: refuse("That recurring invoice has stopped.");
		}
		case "add-line": {
			const parsed = parseLine(input, found.recurring.currency);
			if (!parsed.ok) return lineRefusal(parsed.problem);
			return outcomeOf(await addRecurringLine(scope, actor, id, parsed.line), () => "Line added.");
		}
		case "remove-line":
			return outcomeOf(
				await removeRecurringLine(scope, actor, id, input.lineId),
				() => "Line removed.",
			);
		case "stop": {
			const stopped = await stopRecurring(scope, actor, id, new Date(now));
			return stopped
				? answered("Stopped. No more invoices are made from it.")
				: refuse("That recurring invoice has stopped already.");
		}
	}
}

export default function RecurringInvoice({ loaderData }: Route.ComponentProps) {
	const { slug, recurring, lines, taxes, leftOut } = loaderData;
	const running = recurring.stopped === null;
	// The line a sheet asks about before it is removed.
	const [removing, setRemoving] = useState<{ id: string; description: string } | null>(null);
	const [lineAsked, setLineAsked] = useState(false);
	const [done, setDone] = useState("");
	const [stopping, setStopping] = useState(false);
	return (
		<>
			<p>
				<Link to={recurringListPath(slug)} className={ACTION_LINK}>
					Recurring invoices
				</Link>
			</p>
			<PageHeading>
				{loaderData.clientName}
				{recurring.subject ? ` · ${recurring.subject}` : ""}
			</PageHeading>
			<PageLead>
				{running
					? `${recurring.frequencyLabel}, the next invoice made on ${recurring.nextIssueText}${recurring.sendAutomatically ? " and sent" : " as a draft"}.`
					: `Stopped ${recurring.stopped}.`}
			</PageLead>
			<BillingTabs slug={slug} current="recurring" />

			<Section id="lines" heading="Lines">
				<div className="mt-4 max-w-200">
					<Ledger heading="Lines" note={lines.length}>
						{lines.length > 0 ? (
							<LedgerRows label="Lines">
								{lines.map((line) => (
									<LedgerRow
										key={line.id}
										title={<span className="wrap-anywhere">{line.description}</span>}
										detail={line.detail}
										value={line.amount}
										action={
											running ? (
												<Button
													variant="outlined-danger"
													aria-label={`Remove ${line.description}`}
													onPress={() => {
														setRemoving(line);
														setLineAsked(true);
													}}
												>
													Remove
												</Button>
											) : null
										}
									/>
								))}
							</LedgerRows>
						) : (
							<p className="border-t border-outline-variant px-4 py-6 text-body-large text-on-surface-variant @sm:px-5">
								No lines yet. An invoice is made only with lines or uninvoiced time.
							</p>
						)}
					</Ledger>
				</div>
				<p role="status" className="mt-2 text-body-medium text-on-surface-variant empty:hidden">
					{done}
				</p>
				{leftOut.length > 0 && (
					<ul
						aria-label="Time left out"
						className="mt-4 flex max-w-160 flex-col gap-1 text-body-large text-error"
					>
						{leftOut.map((said) => (
							<li key={said}>{said}</li>
						))}
					</ul>
				)}
				{running && (
					<ActionForm intent="add-line" submitLabel="Add line" className="mt-6 max-w-120">
						{(field) => <LineFields field={field} taxes={taxes} currency={recurring.currency} />}
					</ActionForm>
				)}
			</Section>

			{running && (
				<>
					<Section id="schedule" heading="Schedule and terms">
						<ActionForm intent="change" submitLabel="Save" className="mt-4 max-w-120">
							{(field) => (
								<>
									<Select
										label="How often"
										options={FREQUENCY_OPTIONS}
										defaultValue={recurring.frequency}
										isRequired
										{...field("frequency")}
									/>
									<TextField
										label="Next issue date"
										type="date"
										defaultValue={recurring.nextIssueOn}
										isRequired
										{...field("nextIssueOn")}
									/>
									<TextField
										label="Last issue date"
										type="date"
										description="Leave empty to go on until stopped."
										defaultValue={recurring.endsOn}
										{...field("endsOn")}
									/>
									<TextField
										label="Payment terms (days)"
										inputMode="numeric"
										defaultValue={recurring.paymentTermsDays}
										isRequired
										{...field("paymentTermsDays")}
									/>
									<TextField
										label="Subject"
										defaultValue={recurring.subject}
										{...field("subject")}
									/>
									<TextField label="Notes" defaultValue={recurring.notes} {...field("notes")} />
									<Checkbox
										name="sendAutomatically"
										value="on"
										defaultSelected={recurring.sendAutomatically}
									>
										Send each invoice to the client's contacts when it is made
									</Checkbox>
									<Checkbox
										name="includeUninvoicedTime"
										value="on"
										defaultSelected={recurring.includeUninvoicedTime}
									>
										Add the client's uninvoiced time and expenses
									</Checkbox>
								</>
							)}
						</ActionForm>
					</Section>

					<Section id="stop" heading="Stop">
						<p className="mt-2 max-w-120 text-body-medium text-on-surface-variant">
							No more invoices are made from it. The ones already made stay.
						</p>
						<div className="mt-4">
							<Button variant="outlined-danger" onPress={() => setStopping(true)}>
								Stop recurring invoice
							</Button>
						</div>
					</Section>
				</>
			)}

			<FormSheet
				title="Stop this recurring invoice?"
				intent="stop"
				submitVariant="danger"
				submitLabel="Stop recurring invoice"
				isOpen={stopping}
				onClose={() => setStopping(false)}
			>
				<p>
					No more invoices are made from it, and it cannot be started again. The ones already made
					stay.
				</p>
			</FormSheet>

			<FormSheet
				title="Remove the line?"
				intent="remove-line"
				submitVariant="danger"
				submitLabel="Remove line"
				isOpen={lineAsked}
				onClose={() => setLineAsked(false)}
				onDone={setDone}
			>
				<input type="hidden" name="lineId" value={removing?.id ?? ""} />
				<p className="wrap-anywhere">
					{removing?.description}. The next invoices are made without it; the ones already made keep
					it.
				</p>
			</FormSheet>
		</>
	);
}
