-- An organisation pays for its plan (TS-160, decision 93). Additive: seven
-- nullable columns on `organisations`, added in place, and a table of
-- Stripe's event ids. The release before this one reads and writes none of
-- them, so it runs on this schema unchanged.
CREATE TABLE `stripe_events` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `organisations` ADD `stripe_customer_id` text;--> statement-breakpoint
ALTER TABLE `organisations` ADD `stripe_subscription_id` text;--> statement-breakpoint
ALTER TABLE `organisations` ADD `subscription_status` text;--> statement-breakpoint
ALTER TABLE `organisations` ADD `subscription_interval` text;--> statement-breakpoint
ALTER TABLE `organisations` ADD `subscription_renews_at` integer;--> statement-breakpoint
ALTER TABLE `organisations` ADD `subscription_cancel_at` integer;--> statement-breakpoint
ALTER TABLE `organisations` ADD `payment_notice_at` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `organisations_stripe_customer_id_unique` ON `organisations` (`stripe_customer_id`);--> statement-breakpoint
-- Written by hand: every organisation there is when payment opens is told of
-- it now, and is charged nothing for `NOTICE_DAYS` days from this instant
-- (`noChargeBefore` in app/plans/plans.ts). One made later has none, and its
-- days count from when it was made.
UPDATE `organisations` SET `payment_notice_at` = unixepoch() * 1000;
