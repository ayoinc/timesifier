/**
 * Sites (TS-140, attendance.md sections 2.2 and 3.13): the places an
 * organisation's people work at. What a page and the server both read: the
 * question in How you work, the limits of a site's fields, and the names the
 * forms and the reports send a site by. Nothing here reads the database.
 *
 * Sites are off until an organisation says its people work at them
 * (`organisations.sites`). While they are off no page shows a Site column,
 * filter, picker or settings entry, and no statement reads a site.
 */

/** The question, as How you work and `/app/new` ask it. */
export const SITES_QUESTION = "Do people work at sites?";

/** Its answers, the default first: the field's value, its label and what it means. */
export const SITES_ANSWERS = [
	{
		value: "no",
		label: "No",
		hint: "Nothing about sites is shown anywhere.",
	},
	{
		value: "yes",
		label: "Yes",
		hint: "For shops, wards and building sites: time is recorded at a site, and reports group and cost it by site.",
	},
] as const;

/** The value of the question's field for an organisation whose `sites` is `on`. */
export function sitesAnswer(on: boolean): "yes" | "no" {
	return on ? "yes" : "no";
}

/** The longest address a site holds (`sites_address_length`). */
export const SITE_ADDRESS_MAX_LENGTH = 300;

/** The longest postcode a site holds: room for any country's, with its spaces. */
export const SITE_POSTCODE_MAX_LENGTH = 16;

/** The form field that sends an entry's site. */
export const SITE_FIELD = "siteId";

/** What an entry, a group or a filter with no site is called. */
export const NO_SITE = "No site";

/** The report filter's value that filters nothing. No site's id is this word. */
export const ANY_SITE = "any";

/** The value that chooses time at no site, in an entry's site field and in the report filter. No site's id is this word. */
export const NO_SITE_KEY = "none";

/** A site as a picker or a filter offers it. */
export interface SiteChoice {
	id: string;
	name: string;
	code: string | null;
}
