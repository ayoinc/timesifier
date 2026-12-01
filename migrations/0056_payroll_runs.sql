-- The monthly payroll export (TS-098f, decision 90): each export of a month
-- is a run, kept with every figure of each person (research/contracts-model.md
-- sections 2 and 4). Additive: two new tables, their indexes, and triggers
-- that refuse any change to a run once written. `payroll_runs.created_by` is
-- set to null when its account is deleted, so that column alone may change.
CREATE TABLE `payroll_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`organisation_id` text NOT NULL,
	`month` text NOT NULL,
	`format` text NOT NULL,
	`people` integer NOT NULL,
	`replaces_run_id` text,
	`left_out` text NOT NULL,
	`created_by` text,
	`created_by_name` text NOT NULL,
	`organisation_name` text NOT NULL,
	`exported_on` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "payroll_runs_month_is_a_month" CHECK("payroll_runs"."month" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]' AND date("payroll_runs"."month" || '-01') IS "payroll_runs"."month" || '-01'),
	CONSTRAINT "payroll_runs_format_known" CHECK("payroll_runs"."format" IN ('generic', 'brightpay')),
	CONSTRAINT "payroll_runs_people_not_negative" CHECK("payroll_runs"."people" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payroll_runs_organisation_id_id_unique` ON `payroll_runs` (`organisation_id`,`id`);--> statement-breakpoint
CREATE INDEX `payroll_runs_organisation_id_month_index` ON `payroll_runs` (`organisation_id`,`month`,`created_at`);--> statement-breakpoint
CREATE TABLE `payroll_run_people` (
	`id` text PRIMARY KEY NOT NULL,
	`organisation_id` text NOT NULL,
	`run_id` text NOT NULL,
	`user_id` text NOT NULL,
	`contract_id` text,
	`name` text NOT NULL,
	`works_number` text,
	`expected_minutes` integer NOT NULL,
	`regular_minutes` integer NOT NULL,
	`overtime_minutes` integer NOT NULL,
	`leave_minutes` integer NOT NULL,
	`figures` text NOT NULL,
	`detail` text NOT NULL,
	`changes` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`organisation_id`,`run_id`) REFERENCES `payroll_runs`(`organisation_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payroll_run_people_organisation_id_id_unique` ON `payroll_run_people` (`organisation_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `payroll_run_people_run_user_unique` ON `payroll_run_people` (`organisation_id`,`run_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `payroll_run_people_organisation_id_user_id_index` ON `payroll_run_people` (`organisation_id`,`user_id`);--> statement-breakpoint
-- By hand: a run is never changed (research/contracts-model.md section 2).
CREATE TRIGGER `payroll_runs_never_change`
BEFORE UPDATE OF `id`, `organisation_id`, `month`, `format`, `people`, `replaces_run_id`, `left_out`, `created_by_name`, `organisation_name`, `exported_on`, `created_at` ON `payroll_runs`
BEGIN
	SELECT RAISE(ABORT, 'payroll runs are never changed');
END;
--> statement-breakpoint
-- By hand: of the two columns left out above, `updated_at` never changes, and
-- `created_by` only to null, as deleting its account sets it.
CREATE TRIGGER `payroll_runs_only_lose_their_maker`
BEFORE UPDATE OF `created_by`, `updated_at` ON `payroll_runs`
WHEN NEW.`created_by` IS NOT NULL OR NEW.`updated_at` IS NOT OLD.`updated_at`
BEGIN
	SELECT RAISE(ABORT, 'payroll runs are never changed');
END;
--> statement-breakpoint
CREATE TRIGGER `payroll_run_people_never_change`
BEFORE UPDATE ON `payroll_run_people`
BEGIN
	SELECT RAISE(ABORT, 'payroll runs are never changed');
END;
