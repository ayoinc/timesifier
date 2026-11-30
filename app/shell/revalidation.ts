import { type ShouldRevalidateFunctionArgs, useFetchers, useNavigation } from "react-router";

/** Whether a form method is a submission, one that may change what pages show: anything but GET. */
function isSubmission(formMethod: string | undefined): boolean {
	return formMethod !== undefined && formMethod.toUpperCase() !== "GET";
}

/**
 * Whether a save's reload is on its way: a form was sent, its action has
 * answered, and React Router is reading the page again after it. Kept by
 * `useSaveReloads` in the root, from React Router's own state.
 */
let saveReloading = false;

/**
 * Keeps `saveReloading` as React Router has it: true while a fetcher or a
 * navigation that sent a form is "loading", its action answered and the page
 * being read again; false once that reload has landed. Set as the root
 * renders, so it is current when the next move asks a route whether to read
 * again. Called once, in the root.
 */
export function useSaveReloads(): void {
	const fetchers = useFetchers();
	const navigation = useNavigation();
	saveReloading =
		fetchers.some((each) => each.state === "loading" && isSubmission(each.formMethod)) ||
		(navigation.state === "loading" && isSubmission(navigation.formMethod));
}

/**
 * Whether a route may keep what it holds for this move. A route's own rule
 * says when a move needs nothing read again: a tab, a search, a step of the
 * query. It never holds while a save's reload is on its way: React Router
 * cancels that reload when a later move lands first, and a route that read
 * nothing for the move would keep showing the page from before the save (an
 * archived project still in Active, a contract given but "No contract"). Then
 * React Router's own answer stands.
 */
export function mayKeep(rule: boolean): boolean {
	return rule && !saveReloading;
}

/**
 * Whether a move stays on the page it is on and changes only its address's
 * query, with nothing sent to change: a step of the Timesheet, a search typed
 * into Projects (TS-114). Such a move is the page's own: what the layouts above
 * it hold (the colour scheme, whose session it is, the organisation's band and
 * timer) is the same on either side, so they read nothing again, and a page
 * that holds what the move asks for answers it with no request at all. A move
 * to another page still asks the server, and passes the session guard.
 */
export function onlyQueryMoved({
	currentUrl,
	nextUrl,
	formMethod,
}: Pick<ShouldRevalidateFunctionArgs, "currentUrl" | "nextUrl" | "formMethod">): boolean {
	return (
		!isSubmission(formMethod) &&
		currentUrl.pathname === nextUrl.pathname &&
		currentUrl.search !== nextUrl.search
	);
}

/** A layout's rule: nothing again for a move of the query alone (`onlyQueryMoved`), React Router's otherwise. */
export function layoutShouldRevalidate(args: ShouldRevalidateFunctionArgs): boolean {
	return mayKeep(onlyQueryMoved(args)) ? false : args.defaultShouldRevalidate;
}
