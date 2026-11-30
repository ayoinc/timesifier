import { TextField } from "~/components/TextField";
import { REASON_MAX_LENGTH } from "~/time/entries";

/** What a reason field says under itself: why it is there. */
export const REASON_HINT = "This week was submitted before, so say why.";

/**
 * The reason for a correction (TS-151): drawn only where the change needs one,
 * an entry in a week that was ever submitted, and sent as the field `reason`.
 * Controlled where the page keeps the reason for several changes, the Week
 * view's cells; else part of its sheet's form.
 */
export function ReasonField({
	value,
	onChange,
}: {
	value?: string;
	onChange?: (value: string) => void;
}) {
	return (
		<TextField
			label="Reason"
			name="reason"
			description={REASON_HINT}
			isRequired
			maxLength={REASON_MAX_LENGTH}
			value={value}
			onChange={onChange}
		/>
	);
}
