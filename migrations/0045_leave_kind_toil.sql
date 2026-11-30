-- Written by hand: drizzle-kit would rebuild `leave_kinds` alone, between
-- `PRAGMA foreign_keys` statements D1 does not honour, and dropping it would
-- then delete every leave request and adjustment through their references.
--
-- Time off in lieu (TS-098c, decision 83). `leave_kinds.key` may be `toil`,
-- and each kind says how the payroll software pays it (`pay`: annual, study,
-- holiday and toil are paid; unpaid leave unpaid; sick and parental leave
-- statutory). A CHECK changes only by making the table again, so the two
-- tables that refer to it are made again with it: each new table is filled
-- from the old one and refers to the new `leave_kinds`, then the old ones are
-- dropped, children first, so no row is deleted by a reference, and the new
-- ones take the old names. Every row, column, index and reference stays. No
-- organisation is given the kind here: migrations apply before the Worker is
-- deployed, and the one running reads only the six keys it knows, so nothing
-- can ask for `toil` until the code that reads it adds the rows (TS-098c-2).
-- This migration ships alone, as one that drops must (`.github/workflows/ci.yml`,
-- "migration check").
--
-- `organisations_leave_defaults` is made again with `pay`, so a new
-- organisation's kinds are paid as these are; it is dropped first because a
-- table cannot be renamed while a trigger names a table that is gone.
--
-- The new `leave_kinds` is given its unique (organisation, id) index under a
-- name of its own before the rows that refer to it go in, and the index takes
-- its usual name once the old table has gone with it.
DROP TRIGGER `organisations_leave_defaults`;
--> statement-breakpoint
CREATE TABLE `__new_leave_kinds` (
	`id` text PRIMARY KEY NOT NULL,
	`organisation_id` text NOT NULL,
	`key` text NOT NULL,
	`name` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`needs_approval` integer DEFAULT true NOT NULL,
	`allowance_half_days` integer,
	`notice_days` integer DEFAULT 0 NOT NULL,
	`pay` text DEFAULT 'paid' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "leave_kinds_key_known" CHECK("__new_leave_kinds"."key" IN ('annual', 'sick', 'study', 'parental', 'unpaid', 'toil', 'holiday')),
	CONSTRAINT "leave_kinds_allowance_in_range" CHECK("__new_leave_kinds"."allowance_half_days" IS NULL OR "__new_leave_kinds"."allowance_half_days" BETWEEN 0 AND 730),
	CONSTRAINT "leave_kinds_pay_known" CHECK("__new_leave_kinds"."pay" IN ('paid', 'unpaid', 'statutory'))
);
--> statement-breakpoint
INSERT INTO `__new_leave_kinds`("id", "organisation_id", "key", "name", "enabled", "needs_approval", "allowance_half_days", "notice_days", "pay", "created_at", "updated_at")
SELECT "id", "organisation_id", "key", "name", "enabled", "needs_approval", "allowance_half_days", "notice_days",
	CASE "key" WHEN 'sick' THEN 'statutory' WHEN 'parental' THEN 'statutory' WHEN 'unpaid' THEN 'unpaid' ELSE 'paid' END,
	"created_at", "updated_at"
FROM `leave_kinds`;
--> statement-breakpoint
-- The two tables that refer to the kinds need this before a row goes in. It
-- takes its own name until the old table, and the name with it, are gone.
CREATE UNIQUE INDEX `__new_leave_kinds_organisation_id_id_unique` ON `__new_leave_kinds` (`organisation_id`,`id`);
--> statement-breakpoint
CREATE TABLE `__new_leave_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`organisation_id` text NOT NULL,
	`user_id` text NOT NULL,
	`kind_id` text NOT NULL,
	`starts_on` text NOT NULL,
	`ends_on` text NOT NULL,
	`starts_half` integer DEFAULT false NOT NULL,
	`ends_half` integer DEFAULT false NOT NULL,
	`status` text NOT NULL,
	`note` text,
	`decided_by` text,
	`decided_at` integer,
	`comment` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`notice_days` integer DEFAULT 0 NOT NULL,
	`short_notice` integer DEFAULT false NOT NULL,
	`notice_reason` text,
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`organisation_id`,`kind_id`) REFERENCES `__new_leave_kinds`(`organisation_id`,`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`organisation_id`,`user_id`) REFERENCES `memberships`(`organisation_id`,`user_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "leave_requests_status_known" CHECK("__new_leave_requests"."status" IN ('pending', 'approved', 'refused', 'withdrawn', 'cancelled')),
	CONSTRAINT "leave_requests_ends_on_or_after_start" CHECK("__new_leave_requests"."ends_on" >= "__new_leave_requests"."starts_on"),
	CONSTRAINT "leave_requests_one_half_on_one_day" CHECK("__new_leave_requests"."ends_on" > "__new_leave_requests"."starts_on" OR NOT "__new_leave_requests"."ends_half")
);
--> statement-breakpoint
INSERT INTO `__new_leave_requests`("id", "organisation_id", "user_id", "kind_id", "starts_on", "ends_on", "starts_half", "ends_half", "status", "note", "decided_by", "decided_at", "comment", "created_at", "updated_at", "notice_days", "short_notice", "notice_reason")
SELECT "id", "organisation_id", "user_id", "kind_id", "starts_on", "ends_on", "starts_half", "ends_half", "status", "note", "decided_by", "decided_at", "comment", "created_at", "updated_at", "notice_days", "short_notice", "notice_reason"
FROM `leave_requests`;
--> statement-breakpoint
CREATE TABLE `__new_leave_adjustments` (
	`id` text PRIMARY KEY NOT NULL,
	`organisation_id` text NOT NULL,
	`user_id` text NOT NULL,
	`kind_id` text NOT NULL,
	`leave_year` integer NOT NULL,
	`minutes` integer NOT NULL,
	`reason` text NOT NULL,
	`created_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`organisation_id`,`kind_id`) REFERENCES `__new_leave_kinds`(`organisation_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "leave_adjustments_year_in_range" CHECK("__new_leave_adjustments"."leave_year" BETWEEN 2000 AND 2200),
	CONSTRAINT "leave_adjustments_minutes_in_range" CHECK("__new_leave_adjustments"."minutes" <> 0 AND "__new_leave_adjustments"."minutes" BETWEEN -527040 AND 527040),
	CONSTRAINT "leave_adjustments_reason_length" CHECK(length(trim("__new_leave_adjustments"."reason")) BETWEEN 1 AND 200)
);
--> statement-breakpoint
INSERT INTO `__new_leave_adjustments`("id", "organisation_id", "user_id", "kind_id", "leave_year", "minutes", "reason", "created_by", "created_at", "updated_at")
SELECT "id", "organisation_id", "user_id", "kind_id", "leave_year", "minutes", "reason", "created_by", "created_at", "updated_at"
FROM `leave_adjustments`;
--> statement-breakpoint
DROP TABLE `leave_adjustments`;
--> statement-breakpoint
DROP TABLE `leave_requests`;
--> statement-breakpoint
DROP TABLE `leave_kinds`;
--> statement-breakpoint
ALTER TABLE `__new_leave_kinds` RENAME TO `leave_kinds`;
--> statement-breakpoint
ALTER TABLE `__new_leave_requests` RENAME TO `leave_requests`;
--> statement-breakpoint
ALTER TABLE `__new_leave_adjustments` RENAME TO `leave_adjustments`;
--> statement-breakpoint
CREATE UNIQUE INDEX `leave_kinds_organisation_id_id_unique` ON `leave_kinds` (`organisation_id`,`id`);
--> statement-breakpoint
DROP INDEX `__new_leave_kinds_organisation_id_id_unique`;
--> statement-breakpoint
CREATE UNIQUE INDEX `leave_kinds_organisation_id_key_unique` ON `leave_kinds` (`organisation_id`,`key`);
--> statement-breakpoint
CREATE UNIQUE INDEX `leave_requests_organisation_id_id_unique` ON `leave_requests` (`organisation_id`,`id`);
--> statement-breakpoint
CREATE INDEX `leave_requests_organisation_id_user_id_starts_on_idx` ON `leave_requests` (`organisation_id`,`user_id`,`starts_on`);
--> statement-breakpoint
CREATE INDEX `leave_requests_organisation_id_status_starts_on_idx` ON `leave_requests` (`organisation_id`,`status`,`starts_on`);
--> statement-breakpoint
CREATE UNIQUE INDEX `leave_adjustments_organisation_id_id_unique` ON `leave_adjustments` (`organisation_id`,`id`);
--> statement-breakpoint
CREATE INDEX `leave_adjustments_organisation_id_user_id_leave_year_index` ON `leave_adjustments` (`organisation_id`,`user_id`,`leave_year`);
--> statement-breakpoint
CREATE TRIGGER `organisations_leave_defaults`
AFTER INSERT ON `organisations`
FOR EACH ROW
BEGIN
	INSERT INTO `leave_kinds` (`id`, `organisation_id`, `key`, `name`, `enabled`, `needs_approval`, `allowance_half_days`, `notice_days`, `pay`, `created_at`, `updated_at`)
	SELECT
		substr(printf('%012x', `now`), 1, 8) || '-' || substr(printf('%012x', `now`), 9, 4) || '-7'
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr('89ab', 1 + abs(random() % 4), 1)
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || lower(hex(randomblob(6))),
		NEW.`id`, 'annual', 'Annual leave', 1, 1, 50, 14, 'paid', `now`, `now`
	FROM (SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS `now`);
	INSERT INTO `leave_kinds` (`id`, `organisation_id`, `key`, `name`, `enabled`, `needs_approval`, `allowance_half_days`, `notice_days`, `pay`, `created_at`, `updated_at`)
	SELECT
		substr(printf('%012x', `now`), 1, 8) || '-' || substr(printf('%012x', `now`), 9, 4) || '-7'
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr('89ab', 1 + abs(random() % 4), 1)
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || lower(hex(randomblob(6))),
		NEW.`id`, 'sick', 'Sick leave', 1, 0, NULL, 0, 'statutory', `now`, `now`
	FROM (SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS `now`);
	INSERT INTO `leave_kinds` (`id`, `organisation_id`, `key`, `name`, `enabled`, `needs_approval`, `allowance_half_days`, `notice_days`, `pay`, `created_at`, `updated_at`)
	SELECT
		substr(printf('%012x', `now`), 1, 8) || '-' || substr(printf('%012x', `now`), 9, 4) || '-7'
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr('89ab', 1 + abs(random() % 4), 1)
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || lower(hex(randomblob(6))),
		NEW.`id`, 'study', 'Study leave', 1, 1, NULL, 28, 'paid', `now`, `now`
	FROM (SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS `now`);
	INSERT INTO `leave_kinds` (`id`, `organisation_id`, `key`, `name`, `enabled`, `needs_approval`, `allowance_half_days`, `notice_days`, `pay`, `created_at`, `updated_at`)
	SELECT
		substr(printf('%012x', `now`), 1, 8) || '-' || substr(printf('%012x', `now`), 9, 4) || '-7'
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr('89ab', 1 + abs(random() % 4), 1)
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || lower(hex(randomblob(6))),
		NEW.`id`, 'parental', 'Parental leave', 1, 1, NULL, 56, 'statutory', `now`, `now`
	FROM (SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS `now`);
	INSERT INTO `leave_kinds` (`id`, `organisation_id`, `key`, `name`, `enabled`, `needs_approval`, `allowance_half_days`, `notice_days`, `pay`, `created_at`, `updated_at`)
	SELECT
		substr(printf('%012x', `now`), 1, 8) || '-' || substr(printf('%012x', `now`), 9, 4) || '-7'
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr('89ab', 1 + abs(random() % 4), 1)
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || lower(hex(randomblob(6))),
		NEW.`id`, 'unpaid', 'Unpaid leave', 1, 1, NULL, 14, 'unpaid', `now`, `now`
	FROM (SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS `now`);
	INSERT INTO `leave_kinds` (`id`, `organisation_id`, `key`, `name`, `enabled`, `needs_approval`, `allowance_half_days`, `notice_days`, `pay`, `created_at`, `updated_at`)
	SELECT
		substr(printf('%012x', `now`), 1, 8) || '-' || substr(printf('%012x', `now`), 9, 4) || '-7'
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr('89ab', 1 + abs(random() % 4), 1)
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || lower(hex(randomblob(6))),
		NEW.`id`, 'holiday', 'Public holiday', 1, 0, NULL, 0, 'paid', `now`, `now`
	FROM (SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS `now`);
	INSERT INTO `working_days` (`id`, `organisation_id`, `weekday`, `minutes`, `created_at`, `updated_at`)
	SELECT
		substr(printf('%012x', `now`), 1, 8) || '-' || substr(printf('%012x', `now`), 9, 4) || '-7'
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr('89ab', 1 + abs(random() % 4), 1)
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || lower(hex(randomblob(6))),
		NEW.`id`, 1, 450, `now`, `now`
	FROM (SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS `now`);
	INSERT INTO `working_days` (`id`, `organisation_id`, `weekday`, `minutes`, `created_at`, `updated_at`)
	SELECT
		substr(printf('%012x', `now`), 1, 8) || '-' || substr(printf('%012x', `now`), 9, 4) || '-7'
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr('89ab', 1 + abs(random() % 4), 1)
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || lower(hex(randomblob(6))),
		NEW.`id`, 2, 450, `now`, `now`
	FROM (SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS `now`);
	INSERT INTO `working_days` (`id`, `organisation_id`, `weekday`, `minutes`, `created_at`, `updated_at`)
	SELECT
		substr(printf('%012x', `now`), 1, 8) || '-' || substr(printf('%012x', `now`), 9, 4) || '-7'
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr('89ab', 1 + abs(random() % 4), 1)
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || lower(hex(randomblob(6))),
		NEW.`id`, 3, 450, `now`, `now`
	FROM (SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS `now`);
	INSERT INTO `working_days` (`id`, `organisation_id`, `weekday`, `minutes`, `created_at`, `updated_at`)
	SELECT
		substr(printf('%012x', `now`), 1, 8) || '-' || substr(printf('%012x', `now`), 9, 4) || '-7'
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr('89ab', 1 + abs(random() % 4), 1)
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || lower(hex(randomblob(6))),
		NEW.`id`, 4, 450, `now`, `now`
	FROM (SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS `now`);
	INSERT INTO `working_days` (`id`, `organisation_id`, `weekday`, `minutes`, `created_at`, `updated_at`)
	SELECT
		substr(printf('%012x', `now`), 1, 8) || '-' || substr(printf('%012x', `now`), 9, 4) || '-7'
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr('89ab', 1 + abs(random() % 4), 1)
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || lower(hex(randomblob(6))),
		NEW.`id`, 5, 450, `now`, `now`
	FROM (SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS `now`);
	INSERT INTO `working_days` (`id`, `organisation_id`, `weekday`, `minutes`, `created_at`, `updated_at`)
	SELECT
		substr(printf('%012x', `now`), 1, 8) || '-' || substr(printf('%012x', `now`), 9, 4) || '-7'
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr('89ab', 1 + abs(random() % 4), 1)
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || lower(hex(randomblob(6))),
		NEW.`id`, 6, 0, `now`, `now`
	FROM (SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS `now`);
	INSERT INTO `working_days` (`id`, `organisation_id`, `weekday`, `minutes`, `created_at`, `updated_at`)
	SELECT
		substr(printf('%012x', `now`), 1, 8) || '-' || substr(printf('%012x', `now`), 9, 4) || '-7'
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr('89ab', 1 + abs(random() % 4), 1)
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || lower(hex(randomblob(6))),
		NEW.`id`, 7, 0, `now`, `now`
	FROM (SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS `now`);
END;
