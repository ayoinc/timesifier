import { env } from "cloudflare:workers";

import { BuyerPage } from "~/landing/BuyerPage";
import { AnswerTime, HelpWords, SupportAddress } from "~/landing/HelpWords";
import {
	HELP_PATH,
	type HelpLine,
	helpGroups,
	helpTopicPath,
	REPORT_ELSEWHERE,
	REPORT_INCLUDE,
	REPORT_NEVER,
} from "~/landing/help";
import { deploymentOperator } from "~/landing/operator";
import { SECTION, SectionHead } from "~/landing/Section";
import { LINK, pageMeta, rootOrigin, SUPPORT_EMAIL } from "~/landing/Site";
import { paymentOpen } from "~/lib/deployment";

import type { Route } from "./+types/help";

// Help (TS-165): the topics, each a page of its own, and how to reach the
// company when they do not answer the question: the support address, how soon
// it answers, and what a report of a problem should and should not hold. Like
// /contact it has no form and no script, and it reads no session: a person
// signed in reads the same page as anybody.

export function meta({ matches }: Route.MetaArgs) {
	return pageMeta({
		origin: rootOrigin(matches),
		path: HELP_PATH,
		title: "Help · Timesifier",
		description:
			"How to use Timesifier, a step at a time: signing in, tracking time, submitting and approving a week, reports and plans. And how soon we answer when you write.",
	});
}

/**
 * The company that runs this deployment, which the foot names, and the topics
 * as they stand on it: those about plans differ by whether paying for one is
 * open (`PAYMENT_OPEN`). Only what the list shows of each is sent.
 */
export function loader() {
	return {
		operator: deploymentOperator(env),
		groups: helpGroups(paymentOpen(env)).map(({ topics, ...group }) => ({
			...group,
			topics: topics.map(({ slug, title, summary, who }) => ({ slug, title, summary, who })),
		})),
	};
}

/** A list of plain sentences under a small heading, as the report's two lists are. */
function Lines({ id, title, lines }: { id: string; title: string; lines: readonly HelpLine[] }) {
	return (
		<div>
			<h3 id={id} className="text-title-large">
				{title}
			</h3>
			<ul aria-labelledby={id} className="mt-4">
				{lines.map((line) => (
					<li key={line.text} className="border-t border-outline-variant py-4 text-body-large">
						<HelpWords line={line} />
					</li>
				))}
			</ul>
		</div>
	);
}

export default function Help({ loaderData: { operator, groups } }: Route.ComponentProps) {
	return (
		<BuyerPage
			path={HELP_PATH}
			title="Help."
			lead={
				<p>
					How to do each thing in Timesifier, a step at a time. If the answer is not here, write to{" "}
					<a href={`mailto:${SUPPORT_EMAIL}`} className={LINK}>
						{SUPPORT_EMAIL}
					</a>
					. <AnswerTime />
				</p>
			}
			operator={operator}
			invite={false}
		>
			{groups.map(({ id, title, lead, topics }, index) => (
				<section
					key={id}
					aria-labelledby={`${id}-heading`}
					className={index > 0 ? "border-t border-outline-variant" : undefined}
				>
					<div className={SECTION}>
						<SectionHead id={`${id}-heading`} title={title}>
							{lead}
						</SectionHead>
						<ul className="mt-10 grid gap-x-8 medium:grid-cols-2 expanded:grid-cols-3">
							{topics.map(({ slug, title: topic, summary, who }) => (
								<li key={slug} className="border-t border-outline-variant py-4">
									<h3 className="text-title-medium">
										<a
											href={helpTopicPath(slug)}
											className={`${LINK} inline-flex min-h-11 items-center`}
										>
											{topic}
										</a>
									</h3>
									<p className="text-body-large text-on-surface-variant">
										{summary}
										{who && ` ${who}`}
									</p>
								</li>
							))}
						</ul>
					</div>
				</section>
			))}

			<section
				id="support"
				aria-labelledby="support-heading"
				className="border-t border-outline-variant"
			>
				<div className={SECTION}>
					<SectionHead id="support-heading" title="Write to us.">
						Support is by email. <AnswerTime />
					</SectionHead>
					<p className="mt-10 text-title-large">
						<SupportAddress />
					</p>
					<div className="mt-10 grid gap-x-8 gap-y-10 expanded:grid-cols-2">
						<Lines
							id="include-heading"
							title="Reporting a problem: what to include"
							lines={REPORT_INCLUDE}
						/>
						<Lines id="never-heading" title="What never to send" lines={REPORT_NEVER} />
					</div>
					<div className="mt-10 max-w-200">
						<Lines id="elsewhere-heading" title="Worth knowing" lines={REPORT_ELSEWHERE} />
					</div>
				</div>
			</section>
		</BuyerPage>
	);
}
