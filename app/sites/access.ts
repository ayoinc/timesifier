import type { Role } from "~/organisations/roles";

/**
 * Who may do what with sites (TS-140, attendance.md section 5). Owners and
 * admins change sites, their projects and anybody's home sites. A person who
 * manages a team sets the home sites of the people in their teams, which the
 * page checks against the people they manage. Everyone else sees a site's
 * name, in a picker and in a report of their own time. A site's labour cost
 * is money: owners, admins and Finance see it, never a manager or a member
 * (`maySeeRates`).
 */

/** Whether `role` may add, change, archive and restore sites, and link them to projects. */
export function mayManageSites(role: Role): boolean {
	return role === "owner" || role === "admin";
}
