import * as z from "zod";

import { ExpenseCheck } from "~/expenses/rules";
import { CurrencyCode } from "~/money/money";
import { Day } from "~/time/calendar";

import {
	JOB_TITLE_MAX_LENGTH,
	MULTIPLIERS,
	type Multiplier,
	OfferedKind,
	OPT_OUT_NOTICES,
	OvertimePay,
	PayBasis,
	PRIOR_DAYS,
	REFERENCE_WEEKS,
	type ReferenceWeeks,
	WORKS_NUMBER_MAX_LENGTH,
	WT_EXEMPTIONS,
} from "./contracts";

// What a contract sheet sends (TS-098a). Here, not in ./contracts beside the
// labels the sheets show: this module builds a `z.object` as it loads, and
// Zod 4 then tries `new Function`, which the page's Content Security Policy
// refuses in the browser (docs/security.md, "no unsafe-eval"). Only the
// server reads it.

const Optional = <T extends z.ZodType>(schema: T) =>
	z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

/** A multiplier as a form sends it: its basis points as text. */
const MultiplierField = z.preprocess(
	(value) => (value === "" || value === undefined ? undefined : Number(value)),
	z
		.number()
		.refine((n): n is Multiplier => (MULTIPLIERS as readonly number[]).includes(n))
		.optional(),
);

/** Fields the sheet sends once a row: one value, several, or none (a form with no rows sends none). */
const Rows = <T extends z.ZodType>(schema: T) =>
	z.preprocess(
		(value) => (value === undefined || Array.isArray(value) ? value : [value]),
		z.array(schema).max(500).optional(),
	);

/** The terms as the contract sheets send them; amounts are read with the currency afterwards. */
export const TermsFields = z.object({
	jobTitle: Optional(z.string().trim().min(1).max(JOB_TITLE_MAX_LENGTH)),
	scheduleId: Optional(z.string().min(1).max(64)),
	payBasis: PayBasis,
	pay: z.string().trim().min(1).max(30),
	currency: CurrencyCode,
	overtimePay: OvertimePay,
	overtimeMultiplier: MultiplierField,
	restDayMultiplier: MultiplierField,
	leaveDays: Optional(z.coerce.number().int().min(0).max(366)),
	// Empty carries none over (TS-098b).
	carryOverDays: Optional(z.coerce.number().int().min(0).max(366)),
	// Empty lasts to the end of the next leave year.
	carryOverExpiresAfterDays: Optional(z.coerce.number().int().min(1).max(366)),
	// An amount an hour, read with the currency; empty works it out from the pay (TS-098d).
	costRate: Optional(z.string().trim().min(1).max(30)),
	// Time off in lieu (TS-098c): empty is 90 days, and a week of their hours.
	toilExpiresAfterDays: Optional(z.coerce.number().int().min(1).max(366)),
	// Hours as typed, "22:30" or "22.5"; read into minutes with the rest of the terms.
	toilCap: Optional(z.string().trim().max(10)),
	// The day they signed an opt-out of the 48-hour week; empty when they have not.
	optedOutOf48On: Optional(Day),
	// The expense rules (TS-098e). Empty prices mileage at its category's price.
	mileage: Optional(z.string().trim().min(1).max(30)),
	// Empty checks expenses with the week, as before.
	expenseCheck: ExpenseCheck.optional(),
	// A row a category: its id and its limits for a claim and a month, empty for none.
	limitCategory: Rows(z.string().min(1).max(64)),
	limitClaim: Rows(z.string().trim().max(30)),
	limitMonth: Rows(z.string().trim().max(30)),
	// The notice that ends it (TS-153): empty is seven days.
	optOutNotice: Optional(z.enum(OPT_OUT_NOTICES)),
	// On a version that ends an opt-out, the day notice was given.
	optOutNoticeGivenOn: Optional(Day),
	// The 48-hour average's weeks; empty for the organisation's.
	wtReferenceWeeks: Optional(
		z.coerce
			.number()
			.refine((n): n is ReferenceWeeks => (REFERENCE_WEEKS as readonly number[]).includes(n)),
	),
	wtExemption: Optional(z.enum(WT_EXEMPTIONS)),
});
export type TermsFields = z.infer<typeof TermsFields>;

/** The contract's own fields, as the sheet that gives or changes one sends them. */
export const ContractFields = TermsFields.extend({
	kind: OfferedKind,
	endsOn: Optional(Day),
	worksNumber: Optional(z.string().trim().min(1).max(WORKS_NUMBER_MAX_LENGTH)),
});
export type ContractFields = z.infer<typeof ContractFields>;

/** How the days before a first contract count, where the Give sheet asks (decision 76). */
export const PriorDaysField = z.preprocess(
	(value) => (value === "" ? undefined : value),
	z.enum(PRIOR_DAYS).optional(),
);
