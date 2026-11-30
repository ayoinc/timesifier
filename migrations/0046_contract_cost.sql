-- TS-098d, decision 84: the cost rate a contract sets. Columns are added in
-- place, with CHECKs written by hand (drizzle-kit cannot write a CHECK on a
-- column it adds), so no table is rebuilt. Nothing is filled in: rates already
-- given stay `manual`; a contract writes its rate when a version is given or changed.
ALTER TABLE `contract_versions` ADD `cost_rate_minor` integer CHECK (`cost_rate_minor` IS NULL OR `cost_rate_minor` BETWEEN 0 AND 100000000000);--> statement-breakpoint
ALTER TABLE `organisations` ADD `employer_on_cost_bp` integer DEFAULT 0 NOT NULL CHECK (`employer_on_cost_bp` BETWEEN 0 AND 10000);--> statement-breakpoint
ALTER TABLE `rates` ADD `source_kind` text DEFAULT 'manual' NOT NULL CHECK (`source_kind` IN ('manual', 'contract'));--> statement-breakpoint
ALTER TABLE `rates` ADD `source_id` text;
