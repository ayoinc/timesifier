import { destination, destinationPath } from "../shell/destinations";

// The addresses of a payroll run's file (TS-098f), below Reports › Payroll.
// The route configuration (app/routes.ts) reads this in Node, so it imports by
// relative path, as that file does.

/** The parameter naming the run. */
export const RUN_PARAM = "run";

/** What follows the organisation in the address of a run's file. */
export const PAYROLL_RUN_SEGMENT = `${destination("reports").segment}/payroll/runs/:${RUN_PARAM}`;

/** The address of run `runId`'s file. */
export function payrollRunPath(slug: string, runId: string): string {
	return `${destinationPath(slug, "reports")}/payroll/runs/${runId}`;
}
