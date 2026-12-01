import type { Page } from "@playwright/test";

/**
 * Where every heading, figure and section starts in the layout, and how tall the
 * page is. A transform is not layout: the words that rise into place as the page
 * is scrolled (`rise` in public.css) are moved by one, as a layout shift is not
 * counted, so each top is read through `offsetTop`, which a transform leaves alone.
 */
export function layout(page: Page) {
	return page.evaluate(() => ({
		height: document.documentElement.scrollHeight,
		tops: [...document.querySelectorAll<HTMLElement>("h1, h2, figure, section, footer")].map(
			(element) => {
				let top = 0;
				for (let at: HTMLElement | null = element; at; at = at.offsetParent as HTMLElement | null) {
					top += at.offsetTop;
				}
				return top;
			},
		),
	}));
}
