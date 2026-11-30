-- Expense rules from the contract (TS-098e; docs/decisions.md entry 85;
-- research/contracts-model.md sections 2, 3 and 9).
--
-- Additive: one new table and four columns added in place, so no table is
-- rebuilt and nothing existing changes. Every contract version prices mileage
-- at its category's price and has its expenses checked with the week, as
-- before; no expense has been accepted for payroll, and none waits.
--
-- The new columns' bounds are CHECKs on the columns, which SQLite adds in
-- place, written by hand as in 0041. `accepted_by` names who accepted an
-- expense for payroll, and is emptied when they are deleted, as a version's
-- `created_by` is.
CREATE TABLE `contract_expense_limits` (
	`id` text PRIMARY KEY NOT NULL,
	`organisation_id` text NOT NULL,
	`contract_version_id` text NOT NULL,
	`category_id` text NOT NULL,
	`claim_max_minor` integer,
	`month_max_minor` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`organisation_id`,`contract_version_id`) REFERENCES `contract_versions`(`organisation_id`,`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`organisation_id`,`category_id`) REFERENCES `expense_categories`(`organisation_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "contract_expense_limits_not_negative" CHECK(("contract_expense_limits"."claim_max_minor" IS NULL OR "contract_expense_limits"."claim_max_minor" >= 0) AND ("contract_expense_limits"."month_max_minor" IS NULL OR "contract_expense_limits"."month_max_minor" >= 0)),
	CONSTRAINT "contract_expense_limits_some_limit" CHECK("contract_expense_limits"."claim_max_minor" IS NOT NULL OR "contract_expense_limits"."month_max_minor" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `contract_expense_limits_organisation_id_id_unique` ON `contract_expense_limits` (`organisation_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `contract_expense_limits_version_category_unique` ON `contract_expense_limits` (`organisation_id`,`contract_version_id`,`category_id`);--> statement-breakpoint
CREATE INDEX `contract_expense_limits_organisation_id_category_id_index` ON `contract_expense_limits` (`organisation_id`,`category_id`);--> statement-breakpoint
ALTER TABLE `contract_versions` ADD `mileage_pence` integer CHECK (`mileage_pence` IS NULL OR `mileage_pence` BETWEEN 0 AND 100000);--> statement-breakpoint
ALTER TABLE `contract_versions` ADD `expense_check` text DEFAULT 'with_week' NOT NULL CHECK (`expense_check` IN ('with_week', 'finance'));--> statement-breakpoint
ALTER TABLE `expenses` ADD `accepted_at` integer;--> statement-breakpoint
ALTER TABLE `expenses` ADD `accepted_by` text REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null;
