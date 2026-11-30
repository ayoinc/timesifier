import { BASIS_POINTS } from "~/money/money";
import { addDays, type Day } from "~/time/calendar";
import { formatDuration } from "~/time/format";

/**
 * Time off in lieu (TS-098c, decision 83; research/contracts-model.md
 * section 3). Overtime worked under a contract that banks it earns
 * `minutes × multiplier ÷ 10000` minutes, on the day it was worked, once that
 * day's week is approved or the day is locked. A request of the kind Time off
 * in lieu takes it, on the day the request is approved. What is earned
 * expires a number of days after the day it was earned, oldest first, and
 * what is taken uses the oldest first. A person holds at most a cap: overtime
 * that would go past it earns nothing.
 *
 * Nothing is stored. Like a lock (`lockOf`), the ledger is worked out from
 * what is there each time it is read: a week reopened simply no longer
 * earns, and a request cancelled no longer takes. Nothing here reads the
 * database: `toil.server.ts` does.
 */

/** Overtime that earns time off in lieu on one day. */
export interface ToilEarning {
	/** The day the overtime was worked. */
	day: Day;
	/** The overtime worked that day, in whole minutes, before its multiplier. */
	overtimeMinutes: number;
	/** The multiplier of that day, in basis points: the rest-day one on a rest day (D8). */
	multiplierBp: number;
	/** Days after `day` that what it earns expires. */
	expiresAfterDays: number;
	/** The most time off in lieu the person may hold that day, in minutes. */
	capMinutes: number;
}

/** Time off in lieu taken: an approved request, on the day it was approved. */
export interface ToilTaking {
	day: Day;
	minutes: number;
}

/** What one day's overtime earned and has left. */
export interface ToilLot {
	earnedOn: Day;
	/** The first day it is no longer held. */
	expiresOn: Day;
	/** What it earned, after the cap. */
	minutes: number;
	/** What is left of it, neither taken nor expired. */
	left: number;
}

/** Overtime past the cap, which earned less than its multiplier gave, or nothing. */
export interface ToilCapped {
	day: Day;
	/** The minutes of time off in lieu it would have earned and did not. */
	minutes: number;
	capMinutes: number;
}

/** Time off in lieu that expired on a day. */
export interface ToilExpiry {
	/** The day it was no longer held. */
	day: Day;
	minutes: number;
	earnedOn: Day;
}

/** A person's time off in lieu as it stands on a day. */
export interface ToilLedger {
	/** All earned, after the cap. */
	earned: number;
	/** All taken by approved requests. */
	taken: number;
	/** All expired. */
	expired: number;
	/** What is held: earned less taken and expired. Below zero when more was taken than is earned. */
	balance: number;
	/** What is held, oldest first, each with the day it expires. */
	lots: ToilLot[];
	/** What expired, by day. */
	expiries: ToilExpiry[];
	/** The days whose overtime earned less than it would have, the cap being reached. */
	capped: ToilCapped[];
}

/** The minutes of time off in lieu `overtimeMinutes` earn at `multiplierBp`, to the nearest minute. */
export function toilMinutes(overtimeMinutes: number, multiplierBp: number): number {
	return Math.round((overtimeMinutes * multiplierBp) / BASIS_POINTS);
}

/**
 * The ledger on `today`, from what earned and what took. Each day, in order:
 * what expires that day goes; then the day's overtime earns, first making up
 * anything taken beyond what was held, then up to the cap; then what is taken
 * that day uses the oldest first, and what is taken beyond what is held is
 * held below zero until overtime makes it up. Nothing after `today` counts.
 *
 * Whatever happens, `earned` = `taken` + `expired` + `balance`.
 */
export function toilLedger(
	earnings: readonly ToilEarning[],
	takings: readonly ToilTaking[],
	today: Day,
): ToilLedger {
	const days = [...new Set([...earnings.map((e) => e.day), ...takings.map((t) => t.day), today])]
		.filter((day) => day <= today)
		.sort();
	const lots: ToilLot[] = [];
	const expiries: ToilExpiry[] = [];
	const capped: ToilCapped[] = [];
	let owed = 0;
	let earned = 0;
	let taken = 0;
	let expired = 0;
	const held = () => lots.reduce((sum, lot) => sum + lot.left, 0) - owed;
	/** Expires every lot whose day has come by `day`, on its own day. */
	const expireBy = (day: Day) => {
		for (const lot of lots) {
			if (lot.left > 0 && lot.expiresOn <= day) {
				expiries.push({ day: lot.expiresOn, minutes: lot.left, earnedOn: lot.earnedOn });
				expired += lot.left;
				lot.left = 0;
			}
		}
	};
	for (const day of days) {
		expireBy(day);
		for (const earning of earnings) {
			if (earning.day !== day) continue;
			const worth = toilMinutes(earning.overtimeMinutes, earning.multiplierBp);
			if (worth <= 0) continue;
			const room = Math.max(0, earning.capMinutes - held());
			const minutes = Math.min(worth, room);
			if (minutes < worth) {
				capped.push({ day, minutes: worth - minutes, capMinutes: earning.capMinutes });
			}
			if (minutes === 0) continue;
			earned += minutes;
			const repaid = Math.min(owed, minutes);
			owed -= repaid;
			lots.push({
				earnedOn: day,
				expiresOn: addDays(day, earning.expiresAfterDays),
				minutes,
				left: minutes - repaid,
			});
		}
		for (const taking of takings) {
			if (taking.day !== day || taking.minutes <= 0) continue;
			taken += taking.minutes;
			let wanted = taking.minutes;
			for (const lot of lots) {
				if (wanted === 0) break;
				const used = Math.min(lot.left, wanted);
				lot.left -= used;
				wanted -= used;
			}
			owed += wanted;
		}
	}
	expireBy(today);
	const holding = lots.filter((lot) => lot.left > 0);
	return {
		earned,
		taken,
		expired,
		balance: held(),
		lots: holding,
		expiries: expiries.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0)),
		capped,
	};
}

/** Minutes as the Timesheet writes them: "6:00", "-1:30". */
export function toilWords(minutes: number): string {
	return minutes < 0 ? `-${formatDuration(-minutes * 60)}` : formatDuration(minutes * 60);
}

/**
 * Why a request for `asked` minutes is refused, or null when it may be made:
 * it may take what is held less what already waits for a decision. `holder`
 * begins the sentence: "You have", or "Bea has" to the person deciding.
 */
export function toilRefusal(
	balance: number,
	waiting: number,
	asked: number,
	holder = "You have",
): string | null {
	const free = balance - waiting;
	if (asked <= free) return null;
	const have = `${holder} ${toilWords(Math.max(0, balance))} of time off in lieu`;
	const waits = waiting > 0 ? `, and ${toilWords(waiting)} of it is already asked for` : "";
	return `${have}${waits}. This asks for ${toilWords(asked)}.`;
}

/**
 * The person's balance in a sentence, as Time off shows it: "Time off in
 * lieu: 6:00. 2:30 of it expires on Fri 13 Feb." The soonest expiry is said;
 * below zero it says so.
 */
export function toilSentence(
	ledger: Pick<ToilLedger, "balance" | "lots">,
	formatDay: (day: Day) => string,
): string {
	if (ledger.balance < 0) {
		return `Time off in lieu: ${toilWords(ledger.balance)}. More was taken than overtime has earned: a week reopened took back what it earned.`;
	}
	const first = ledger.lots[0];
	if (!first) return `Time off in lieu: ${toilWords(ledger.balance)}.`;
	const soonest = ledger.lots
		.filter((lot) => lot.expiresOn === first.expiresOn)
		.reduce((sum, lot) => sum + lot.left, 0);
	return `Time off in lieu: ${toilWords(ledger.balance)}. ${toilWords(soonest)} of it expires on ${formatDay(first.expiresOn)}.`;
}

/** What Time off shows of the balance: its sentence and the figures, and each day some of it expires. */
export function toilBalanceWords(
	ledger: ToilLedger,
	waiting: number,
	formatDay: (day: Day) => string,
): { detail: string; value: string; expiries: { day: Day; title: string; detail: string }[] } {
	const figures = [
		`Earned: ${toilWords(ledger.earned)}.`,
		`Taken: ${toilWords(ledger.taken)}${waiting > 0 ? `; waiting: ${toilWords(waiting)}` : ""}.`,
		...(ledger.expired > 0 ? [`Expired: ${toilWords(ledger.expired)}.`] : []),
	];
	const byDay = new Map<Day, { minutes: number; earnedOn: Day[] }>();
	for (const lot of ledger.lots) {
		const found = byDay.get(lot.expiresOn) ?? { minutes: 0, earnedOn: [] };
		found.minutes += lot.left;
		found.earnedOn.push(lot.earnedOn);
		byDay.set(lot.expiresOn, found);
	}
	return {
		detail: `${toilSentence(ledger, formatDay)} ${figures.join(" ")}`,
		value:
			ledger.balance < 0
				? `${toilWords(-ledger.balance)} over`
				: `${toilWords(ledger.balance)} held`,
		expiries: [...byDay].map(([day, { minutes, earnedOn }]) => ({
			day,
			title: `${toilWords(minutes)} expires on ${formatDay(day)}`,
			detail: `Earned on ${earnedOn.map(formatDay).join(", ")}.`,
		})),
	};
}

/** The sentence Approvals shows of a week whose overtime the cap kept from earning: "Bea's time off in lieu is at its cap of 22:30. This week's 2:00 of overtime earns none." */
export function cappedSentence(
	name: string,
	capped: readonly ToilCapped[],
	week: readonly Pick<ToilEarning, "overtimeMinutes" | "multiplierBp">[],
): string | null {
	const last = capped.at(-1);
	if (!last) return null;
	const lost = capped.reduce((sum, c) => sum + c.minutes, 0);
	const overtime = week.reduce((sum, e) => sum + e.overtimeMinutes, 0);
	const worth = week.reduce((sum, e) => sum + toilMinutes(e.overtimeMinutes, e.multiplierBp), 0);
	const earns =
		lost >= worth ? "none" : `${toilWords(worth - lost)} of the ${toilWords(worth)} it would`;
	return `${name}'s time off in lieu is at its cap of ${toilWords(last.capMinutes)}. This week's ${toilWords(overtime)} of overtime earns ${earns}.`;
}
