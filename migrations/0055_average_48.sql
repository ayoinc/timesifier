-- The 48-hour average to regulation 4, and opt-out records (TS-153;
-- docs/decisions.md entry 89; research/workforce/compliance.md §2.4, §2.5,
-- §2.10, §3.2 and §3.3).
--
-- Additive: one new table, and columns added in place, so no table is
-- rebuilt. The columns' bounds are CHECKs on the columns, which SQLite adds in
-- place; a CHECK on the table, as drizzle-kit would write it, would rebuild
-- the table. The snapshot is drizzle-kit's for the columns; the CHECKs and the
-- triggers are written by hand, as in 0041.
--
-- An opt-out already recorded (0047) takes the law's default notice, seven
-- days. Every organisation keeps rolling periods of 17 weeks, as the law
-- sets them when no agreement says otherwise.
CREATE TABLE `sunday_objections` (
	`id` text PRIMARY KEY NOT NULL,
	`organisation_id` text NOT NULL,
	`user_id` text NOT NULL,
	`notice_given_on` text NOT NULL,
	`large_shop` integer DEFAULT false NOT NULL,
	`statement_given` integer DEFAULT true NOT NULL,
	`takes_effect_on` text NOT NULL,
	`opted_in_on` text,
	`recorded_by` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`recorded_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "sunday_objections_days_are_days" CHECK(date("sunday_objections"."notice_given_on") IS "sunday_objections"."notice_given_on" AND date("sunday_objections"."takes_effect_on") IS "sunday_objections"."takes_effect_on" AND "sunday_objections"."takes_effect_on" > "sunday_objections"."notice_given_on"),
	CONSTRAINT "sunday_objections_opted_in_on_is_a_day" CHECK("sunday_objections"."opted_in_on" IS NULL OR (date("sunday_objections"."opted_in_on") IS "sunday_objections"."opted_in_on" AND "sunday_objections"."opted_in_on" >= "sunday_objections"."notice_given_on"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sunday_objections_organisation_id_id_unique` ON `sunday_objections` (`organisation_id`,`id`);--> statement-breakpoint
CREATE INDEX `sunday_objections_organisation_id_user_id_index` ON `sunday_objections` (`organisation_id`,`user_id`);--> statement-breakpoint
ALTER TABLE `contract_versions` ADD `opt_out_notice` text CHECK (`opt_out_notice` IS NULL OR `opt_out_notice` IN ('7d', '1m', '2m', '3m'));--> statement-breakpoint
ALTER TABLE `contract_versions` ADD `opt_out_notice_given_on` text CHECK (`opt_out_notice_given_on` IS NULL OR date(`opt_out_notice_given_on`) IS `opt_out_notice_given_on`);--> statement-breakpoint
ALTER TABLE `contract_versions` ADD `wt_reference_weeks` integer CHECK (`wt_reference_weeks` IS NULL OR `wt_reference_weeks` IN (17, 26, 52));--> statement-breakpoint
ALTER TABLE `contract_versions` ADD `wt_exemption` text CHECK (`wt_exemption` IS NULL OR `wt_exemption` IN ('unmeasured', 'special_case'));--> statement-breakpoint
UPDATE `contract_versions` SET `opt_out_notice` = '7d' WHERE `opted_out_of_48_on` IS NOT NULL;--> statement-breakpoint
-- An opt-out has its notice exactly when there is one, and notice to end one
-- stands only on a version without one (§2.4). The columns are two, so a
-- trigger holds it where a CHECK on the table would rebuild it.
CREATE TRIGGER `contract_versions_opt_out_notice_insert`
BEFORE INSERT ON `contract_versions`
FOR EACH ROW
WHEN (NEW.`opted_out_of_48_on` IS NULL) <> (NEW.`opt_out_notice` IS NULL)
	OR (NEW.`opted_out_of_48_on` IS NOT NULL AND NEW.`opt_out_notice_given_on` IS NOT NULL)
BEGIN
	SELECT RAISE(ABORT, 'an opt-out has its notice, and notice to end one stands without one');
END;
--> statement-breakpoint
CREATE TRIGGER `contract_versions_opt_out_notice_update`
BEFORE UPDATE OF `opted_out_of_48_on`, `opt_out_notice`, `opt_out_notice_given_on` ON `contract_versions`
FOR EACH ROW
WHEN (NEW.`opted_out_of_48_on` IS NULL) <> (NEW.`opt_out_notice` IS NULL)
	OR (NEW.`opted_out_of_48_on` IS NOT NULL AND NEW.`opt_out_notice_given_on` IS NOT NULL)
BEGIN
	SELECT RAISE(ABORT, 'an opt-out has its notice, and notice to end one stands without one');
END;
--> statement-breakpoint
ALTER TABLE `timesheet_rule_versions` ADD `wt_reference_weeks` integer DEFAULT 17 NOT NULL CHECK (`wt_reference_weeks` IN (17, 26, 52));--> statement-breakpoint
ALTER TABLE `timesheet_rule_versions` ADD `wt_reference_from` text CHECK (`wt_reference_from` IS NULL OR date(`wt_reference_from`) IS `wt_reference_from`);--> statement-breakpoint
ALTER TABLE `timesheet_rule_versions` ADD `wt_agreement` text CHECK (`wt_agreement` IS NULL OR length(trim(`wt_agreement`)) BETWEEN 1 AND 500);--> statement-breakpoint
-- A reference period other than rolling 17 weeks needs the agreement it
-- relies on (regulations 4(3)(a) and 23(b)).
CREATE TRIGGER `timesheet_rule_versions_wt_agreement_insert`
BEFORE INSERT ON `timesheet_rule_versions`
FOR EACH ROW
WHEN (NEW.`wt_reference_weeks` <> 17 OR NEW.`wt_reference_from` IS NOT NULL) AND NEW.`wt_agreement` IS NULL
BEGIN
	SELECT RAISE(ABORT, 'a reference period other than 17 rolling weeks names its agreement');
END;
--> statement-breakpoint
CREATE TRIGGER `timesheet_rule_versions_wt_agreement_update`
BEFORE UPDATE OF `wt_reference_weeks`, `wt_reference_from`, `wt_agreement` ON `timesheet_rule_versions`
FOR EACH ROW
WHEN (NEW.`wt_reference_weeks` <> 17 OR NEW.`wt_reference_from` IS NOT NULL) AND NEW.`wt_agreement` IS NULL
BEGIN
	SELECT RAISE(ABORT, 'a reference period other than 17 rolling weeks names its agreement');
END;
