import { env } from "cloudflare:workers";

import { addDays } from "~/time/calendar";
import type { Mailbox } from "../auth/harness";
import { createOrganisation, seedMembership, seedTeam } from "../organisations/harness";
import { type Person, person } from "./harness";
import { seedEntry, seedPeriod, seedProject } from "./periods-seed";

// The people Team and Approvals are read by for the 48-hour flag (TS-098c),
// in Acme, made by `owner`: each kind of viewer, and two people over the
// average with no contract and no opt-out. Bea, in Design, which Hedy
// manages, tracks 49:10 a week; Cy, in no team, 50:00. Each submitted the
// week of Monday 2 November, so Approvals lists them.

/** Wednesday 11 November 2026, noon in London: the current week starts on Monday 9 November. */
export const WORKING_TIME_NOW = Date.parse("2026-11-11T12:00:00Z");

/** The first Monday of the 17 weeks before the current one. */
const FIRST = "2026-07-13";

export interface WorkingTimeWorld {
	admin: Person;
	finance: Person;
	manager: Person;
	/** Bea, a member of Design, over the average. */
	member: Person;
	/** Carl, a member marked a contractor. */
	contractor: Person;
	/** Sam, the owner of another organisation. */
	stranger: Person;
}

/** What Team and Approvals say of a person over the average. */
export function workingTimeSentence(name: string, average: string): string {
	return `${name} has averaged ${average} a week over 17 weeks, and has not opted out of the 48-hour week.`;
}

export async function seedWorkingTime(mailbox: Mailbox, acmeId: string): Promise<WorkingTimeWorld> {
	const join = async (email: string, role: "admin" | "finance" | "member", name?: string) => {
		const who = await person(mailbox, email);
		await seedMembership(acmeId, who.user.id, role);
		if (name) {
			await env.DB.prepare("update users set name = ? where id = ?").bind(name, who.user.id).run();
		}
		return who;
	};
	const admin = await join("grace@example.com", "admin");
	const finance = await join("katherine@example.com", "finance");
	const manager = await join("hedy@example.com", "member");
	const member = await join("bea@example.com", "member", "Bea");
	const cy = await join("cy@example.com", "member", "Cy");
	const contractor = await join("carl@example.com", "member");
	await env.DB.prepare("update memberships set is_contractor = 1 where user_id = ?")
		.bind(contractor.user.id)
		.run();
	const stranger = await person(mailbox, "sam@example.com");
	await createOrganisation(stranger.cookie, "Other");
	await seedTeam(acmeId, "Design", { members: [member.user.id], managers: [manager.user.id] });

	const project = await seedProject(acmeId, "Website");
	for (const [who, minutes] of [
		[member, 49 * 60 + 10],
		[cy, 50 * 60],
	] as const) {
		for (let week = 0; week < 17; week += 1) {
			const from = Date.parse(`${addDays(FIRST, 7 * week)}T06:00:00Z`);
			await seedEntry(acmeId, who.user.id, project, from, from + minutes * 60_000);
		}
		await seedPeriod(acmeId, who.user.id, "2026-11-02");
	}
	return { admin, finance, manager, member, contractor, stranger };
}
