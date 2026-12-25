import type { ReactNode } from "react";

import { cx } from "./cx";

// A sheet of rows: how Timesifier draws anything that is a list with a number at
// the end of each line and, often, a total under them. A day of entries, a week
// of projects, the members of an organisation. docs/design-direction.md, "For
// the product screens", says when to use one and what goes in it.
//
// It is ruled, not carded: one 2px frame round the sheet, a 1px rule between
// rows, and a 2px rule above the total, as on a timesheet. It lays itself out by
// its own width, so it is the same sheet in a narrow column and on a phone.

export interface LedgerProps {
	/** What the sheet is: "Today, Wednesday 11 November". */
	heading: ReactNode;
	/** A word at the other end of the heading line: a count, a state, "Example". */
	note?: ReactNode;
	/** `sheet` where it stands on the yellow band, so its frame is the band's ink. */
	on?: "surface" | "sheet";
	/** `LedgerRows`, a `LedgerTotal`, and anything that belongs between them. */
	children: ReactNode;
}

export function Ledger({ heading, note, on = "surface", children }: LedgerProps) {
	return (
		<div
			className={cx(
				"@container overflow-hidden rounded-large border-2 bg-surface text-on-surface",
				on === "sheet" ? "border-on-sheet" : "border-on-surface",
			)}
		>
			<p className="flex items-baseline justify-between gap-4 px-4 pt-4 pb-3 text-label-large @sm:px-5">
				<span className="min-w-0">{heading}</span>
				{/* A count of none is a note too: `0 &&` would draw a bare 0, outside the span. */}
				{(note || note === 0) && (
					<span className="shrink-0 text-on-surface-variant whitespace-nowrap">{note}</span>
				)}
			</p>
			{children}
		</div>
	);
}

/** The rows, in the order they happened or are ranked. Its children are `LedgerRow`s. */
export function LedgerRows({
	label,
	children,
}: {
	/** The list's name, where the sheet's heading line is not enough to find it by. */
	label?: string;
	children: ReactNode;
}) {
	return (
		<ol aria-label={label} className="divide-y divide-outline-variant px-4 @sm:px-5">
			{children}
		</ol>
	);
}

export interface LedgerRowProps {
	/** What the row is: an entry's note, a project, a person's name. */
	title: ReactNode;
	/** One quieter line under it: the project, an email address, a role. */
	detail?: ReactNode;
	/** The figure the row ends in, in tabular figures. */
	value?: ReactNode;
	/**
	 * A short column before the title where there is room for one, and a line under
	 * the detail where there is not: an entry's times.
	 */
	aside?: ReactNode;
	/** What can be done to the row, at its end: one text button, or a menu. */
	action?: ReactNode;
	/** What opens under the row, across its width: a group's people. */
	children?: ReactNode;
	className?: string;
}

export function LedgerRow({
	title,
	detail,
	value,
	aside,
	action,
	children,
	className,
}: LedgerRowProps) {
	// A figure of none is a figure: `0 &&` would draw a bare 0.
	const hasValue = Boolean(value) || value === 0;
	return (
		<li className={cx("flex flex-wrap items-baseline gap-x-4 py-3", className)}>
			{/*
			 * The text keeps at least 8rem before anything sits beside it: where the
			 * figure and the actions leave less, they wrap under it, and the actions
			 * keep to the row's end, as a list's trailing actions do on a phone.
			 * A row with no figure keeps 12rem: the room is the text's, and two
			 * actions go under a name on a phone rather than fold it into a column.
			 * A row with a figure and an action has three things to seat: in a
			 * narrow sheet the action always goes under, so the text is never the
			 * one squeezed between them.
			 */}
			<span className={cx("min-w-0 flex-1", hasValue ? "basis-32" : "basis-48")}>
				<span className="block text-body-large">{title}</span>
				{detail && <span className="block text-body-medium text-on-surface-variant">{detail}</span>}
			</span>
			{hasValue && <span className="text-title-large tabular-nums">{value}</span>}
			{aside && (
				<span className="basis-full text-body-medium whitespace-nowrap text-on-surface-variant tabular-nums @sm:order-first @sm:w-24 @sm:shrink-0 @sm:basis-auto">
					{aside}
				</span>
			)}
			{action && (
				<span
					className={cx(
						"ms-auto flex shrink-0 items-center gap-2 self-center",
						hasValue && "@max-sm:basis-full @max-sm:justify-end",
					)}
				>
					{action}
				</span>
			)}
			{children && <div className="basis-full">{children}</div>}
		</li>
	);
}

export interface LedgerTotalProps {
	/** What is added up: "Today so far", "Week". */
	label: ReactNode;
	value: ReactNode;
	className?: string;
}

/** The sum of the rows above it, under the sheet's one heavy rule. A sheet has at most one. */
export function LedgerTotal({ label, value, className }: LedgerTotalProps) {
	return (
		<p
			className={cx(
				"mx-4 flex items-baseline justify-between gap-4 border-t-2 border-on-surface py-3 @sm:mx-5",
				className,
			)}
		>
			{/*
			 * The label takes the room the figure leaves, and wraps, as a row's title does:
			 * a short figure stays whole at the end. A figure wider than the line, such as
			 * Leave's "0 days taken · 0 days booked · 0 days pending", wraps against the end.
			 */}
			<span className="flex-1 text-label-large">{label}</span>
			<span className="text-end text-title-large tabular-nums">{value}</span>
		</p>
	);
}
