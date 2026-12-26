import { env } from "cloudflare:workers";
import { data } from "react-router";

import { BuyerPage } from "~/landing/BuyerPage";
import { AnswerTime, HelpWords, SupportAddress } from "~/landing/HelpWords";
import { HELP_PATH, helpTopicPath, helpTopics } from "~/landing/help";
import { deploymentOperator } from "~/landing/operator";
import { SECTION, SectionHead } from "~/landing/Section";
import { LINK, pageMeta, rootOrigin } from "~/landing/Site";
import { paymentOpen } from "~/lib/deployment";

import type { Route } from "./+types/help.$topic";

// One help topic (TS-165): its steps in order, each naming the controls by
// the words on the page it describes, what is worth knowing beside them, and
// the way to the support address. No form, no script, no session read. A
// topic about plans says what Workspace settings does on this deployment, by
// whether paying for a plan is open on it (`PAYMENT_OPEN`).

export function meta({ matches, loaderData }: Route.MetaArgs) {
	// With no topic the loader answered 404, and the error page has its own title.
	if (!loaderData) return [];
	const { topic } = loaderData;
	return pageMeta({
		origin: rootOrigin(matches),
		path: helpTopicPath(topic.slug),
		title: `${topic.title} · Help · Timesifier`,
		description: `Help with Timesifier. ${topic.title}: ${topic.summary}`,
	});
}

/** The topic the address names, or a 404 where it names none. */
export function loader({ params }: Route.LoaderArgs) {
	const topic = helpTopics(paymentOpen(env)).find(({ slug }) => slug === params.topic);
	if (!topic) throw data(null, { status: 404 });
	return { topic, operator: deploymentOperator(env) };
}

export default function HelpTopic({ loaderData: { topic, operator } }: Route.ComponentProps) {
	return (
		<BuyerPage
			path={helpTopicPath(topic.slug)}
			title={topic.title}
			lead={
				<p>
					{topic.summary}
					{topic.who && ` ${topic.who}`}
				</p>
			}
			operator={operator}
			invite={false}
		>
			<section aria-labelledby="steps-heading" className={SECTION}>
				<h2 id="steps-heading" className="sr-only">
					The steps
				</h2>
				<ol
					aria-labelledby="steps-heading"
					className="max-w-200 divide-y divide-outline-variant border-y-2 border-on-surface"
				>
					{topic.steps.map((step, index) => (
						<li key={step.text} className="flex gap-4 py-4 text-body-large">
							<span
								aria-hidden="true"
								className="w-8 shrink-0 text-title-large text-on-surface-variant tabular-nums"
							>
								{index + 1}
							</span>
							<span>
								<span className="sr-only">Step {index + 1}: </span>
								<HelpWords line={step} />
							</span>
						</li>
					))}
				</ol>

				<h2 id="notes-heading" className="mt-16 text-title-large">
					Worth knowing
				</h2>
				<ul aria-labelledby="notes-heading" className="mt-4 max-w-200">
					{topic.notes.map((note) => (
						<li key={note.text} className="border-t border-outline-variant py-4 text-body-large">
							<HelpWords line={note} />
						</li>
					))}
				</ul>
			</section>

			<section aria-labelledby="support-heading" className="border-t border-outline-variant">
				<div className={SECTION}>
					<SectionHead id="support-heading" title="Still stuck?">
						Write to us. <AnswerTime />
					</SectionHead>
					<p className="mt-10 text-title-large">
						<SupportAddress />
					</p>
					<p className="mt-4 text-body-large">
						<a href={HELP_PATH} className={`${LINK} inline-flex min-h-11 items-center`}>
							All help topics
						</a>
					</p>
				</div>
			</section>
		</BuyerPage>
	);
}
