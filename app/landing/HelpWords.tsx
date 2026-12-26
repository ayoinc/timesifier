import type { ReactNode } from "react";

import { ANSWER_TIME, type HelpLine } from "./help";
import {
	LINK,
	PRICING_PATH,
	PRIVACY_EMAIL,
	PRIVACY_PATH,
	SECURITY_EMAIL,
	SUPPORT_EMAIL,
	TERMS_PATH,
} from "./Site";

// What the two help pages share (TS-165): a line's words with its links put
// in, and the sentence that says how soon a person is answered.

/** What each name in braces in a help line stands for (`HelpLine` in ./help). */
const LINKS: Record<string, { href: string; label: string }> = {
	support: { href: `mailto:${SUPPORT_EMAIL}`, label: SUPPORT_EMAIL },
	privacy: { href: `mailto:${PRIVACY_EMAIL}`, label: PRIVACY_EMAIL },
	security: { href: `mailto:${SECURITY_EMAIL}`, label: SECURITY_EMAIL },
	pricing: { href: PRICING_PATH, label: "pricing" },
	"privacy notice": { href: PRIVACY_PATH, label: "privacy notice" },
	terms: { href: `${TERMS_PATH}#leaving`, label: "terms" },
};

/** A help line's words, each name in braces replaced by the link it stands for. */
export function HelpWords({ line }: { line: HelpLine }): ReactNode {
	// Split on the braces: the odd parts are the names.
	return line.text.split(/\{([^}]+)\}/).map((part, index) => {
		const link = index % 2 === 1 ? LINKS[part] : undefined;
		return link ? (
			// A line names a link once, so its address is its key.
			<a key={link.href} href={link.href} className={LINK}>
				{link.label}
			</a>
		) : (
			part
		);
	});
}

/** The support address as a link, 44px tall where a finger presses it. */
export function SupportAddress() {
	return (
		<a href={`mailto:${SUPPORT_EMAIL}`} className={`${LINK} inline-flex min-h-11 items-center`}>
			{SUPPORT_EMAIL}
		</a>
	);
}

/** How soon the company answers, and which days count: the same words wherever a page says it. */
export function AnswerTime() {
	return (
		<>
			{ANSWER_TIME.sentence} {ANSWER_TIME.workingDaysAre}
		</>
	);
}
