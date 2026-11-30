import * as z from "zod";

import { formatMoney } from "~/money/money";
import { versionOn } from "~/schedules/schedules";
import { addDays, type Day } from "~/time/calendar";
import { LOCALE } from "~/time/format";

import { MILE } from "./starter";

/**
 * Expense rules from a person's contract (TS-098e, contracts-model.md
 * section 3). A contract version may price this person's mileage itself, may
 * set limits on a category for one claim or for a calendar month, and says
 * who checks a reimbursable expense before payroll: the week's approver
 * alone (`with_week`, as before), or then also Finance, an owner or an admin,
 * who accepts it for payroll (`finance`). A limit flags; it never refuses.
 * Limits are in the organisation's currency, so an expense in another is not
 * held against them. Nothing here reads the database: `rules.server.ts` does.
 */

/** Who checks a reimbursable expense before payroll. */
export const EXPENSE_CHECKS = ["with_week", "finance"] as const;
export const ExpenseCheck = z.enum(EXPENSE_CHECKS);
export type ExpenseCheck = z.infer<typeof ExpenseCheck>;

/** The contract sheet's choices of expense check. */
export const EXPENSE_CHECK_LABELS: Record<ExpenseCheck, string> = {
	with_week: "With the week, by its approver",
	finance: "Then accepted for payroll by Finance",
};

/** The limits of a version on one category, in minor units of the organisation's currency; null sets none. */
export interface ExpenseLimit {
	categoryId: string;
	claimMaxMinor: number | null;
	monthMaxMinor: number | null;
}

/** What a contract version says of expenses. */
export interface ExpenseTerms {
	/** The price of a mile of this person's mileage; null for the category's own. */
	mileagePence: number | null;
	expenseCheck: ExpenseCheck;
	limits: readonly ExpenseLimit[];
}

/** A contract as the expense rules read it: its days and its versions. */
export interface ExpenseContract {
	startsOn: Day;
	endsOn: Day | null;
	versions: readonly ({ effectiveFrom: Day } & ExpenseTerms)[];
}

/** Whether `category` is priced per mile, so that a contract's mileage rate prices it. */
export function isMileage(category: { unitName: string | null }): boolean {
	return category.unitName === MILE;
}

/** The expense terms of the contract covering `day`, or null on a day no contract covers. */
export function expenseTermsOn(
	contracts: readonly ExpenseContract[],
	day: Day,
): ExpenseTerms | null {
	const contract = contracts.find(
		(c) => c.startsOn <= day && (c.endsOn === null || day <= c.endsOn),
	);
	return contract ? versionOn(contract, day) : null;
}

/** A run of days on which a contract prices this person's mileage, for the expense sheet to price a day before it is saved. */
export interface MileageSpan {
	from: Day;
	/** The last day; null while the contract is open. */
	to: Day | null;
	pence: number;
}

/** The runs of days on which `contracts` price mileage themselves. */
export function mileageSpans(contracts: readonly ExpenseContract[]): MileageSpan[] {
	return contracts.flatMap((contract) =>
		contract.versions.flatMap((version, index) => {
			if (version.mileagePence === null) return [];
			// A version runs to the day before the next, or to the contract's last day.
			const next = contract.versions[index + 1];
			const to = next ? addDays(next.effectiveFrom, -1) : contract.endsOn;
			return [{ from: version.effectiveFrom, to, pence: version.mileagePence }];
		}),
	);
}

/** The contract's price of a mile on `day`, or null where the category's own holds. */
export function contractMileageOn(spans: readonly MileageSpan[], day: Day): number | null {
	return spans.find((s) => s.from <= day && (s.to === null || day <= s.to))?.pence ?? null;
}

/** A contract's mileage rate in words: "£0.45 a mile". */
export function mileageWords(pence: number, currency: string): string {
	return `${formatMoney(pence, currency, LOCALE)} a mile`;
}

/** Limits in words, each with its category's name: "Travel: £50.00 a claim, £200.00 a month". Null for none. */
export function limitsWords(
	limits: readonly ExpenseLimit[],
	names: ReadonlyMap<string, string>,
	currency: string,
): string | null {
	if (limits.length === 0) return null;
	const money = (minor: number) => formatMoney(minor, currency, LOCALE);
	return limits
		.map((limit) => {
			const each = [
				...(limit.claimMaxMinor === null ? [] : [`${money(limit.claimMaxMinor)} a claim`]),
				...(limit.monthMaxMinor === null ? [] : [`${money(limit.monthMaxMinor)} a month`]),
			];
			return `${names.get(limit.categoryId) ?? "A category no longer there"}: ${each.join(", ")}`;
		})
		.sort()
		.join("; ");
}

/**
 * Whether an expense is one Finance, an owner or an admin accepts for
 * payroll: a reimbursable one, on a day its person's contract checks expenses
 * with Finance. A non-reimbursable expense never waits.
 */
export function acceptedForPayrollAsked(
	expense: { reimbursable: boolean },
	terms: Pick<ExpenseTerms, "expenseCheck"> | null,
): boolean {
	return expense.reimbursable && terms?.expenseCheck === "finance";
}

/** An expense as the limits read it. */
export interface LimitedExpense {
	id: string;
	spentOn: Day;
	categoryId: string;
	amountMinor: number;
	currency: string;
}

/** A claim, or a month's claims, over a limit: the expense it is shown on. */
export interface ExpenseFlag {
	expenseId: string;
	kind: "claim" | "month";
	categoryId: string;
	/** The calendar month of its day: "2026-11". */
	month: string;
	limitMinor: number;
	currency: string;
}

/**
 * The flags of `expenses` under the limits of `termsOn` their days. A claim
 * over its category's claim limit is flagged; so is each claim from the one
 * that takes its category's total in a calendar month over the month limit
 * in force on its day. Only expenses in `currency`, the limits', count.
 */
export function expenseFlags(
	expenses: readonly LimitedExpense[],
	termsOn: (day: Day) => ExpenseTerms | null,
	currency: string,
): ExpenseFlag[] {
	const flags: ExpenseFlag[] = [];
	const totals = new Map<string, number>();
	const sorted = expenses
		.filter((e) => e.currency === currency)
		.sort((a, b) =>
			a.spentOn === b.spentOn ? (a.id < b.id ? -1 : 1) : a.spentOn < b.spentOn ? -1 : 1,
		);
	for (const expense of sorted) {
		const month = expense.spentOn.slice(0, 7);
		const key = `${month} ${expense.categoryId}`;
		const total = (totals.get(key) ?? 0) + expense.amountMinor;
		totals.set(key, total);
		const limit = termsOn(expense.spentOn)?.limits.find((l) => l.categoryId === expense.categoryId);
		if (!limit) continue;
		const base = { expenseId: expense.id, categoryId: expense.categoryId, month, currency };
		if (limit.claimMaxMinor !== null && expense.amountMinor > limit.claimMaxMinor) {
			flags.push({ ...base, kind: "claim", limitMinor: limit.claimMaxMinor });
		}
		if (limit.monthMaxMinor !== null && total > limit.monthMaxMinor) {
			flags.push({ ...base, kind: "month", limitMinor: limit.monthMaxMinor });
		}
	}
	return flags;
}

/**
 * A flag in words: "Over Bea's limit of £50.00 a claim". `whose` is "your"
 * on a person's own page, else their name with "'s". Without `seesAmount`, a
 * manager's, the limit's amount is left out: "Over Bea's limit for a claim".
 */
export function flagSentence(
	flag: Pick<ExpenseFlag, "kind" | "limitMinor" | "currency">,
	whose: string,
	seesAmount: boolean,
): string {
	return seesAmount
		? `Over ${whose} limit of ${formatMoney(flag.limitMinor, flag.currency, LOCALE)} a ${flag.kind}`
		: `Over ${whose} limit for a ${flag.kind}`;
}
