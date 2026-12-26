import { type KeyboardEvent, useRef, useState } from "react";
import { Link } from "react-router";
import { cx } from "~/components/cx";
import { finishRunningTransition } from "~/shell/transitions";
import type { Day } from "~/time/calendar";
import { formatDayOfMonth, formatWeekday } from "~/time/format";
import { ByProject } from "./CalendarYear";
import { useDragSelect } from "./calendar-drag";
import { focusItem, useRovingFocus } from "./calendar-focus";
import type { MonthSheet } from "./calendar-sheets";
import { refusalOfDay, ruleWords } from "./DayRules";
import { formatDuration } from "./durations";
import { useDayFormat } from "./format";
import { selectDays } from "./selection";
import { useTrackTime } from "./TrackTime";
import type { CalendarData } from "./timesheet.server";
import { calendarPath, dayPath } from "./views";
import type { ProjectTotal } from "./year-sheet";

/**
 * The month calendar (TS-062): the month's weeks from the organisation's week
 * start, each day with its total and a bar of its share of the busiest day,
 * today marked, the days of other months muted, and each week's total at the
 * row's end. A day opens the Day view; a week's total opens the week calendar.
 * A day of the month with a limit says what is left of it, one that takes no
 * time says "Closed" and why, and one over its limit by how much (TS-090).
 *
 * A press on a day that is dragged across others selects the days between
 * that take time (TS-161, `selection.ts`): not a day ahead of today, a locked
 * one or a closed one. Releasing opens Track time for those days, which asks
 * for the hours of each. A finger selects after resting 300ms. By keyboard,
 * Shift with an arrow extends the selection from the day with the focus by a
 * day or a week, Enter opens Track time and Escape drops it. Each day
 * selected is outlined, with no movement, and how many are is read out as it
 * changes.
 *
 * For assistive technology it is a grid of weeks by days; arrow keys move
 * between days, Home and End to a week's ends, and Enter opens.
 *
 * Under the grid, one sheet of the month's totals by project (TS-039), added
 * up from the same entries at the same instant as the month's total above.
 */

/** A day's bar, in twelfths of the busiest day: classes, not a `style` (docs/security.md). */
const SHARE = [
	"w-0",
	"w-1/12",
	"w-2/12",
	"w-3/12",
	"w-4/12",
	"w-5/12",
	"w-6/12",
	"w-7/12",
	"w-8/12",
	"w-9/12",
	"w-10/12",
	"w-11/12",
	"w-full",
] as const;

/** The column of each week's total, after the seven days. */
const TOTAL_COLUMN = 7;

export function CalendarMonth({
	data,
	slug,
	sheet,
	byProject,
	title,
}: {
	data: CalendarData;
	slug: string;
	sheet: MonthSheet;
	/** Each project's total on the month's own days, most first: they add up to `sheet.total`. */
	byProject: readonly ProjectTotal[];
	/** The month, as its heading reads: `November 2026`. */
	title: string;
}) {
	const { today, lockedDays, statuses, rules } = data;
	const formatLong = useDayFormat();
	const openTrackTime = useTrackTime();

	const ids = new Set(
		sheet.weeks.flatMap((week) => [...week.days.map((d) => d.day), weekId(week)]),
	);
	const shown = sheet.weeks.flatMap((week) => week.days).find((d) => d.day === today && d.inMonth);
	const firstOfMonth = sheet.weeks.flatMap((week) => week.days).find((d) => d.inMonth);
	const { itemProps } = useRovingFocus(ids, (shown ?? firstOfMonth)?.day ?? "");
	const grid = useRef<HTMLTableElement>(null);

	// What is selected (TS-161): the day pressed and the one reached. A day takes
	// hours when there is a project to track on and it has begun, is not locked
	// and is not closed. The ref is what a release reads, which can come before
	// the last move is drawn.
	const canTrack = data.projects.some((project) => !project.archived);
	const shownDays = sheet.weeks.flatMap((week) => week.days);
	const takes = shownDays.map(({ day }) => ({
		day,
		open:
			canTrack &&
			day <= today &&
			!lockedDays.includes(day) &&
			refusalOfDay(rules.find((rule) => rule.day === day)) === null,
	}));
	const [held, setHeld] = useState<{ anchor: Day; head: Day } | null>(null);
	const heldNow = useRef(held);
	const hold = (next: { anchor: Day; head: Day } | null) => {
		heldNow.current = next;
		setHeld(next);
	};
	const selected = held ? selectDays(takes, held.anchor, held.head) : [];
	/** Opens Track time for the days selected, and lets the selection go. */
	const track = (chosen: readonly Day[]) => {
		hold(null);
		if (chosen.length === 0) return;
		openTrackTime({ day: chosen[0], days: chosen.length > 1 ? chosen : undefined });
	};
	const dayOfLink = (element: Element | null) =>
		(element?.closest<HTMLElement>("a[data-day]")?.dataset.day as Day | undefined) ?? null;
	const drag = useDragSelect(grid, {
		cellOf(target) {
			const day = dayOfLink(target);
			return takes.some((each) => each.day === day && each.open) ? day : null;
		},
		cellAt(x, y) {
			const under = document.elementFromPoint(x, y);
			return grid.current?.contains(under) ? dayOfLink(under) : null;
		},
		onSelect: (anchor, head) => hold({ anchor: anchor as Day, head: head as Day }),
		onRelease() {
			const now = heldNow.current;
			track(now ? selectDays(takes, now.anchor, now.head) : []);
		},
		onDrop: () => hold(null),
	});

	function onKeyDown(event: KeyboardEvent<HTMLTableElement>) {
		const target = event.target as HTMLElement;
		if (target.dataset.focusId === undefined) return;
		let row = Number(target.dataset.row);
		let col = Number(target.dataset.col);
		const last = sheet.weeks.length - 1;

		// The selection (TS-161). The focus stays on the day it started from.
		if (event.key === "Escape") {
			if (held === null) return;
			event.preventDefault();
			event.stopPropagation();
			hold(null);
			return;
		}
		if (event.key === "Enter" && selected.length > 0) {
			event.preventDefault();
			track(selected);
			return;
		}
		if (event.shiftKey && event.key.startsWith("Arrow")) {
			const pressed = target.dataset.day as Day | undefined;
			if (pressed === undefined) return;
			event.preventDefault();
			const anchor = held?.anchor ?? pressed;
			if (!takes.some((each) => each.day === anchor && each.open)) return;
			// A day or a week further, within the days shown.
			const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
			const at = shownDays.findIndex((each) => each.day === (held?.head ?? anchor));
			const head = shownDays[at + (step ?? 0)]?.day;
			if (head !== undefined) hold({ anchor, head });
			return;
		}

		switch (event.key) {
			case "ArrowLeft":
				col -= 1;
				break;
			case "ArrowRight":
				col += 1;
				break;
			case "ArrowUp":
				row -= 1;
				break;
			case "ArrowDown":
				row += 1;
				break;
			case "Home":
				col = 0;
				if (event.ctrlKey) row = 0;
				break;
			case "End":
				col = TOTAL_COLUMN;
				if (event.ctrlKey) row = last;
				break;
			default:
				return;
		}
		event.preventDefault();
		hold(null);
		if (row < 0 || row > last || col < 0 || col > TOTAL_COLUMN) return;
		const week = sheet.weeks[row];
		if (!week) return;
		focusItem(grid.current, col === TOTAL_COLUMN ? weekId(week) : week.days[col]?.day);
	}

	const headDays = sheet.weeks[0]?.days ?? [];
	const firstDay = selected[0];
	const lastDay = selected.at(-1);
	return (
		<>
			<div className="mt-6 overflow-hidden rounded-large border-2 border-on-surface">
				<span aria-live="polite" data-selection-said className="sr-only">
					{firstDay && lastDay
						? selected.length === 1
							? `Selected ${formatLong(firstDay)}`
							: `Selected ${selected.length} days, ${formatLong(firstDay)} to ${formatLong(lastDay)}`
						: ""}
				</span>
				<table
					ref={grid}
					aria-label={`Month calendar, ${title}`}
					onKeyDown={onKeyDown}
					onBlur={(event) => {
						// The focus gone from the calendar takes a selection made by keyboard with it.
						if (!event.currentTarget.contains(event.relatedTarget)) hold(null);
					}}
					{...drag}
					className="w-full table-fixed border-collapse"
				>
					<thead>
						<tr className="border-b-2 border-on-surface">
							{headDays.map(({ day }) => (
								<th
									key={day}
									scope="col"
									className="px-1 py-3 text-center text-label-large font-normal text-on-surface-variant medium:px-2 medium:text-start"
								>
									<span aria-hidden="true" className="medium:hidden">
										{formatWeekday(day, "narrow")}
									</span>
									<span aria-hidden="true" className="max-medium:hidden">
										{formatWeekday(day, "short")}
									</span>
									<span className="sr-only">{formatWeekday(day, "long")}</span>
								</th>
							))}
							<th
								scope="col"
								className="border-l border-outline-variant px-1 py-3 text-center text-label-large font-normal medium:px-2 medium:text-end"
							>
								Week<span className="sr-only"> total</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{sheet.weeks.map((week, row) => (
							<tr
								key={week.days[0]?.day}
								className="border-b border-outline-variant last:border-b-0"
							>
								{week.days.map(({ day, total, overtime, inMonth }, col) => {
									const isToday = day === today;
									const locked = lockedDays.includes(day);
									const status = statuses[day];
									const muted = !inMonth || status?.quiet;
									const share = sheet.busiest === 0 ? 0 : Math.round((total / sheet.busiest) * 12);
									const rule = inMonth && !locked ? rules.find((r) => r.day === day) : undefined;
									const words = ruleWords(rule);
									return (
										<td
											key={day}
											className={cx(
												"border-l border-outline-variant p-0 align-top first:border-l-0",
												(muted || locked) && "bg-surface-container-low",
											)}
										>
											<Link
												to={dayPath(slug, day)}
												onClick={finishRunningTransition}
												aria-current={isToday ? "date" : undefined}
												data-row={row}
												data-col={col}
												data-day={day}
												data-selected={selected.includes(day) ? day : undefined}
												// A drag across days selects them; the link itself is not dragged.
												draggable={false}
												{...itemProps(day)}
												className={cx(
													"flex min-h-18 flex-col gap-1 p-1 outline-none select-none state-layer transition-control hover:state-hover focus-visible:focus-indicator-inner medium:min-h-24 medium:p-2",
													muted ? "text-on-surface-variant" : "text-on-surface",
													// Outlined, and not amber, which stays for today and what runs. The
													// outline is the day's own and fades in: nothing moves.
													selected.includes(day) && "inset-ring-2 inset-ring-outline",
												)}
											>
												<span className="flex items-center justify-between gap-1">
													<span
														aria-hidden="true"
														className={cx(
															"flex size-6 shrink-0 items-center justify-center rounded-full text-label-large tabular-nums",
															isToday && "bg-primary-container text-on-primary-fixed",
														)}
													>
														{Number(day.slice(8))}
													</span>
													{(locked || status) && (
														<span
															aria-hidden="true"
															className="max-medium:size-1.5 max-medium:shrink-0 max-medium:rounded-full max-medium:bg-on-surface-variant medium:min-w-0 medium:truncate medium:text-label-small"
														>
															<span className="max-medium:hidden">
																{status?.label ?? "Submitted"}
															</span>
														</span>
													)}
												</span>
												<span
													aria-hidden="true"
													className="mt-auto min-h-4 truncate text-label-medium tabular-nums medium:text-label-large"
												>
													{total > 0 ? formatDuration(total) : ""}
												</span>
												{overtime > 0 && (
													<span
														aria-hidden="true"
														className="truncate text-label-small text-on-surface-variant tabular-nums"
													>
														{formatDuration(overtime)} overtime
													</span>
												)}
												{words && (
													<span
														aria-hidden="true"
														title={rule?.closedReason ?? words.text}
														className={cx(
															// In a compact window a day is 42px wide: the words take the cell's own padding too.
															"truncate text-label-small max-medium:-mx-0.5",
															words.over ? "text-error" : "text-on-surface-variant",
														)}
													>
														{words.text}
													</span>
												)}
												<span
													aria-hidden="true"
													className={cx(
														"block h-1 w-full rounded-full",
														total > 0 && "bg-surface-container-highest",
													)}
												>
													<span
														className={cx(
															"block h-1 rounded-full bg-on-surface-variant",
															SHARE[share],
														)}
													/>
												</span>
												<span className="sr-only">
													{[
														isToday ? "Today" : null,
														formatLong(day),
														formatDuration(total),
														overtime > 0 ? `${formatDuration(overtime)} of it overtime` : null,
														status?.label,
														locked ? "submitted" : null,
														words?.text,
														rule?.closedReason,
													]
														.filter(Boolean)
														.join(", ")}
												</span>
											</Link>
										</td>
									);
								})}
								<td className="border-l border-outline-variant p-0 align-top">
									<Link
										to={calendarPath(slug, { scale: "week", date: week.days[0]?.day })}
										onClick={finishRunningTransition}
										data-row={row}
										data-col={TOTAL_COLUMN}
										{...itemProps(weekId(week))}
										className="flex min-h-18 flex-col items-center justify-end p-1 outline-none state-layer transition-control hover:state-hover focus-visible:focus-indicator-inner medium:min-h-24 medium:items-end medium:p-2"
									>
										<span
											aria-hidden="true"
											className="text-label-medium tabular-nums medium:text-title-small"
										>
											{formatDuration(week.total)}
										</span>
										<span className="sr-only">
											Week of {formatDayOfMonth(week.days[0]?.day as Day)},{" "}
											{formatDuration(week.total)}
										</span>
									</Link>
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			<div className="mt-10 max-w-200">
				<ByProject
					totals={byProject}
					total={sheet.total}
					totalLabel="Month total"
					period={title}
					projects={data.projects}
				/>
			</div>
		</>
	);
}

const weekId = (week: MonthSheet["weeks"][number]) => `week:${week.days[0]?.day}`;
