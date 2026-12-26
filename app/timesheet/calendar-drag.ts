import {
	type MouseEvent as ReactMouseEvent,
	type PointerEvent as ReactPointerEvent,
	type RefObject,
	useEffect,
	useRef,
} from "react";

/**
 * A drag across the cells of a calendar's grid (TS-161): the pointer's part
 * of a selection, which the week and the month share. A cell is named by a
 * word of the calendar's own. What the cells between two of them select is
 * `selection.ts`'s.
 *
 * With a mouse or a pen, a press on a cell that moves to another starts a
 * selection, and a press released where it began is the click it always was.
 * With a finger, a press held still for `HOLD_MS` starts one, on the cell
 * pressed; a shorter one, or one that moves first, scrolls as before. Once a
 * finger's selection has started the calendar does not scroll under it.
 * Releasing ends the selection (`onRelease`), and the click that would follow
 * it is not passed on: a finger's release may bring none, so the next press
 * is a press of its own, and so is its click. Escape, or the browser taking
 * the pointer away, drops
 * it (`onDrop`). A browser whose page is too busy to answer a finger's move
 * in time scrolls instead and takes the pointer: the selection is dropped.
 */

/** How long a finger rests on a cell before it selects, in milliseconds. */
export const HOLD_MS = 300;
/** How far a finger may wander while it rests, in CSS pixels. */
const SLOP = 8;
/** How long after a selection ends a click is taken to be its release. */
const CLICK_FOLLOWS_MS = 500;

interface Press {
	pointer: number;
	touch: boolean;
	anchor: string;
	head: string;
	x: number;
	y: number;
	/** Whether the press has become a selection. */
	selecting: boolean;
	/** Whether Escape dropped the selection while the pointer was still down. */
	dropped: boolean;
	timer: ReturnType<typeof setTimeout> | null;
}

export interface DragSelect {
	/** The cell a press on `target` starts from, or null where a press selects nothing. */
	cellOf: (target: Element) => string | null;
	/** The cell under a point of the window, or null outside the grid. */
	cellAt: (x: number, y: number) => string | null;
	/** The selection now runs from `anchor` to `head`. */
	onSelect: (anchor: string, head: string) => void;
	onRelease: () => void;
	onDrop: () => void;
}

/** The handlers `grid` takes for a drag to select its cells. */
export function useDragSelect<Grid extends HTMLElement>(
	grid: RefObject<Grid | null>,
	options: DragSelect,
) {
	const press = useRef<Press | null>(null);
	const clicksUntil = useRef(0);
	const latest = useRef(options);
	useEffect(() => {
		latest.current = options;
	});

	useEffect(() => {
		const element = grid.current;
		if (!element) return;
		// A listener of React's is passive, and cannot hold the scroll back.
		const holdScroll = (event: TouchEvent) => {
			if (press.current?.selecting && event.cancelable) event.preventDefault();
		};
		const onKey = (event: KeyboardEvent) => {
			const held = press.current;
			if (event.key !== "Escape" || !held?.selecting || held.dropped) return;
			held.dropped = true;
			latest.current.onDrop();
		};
		element.addEventListener("touchmove", holdScroll, { passive: false });
		document.addEventListener("keydown", onKey);
		return () => {
			element.removeEventListener("touchmove", holdScroll);
			document.removeEventListener("keydown", onKey);
			if (press.current?.timer) clearTimeout(press.current.timer);
			press.current = null;
		};
	}, [grid]);

	const end = () => {
		const held = press.current;
		if (held?.timer) clearTimeout(held.timer);
		press.current = null;
		return held;
	};

	return {
		onPointerDown(event: ReactPointerEvent<Grid>) {
			// A release's click comes before the next press, or not at all.
			clicksUntil.current = 0;
			if (!event.isPrimary || event.button !== 0) return;
			end();
			const anchor = latest.current.cellOf(event.target as Element);
			if (anchor === null) return;
			const held: Press = {
				pointer: event.pointerId,
				touch: event.pointerType === "touch",
				anchor,
				head: anchor,
				x: event.clientX,
				y: event.clientY,
				selecting: false,
				dropped: false,
				timer: null,
			};
			if (held.touch) {
				held.timer = setTimeout(() => {
					held.timer = null;
					if (press.current !== held) return;
					held.selecting = true;
					latest.current.onSelect(anchor, anchor);
				}, HOLD_MS);
			}
			press.current = held;
		},
		onPointerMove(event: ReactPointerEvent<Grid>) {
			const held = press.current;
			if (!held || held.pointer !== event.pointerId || held.dropped) return;
			if (held.touch && !held.selecting) {
				// A finger that moves before it has rested is scrolling.
				if (Math.hypot(event.clientX - held.x, event.clientY - held.y) > SLOP) end();
				return;
			}
			const head = latest.current.cellAt(event.clientX, event.clientY);
			if (head === null || head === held.head) return;
			if (!held.selecting) {
				held.selecting = true;
				// The pointer is the grid's from here, wherever it goes.
				event.currentTarget.setPointerCapture(event.pointerId);
			}
			held.head = head;
			latest.current.onSelect(held.anchor, head);
		},
		onPointerUp(event: ReactPointerEvent<Grid>) {
			if (press.current?.pointer !== event.pointerId) return;
			const held = end();
			if (!held?.selecting) return;
			clicksUntil.current = event.timeStamp + CLICK_FOLLOWS_MS;
			if (!held.dropped) latest.current.onRelease();
		},
		onPointerCancel(event: ReactPointerEvent<Grid>) {
			if (press.current?.pointer !== event.pointerId) return;
			const held = end();
			if (held?.selecting && !held.dropped) latest.current.onDrop();
		},
		/** The click that ends a drag is the drag's release, not a press of what lies under it. */
		onClickCapture(event: ReactMouseEvent<Grid>) {
			if (event.timeStamp > clicksUntil.current) return;
			clicksUntil.current = 0;
			event.preventDefault();
			event.stopPropagation();
		},
		/** A finger at rest asks some browsers for a menu, which would take the press away. */
		onContextMenu(event: ReactMouseEvent<Grid>) {
			if (press.current?.touch) event.preventDefault();
		},
	};
}
