import { useState } from "react";

import { Button } from "~/components/Button";
import { Radio, RadioGroup } from "~/components/Radio";
import { TextField } from "~/components/TextField";
import { FormSheet } from "~/routes/app/FormSheet";

import { VAT_WORDS } from "./plans";
import type { PaymentSettingsData } from "./settings.server";

/** What the plan's row says of payment, or nothing where the organisation has never paid. */
export function paymentWords(payment: PaymentSettingsData): string | undefined {
	const billed = payment.interval === "yearly" ? "Billed yearly." : "Billed monthly.";
	if (payment.paying) {
		if (payment.status === "past_due") {
			return `${billed} The last payment failed. Stripe will try it again; an owner can change the card in Manage payment.`;
		}
		if (payment.endsOn) {
			return `${billed} It has been cancelled and ends on ${payment.endsOn}. The organisation is then on Free, and nothing is deleted.`;
		}
		if (payment.status === "trialing") {
			return `${billed} The first invoice is on ${payment.renewsOn}.`;
		}
		return `${billed} It renews on ${payment.renewsOn}.`;
	}
	if (payment.status === "incomplete") {
		return "The first payment has not gone through yet. The plan starts when it does.";
	}
	return payment.status
		? "The subscription has ended, so the organisation is on Free. Nothing was deleted."
		: undefined;
}

/**
 * The owner's part of Workspace settings' Plan (TS-160): choosing a plan,
 * which goes to Stripe's Checkout, changing the seats paid for, and Stripe's
 * customer portal. Payment is on Stripe's pages; no card field is drawn here.
 */
export function PaymentControls({
	payment,
	used,
	seats,
	onDone,
}: {
	payment: PaymentSettingsData;
	/** The people who hold a seat now: what the first invoice is for. */
	used: number;
	/** The seats the plan has now. */
	seats: number;
	onDone: (said: string) => void;
}) {
	const [task, setTask] = useState<"checkout" | "seats" | "manage-payment" | null>(null);
	const close = () => setTask(null);
	const [plan, setPlan] = useState(payment.choices[0]?.plan ?? "");
	const chosen = payment.choices.find((choice) => choice.plan === plan);
	const people = `${used} ${used === 1 ? "person holds" : "people hold"} a seat now`;

	return (
		<>
			<div className="flex flex-wrap gap-4">
				{payment.paying ? (
					<Button variant="filled" onPress={() => setTask("seats")}>
						Change seats
					</Button>
				) : payment.waits ? (
					<p className="max-w-160 text-body-large">{payment.waits}</p>
				) : (
					<Button variant="filled" onPress={() => setTask("checkout")}>
						Choose a plan
					</Button>
				)}
				{payment.hasCustomer && (
					<Button variant="outlined" onPress={() => setTask("manage-payment")}>
						Manage payment
					</Button>
				)}
			</div>

			<FormSheet
				title="Choose a plan"
				intent="checkout"
				submitLabel="Continue to payment"
				isOpen={task === "checkout"}
				onClose={close}
			>
				<RadioGroup label="Plan" name="plan" value={plan} onChange={setPlan}>
					{payment.choices.map((choice) => (
						<Radio key={choice.plan} value={choice.plan}>
							{choice.label}, up to {choice.seats} people
						</Radio>
					))}
				</RadioGroup>
				<RadioGroup label="Billed" name="interval" defaultValue="monthly">
					<Radio value="monthly">Monthly, {chosen?.prices.monthly}</Radio>
					<Radio value="yearly">Yearly, {chosen?.prices.yearly}</Radio>
				</RadioGroup>
				<p className="text-body-medium text-on-surface-variant">
					{VAT_WORDS.choice} {people}, so the plan starts with {Math.max(used, 1)}{" "}
					{used > 1 ? "seats" : "seat"}; you can add more afterwards.{" "}
					{payment.noChargeBefore
						? `Nothing is charged before ${payment.noChargeBefore}.`
						: "The first invoice is charged today."}{" "}
					You pay on Stripe's page and come back here.
				</p>
			</FormSheet>

			<FormSheet
				title="Change seats"
				intent="seats"
				submitLabel="Change seats"
				isOpen={task === "seats"}
				onClose={close}
				onDone={onDone}
			>
				<TextField
					label="Seats"
					name="seats"
					inputMode="numeric"
					pattern="[0-9]*"
					isRequired
					defaultValue={String(seats)}
					description={`${people}. Each seat is charged at the plan's price; a seat added part way through a period is charged for the days left, on the next invoice.`}
				/>
			</FormSheet>

			<FormSheet
				title="Manage payment"
				intent="manage-payment"
				submitLabel="Continue to Stripe"
				isOpen={task === "manage-payment"}
				onClose={close}
			>
				<p className="text-body-large">
					Stripe's page shows your invoices and lets you change the card and the billing details, or
					cancel. You come back here afterwards.
				</p>
			</FormSheet>
		</>
	);
}
