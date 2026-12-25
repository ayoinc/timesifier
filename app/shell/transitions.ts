import { useEffect, useLayoutEffect, useReducer, useRef } from "react";
import { flushSync } from "react-dom";

// How a change of destination moves. React's <ViewTransition> starts the browser's
// view transition and puts these class names on its parts; app/app.css holds the
// animations, the axis for each window size and the reduced-motion rules.

/** View-transition classes, each styled in app/app.css. */
export const TRANSITION = {
	/** The content moves on to a later destination. */
	forward: "shell-forward",
	/** The content moves back to an earlier destination. */
	back: "shell-back",
	/** The active indicator travels from the old destination to the new one. */
	indicator: "shell-indicator",
} as const;

/** The name the active indicator keeps in every destination: it is one element that moves. */
export const INDICATOR_NAME = "shell-active-indicator";

/**
 * The direction of travel while the destination at `index` is arriving: forward
 * when it is later in the order than the one on screen, back when it is earlier.
 * `null` in every other render, so that only a change of destination starts a
 * transition.
 */
export function useTravel(index: number): "forward" | "back" | null {
	// The destination on screen. It changes when the new one is committed, so the
	// render that brings a new destination still sees the old one here.
	const shown = useRef(index);
	useLayoutEffect(() => {
		shown.current = index;
	}, [index]);

	if (index > shown.current) return "forward";
	if (index < shown.current) return "back";
	return null;
}

/**
 * Ends a running view transition at once: its animations jump to their end. React
 * holds the next transition until the running one finishes, so the input that
 * starts a navigation calls this and the new page never waits for the old
 * animation (design rule 8). The press itself reaches the page because the
 * document is never part of the transition (the content's outer boundary in
 * app/routes/app/layout.tsx). Does nothing where the browser has no
 * `document.activeViewTransition`; there the next transition follows the running one.
 */
export function finishRunningTransition() {
	const { activeViewTransition } = document as Document & {
		activeViewTransition?: ViewTransition | null;
	};
	if (!activeViewTransition) return;
	// Skipping before the transition is ready rejects its `ready` promise with
	// "Transition was skipped". That is what was asked for, not an error.
	activeViewTransition.ready.catch(() => {});
	activeViewTransition.skipTransition();
}

/** The input React must hear: a key and a press, down and up. A click follows a press it heard. */
const HEARD = ["keydown", "keyup", "pointerdown", "pointerup"] as const;

/**
 * Lets React hear a key or a press that lands while a view transition starts
 * (design rule 8). React stops listening to every event from the moment it asks
 * the browser for a transition until the browser, a frame or more later, lets
 * it change the page; a slow device makes that longer. A key pressed then is
 * lost: Escape left the list of keys open while the day behind it began to
 * slide (run 51767513005). An update React must draw at once makes it finish
 * the change it was holding, without the animation, and listen again; so the
 * first listener the input reaches asks for one while a transition is under
 * way, and React then hears the same event. The update belongs to this
 * component, which draws nothing, so nothing else is drawn again. Where the
 * browser cannot say whether a transition is under way, every key and press
 * asks. Rendered once, by the root of the application.
 */
export function HearWhileTransitionStarts(): null {
	const [, drawAtOnce] = useReducer((count: number) => count + 1, 0);
	useEffect(() => {
		if (typeof document.startViewTransition !== "function") return;
		const hear = () => {
			const { activeViewTransition } = document as Document & {
				activeViewTransition?: ViewTransition | null;
			};
			if (activeViewTransition !== null) flushSync(drawAtOnce);
		};
		for (const type of HEARD) window.addEventListener(type, hear, true);
		return () => {
			for (const type of HEARD) window.removeEventListener(type, hear, true);
		};
	}, []);
	return null;
}

/**
 * Whether a rejected promise is a view transition the browser skipped: an
 * `AbortError` saying "Transition was skipped".
 */
export function isSkippedTransition(reason: unknown): boolean {
	return (
		reason instanceof DOMException &&
		reason.name === "AbortError" &&
		reason.message.includes("Transition was skipped")
	);
}

let ignoringSkips = false;

/**
 * Keeps a skipped view transition from being reported as an uncaught error.
 * Skipping is the shell's design (design rule 8): a press that starts a
 * navigation ends the running transition, and when React starts the next one
 * the browser skips the one it supersedes. Each skip rejects that transition's
 * `ready` promise. Where React holds the promise and leaves it unhandled, the
 * skip arrives as an unhandled rejection; where React handles it, it passes the
 * error to its default `onRecoverableError`, which is `reportError`, and the
 * skip arrives as an `error` event. Both are caught here;
 * `finishRunningTransition` catches its own skip. Any other error is still
 * reported. Installed once, in the browser, by the root of the application.
 */
export function ignoreSkippedTransitions() {
	if (ignoringSkips || typeof window === "undefined") return;
	ignoringSkips = true;
	window.addEventListener("unhandledrejection", (event) => {
		if (isSkippedTransition(event.reason)) event.preventDefault();
	});
	window.addEventListener("error", (event) => {
		if (isSkippedTransition(event.error)) event.preventDefault();
	});
}
