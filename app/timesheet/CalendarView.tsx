import { useEffect, useState, ViewTransition } from "react";
import { useNavigate } from "react-router";
import { cx } from "~/components/cx";
import { IconButton } from "~/components/IconButton";
import { AddIcon } from "~/components/icons/AddIcon";
import { RemoveIcon } from "~/components/icons/RemoveIcon";
import { PeriodStepper } from "~/components/PeriodStepper";
import { Tooltip } from "~/components/Tooltip";
import { FormSheet } from "~/routes/app/FormSheet";
import { TRANSITION, useTravel } from "~/shell/transitions";
import { addDays, type Day } from "~/time/calendar";
import { formatMonth, nearWord } from "~/time/format";
import { type Aim, stepsAround } from "./aim";
import { CalendarMonth } from "./CalendarMonth";
import { CalendarWeek } from "./CalendarWeek";
import { CalendarYear } from "./CalendarYear";
import {
	calendarDays,
	monthAfter,
	monthSheet,
	ZOOM_LABELS,
	type ZoomLevel,
	zoomLevel,
	zoomPath,
	zoomStep,
} from "./calendar-sheets";
import { EntryFields } from "./DayView";
import { formatDuration } from "./durations";
import { useEntryName } from "./entry-names";
import { useReport, useReported } from "./feedback";
import { dayNumber, useClockFormat, usePeriodFormat } from "./format";
import { useNow } from "./live";
import { PeriodHeader } from "./Submission";
import { type SheetEntry, weekSheet } from "./sheets";
import { ShortcutsSheet, useTimesheetKeys } from "./shortcuts";
import { useTrackTime } from "./TrackTime";
import type { CalendarData } from "./timesheet.server";
import { type CalendarScale, calendarPath, timerAction } from "./views";
import { projectTotals } from "./year-sheet";

/**
 * The Calendar view of Timesheet (TS-062): the person's own time as a week on
 * an hour axis, as a month of days or as a year of months (TS-039), with
 * Previous, Today and Next, the totals, and the zoom, by its control or by
 * `-` and `+`, from the year to the month, the week, the week in detail, and
 * the Day view. The address holds the scale, the day and the zoom. The totals
 * are the Day and Week views': an entry counts on the day it starts, and the
 * sums are `weekSheet`'s. Its header row is the Day and Week views'
 * (`PeriodHeader`), with "Submit week" on the week's scale. A day that takes
 * no time offers no slot to add time and says why; a day over its limit says
 * by how much (TS-090).
 */

/** What the steps of each scale move through, as their group is named. */
const STEPPED: Record<CalendarScale, string> = { week: "Weeks", month: "Months", year: "Years" };
export function CalendarView({
	data,
	slug,
	aim,
}: {
	data: CalendarData;
	slug: string;
	aim: Aim | null;
}) {
	const { scale, zoom, date, days, today, zone, projects } = data;
	const month = data.month;
	const ofYear = data.year;
	const first = days[0] as Day;
	const last = days.at(-1) as Day;
	const live = useNow(
		data.entries.some((entry) => entry.endedAt === null),
		data.now,
	);
	const travel = useTravel(dayNumber(first));
	const formatPeriod = usePeriodFormat();
	const clock = useClockFormat(zone);
	const navigate = useNavigate();
	const projectName = useEntryName(projects);
	const canTrack = projects.some((p) => !p.archived);

	const [said, setSaid] = useState<string | null>(null);
	const [entry, setEntry] = useState<SheetEntry | null>(null);
	const [editRefused, setEditRefused] = useState<string | null>(null);
	const openTrackTime = useTrackTime();
	const report = useReport();
	const reported = useReported();
	useEffect(() => {
		if (reported) setSaid(reported.said);
	}, [reported]);

	// The zoom: out to the year and the month, in to the week, the week in
	// detail and the day that the calendar is on, or today where today is in
	// view. Between the month and the year the address's own day is kept, so in
	// from a year stepped to, which is on its 1 January, is its January.
	const level = zoomLevel(scale, zoom);
	const isMonth = scale === "month" && month !== null;
	// Whether today is in what the calendar shows.
	const thisOne = isMonth ? today.startsWith(month.slice(0, 7)) : first <= today && today <= last;
	const focusDay = thisOne ? today : date;
	const zoomTo = (step: 1 | -1) => {
		const to = zoomStep(level, step);
		if (to === null) return null;
		return zoomPath(slug, to, level === "year" || to === "year" ? date : focusDay);
	};
	const zoomIn = zoomTo(1);
	const zoomOut = zoomTo(-1);
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
			const target = event.target as HTMLElement | null;
			if (target?.closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
			if (document.querySelector("[role=dialog]")) return;
			const to =
				event.key === "+" || event.key === "=" ? zoomIn : event.key === "-" ? zoomOut : null;
			if (to === null) return;
			event.preventDefault();
			void navigate(to, { preventScrollReset: true });
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [navigate, zoomIn, zoomOut]);

	const title = ofYear
		? first.slice(0, 4)
		: isMonth
			? formatMonth(month)
			: formatPeriod(first, last);

	// A press answered before the server (TS-114): the week or the month it asks
	// for is the one the stepper names at once, and what it replaces dims.
	const leaving = aim !== null && aim.view !== "calendar";
	const aimed = aim?.view === "calendar" ? aim : ({ view: "calendar", scale, date, zoom } as const);
	const aimedDays = calendarDays(aimed.scale, aimed.date, data.weekStartsOn);
	const aimedFirst = aimedDays.days[0] as Day;
	const aimedLast = aimedDays.days.at(-1) as Day;
	const aimedMonth = aimed.scale === "month" ? aimedDays.month : null;
	const awaiting = leaving || aimed.scale !== scale || aimed.zoom !== zoom || aimedFirst !== first;
	const aimedThisOne = aimedMonth
		? today.startsWith(aimedMonth.slice(0, 7))
		: aimedFirst <= today && today <= aimedLast;
	const steps = stepsAround(slug, aimed, data.weekStartsOn);
	const keys = useTimesheetKeys({
		onNew: canTrack ? () => openTrackTime({ day: thisOne ? today : date }) : undefined,
		previous: steps.previous,
		next: steps.next,
		today: calendarPath(slug, { scale: aimed.scale, zoom: aimed.zoom }),
	});
	// The year has no entries here: its figures are the server's (`data.year`).
	const week = ofYear ? null : weekSheet(data.entries, days, live);
	const ofMonth = isMonth ? monthSheet(data.entries, days, month, live) : null;
	// The month's own days, added up at the instant its total is: the two "Month total" figures are one number.
	const byProject = isMonth
		? projectTotals(
				data.entries,
				month,
				addDays(monthAfter(month, 1), -1),
				live,
				projects.map((p) => p.id),
			)
		: [];

	return (
		<>
			<div className={cx("mt-6", leaving && "awaiting")}>
				<PeriodStepper
					label={STEPPED[aimed.scale]}
					period={
						aimedMonth
							? formatMonth(aimedMonth)
							: aimed.scale === "year"
								? aimedFirst.slice(0, 4)
								: formatPeriod(aimedFirst, aimedLast)
					}
					near={
						aimedMonth
							? nearWord(aimedMonth, addDays(monthAfter(aimedMonth, 1), -1), today)
							: nearWord(aimedFirst, aimedLast, today)
					}
					previous={{ to: steps.previous, label: `Previous ${aimed.scale}` }}
					next={{ to: steps.next, label: `Next ${aimed.scale}` }}
					current={
						aimedThisOne
							? undefined
							: {
									to: calendarPath(slug, { scale: aimed.scale, zoom: aimed.zoom }),
									label: `Back to this ${aimed.scale}`,
								}
					}
				/>
			</div>

			<ViewTransition default="none" update={travel ? TRANSITION[travel] : "none"}>
				<div className={cx("mt-6", awaiting && "awaiting")}>
					<PeriodHeader
						title={title}
						submission={data.submission}
						onSaid={setSaid}
						aside={
							<p className="text-label-large text-on-surface-variant">
								{ofYear ? "Year total" : isMonth ? "Month total" : "Week total"}{" "}
								<span className="text-title-medium text-on-surface tabular-nums">
									{formatDuration((ofYear ?? ofMonth ?? week)?.total ?? 0)}
								</span>
							</p>
						}
						tools={
							<Zoom
								level={level}
								onOut={zoomOut ? () => void navigate(zoomOut, { preventScrollReset: true }) : null}
								onIn={zoomIn ? () => void navigate(zoomIn, { preventScrollReset: true }) : null}
							/>
						}
					/>

					<p role="status" className="mt-4 text-body-medium text-on-surface-variant empty:hidden">
						{said}
					</p>

					{ofYear ? (
						<CalendarYear sheet={ofYear} slug={slug} today={today} projects={projects} />
					) : ofMonth ? (
						<CalendarMonth
							data={data}
							slug={slug}
							sheet={ofMonth}
							byProject={byProject}
							title={title}
						/>
					) : week ? (
						<CalendarWeek
							key={`${first}-${zoom}`}
							data={data}
							slug={slug}
							now={live}
							totals={week}
							statuses={data.statuses}
							canTrack={canTrack}
							projectName={projectName}
							onEdit={setEntry}
							onTrack={(day, start) => openTrackTime({ day, start })}
						/>
					) : null}
				</div>
			</ViewTransition>

			{/* The year shows no entry, so it has none to edit: nothing on it changes anything. */}
			{!ofYear && (
				<FormSheet
					title="Edit entry"
					intent="edit"
					submitLabel="Save"
					action={timerAction(slug)}
					isOpen={entry !== null}
					isSubmitDisabled={editRefused !== null}
					onClose={() => setEntry(null)}
					onDone={(_said, answer) => report(answer)}
				>
					<input type="hidden" name="entryId" value={entry?.id ?? ""} />
					{entry && (
						<EntryFields
							key={`edit-${entry.id}`}
							data={{ zone, projects, heldWeeks: data.heldWeeks }}
							entry={entry}
							clock={clock}
							onRefused={setEditRefused}
						/>
					)}
				</FormSheet>
			)}

			<ShortcutsSheet isOpen={keys.helpOpen} onOpenChange={keys.setHelpOpen} />
		</>
	);
}

/** Out and in by one level, with the level shown between: `-` and `+` do the same. */
function Zoom({
	level,
	onOut,
	onIn,
}: {
	level: ZoomLevel;
	onOut: (() => void) | null;
	onIn: (() => void) | null;
}) {
	return (
		<fieldset className="flex items-center gap-1 rounded-large-increased border border-outline-variant p-1">
			<legend className="sr-only">Zoom</legend>
			<Tooltip label="Zoom out, or press -">
				<IconButton label="Zoom out" isDisabled={onOut === null} onPress={onOut ?? undefined}>
					<RemoveIcon />
				</IconButton>
			</Tooltip>
			<p className="min-w-28 px-2 text-center text-label-large">
				<span className="sr-only">Showing </span>
				{ZOOM_LABELS[level]}
			</p>
			<Tooltip label="Zoom in, or press +">
				<IconButton label="Zoom in" isDisabled={onIn === null} onPress={onIn ?? undefined}>
					<AddIcon />
				</IconButton>
			</Tooltip>
		</fieldset>
	);
}
