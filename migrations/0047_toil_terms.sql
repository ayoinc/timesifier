-- Overtime terms and time off in lieu (TS-098c; docs/decisions.md entry 83;
-- research/contracts-model.md sections 2 and 3, and the owner's answer 3).
--
-- Additive: three columns on `contract_versions`, so nothing existing changes
-- and the code beside it may ship with it. Time off in lieu has no table of
-- its own: like a lock, its balance is worked out from approved overtime,
-- requests of the `toil` kind and expiry each time it is read (`app/leave/toil.ts`).
--
-- - `toil_expires_after_days`: null is 90 days after the day it was earned.
-- - `toil_cap_minutes`: null is one week of the person's scheduled hours.
-- - `opted_out_of_48_on`: the day the person signed an opt-out of the
--   48-hour week; null when they have not, so a 17-week average over 48 hours
--   is flagged.
--
-- Their bounds are CHECKs on the columns, which SQLite adds in place, as in
-- 0041; the snapshot is drizzle-kit's for the columns.
ALTER TABLE `contract_versions` ADD `toil_expires_after_days` integer CHECK (`toil_expires_after_days` IS NULL OR `toil_expires_after_days` BETWEEN 1 AND 366);--> statement-breakpoint
ALTER TABLE `contract_versions` ADD `toil_cap_minutes` integer CHECK (`toil_cap_minutes` IS NULL OR `toil_cap_minutes` BETWEEN 0 AND 527040);--> statement-breakpoint
ALTER TABLE `contract_versions` ADD `opted_out_of_48_on` text CHECK (`opted_out_of_48_on` IS NULL OR date(`opted_out_of_48_on`) IS `opted_out_of_48_on`);
