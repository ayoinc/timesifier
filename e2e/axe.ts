import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";

import { expect } from "./fixtures";

// axe-core's rules for WCAG 2.0, 2.1 and 2.2 at levels A and AA. No rule is
// disabled, and nothing on the page is excluded but a drawing a test names:
// axe cannot tell what lies behind text inside an SVG, so the test that leaves a
// drawing out measures that drawing's text itself (`drawnContrast` below).
const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** An input with nothing typed in it has no text to measure. */
export const EMPTY_INPUT = "emptyValue";
/** Text of the page that an open overlay lies across. */
export const UNDER_AN_OVERLAY = "bgOverlap";
/**
 * A running timer's digit while it changes: for that moment it holds less than
 * one character, and axe will not measure it. The timer's other digits, the
 * same colour on the same surface, are measured. A digit that arrives during a
 * scan is this, and calls for no second scan: a running timer never stops.
 */
export const DIGIT_CHANGING = "shortTextContent";

/** How many times the page is scanned before it is said never to hold still. */
const SCANS = 5;

/**
 * Scans the page and returns what is wrong with it, one line per element:
 * every violation, and every piece of text whose contrast axe could not measure
 * for a reason other than the ones named in `unmeasurable`. A scan that reports
 * no violations because it could not see the colours proves nothing.
 * `drawings` are selectors of SVG drawings left out of the scan.
 */
export async function problems(
	page: Page,
	unmeasurable: string[] = [],
	drawings: string[] = [],
): Promise<string[]> {
	// From 600px the navigation's column scrolls on its own when it is taller
	// than the window, as an owner's is at 1280×800 with a timer running; Tab
	// scrolls it to the link it reaches. Text it has scrolled part-way out of
	// view cannot be measured, so it is scanned from its top, where it opens. A
	// page outside an organisation has no such navigation.
	await page.getByRole("navigation", { name: "Main" }).evaluateAll((found) => {
		for (const navigation of found) navigation.scrollTop = 0;
	});
	const digitsMayChange = unmeasurable.includes(DIGIT_CHANGING);
	let moved: string[] = [];
	for (let scans = 1; scans <= SCANS; scans++) {
		// A colour measured part-way through a fade is not the colour shown. The
		// scan waits until nothing moves, and the look that finds nothing moving
		// starts the watch. Polled at intervals that are no divisor of a second, so
		// a running timer's digit, which arrives once a second, cannot keep landing
		// on every poll.
		await expect.poll(() => motion(page, false), { intervals: [100, 230, 370] }).toEqual([]);
		let scan = new AxeBuilder({ page }).withTags(WCAG_22_AA);
		for (const drawing of drawings) scan = scan.exclude(drawing);
		const results = await scan.analyze();
		// Waiting is not enough: a fade can start after the last look and before
		// or while axe measures, as a snackbar's does when its time runs out (CI
		// run 46572071203: "Entry saved." measured at 1.24:1 as it left). A scan
		// during which anything started to move, or that left something moving,
		// measured a page that was not still, and is made again once it is.
		moved = await motion(page, digitsMayChange);
		if (moved.length > 0) continue;

		const violations = results.violations.flatMap((violation) =>
			violation.nodes.map(
				(node) => `${violation.id}: ${node.target.join(" ")} — ${node.failureSummary}`,
			),
		);
		const unmeasured = results.incomplete
			.filter((result) => result.id === "color-contrast")
			.flatMap((result) => result.nodes)
			.filter((node) => !unmeasurable.includes(node.any[0]?.data?.messageKey))
			.map((node) => `contrast not measured: ${node.target.join(" ")} — ${node.any[0]?.message}`);

		const measured = results.passes.find((result) => result.id === "color-contrast")?.nodes.length;
		expect(measured, "pieces of text whose contrast was measured").toBeGreaterThan(0);

		return [...violations, ...unmeasured];
	}
	expect(moved, `what moved during each of ${SCANS} scans of the page`).toEqual([]);
	return [];
}

/**
 * What moves on the page now, and what started to move since the last look,
 * one line for each: a CSS transition or animation, a view transition, or a
 * stylesheet a route brings, from when it is asked for until it has loaded
 * (until then the page is measured without it: the links of the navigation as
 * bare text, 18px tall). An animation on the scroll's timeline (the band
 * settling) is no fade: it holds still while the page does, and never finishes.
 * With `digitsMayChange`, a running timer's digit arriving is left out.
 * The first look starts the watch, on the document, which a navigation replaces.
 */
function motion(page: Page, digitsMayChange: boolean): Promise<string[]> {
	return page.evaluate((digitsMayChange) => {
		interface Moved {
			what: string;
			digit: boolean;
		}
		const watched = document as Document & {
			movedSinceLastLook?: Moved[];
			activeViewTransition?: unknown;
		};
		const named = (target: EventTarget | null, pseudoElement = "") => {
			if (!(target instanceof Element)) return String(target);
			const role = target.getAttribute("role");
			return `${target.localName}${target.id ? `#${target.id}` : ""}${role ? `[role=${role}]` : ""}${pseudoElement}`;
		};
		const digit = (target: EventTarget | null) =>
			target instanceof Element && target.classList.contains("tick-digit");

		if (!watched.movedSinceLastLook) {
			const moved: Moved[] = [];
			watched.movedSinceLastLook = moved;
			document.addEventListener(
				"transitionrun",
				(event) =>
					moved.push({
						what: `${event.propertyName} transition on ${named(event.target, event.pseudoElement)}`,
						digit: digit(event.target),
					}),
				{ capture: true },
			);
			document.addEventListener(
				"animationstart",
				(event) => {
					const started = document
						.getAnimations()
						.find(
							(animation) =>
								animation instanceof CSSAnimation &&
								animation.animationName === event.animationName &&
								animation.effect instanceof KeyframeEffect &&
								animation.effect.target === event.target &&
								(animation.effect.pseudoElement ?? "") === event.pseudoElement,
						);
					if (started && started.timeline !== document.timeline) return;
					moved.push({
						what: `${event.animationName} animation on ${named(event.target, event.pseudoElement)}`,
						digit: digit(event.target),
					});
				},
				{ capture: true },
			);
			document.addEventListener(
				"load",
				(event) => {
					if (event.target instanceof HTMLLinkElement && event.target.rel === "stylesheet")
						moved.push({ what: `stylesheet ${event.target.href} loaded`, digit: false });
				},
				{ capture: true },
			);
		}
		const moved = watched.movedSinceLastLook.splice(0);
		for (const animation of document.getAnimations()) {
			if (animation.timeline !== document.timeline) continue;
			const effect = animation.effect instanceof KeyframeEffect ? animation.effect : null;
			const name =
				animation instanceof CSSAnimation
					? `${animation.animationName} animation`
					: animation instanceof CSSTransition
						? `${animation.transitionProperty} transition`
						: "animation";
			moved.push({
				what: `${name} running on ${named(effect?.target ?? null, effect?.pseudoElement ?? "")}`,
				digit: digit(effect?.target ?? null),
			});
		}
		if (watched.activeViewTransition) moved.push({ what: "a view transition", digit: false });
		for (const link of document.querySelectorAll<HTMLLinkElement>("link[rel=stylesheet]"))
			if (!link.sheet) moved.push({ what: `stylesheet ${link.href} loading`, digit: false });
		return moved.filter((each) => !(digitsMayChange && each.digit)).map((each) => each.what);
	}, digitsMayChange);
}

/** Text whose lines lie over different elements further down the stack, such as a dialog's. */
export const OVER_SEVERAL_ELEMENTS = "elmPartiallyObscuring";

/**
 * The WCAG contrast ratio of an element's text against the nearest background
 * behind it that is not transparent. For text axe could not measure.
 */
export function contrast(text: Locator): Promise<number> {
	return text.evaluate((element) => {
		// A canvas turns any colour CSS can write into red, green, blue and alpha.
		const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
		if (!canvas) throw new Error("no canvas");
		const channels = (colour: string) => {
			canvas.clearRect(0, 0, 1, 1);
			canvas.fillStyle = colour;
			canvas.fillRect(0, 0, 1, 1);
			return [...canvas.getImageData(0, 0, 1, 1).data];
		};
		const luminance = (colour: string) => {
			const [red = 0, green = 0, blue = 0] = channels(colour).map((channel) => {
				const share = channel / 255;
				return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
			});
			return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
		};

		let behind: Element | null = element;
		while (behind && channels(getComputedStyle(behind).backgroundColor)[3] !== 255) {
			behind = behind.parentElement;
		}
		if (!behind) throw new Error("no opaque background behind the text");

		const [lighter = 0, darker = 0] = [
			luminance(getComputedStyle(element).color),
			luminance(getComputedStyle(behind).backgroundColor),
		].sort((a, b) => b - a);
		return (lighter + 0.05) / (darker + 0.05);
	});
}

/**
 * The WCAG contrast ratio of every piece of text in an SVG drawing against what
 * it is drawn on: the shape just before it in its group, a plate or a disc, or
 * else the page behind the drawing. One entry for each piece of text shown.
 */
export function drawnContrast(drawing: Locator): Promise<{ text: string; ratio: number }[]> {
	return drawing.evaluate((svg) => {
		const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
		if (!canvas) throw new Error("no canvas");
		const channels = (colour: string) => {
			canvas.clearRect(0, 0, 1, 1);
			canvas.fillStyle = colour;
			canvas.fillRect(0, 0, 1, 1);
			return [...canvas.getImageData(0, 0, 1, 1).data];
		};
		const luminance = (colour: string) => {
			const [red = 0, green = 0, blue = 0] = channels(colour).map((channel) => {
				const share = channel / 255;
				return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
			});
			return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
		};
		const pageBehind = () => {
			let behind: Element | null = svg;
			while (behind && channels(getComputedStyle(behind).backgroundColor)[3] !== 255) {
				behind = behind.parentElement;
			}
			return getComputedStyle(behind ?? document.body).backgroundColor;
		};

		return [...svg.querySelectorAll("text")].map((text) => {
			// The shape drawn just before the text, where there is one: a number's disc, a window's plate.
			const before = text.previousElementSibling;
			const ground = before?.matches("rect, circle") ? before : null;
			const behind = ground ? getComputedStyle(ground).fill : pageBehind();
			const [lighter = 0, darker = 0] = [
				luminance(getComputedStyle(text).fill),
				luminance(behind),
			].sort((one, other) => other - one);
			return {
				text: (text.textContent ?? "").trim(),
				ratio: (lighter + 0.05) / (darker + 0.05),
			};
		});
	});
}
