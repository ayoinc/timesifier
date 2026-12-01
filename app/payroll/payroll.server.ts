import { env } from "cloudflare:workers";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import { recordStatement } from "~/activity/activity.server";
import { HELD, payClassDeletableBy } from "~/compliance/keeping";
import { type Contract, overtimeMultiplierOn } from "~/contracts/contracts";
import { contractsOf } from "~/contracts/read.server";
import { spanOn } from "~/contracts/spans";
import { among, type OrganisationScope, users, uuidv7 } from "~/db";
import { mileageInMonth } from "~/expenses/mileage";
import { acceptedForPayrollAsked, expenseTermsOn, flagSentence } from "~/expenses/rules";
import { expenseFlagsOf, mileageOf, waitingForPayrollOf } from "~/expenses/rules.server";
import { dayStatus, halfDaysByDay, type LeaveCalendar } from "~/leave/days";
import { type ContractLeave, contractBalance } from "~/leave/entitlement";
import { leaveYearSettingsOf } from "~/leave/entitlement.server";
import { HOLIDAY_KIND, LeavePay, LeaveStatus, TOIL_KIND } from "~/leave/kinds";
import { calendarOf, leaveContext, publicHolidaysOf } from "~/leave/leave.server";
import { wholeMinutes } from "~/leave/rules";
import { daysOverOf } from "~/leave/rules.server";
import { toilLedger } from "~/leave/toil";
import { bankedOvertime, bankingSpans, toilFrom } from "~/leave/toil.server";
import { leaveYearOf } from "~/leave/years";
import { groupBy } from "~/lib/group";
import type { LockReason } from "~/locks/locks";
import { lockReasonsOfPeople } from "~/locks/locks.server";
import { formatMoney } from "~/money/money";
import { nameOrEmail } from "~/organisations/people";
import { periodContaining } from "~/periods/periods";
import { versionOn } from "~/schedules/schedules";
import { addDays, type Day, dayOf, daysFrom, monthDays } from "~/time/calendar";
import { formatDayAndTime, formatDuration, LOCALE } from "~/time/format";
import { zoneOf } from "~/time/zones";

import { type RunPerson, refusalsFor } from "./formats";
import {
	Changes,
	changesBetween,
	type DetailLine,
	DetailLines,
	dayOver24,
	dayOverLimit,
	expensesWaiting,
	exportedSentence,
	type Flag,
	type LeaveLine,
	leaveWaiting,
	type Month,
	monthOf,
	notEnded,
	PayrollFormat,
	PersonMonth,
	type Refusal,
	splitName,
	weekNotApproved,
} from "./payroll";

/**
 * A month's payroll read from the database (TS-098f, decision 90): each
 * person's figures from stored days, what stops the export, and the runs
 * made. A day counts once its week is approved or the lock date reaches it,
 * as time off in lieu earns (`toilOf`); an expense of such a day counts once
 * accepted for payroll where its contract asks for that (TS-098e). The month
 * is a calendar month of stored days (`spent_on`, decision 39).
 */

/** The organisation as a month's payroll reads it. */
export interface PayrollOrganisation {
	id: string;
	timeZone: string;
	weekStartsOn: number;
}

/** A person with time in the month and no contract for any of it: listed apart, never exported. */
export interface NoContractPerson {
	userId: string;
	name: string;
	regularMinutes: number;
	overtimeMinutes: number;
}

/** A month as the page previews it and an export writes it. */
export interface PayrollMonth {
	month: Month;
	first: Day;
	last: Day;
	people: { person: PersonMonth; detail: DetailLine[] }[];
	noContract: NoContractPerson[];
	/** What stops every format; BrightPay adds its own (`refusalsFor`). */
	refusals: Refusal[];
}

const DAY_MINUTES = 24 * 60;

const isEmployee = (contract: Contract) => contract.kind !== "contractor";

/** The names, email addresses and own time zones of `ids`, from their accounts. */
async function accountsOf(ids: readonly string[]) {
	if (ids.length === 0)
		return new Map<string, { name: string; email: string; timeZone: string | null }>();
	const rows = await drizzle(env.DB)
		.select({ id: users.id, name: users.name, email: users.email, timeZone: users.timeZone })
		.from(users)
		.where(among(users.id, ids));
	return new Map(
		rows.map((r) => [r.id, { name: nameOrEmail(r), email: r.email, timeZone: r.timeZone }]),
	);
}

/** The codes of the projects `ids`, with their clients' and the work packages'. */
async function codesOf(scope: OrganisationScope, projectIds: string[], packageIds: string[]) {
	const projects =
		projectIds.length === 0 ? [] : await scope.projects.select((p) => among(p.id, projectIds));
	const clientIds = [...new Set(projects.flatMap((p) => (p.clientId ? [p.clientId] : [])))];
	const [clients, packages] = await Promise.all([
		clientIds.length === 0 ? [] : scope.clients.select((c) => among(c.id, clientIds)),
		packageIds.length === 0 ? [] : scope.workPackages.select((w) => among(w.id, packageIds)),
	]);
	const clientCodes = new Map(clients.map((c) => [c.id, c.code]));
	return {
		project: new Map(
			projects.map((p) => [
				p.id,
				{ code: p.code, clientCode: p.clientId ? (clientCodes.get(p.clientId) ?? null) : null },
			]),
		),
		workPackage: new Map(packages.map((w) => [w.id, w.code])),
	};
}

/**
 * Annual leave left from a contract on `asOf`: the leave year's entitlement
 * less what approved leave and public holidays took by then; null where no
 * contract gives the year.
 */
function annualLeftOn(leave: ContractLeave, asOf: Day): number | null {
	const clipped = {
		...leave,
		calendar: {
			...leave.calendar,
			holidays: new Map([...leave.calendar.holidays].filter(([day]) => day <= asOf)),
		},
		requests: leave.requests
			.filter((r) => r.status === "approved" && r.startsOn <= asOf)
			.map((r) => (r.endsOn <= asOf ? r : { ...r, endsOn: asOf, endsHalf: false })),
	};
	const left = contractBalance(clipped, leaveYearOf(leave.settings.leaveYearStarts, asOf))?.left;
	// Exact until here, where a half day of an odd-minute day leaves half a minute: rounded once.
	return left === undefined || left === null ? null : Math.round(left);
}

/** Leave of the month by kind, on working days its contracts cover. */
function leaveLines(
	calendar: LeaveCalendar,
	covered: (day: Day) => boolean,
	first: Day,
	last: Day,
	pays: ReadonlyMap<string, LeavePay>,
): LeaveLine[] {
	const lines = new Map<string, LeaveLine>();
	for (const request of calendar.leave) {
		for (const [day, halves] of halfDaysByDay(request, calendar)) {
			if (day < first || day > last || !covered(day)) continue;
			const line = lines.get(request.kindKey) ?? {
				kind: request.kindKey,
				name: request.kindName,
				pay: pays.get(request.kindKey) ?? "paid",
				halfDays: 0,
				minutes: 0,
				days: [],
			};
			line.halfDays += halves;
			// Exact: a half day of an odd-minute day is half a minute; the line rounds once below.
			line.minutes += (calendar.timetable(day).minutes * halves) / 2;
			line.days.push(day);
			lines.set(request.kindKey, line);
		}
	}
	return [...lines.values()]
		.map((line) => ({
			...line,
			minutes: Math.round(line.minutes),
			days: [...new Set(line.days)].sort(),
		}))
		.sort((a, b) => a.kind.localeCompare(b.kind));
}

/** The time of an entry, in milliseconds. */
function msOf(entry: { startedAt: Date; endedAt: Date | null }): number {
	return Math.max(0, (entry.endedAt?.getTime() ?? 0) - entry.startedAt.getTime());
}

/**
 * The month `month` of the organisation at `now`: each person with an
 * employee contract on a day of it, their figures and detail lines, the
 * people with time and no contract, and what stops the export.
 */
export async function payrollMonth(
	scope: OrganisationScope,
	organisation: PayrollOrganisation,
	month: Month,
	now: number,
): Promise<PayrollMonth> {
	const { first, last } = monthDays(month);
	const days = daysFrom(first, last);
	const overlapping = await scope.contracts.select((c) =>
		and(lte(c.startsOn, last), or(isNull(c.endsOn), gte(c.endsOn, first))),
	);
	const contracted = [...new Set(overlapping.map((c) => c.userId))];
	const entries = await scope.timeEntries.select((e) =>
		and(gte(e.spentOn, first), lte(e.spentOn, last), isNotNull(e.endedAt)),
	);
	const allContracts = await contractsOf(scope, contracted);
	const employeeContracts = (userId: string) => (allContracts.get(userId) ?? []).filter(isEmployee);
	const payrollIds = contracted.filter((id) =>
		employeeContracts(id).some(
			(c) => c.startsOn <= last && (c.endsOn === null || c.endsOn >= first),
		),
	);
	const noContractIds = [
		...new Set(entries.map((e) => e.userId).filter((id) => !contracted.includes(id))),
	];

	const [accounts, context, kindRows, pending, waiting, codes, expenseRows, categories] =
		await Promise.all([
			accountsOf([...payrollIds, ...noContractIds]),
			leaveContext(scope, payrollIds, first, last),
			scope.leaveKinds.select(),
			payrollIds.length === 0
				? []
				: scope.leaveRequests.select((r) =>
						and(
							among(r.userId, payrollIds),
							eq(r.status, "pending"),
							lte(r.startsOn, last),
							gte(r.endsOn, first),
						),
					),
			waitingForPayrollOf(scope, payrollIds, first, last),
			codesOf(
				scope,
				[...new Set(entries.map((e) => e.projectId))],
				[...new Set(entries.flatMap((e) => (e.workPackageId ? [e.workPackageId] : [])))],
			),
			payrollIds.length === 0
				? []
				: scope.expenses.select((e) =>
						and(
							among(e.userId, payrollIds),
							gte(e.spentOn, first),
							lte(e.spentOn, last),
							eq(e.reimbursable, true),
						),
					),
			scope.expenseCategories.select(),
		]);
	const nameOf = (id: string) => accounts.get(id)?.name ?? "A former member";
	const pays = new Map(kindRows.map((k) => [k.key, LeavePay.parse(k.pay)]));
	const categoryNames = new Map(categories.map((c) => [c.id, c.name]));
	const zones = payrollIds.map((userId) => ({
		userId,
		zone: zoneOf({ timeZone: accounts.get(userId)?.timeZone ?? null }, organisation),
	}));

	// Time off in lieu and annual leave reach back before the month: everyone's inputs in a fixed handful of statements.
	const kindOf = (key: string) => context.kinds.find((k) => k.key === key);
	const toilKind = kindOf(TOIL_KIND);
	const annualKind = kindOf("annual");
	const holidaysOn = kindOf(HOLIDAY_KIND)?.enabled ?? true;
	// Each banker's days are read from their own first banking day, not everyone's earliest.
	const bankers = toilKind
		? zones.flatMap((each) => {
				const from = bankingSpans(allContracts.get(each.userId) ?? [])
					.map((s) => s.first)
					.sort()[0];
				return from === undefined ? [] : [{ ...each, from }];
			})
		: [];
	const banks = new Set(bankers.map((b) => b.userId));
	const bankingFirst = bankers.map((b) => b.from).sort()[0];
	const [
		holidayRows,
		overtimeRows,
		toilRequests,
		annualRequests,
		adjustments,
		settings,
		flagsByPerson,
		mileageByPerson,
		overLimit,
		reasonsByPerson,
		bankedReasons,
	] = await Promise.all([
		holidaysOn ? publicHolidaysOf(scope) : Promise.resolve([]),
		bankingFirst === undefined || bankingFirst > last
			? []
			: scope.timeEntries.select((e) =>
					and(
						among(
							e.userId,
							bankers.map((b) => b.userId),
						),
						eq(e.overtime, true),
						isNotNull(e.endedAt),
						gte(e.spentOn, bankingFirst),
						lte(e.spentOn, last),
					),
				),
		toilKind && bankers.length > 0
			? scope.leaveRequests.select((r) =>
					and(
						among(
							r.userId,
							bankers.map((b) => b.userId),
						),
						eq(r.kindId, toilKind.id),
						inArray(r.status, ["pending", "approved"]),
					),
				)
			: [],
		annualKind && payrollIds.length > 0
			? scope.leaveRequests.select((r) =>
					and(
						among(r.userId, payrollIds),
						eq(r.kindId, annualKind.id),
						inArray(r.status, ["pending", "approved"]),
					),
				)
			: [],
		annualKind && payrollIds.length > 0
			? scope.leaveAdjustments.select((a) =>
					and(among(a.userId, payrollIds), eq(a.kindId, annualKind.id)),
				)
			: [],
		leaveYearSettingsOf(organisation.id),
		expenseFlagsOf(scope, payrollIds, month),
		mileageOf(scope, payrollIds, month),
		daysOverOf(
			scope,
			payrollIds.map((userId) => ({ id: userId, userId, startsOn: first, endsOn: last })),
			now,
		),
		lockReasonsOfPeople(scope, zones, first, last, now),
		bankingFirst === undefined || bankingFirst > last
			? new Map<string, Map<Day, LockReason>>()
			: lockReasonsOfPeople(scope, bankers, bankingFirst, last, now),
	]);
	const allHolidays = new Map(holidayRows.map((h) => [h.day, h.name]));
	// Each result grouped once by person, so the loop below looks a person up instead of scanning everyone's rows.
	const byUser = <T extends { userId: string }>(rows: readonly T[]) =>
		groupBy(rows, (r) => r.userId);
	const entriesOf = byUser(entries);
	const overtimeOf = byUser(overtimeRows);
	const toilRequestsOf = byUser(toilRequests);
	const pendingOf = byUser(pending);
	const expensesOf = byUser(expenseRows);
	const annualOf = byUser(annualRequests);
	const adjustmentsOf = byUser(adjustments);

	const refusals: Refusal[] = [];
	if (dayOf(now, organisation.timeZone) <= last) refusals.push(notEnded(month));

	const people: PayrollMonth["people"] = [];
	for (const { userId, zone } of zones) {
		const name = nameOf(userId);
		const contracts = employeeContracts(userId);
		const coveredBy = (day: Day) => spanOn(contracts, day);
		const covered = days.filter((day) => coveredBy(day) !== undefined);
		const calendar = calendarOf(context, userId);
		const own = entriesOf.get(userId) ?? [];
		const everyContract = allContracts.get(userId) ?? [];
		const reasons = reasonsByPerson.get(userId) ?? new Map<Day, LockReason>();
		const flags = flagsByPerson.get(userId) ?? [];
		const mileage = mileageByPerson.get(userId) ?? mileageInMonth([], first, last);
		const toil =
			toilKind && banks.has(userId)
				? toilFrom({
						kind: toilKind,
						contracts: everyContract,
						calendar: { timetable: calendar.timetable, holidays: allHolidays },
						overtimeMs: bankedOvertime(everyContract, overtimeOf.get(userId) ?? []),
						reasons: bankedReasons.get(userId) ?? new Map(),
						requests: toilRequestsOf.get(userId) ?? [],
						zone,
						today: last,
					})
				: null;
		const counts = (day: Day) => {
			const reason = reasons.get(day);
			return reason === "approved" || reason === "locked-through";
		};

		// Each week with a covered day neither approved nor locked stops the export, once.
		const weeks = new Set(
			covered
				.filter((day) => !counts(day))
				.map((day) => periodContaining(day, organisation.weekStartsOn).startsOn),
		);
		for (const week of [...weeks].sort()) refusals.push(weekNotApproved(userId, name, week));
		for (const request of pendingOf.get(userId) ?? []) {
			refusals.push(leaveWaiting(userId, name, request.startsOn, request.endsOn));
		}
		const waits = waiting.get(userId);
		if (waits) {
			const total = waits.total
				.map((m) => formatMoney(m.amountMinor, m.currency, LOCALE))
				.join(" + ");
			refusals.push(expensesWaiting(userId, name, waits.ids.length, total));
		}
		const byDay = new Map<Day, number>();
		for (const entry of own)
			byDay.set(entry.spentOn, (byDay.get(entry.spentOn) ?? 0) + msOf(entry));
		for (const [day, ms] of [...byDay].sort(([a], [b]) => (a < b ? -1 : 1))) {
			if (ms > DAY_MINUTES * 60_000) refusals.push(dayOver24(userId, name, day));
		}
		for (const over of overLimit.get(userId) ?? []) {
			if (coveredBy(over.day)) refusals.push(dayOverLimit(userId, name, over.day));
		}

		// Time, by day, kind and project: the whole minutes of each line, as a summary adds them.
		const lines = new Map<string, DetailLine & { ms: number }>();
		const outside = new Set<Day>();
		for (const entry of own) {
			const day = entry.spentOn;
			const contract = coveredBy(day);
			if (!contract) {
				outside.add(day);
				continue;
			}
			if (!counts(day)) continue;
			const terms = versionOn(contract, day);
			let kind: DetailLine["kind"] = "regular";
			let of: string | null = null;
			if (entry.overtime) {
				const restDay = calendar.holidays.has(day) || calendar.timetable(day).minutes === 0;
				const multiplier = overtimeMultiplierOn(terms, restDay);
				if (terms.overtimePay === "toil") kind = "overtime_toil";
				else if (multiplier === null) kind = "overtime_unpaid";
				else {
					kind = "overtime_paid";
					of = String(multiplier);
				}
			}
			const project = codes.project.get(entry.projectId);
			const workPackageCode = entry.workPackageId
				? (codes.workPackage.get(entry.workPackageId) ?? null)
				: null;
			const key = [day, kind, of, entry.projectId, entry.workPackageId].join(" ");
			const line = lines.get(key) ?? {
				day,
				kind,
				of,
				pay: null,
				clientCode: project?.clientCode ?? null,
				projectCode: project?.code ?? null,
				workPackageCode,
				minutes: 0,
				amountMinor: null,
				currency: null,
				ms: 0,
			};
			line.ms += msOf(entry);
			lines.set(key, line);
		}
		const timeLines: DetailLine[] = [...lines.values()].map(({ ms, ...line }) => ({
			...line,
			minutes: wholeMinutes(ms),
		}));
		const sum = (kind: DetailLine["kind"], of?: string) =>
			timeLines
				.filter((l) => l.kind === kind && (of === undefined || l.of === of))
				.reduce((total, l) => total + l.minutes, 0);
		const multipliers = [
			...new Set(timeLines.flatMap((l) => (l.kind === "overtime_paid" && l.of ? [l.of] : []))),
		]
			.map(Number)
			.sort((a, b) => a - b);

		const leave = leaveLines(calendar, (day) => coveredBy(day) !== undefined, first, last, pays);
		const holidays = covered.flatMap((day) => {
			const holiday = calendar.holidays.get(day);
			const minutes = calendar.timetable(day).minutes;
			return holiday !== undefined && minutes > 0 ? [{ day, name: holiday, minutes }] : [];
		});
		const leaveDetail: DetailLine[] = [
			...leave.flatMap((line) =>
				line.days.map((day) => {
					const halves = calendar.leave
						.filter((r) => r.kindKey === line.kind)
						.reduce((most, r) => Math.max(most, halfDaysByDay(r, calendar).get(day) ?? 0), 0);
					return {
						day,
						kind: "leave" as const,
						of: line.kind,
						pay: line.pay,
						clientCode: null,
						projectCode: null,
						workPackageCode: null,
						minutes: Math.round((calendar.timetable(day).minutes * halves) / 2),
						amountMinor: null,
						currency: null,
					};
				}),
			),
			...holidays.map((h) => ({
				day: h.day,
				kind: "public_holiday" as const,
				of: null,
				pay: null,
				clientCode: null,
				projectCode: null,
				workPackageCode: null,
				minutes: h.minutes,
				amountMinor: null,
				currency: null,
			})),
		];

		// Expenses to pay back: of a counted day, and accepted where the contract asks.
		const allTerms = allContracts.get(userId) ?? [];
		const reimbursed = (expensesOf.get(userId) ?? []).filter(
			(e) =>
				counts(e.spentOn) &&
				(!acceptedForPayrollAsked(e, expenseTermsOn(allTerms, e.spentOn)) || e.acceptedAt !== null),
		);
		const expenseTotals = new Map<
			string,
			{ currency: string; category: string; amountMinor: number }
		>();
		for (const e of reimbursed) {
			const category = categoryNames.get(e.categoryId) ?? "A deleted category";
			const key = `${e.currency} ${category}`;
			const found = expenseTotals.get(key) ?? { currency: e.currency, category, amountMinor: 0 };
			found.amountMinor += e.amountMinor;
			expenseTotals.set(key, found);
		}
		const expenseDetail: DetailLine[] = reimbursed.map((e) => {
			const project = e.projectId ? codes.project.get(e.projectId) : undefined;
			return {
				day: e.spentOn,
				kind: "expense",
				of: categoryNames.get(e.categoryId) ?? "A deleted category",
				pay: null,
				clientCode: project?.clientCode ?? null,
				projectCode: project?.code ?? null,
				workPackageCode: null,
				minutes: 0,
				amountMinor: e.amountMinor,
				currency: e.currency,
			};
		});

		// The contract the month's last covered day is under, and whether they started or left.
		const lastCovered = covered.at(-1) ?? first;
		const contract = coveredBy(lastCovered) ?? (contracts[0] as Contract);
		const terms = versionOn(contract, lastCovered);
		const started = contracts.some(
			(c) => c.startsOn >= first && c.startsOn <= last && !coveredBy(addDays(c.startsOn, -1)),
		);
		const leaving = contracts.find(
			(c) =>
				c.endsOn !== null &&
				c.endsOn >= first &&
				c.endsOn <= last &&
				!coveredBy(addDays(c.endsOn, 1)),
		);
		const annualLeft = annualKind
			? annualLeftOn(
					{
						contracts: everyContract,
						settings,
						allowanceHalfDays: annualKind.allowanceHalfDays,
						calendar: { timetable: calendar.timetable, holidays: allHolidays },
						requests: (annualOf.get(userId) ?? []).map((r) => ({
							...r,
							status: LeaveStatus.parse(r.status),
						})),
						adjustments: adjustmentsOf.get(userId) ?? [],
					},
					leaving?.endsOn ?? last,
				)
			: null;

		const toilFigures = toil?.banks
			? (() => {
					const before = toilLedger(toil.earnings, toil.takings, addDays(first, -1));
					return {
						// Each figure rounded once: a half day off an odd-minute day takes half a minute.
						earned: Math.round(toil.ledger.earned - before.earned),
						taken: Math.round(toil.ledger.taken - before.taken),
						expired: Math.round(toil.ledger.expired - before.expired),
						balance: Math.round(toil.ledger.balance),
					};
				})()
			: null;

		const personFlags: Flag[] = [];
		if (toilFigures && toilFigures.balance < 0) {
			personFlags.push({
				kind: "toil_below_zero",
				words: `Time off in lieu below nothing: minus ${formatDuration(-toilFigures.balance * 60)}`,
			});
		}
		if (outside.size > 0) {
			personFlags.push({
				kind: "outside_contract",
				words: `Time on ${outside.size === 1 ? "1 day" : `${outside.size} days`} outside a contract, left out`,
			});
		}
		for (const words of new Set(flags.map((f) => flagSentence(f, `${name}'s`, true)))) {
			personFlags.push({ kind: "expense_over_limit", words });
		}

		const person: PersonMonth = {
			userId,
			name,
			...splitName(name),
			email: accounts.get(userId)?.email ?? "",
			worksNumber: contract.worksNumber,
			contract: {
				id: contract.id,
				kind: contract.kind,
				jobTitle: terms.jobTitle,
				startsOn: contract.startsOn,
				endsOn: contract.endsOn,
				started,
				left: leaving !== undefined,
			},
			pay: { basis: terms.payBasis, amountMinor: terms.payMinor, currency: terms.currency },
			hours: {
				// Exact to the half minute of an odd-minute half day; the month's total is rounded once.
				expected: Math.round(
					covered.reduce((total, day) => total + dayStatus(calendar, day).expectedMinutes, 0),
				),
				regular: sum("regular"),
				overtimeUnpaid: sum("overtime_unpaid"),
				overtimePaid: multipliers.map((bp) => ({
					multiplierBp: bp,
					minutes: sum("overtime_paid", String(bp)),
				})),
				overtimeToil: sum("overtime_toil"),
			},
			toil: toilFigures,
			leave,
			holidays,
			annualLeftMinutes: annualLeft,
			leavingLeftMinutes: leaving ? annualLeft : null,
			expenses: [...expenseTotals.values()].sort((a, b) =>
				a.currency === b.currency
					? a.category.localeCompare(b.category)
					: a.currency < b.currency
						? -1
						: 1,
			),
			mileage: {
				milesMonthMilli: mileage.milesInMonthMilli,
				milesTaxYearMilli: mileage.milesTaxYearMilli,
				excessMonthMinor: mileage.excessInMonthMinor,
				excessTaxYearMinor: mileage.excessTaxYearMinor,
			},
			flags: personFlags,
		};
		const detail = [...timeLines, ...leaveDetail, ...expenseDetail].sort((a, b) =>
			a.day === b.day ? 0 : a.day < b.day ? -1 : 1,
		);
		people.push({ person: PersonMonth.parse(person), detail });
	}
	people.sort(byNameThenId);

	const noContract = noContractIds
		.map((userId) => {
			const own = entriesOf.get(userId) ?? [];
			const minutes = (overtime: boolean) =>
				wholeMinutes(own.filter((e) => e.overtime === overtime).reduce((t, e) => t + msOf(e), 0));
			return {
				userId,
				name: nameOf(userId),
				regularMinutes: minutes(false),
				overtimeMinutes: minutes(true),
			};
		})
		.sort((a, b) => a.name.localeCompare(b.name, LOCALE));

	return { month, first, last, people, noContract, refusals };
}

/** By name, then by id where two people share one: the one order of a run's and a preview's people. */
function byNameThenId(a: { person: PersonMonth }, b: { person: PersonMonth }): number {
	return (
		a.person.name.localeCompare(b.person.name, LOCALE) ||
		(a.person.userId < b.person.userId ? -1 : a.person.userId > b.person.userId ? 1 : 0)
	);
}

/** A run as the page lists it. */
export interface RunSummary {
	id: string;
	month: Month;
	format: PayrollFormat;
	people: number;
	createdAt: number;
	createdByName: string;
	replacesRunId: string | null;
	leftOut: string[];
	/** The organisation's name when it was exported, for its file. */
	organisationName: string;
	/** The day it was exported in the organisation's zone then, for its file's name. */
	exportedOn: Day;
}

/** A `payroll_runs` row, as `summaryOf` reads it. */
interface RunRow {
	id: string;
	month: string;
	format: string;
	people: number;
	createdAt: Date;
	createdByName: string;
	replacesRunId: string | null;
	leftOut: string[];
	organisationName: string;
	exportedOn: string;
}

function summaryOf(row: RunRow): RunSummary {
	return {
		id: row.id,
		month: row.month,
		format: PayrollFormat.parse(row.format),
		people: row.people,
		createdAt: row.createdAt.getTime(),
		createdByName: row.createdByName,
		replacesRunId: row.replacesRunId,
		leftOut: row.leftOut,
		organisationName: row.organisationName,
		exportedOn: row.exportedOn,
	};
}

/** The runs of `month`, newest first. */
export async function runsOf(scope: OrganisationScope, month: Month): Promise<RunSummary[]> {
	const rows = await scope.payrollRuns.select((r) => eq(r.month, month), {
		orderBy: (r) => [desc(r.createdAt), desc(r.id)],
	});
	return rows.map(summaryOf);
}

/**
 * What a reopened week or a changed contract warns where a run already holds
 * the person's days from `first` to `last` (null: on, with no end): the latest
 * run of each month it touches that holds them (section 4, "Reopening is
 * allowed and warned"). Null where no run does.
 */
export async function exportedWarning(
	scope: OrganisationScope,
	zone: string,
	userId: string,
	first: Day,
	last: Day | null,
): Promise<string | null> {
	const held = await scope.payrollRunPeople.select((p) => eq(p.userId, userId));
	if (held.length === 0) return null;
	const rows = await scope.payrollRuns.select(
		(r) =>
			and(
				among(
					r.id,
					held.map((p) => p.runId),
				),
				gte(r.month, monthOf(first)),
				last === null ? undefined : lte(r.month, monthOf(last)),
			),
		{ orderBy: (r) => [desc(r.createdAt), desc(r.id)] },
	);
	const latest = new Map<Month, number>();
	for (const row of rows) {
		if (!latest.has(row.month)) latest.set(row.month, row.createdAt.getTime());
	}
	return exportedSentence(
		[...latest].map(([month, at]) => ({ month, at })),
		zone,
	);
}

/**
 * The people of the run `runId`, as its files read them: by name, and by
 * their id where two share a name, so every download lists them the same.
 */
async function runPeopleOf(scope: OrganisationScope, runId: string): Promise<RunPerson[]> {
	const rows = await scope.payrollRunPeople.select((p) => eq(p.runId, runId), {
		orderBy: (p) => [asc(p.name), asc(p.userId)],
	});
	return rows
		.map((row) => ({
			person: PersonMonth.parse(row.figures),
			detail: DetailLines.parse(row.detail),
			changes: row.changes === null ? null : Changes.parse(row.changes),
		}))
		.sort(byNameThenId);
}

/** The run `runId` with its people, or null where the organisation has no such run. */
export async function runOf(scope: OrganisationScope, runId: string) {
	const [row] = await scope.payrollRuns.select((r) => eq(r.id, runId));
	if (!row) return null;
	return { run: summaryOf(row), people: await runPeopleOf(scope, row.id) };
}

/**
 * Each person of the month's latest run with what changed since, for the
 * page's preview: the figures that moved, or null for one not in it.
 */
export async function changesSince(
	scope: OrganisationScope,
	latest: RunSummary | undefined,
	people: readonly { person: PersonMonth }[],
): Promise<Map<string, string[] | null>> {
	const changes = new Map<string, string[] | null>();
	if (!latest) return changes;
	const before = new Map(
		(await runPeopleOf(scope, latest.id)).map((r) => [r.person.userId, r.person]),
	);
	for (const { person } of people) {
		const was = before.get(person.userId);
		changes.set(person.userId, was ? changesBetween(was, person) : null);
	}
	return changes;
}

/** What exporting a month came to. */
export type Exported = { ok: true; run: RunSummary } | { ok: false; refusals: Refusal[] };

/**
 * Exports `month` in `format` as `actor` at `now`: refused with every reason
 * while anything stops it; else a run of every person's figures, naming the
 * month's run before it and what changed since, recorded as
 * `payroll.exported`, all in one batch.
 */
export async function exportMonth(
	scope: OrganisationScope,
	organisation: PayrollOrganisation & { name: string },
	actor: { id: string; name: string },
	month: Month,
	format: PayrollFormat,
	now: number,
): Promise<Exported> {
	const preview = await payrollMonth(scope, organisation, month, now);
	const refusals = refusalsFor(
		format,
		preview.refusals,
		preview.people.map((p) => p.person),
	);
	if (refusals.length > 0) return { ok: false, refusals };
	const [replaced] = await runsOf(scope, month);
	const before = new Map(
		(replaced ? await runPeopleOf(scope, replaced.id) : []).map((r) => [r.person.userId, r.person]),
	);
	const runId = uuidv7();
	const at = new Date(now);
	const leftOut = [...before.values()]
		.filter((p) => !preview.people.some((r) => r.person.userId === p.userId))
		.map((p) => p.name);
	const [rows] = await scope.batch([
		scope.payrollRuns.statements.insert({
			id: runId,
			month,
			format,
			people: preview.people.length,
			replacesRunId: replaced?.id ?? null,
			leftOut,
			createdBy: actor.id,
			createdByName: actor.name,
			// The file's name and the ZIP's comment are made from these, so a later rename or zone changes nothing.
			organisationName: organisation.name,
			exportedOn: dayOf(now, organisation.timeZone),
			createdAt: at,
			updatedAt: at,
		}),
		...preview.people.map(({ person, detail }) => {
			const was = before.get(person.userId);
			return scope.payrollRunPeople.statements.insert({
				runId,
				userId: person.userId,
				contractId: person.contract?.id ?? null,
				name: person.name,
				worksNumber: person.worksNumber,
				expectedMinutes: person.hours.expected,
				regularMinutes: person.hours.regular,
				overtimeMinutes:
					person.hours.overtimeUnpaid +
					person.hours.overtimeToil +
					person.hours.overtimePaid.reduce((sum, o) => sum + o.minutes, 0),
				leaveMinutes: person.leave.reduce((sum, l) => sum + l.minutes, 0),
				figures: person,
				detail,
				changes: replaced && was ? changesBetween(was, person) : null,
				createdAt: at,
				updatedAt: at,
			});
		}),
		recordStatement(
			scope,
			actor.id,
			"payroll.exported",
			{ type: "payroll_run", id: runId },
			{
				after: {
					month,
					format,
					people: preview.people.length,
					...(replaced
						? { replaces: formatDayAndTime(replaced.createdAt, organisation.timeZone) }
						: {}),
				},
			},
		),
	]);
	const [row] = rows;
	if (!row) throw new Error("The run was not written.");
	return { ok: true, run: summaryOf(row) };
}

/**
 * Deletes, in every organisation, each payroll run whose month ended in a tax
 * year the pay class keeps no longer (`payClassDeletableBy`), its people with
 * it; run by the daily job. A run holding anybody whose records are held is
 * kept whole. Returns how many runs.
 */
export async function deleteExpiredPayrollRuns(database: D1Database, now: Date): Promise<number> {
	const { results } = await database
		.prepare(
			`delete from payroll_runs as r
			where date(r.month || '-01', '+1 month', '-1 day') <= ?1
				and not exists (select 1 from payroll_run_people as p where p.organisation_id = r.organisation_id and p.run_id = r.id and ${HELD("p")})
			returning id`,
		)
		.bind(payClassDeletableBy(dayOf(now.getTime(), "UTC")))
		.all<{ id: string }>();
	return results.length;
}
