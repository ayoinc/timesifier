import { and, eq, gte, isNull, lte, ne, or } from "drizzle-orm";

import { recordStatementWhen } from "~/activity/activity.server";
import { contractsOf } from "~/contracts/read.server";
import { among, type OrganisationScope } from "~/db";
import { groupBy } from "~/lib/group";
import { formatMoney, type Money, totalsByCurrency } from "~/money/money";
import { type Access, mayAcceptForPayroll, maySeePayOf, maySeeRates } from "~/organisations/access";
import { type Day, monthDays } from "~/time/calendar";
import { LOCALE } from "~/time/format";

import { categoriesById } from "./categories.server";
import { termsOf } from "./expenses.server";
import { type MileageFigures, mileageInMonth, taxYearOf } from "./mileage";
import {
	acceptedForPayrollAsked,
	type ExpenseFlag,
	expenseFlags,
	expenseTermsOn,
	flagSentence,
	isMileage,
} from "./rules";

/**
 * The expense rules of contracts, read from the database (TS-098e): the flags
 * of limits, the mileage of a tax year, and acceptance for payroll. Payroll
 * (TS-098f) reads a person's month through `expenseFlagsOf`, `mileageOf` and
 * `waitingForPayrollOf`; Approvals and Expenses read the same rules for a week.
 */

/** The expenses of `userIds` dated `first` to `last`. */
function expensesBetween(
	scope: OrganisationScope,
	userIds: readonly string[],
	first: Day,
	last: Day,
) {
	return scope.expenses.select((e) =>
		and(among(e.userId, userIds), gte(e.spentOn, first), lte(e.spentOn, last)),
	);
}

/**
 * The flags of the expenses dated `first` to `last` of each of `userIds`, by
 * person: each read with the rest of its calendar month, which a month limit
 * counts, under the contract in force on its day.
 */
async function flagsBetween(
	scope: OrganisationScope,
	userIds: readonly string[],
	first: Day,
	last: Day,
): Promise<Map<string, ExpenseFlag[]>> {
	const flags = new Map<string, ExpenseFlag[]>();
	if (userIds.length === 0) return flags;
	const from = `${first.slice(0, 7)}-01`;
	const to = monthDays(last.slice(0, 7)).last;
	const [rows, contracts, { currency }] = await Promise.all([
		expensesBetween(scope, userIds, from, to),
		contractsOf(scope, userIds),
		termsOf(scope.organisationId),
	]);
	const within = new Set(
		rows.filter((e) => e.spentOn >= first && e.spentOn <= last).map((e) => e.id),
	);
	const byPerson = groupBy(rows, (e) => e.userId);
	for (const userId of userIds) {
		const theirs = contracts.get(userId) ?? [];
		const own = expenseFlags(
			byPerson.get(userId) ?? [],
			(day) => expenseTermsOn(theirs, day),
			currency,
		).filter((flag) => within.has(flag.expenseId));
		if (own.length > 0) flags.set(userId, own);
	}
	return flags;
}

/**
 * The flags of the expenses of each of `userIds` in the calendar month
 * `month`, "2026-11", by person: each claim over its category's claim limit,
 * and each from the one that takes the category's month over its month
 * limit, under the contract in force on its day. For payroll (TS-098f), which
 * reads everyone of a month at once.
 */
export async function expenseFlagsOf(
	scope: OrganisationScope,
	userIds: readonly string[],
	month: string,
): Promise<Map<string, ExpenseFlag[]>> {
	const { first, last } = monthDays(month);
	return flagsBetween(scope, userIds, first, last);
}

/**
 * The business miles of each of `userIds` in the calendar month `month` and
 * in the tax year to its last day, and what is paid above HMRC's approved
 * amount: from their reimbursable mileage claims in pounds, since HMRC's
 * rates are in pounds and only what is paid back is a mileage allowance
 * payment. Everyone in two statements. For payroll (TS-098f).
 */
export async function mileageOf(
	scope: OrganisationScope,
	userIds: readonly string[],
	month: string,
): Promise<Map<string, MileageFigures>> {
	const { first, last } = monthDays(month);
	const found = new Map<string, MileageFigures>();
	if (userIds.length === 0) return found;
	// From the start of the tax year the month's first day is in: April's first five days are in the year before.
	const rows = (await expensesBetween(scope, userIds, taxYearOf(first).first, last)).filter(
		(e) => e.reimbursable && e.currency === "GBP",
	);
	const categories = await categoriesById(scope, [...new Set(rows.map((e) => e.categoryId))]);
	const byPerson = groupBy(rows, (e) => e.userId);
	for (const userId of userIds) {
		const claims = (byPerson.get(userId) ?? []).flatMap((e) => {
			const category = categories.get(e.categoryId);
			return category && isMileage(category) && e.quantityMilli !== null
				? [
						{
							id: e.id,
							spentOn: e.spentOn,
							quantityMilli: e.quantityMilli,
							amountMinor: e.amountMinor,
						},
					]
				: [];
		});
		found.set(userId, mileageInMonth(claims, first, last));
	}
	return found;
}

/** Reimbursable expenses waiting to be accepted for payroll: their ids and what they come to. */
export interface Waiting {
	ids: string[];
	total: Money[];
}

/**
 * The expenses of each of `userIds` dated `first` to `last` that wait to be
 * accepted for payroll: reimbursable, under a contract that checks expenses
 * with Finance on their day, and not yet accepted. A person with none is not
 * in the map. For payroll (TS-098f), which lists them and leaves them out.
 */
export async function waitingForPayrollOf(
	scope: OrganisationScope,
	userIds: readonly string[],
	first: Day,
	last: Day,
): Promise<Map<string, Waiting>> {
	const waiting = new Map<string, Waiting>();
	if (userIds.length === 0) return waiting;
	const [rows, contracts] = await Promise.all([
		scope.expenses.select((e) =>
			and(
				among(e.userId, userIds),
				gte(e.spentOn, first),
				lte(e.spentOn, last),
				eq(e.reimbursable, true),
				isNull(e.acceptedAt),
			),
		),
		contractsOf(scope, userIds),
	]);
	const byPerson = groupBy(rows, (e) => e.userId);
	for (const userId of userIds) {
		const theirs = contracts.get(userId) ?? [];
		const own = (byPerson.get(userId) ?? []).filter((e) =>
			acceptedForPayrollAsked(e, expenseTermsOn(theirs, e.spentOn)),
		);
		if (own.length === 0) continue;
		waiting.set(userId, {
			ids: own.map((e) => e.id),
			total: totalsByCurrency(own.map(({ amountMinor, currency }) => ({ amountMinor, currency }))),
		});
	}
	return waiting;
}

/** "Not yet accepted for payroll: 3 expenses, £212.40", as payroll and Approvals say it. */
export function waitingSentence(waiting: Waiting): string {
	const count = waiting.ids.length;
	const total = waiting.total
		.map((m) => formatMoney(m.amountMinor, m.currency, LOCALE))
		.join(" + ");
	return `Not yet accepted for payroll: ${count} ${count === 1 ? "expense" : "expenses"}, ${total}`;
}

/**
 * What Approvals says under each person of a week (TS-098e): each different
 * flag of their expenses in it once, in the words of contracts-model.md
 * section 3, and what waits to be accepted for payroll. The limit's amount
 * is left out for a viewer who does not see the person's pay: a manager.
 */
export async function expenseNotesOf(
	scope: OrganisationScope,
	access: Access,
	people: readonly { id: string; name: string }[],
	first: Day,
	last: Day,
): Promise<Map<string, string[]>> {
	const ids = people.map((p) => p.id);
	const [flags, waiting] = await Promise.all([
		flagsBetween(scope, ids, first, last),
		waitingForPayrollOf(scope, ids, first, last),
	]);
	const notes = new Map<string, string[]>();
	for (const person of people) {
		const whose = person.id === access.userId ? "your" : `${person.name}'s`;
		const seesAmount = maySeePayOf(access, person.id);
		const said = [
			...new Set((flags.get(person.id) ?? []).map((f) => flagSentence(f, whose, seesAmount))),
		];
		const waits = waiting.get(person.id);
		if (waits) said.push(waitingSentence(waits));
		if (said.length > 0) notes.set(person.id, said);
	}
	return notes;
}

/** What the Expenses page says of the rules for one person's expenses in a week. */
export interface WeekRules {
	/** Each expense's flags. */
	flags: Map<string, ExpenseFlag[]>;
	/** The expenses accepted for payroll applies to: reimbursable, under a contract that checks them with Finance. */
	asked: Set<string>;
}

/** The rules for `userId`'s expenses dated `first` to `last`. */
export async function weekRulesOf(
	scope: OrganisationScope,
	userId: string,
	first: Day,
	last: Day,
): Promise<WeekRules> {
	const [flagged, contracts, rows] = await Promise.all([
		flagsBetween(scope, [userId], first, last),
		contractsOf(scope, [userId]),
		expensesBetween(scope, [userId], first, last),
	]);
	const flags = new Map<string, ExpenseFlag[]>();
	for (const flag of flagged.get(userId) ?? []) {
		flags.set(flag.expenseId, [...(flags.get(flag.expenseId) ?? []), flag]);
	}
	const theirs = contracts.get(userId) ?? [];
	const asked = new Set(
		rows
			.filter((e) => acceptedForPayrollAsked(e, expenseTermsOn(theirs, e.spentOn)))
			.map((e) => e.id),
	);
	return { flags, asked };
}

/**
 * How many others than `userId` may accept expenses for payroll: owners,
 * admins and Finance. Nobody accepts their own while one of them could.
 */
export async function otherAcceptors(scope: OrganisationScope, userId: string): Promise<number> {
	const rows = await scope.memberships.select((m) =>
		and(or(eq(m.role, "owner"), eq(m.role, "admin"), eq(m.role, "finance")), ne(m.userId, userId)),
	);
	return rows.length;
}

export const NOT_WAITING = "That expense doesn't wait to be accepted for payroll.";
export const WEEK_NOT_APPROVED =
	"Its week isn't approved yet. Accept it for payroll once its week is approved.";
export const NOT_YOUR_OWN =
	"Someone else here accepts your expenses for payroll: Finance, an owner or an admin.";

/**
 * Accepts the expense `id` for payroll, as Finance, an owner or an admin
 * (TS-098e): once its week is approved, when its person's contract checks
 * expenses with Finance on its day and it is reimbursable. Recorded in the
 * activity log, about its person. Accepting one already accepted changes
 * nothing and says so.
 */
export async function acceptForPayroll(
	scope: OrganisationScope,
	access: Access,
	id: string,
	now: Date,
): Promise<{ ok: true; already: boolean } | { ok: false; problem: string; status: number }> {
	const [expense] = await scope.expenses.select((e) => eq(e.id, id), { limit: 1 });
	if (!expense) return { ok: false, problem: "That expense is no longer there.", status: 404 };
	const others = await otherAcceptors(scope, access.userId);
	if (!mayAcceptForPayroll(access, expense.userId, others)) {
		return {
			ok: false,
			problem: maySeeRates(access.role)
				? NOT_YOUR_OWN
				: "Only Finance, an owner or an admin accepts expenses for payroll.",
			status: 403,
		};
	}
	if (expense.acceptedAt !== null) return { ok: true, already: true };
	const contracts = await contractsOf(scope, [expense.userId]);
	const terms = expenseTermsOn(contracts.get(expense.userId) ?? [], expense.spentOn);
	if (!acceptedForPayrollAsked(expense, terms)) {
		return { ok: false, problem: NOT_WAITING, status: 409 };
	}
	const [period] = await scope.periods.select(
		(p) =>
			and(
				eq(p.userId, expense.userId),
				lte(p.startsOn, expense.spentOn),
				gte(p.endsOn, expense.spentOn),
				eq(p.status, "approved"),
			),
		{ limit: 1 },
	);
	if (!period) return { ok: false, problem: WEEK_NOT_APPROVED, status: 409 };
	// Written only while it still waits, so two acceptances at once record one.
	await scope.batch([
		recordStatementWhen(
			scope,
			scope.expenses.exists((e) => and(eq(e.id, id), isNull(e.acceptedAt))),
			access.userId,
			"expense.accepted",
			{ type: "expense", id, ownerId: expense.userId },
			{ after: { acceptedForPayroll: true } },
		),
		scope.expenses.statements.update({ acceptedAt: now, acceptedBy: access.userId }, (e) =>
			and(eq(e.id, id), isNull(e.acceptedAt)),
		),
	]);
	return { ok: true, already: false };
}
