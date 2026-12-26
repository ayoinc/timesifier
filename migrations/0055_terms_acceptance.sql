-- Who accepted the terms for an organisation, when, and which version (TS-162,
-- docs/decisions.md entry 95), kept as the data processing agreement's are
-- (0029). Creating an organisation now sets all three; an organisation made
-- before has none until one of its owners accepts in Settings. Adds only, so
-- it ships with the code. The acceptance outlives the account that gave it:
-- deleting the account empties `terms_accepted_by` and keeps the version and
-- the time. No row is written.
ALTER TABLE `organisations` ADD `terms_version` text;--> statement-breakpoint
ALTER TABLE `organisations` ADD `terms_accepted_at` integer;--> statement-breakpoint
ALTER TABLE `organisations` ADD `terms_accepted_by` text REFERENCES users(id) ON DELETE SET NULL;
