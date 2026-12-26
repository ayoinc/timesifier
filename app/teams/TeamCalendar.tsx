import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";

import { cx } from "~/components/cx";
import { Pager } from "~/components/Pager";
import { PeriodStepper } from "~/components/PeriodStepper";
import { Select } from "~/components/Select";
import { PAGE_SIZE } from "~/lib/paging";
import { ACTION_LINK, TEXT_LINK } from "~/shell/links";
import { finishRunningTransition } from "~/shell/transitions";
import type { Day } from "~/time/calendar";
import {
	formatDayOfMonth,
	formatDuration,
	formatMonth,
	formatRange,
	formatWeekday,
} from "~/time/format";
import { focusItem, useRovingFocus } from "~/timesheet/calendar-focus";

import { type TeamCalendarScale, teamCalendarSteps } from "./calendar";
import type { CalendarCell, CalendarPerson, TeamCalendar as Data } from "./calendar.server";
import { personWeekPath } from "./PersonTabs";
import { teamTabPath } from "./TeamTabs";

/**
 * Team › Calendar (TS-041): the people the viewer may see as rows and the
 * days of a week or a month as columns, to read and not to type into. A cell
 * holds the person's time on the day and is a link to their week on Team. A
 * day of approved leave is hatched as the meter of This week hatches leave,
 * its lower half for a half day; a public holiday or a day not worked is
 * muted. The names stay at the start while the days scroll, and today's
 * column, the viewer's, is the one amber thing.
 *
 * For the keyboard the table is one stop of Tab: the arrow keys move between
 * the day cells, Home and End to a row's ends, and Enter opens the week.
 */

/** The hatching of leave, drawn once and filled into each cell that needs it. */
const HATCH = "team-calendar-leave";

/** "Monday 9 November": a day as a cell and a heading name it. */
function longDay(day: Day): string {
	return `${formatWeekday(day, "long")} ${formatDayOfMonth(day)}`;
}

export function TeamCalendar({ data, slug }: { data: Data; slug: string }) {
	const { scale, asked, days, today, teams, people, page } = data;
	const first = days[0] as Day;
	const last = days.at(-1) as Day;
	const isMonth = scale === "month";
	const range = isMonth ? formatMonth(first) : formatRange(first, last);
	const steps = teamCalendarSteps(slug, { scale, ...asked }, first);
	const scales: { id: TeamCalendarScale; label: string; to: string }[] = [
		{ id: "week", label: "Week", to: steps.week },
		{ id: "month", label: "Month", to: steps.month },
	];

	return (
		<>
			<div className="mt-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
				<h2 className="text-title-large max-medium:basis-full">{range}</h2>
				<div className="flex flex-wrap items-center gap-x-4 gap-y-2">
					{teams.length > 0 && <TeamField teams={teams} chosen={asked.team} to={steps.team} />}
					{/* The scale, as Timesheet draws its views: links, each an address of its own. */}
					<fieldset className="flex border-b border-outline-variant">
						<legend className="sr-only">Scale</legend>
						{scales.map(({ id, label, to }) => {
							const isCurrent = id === scale;
							return (
								<Link
									key={id}
									to={to}
									preventScrollReset
									onClick={finishRunningTransition}
									aria-current={isCurrent ? "page" : undefined}
									className={cx(
										"relative flex h-12 items-center justify-center px-4 text-title-small outline-none state-layer transition-control hover:state-hover focus-visible:focus-indicator-inner",
										isCurrent ? "text-primary" : "text-on-surface-variant hover:text-on-surface",
									)}
								>
									{label}
									{isCurrent && (
										<span
											aria-hidden="true"
											className="absolute inset-x-4 bottom-0 h-0.75 rounded-t-full bg-primary"
										/>
									)}
								</Link>
							);
						})}
					</fieldset>
					<PeriodStepper
						label={isMonth ? "Months" : "Weeks"}
						period={
							<Link
								to={steps.today}
								preventScrollReset
								onClick={finishRunningTransition}
								className={ACTION_LINK}
							>
								Today
							</Link>
						}
						previous={{ to: steps.previous, label: isMonth ? "Previous month" : "Previous week" }}
						next={{ to: steps.next, label: isMonth ? "Next month" : "Next week" }}
					/>
				</div>
			</div>

			{people.length === 0 ? (
				<div className="mt-6 rounded-large border-2 border-on-surface bg-surface px-4 py-6">
					<p className="text-body-large text-on-surface-variant">
						Nobody is in this team yet. Add people on{" "}
						<Link to={teamTabPath(slug, "teams")} className={TEXT_LINK}>
							Teams
						</Link>
						.
					</p>
				</div>
			) : (
				<>
					<Sheet
						// A table of its own for each range: it opens at today, or at its first day.
						key={`${scale}-${first}`}
						slug={slug}
						isMonth={isMonth}
						range={range}
						days={days}
						today={today}
						people={people}
					/>
					<p className="mt-3 text-body-medium text-on-surface-variant">
						Hatched: on leave. Muted: a public holiday or not a working day.
					</p>
					{page.pages > 1 && (
						<div className="mt-4">
							<Pager
								label="Pages of people"
								first={page.first}
								shown={people.length}
								total={page.total}
								size={PAGE_SIZE}
								previous={page.number > 1 ? steps.page(page.number - 1) : null}
								next={page.number < page.pages ? steps.page(page.number + 1) : null}
							/>
						</div>
					)}
				</>
			)}
		</>
	);
}

/** The Team field: "All teams", then the teams the viewer may see. It applies as it is changed. */
function TeamField({
	teams,
	chosen,
	to,
}: {
	teams: Data["teams"];
	chosen: string | null;
	to: (id: string | null) => string;
}) {
	const navigate = useNavigate();
	const [value, setValue] = useState(chosen ?? "");
	// The address changed (applied, Back, a link): show what it holds.
	useEffect(() => setValue(chosen ?? ""), [chosen]);
	return (
		<div className="w-56 max-w-full">
			<Select
				label="Team"
				options={[
					{ id: "", label: "All teams" },
					...teams.map(({ id, name }) => ({ id, label: name })),
				]}
				value={value}
				onChange={(id) => {
					setValue(id ?? "");
					void navigate(to(id || null), { preventScrollReset: true });
				}}
			/>
		</div>
	);
}

/** The first column's cells, which stay at the start of the frame while the days scroll under them, as the Week view's names do. */
const NAME_CELL =
	"sticky start-0 z-10 bg-surface after:absolute after:inset-y-0 after:end-0 after:w-px after:bg-outline-variant";
/** The width of a name, cut short where it is longer; with the cell's padding the column is 144px, and 208px from 600px. */
const NAME_WIDTH = "block w-28 truncate medium:w-44";

function Sheet({
	slug,
	isMonth,
	range,
	days,
	today,
	people,
}: {
	slug: string;
	isMonth: boolean;
	range: string;
	days: Day[];
	today: Day;
	people: CalendarPerson[];
}) {
	const scroller = useRef<HTMLDivElement>(null);
	const grid = useRef<HTMLTableElement>(null);
	const names = useRef<HTMLTableCellElement>(null);
	const cellId = (personId: string, day: Day) => `${personId}:${day}`;
	const ids = new Set(people.flatMap((person) => days.map((day) => cellId(person.id, day))));
	const opensAt = days.includes(today) ? today : (days[0] as Day);
	const { itemProps } = useRovingFocus(ids, cellId(people[0]?.id ?? "", opensAt));

	// Opens with today's column first after the names, as far as the scroll
	// allows; a range without today opens at its first day.
	useLayoutEffect(() => {
		const box = scroller.current;
		if (!box || !names.current) return;
		const todayHead = box.querySelector<HTMLElement>('th[aria-current="date"]');
		box.scrollLeft = todayHead ? todayHead.offsetLeft - names.current.offsetWidth : 0;
	}, []);

	/** Scrolls a cell that took the focus clear of the names, which lie over the days' start. */
	function clearOfNames(cell: HTMLElement) {
		const box = scroller.current;
		if (!box || !names.current) return;
		const under = names.current.getBoundingClientRect().right - cell.getBoundingClientRect().left;
		if (under > 0) box.scrollLeft -= under;
	}

	function onKeyDown(event: KeyboardEvent<HTMLTableElement>) {
		const target = event.target as HTMLElement;
		if (target.dataset.focusId === undefined) return;
		if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
		let row = Number(target.dataset.row);
		let col = Number(target.dataset.col);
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
				break;
			case "End":
				col = days.length - 1;
				break;
			default:
				return;
		}
		event.preventDefault();
		const person = people[row];
		const day = days[col];
		if (person && day) focusItem(grid.current, cellId(person.id, day));
	}

	const cellBorder = "border-t border-outline-variant not-first-of-type:border-s";
	return (
		<div
			ref={scroller}
			className={cx(
				"relative isolate mt-6 max-w-full overflow-x-auto rounded-large border-2 border-on-surface bg-surface",
				isMonth && "w-fit",
			)}
		>
			<svg aria-hidden="true" className="absolute size-0">
				<defs>
					<pattern
						id={HATCH}
						width="6"
						height="6"
						patternUnits="userSpaceOnUse"
						patternTransform="rotate(45)"
					>
						<rect width="6" height="6" className="fill-surface-container-highest" />
						<rect width="2" height="6" className="fill-outline" />
					</pattern>
				</defs>
			</svg>
			<table
				ref={grid}
				aria-label={`Team calendar, ${range}`}
				onKeyDown={onKeyDown}
				className={cx(
					"border-separate border-spacing-0 text-body-large",
					// Seven days share the width left, none narrower than 44px.
					!isMonth && "w-full min-w-133 table-fixed medium:min-w-149",
				)}
			>
				<thead>
					<tr className="text-label-large">
						<th
							ref={names}
							scope="col"
							className={cx(NAME_CELL, "w-36 px-4 py-3 text-start medium:w-52")}
						>
							<span className={NAME_WIDTH}>Person</span>
						</th>
						{days.map((day) => {
							const isToday = day === today;
							return (
								<th
									key={day}
									scope="col"
									aria-current={isToday ? "date" : undefined}
									className={cx(
										"border-outline-variant py-2 text-center font-normal not-nth-2:border-s",
										isMonth ? "px-0" : "px-1",
									)}
								>
									{isMonth ? (
										<span className="flex w-11 flex-col items-center gap-0.5">
											<span aria-hidden="true" className="text-on-surface-variant">
												{formatWeekday(day, "narrow")}
											</span>
											<span
												aria-hidden="true"
												className={cx(
													"flex size-6 items-center justify-center rounded-full tabular-nums",
													isToday && "bg-primary-container text-on-primary-fixed",
												)}
											>
												{Number(day.slice(8))}
											</span>
											<span className="sr-only">{longDay(day)}</span>
										</span>
									) : (
										<span
											className={cx(
												"inline-flex min-h-8 items-center rounded-medium px-2 tabular-nums",
												isToday && "bg-primary-container text-on-primary-fixed",
											)}
										>
											{formatWeekday(day, "short")} {Number(day.slice(8))}
										</span>
									)}
								</th>
							);
						})}
						<th
							scope="col"
							className="w-20 border-s border-outline-variant px-4 py-3 text-end font-normal"
						>
							Total
						</th>
					</tr>
				</thead>
				<tbody>
					{people.map((person, row) => (
						<tr key={person.id}>
							<th
								scope="row"
								className={cx(
									NAME_CELL,
									"border-t border-t-outline-variant px-4 py-2 text-start font-normal",
								)}
							>
								<span title={person.name} className={NAME_WIDTH}>
									{person.name}
								</span>
							</th>
							{person.cells.map((cell, col) => {
								const day = days[col] as Day;
								const props = itemProps(cellId(person.id, day));
								return (
									<td
										key={day}
										className={cx(
											cellBorder,
											// A height for the link to fill: the row is as tall as its tallest cell.
											"h-px p-0",
											cell.mark === "quiet" && "bg-surface-container-low",
										)}
									>
										<Link
											// The week that holds the day: Team reads it from any day of the week.
											to={personWeekPath(slug, person.id, day)}
											onClick={finishRunningTransition}
											data-row={row}
											data-col={col}
											data-mark={cell.mark ?? undefined}
											{...props}
											onFocus={(event) => {
												props.onFocus();
												clearOfNames(event.currentTarget);
											}}
											className={cx(
												"relative outline-none state-layer transition-control hover:state-hover focus-visible:focus-indicator-inner",
												// A half day is two halves, the lower one hatched.
												cell.mark === "half-leave"
													? "grid grid-rows-2"
													: "flex flex-col items-center justify-center gap-1",
												isMonth ? "size-11" : "h-full min-h-14",
												!isMonth && cell.mark !== "half-leave" && "px-1 py-2",
												cell.mark === "quiet" ? "text-on-surface-variant" : "text-on-surface",
											)}
										>
											<CellMarks cell={cell} words={!isMonth} />
											<span className="sr-only">
												{[person.name, longDay(day), formatDuration(cell.seconds), cell.status]
													.filter(Boolean)
													.join(", ")}
											</span>
										</Link>
									</td>
								);
							})}
							<td
								className={cx(
									cellBorder,
									"px-4 py-2 text-end text-title-medium whitespace-nowrap tabular-nums",
								)}
							>
								{formatDuration(person.seconds)}
							</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

/**
 * What a cell draws: the hatching of leave, the day's figure where there is
 * time, and on the week from 840px the status in words. A whole day of leave
 * is hatched all over, with the figure and the words over it on the meter's
 * own ground; a half day is hatched in its lower half, with them in the half
 * above. All of it is said in the cell's name, so none of it is read out twice.
 */
function CellMarks({ cell, words }: { cell: CalendarCell; words: boolean }) {
	const whole = cell.mark === "leave";
	// Over the hatching, text stands on the meter's own ground.
	const ground = whole && "rounded-extra-small bg-surface-container-highest px-1 text-on-surface";
	const hatching = <rect width="100%" height="100%" fill={`url(#${HATCH})`} />;
	const text = (
		<>
			{cell.seconds > 0 && (
				<span aria-hidden="true" className={cx("relative text-label-large tabular-nums", ground)}>
					{formatDuration(cell.seconds)}
				</span>
			)}
			{words && cell.status && (
				<span
					aria-hidden="true"
					data-status
					className={cx(
						"relative text-center text-label-small wrap-anywhere max-expanded:hidden",
						ground,
						cell.mark === "quiet" && "text-on-surface-variant",
					)}
				>
					{cell.status}
				</span>
			)}
		</>
	);
	if (cell.mark === "half-leave") {
		return (
			<>
				<span className="flex flex-col items-center justify-center gap-0.5 px-1">{text}</span>
				<span aria-hidden="true" className="relative">
					<svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full">
						{hatching}
					</svg>
				</span>
			</>
		);
	}
	return (
		<>
			{whole && (
				<svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full">
					{hatching}
				</svg>
			)}
			{text}
		</>
	);
}
