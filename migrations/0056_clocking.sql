-- Clocking in and out, and breaks (TS-143a; attendance.md sections 2.1, 2.2,
-- 3.1 and 3.2).
--
-- Only adds, so it ships with its code and the release before it runs
-- unchanged: two new tables, and columns added in place on `organisations`,
-- `teams` and `time_entries`. `organisations.clocking` is `off` for every
-- organisation that exists, so none of them sees a clock until an owner or
-- admin turns it on. The CHECKs on the added columns are written by hand, as
-- column CHECKs, which SQLite tests on every row, old and new: drizzle-kit
-- would make `time_entries` again to give it a table CHECK, and a migration
-- that does so ships alone.
--
-- `time_entries.attendance_id` has no reference and no index, as `site_id`
-- has none: a reference would rebuild the table. Its triggers hold what a
-- reference would: an entry's attendance record is its own organisation's and
-- its own person's.
--
-- `time_entries.times_from` is the column of TS-151 (decision 87), which
-- clocking needs and TS-151 has not shipped: `timer`, `set`, `typed`,
-- `import` or `unknown`. It is added here exactly as TS-151 writes it, and
-- every entry that exists stays `unknown`; TS-151 keeps the statement that
-- reads the activity log to mark the timers of the past. No row is written.
CREATE TABLE `attendance_records` (
	`id` text PRIMARY KEY NOT NULL,
	`organisation_id` text NOT NULL,
	`user_id` text NOT NULL,
	`site_id` text,
	`spent_on` text NOT NULL,
	`in_at` integer NOT NULL,
	`out_at` integer,
	`in_captured_at` integer NOT NULL,
	`out_captured_at` integer,
	`in_via` text NOT NULL,
	`out_via` text,
	`in_location` text DEFAULT 'not-asked' NOT NULL,
	`out_location` text DEFAULT 'not-asked' NOT NULL,
	`closed_by_system` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`organisation_id`,`site_id`) REFERENCES `sites`(`organisation_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "attendance_records_in_via_known" CHECK("attendance_records"."in_via" IN ('web', 'phone', 'kiosk', 'manager', 'system')),
	CONSTRAINT "attendance_records_out_via_known" CHECK("attendance_records"."out_via" IS NULL OR "attendance_records"."out_via" IN ('web', 'phone', 'kiosk', 'manager', 'system')),
	CONSTRAINT "attendance_records_in_location_known" CHECK("attendance_records"."in_location" IN ('inside', 'outside', 'rough', 'refused', 'unavailable', 'not-asked')),
	CONSTRAINT "attendance_records_out_location_known" CHECK("attendance_records"."out_location" IN ('inside', 'outside', 'rough', 'refused', 'unavailable', 'not-asked')),
	CONSTRAINT "attendance_records_out_after_in" CHECK("attendance_records"."out_at" IS NULL OR "attendance_records"."out_at" > "attendance_records"."in_at"),
	CONSTRAINT "attendance_records_a_day_at_most" CHECK("attendance_records"."out_at" IS NULL OR "attendance_records"."out_at" - "attendance_records"."in_at" <= 86400000),
	CONSTRAINT "attendance_records_out_whole" CHECK(("attendance_records"."out_at" IS NULL) = ("attendance_records"."out_via" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `attendance_records_organisation_id_id_unique` ON `attendance_records` (`organisation_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `attendance_records_one_open_per_person` ON `attendance_records` (`organisation_id`,`user_id`) WHERE "attendance_records"."out_at" IS NULL;--> statement-breakpoint
CREATE INDEX `attendance_records_organisation_id_user_id_spent_on_idx` ON `attendance_records` (`organisation_id`,`user_id`,`spent_on`);--> statement-breakpoint
CREATE INDEX `attendance_records_organisation_id_spent_on_site_id_idx` ON `attendance_records` (`organisation_id`,`spent_on`,`site_id`);--> statement-breakpoint
CREATE INDEX `attendance_records_open_idx` ON `attendance_records` (`organisation_id`,`in_at`) WHERE "attendance_records"."out_at" IS NULL;--> statement-breakpoint
CREATE TABLE `attendance_breaks` (
	`id` text PRIMARY KEY NOT NULL,
	`organisation_id` text NOT NULL,
	`attendance_id` text NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	`via` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`organisation_id`,`attendance_id`) REFERENCES `attendance_records`(`organisation_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "attendance_breaks_ends_after_start" CHECK("attendance_breaks"."ended_at" IS NULL OR "attendance_breaks"."ended_at" > "attendance_breaks"."started_at"),
	CONSTRAINT "attendance_breaks_via_known" CHECK("attendance_breaks"."via" IN ('web', 'phone', 'kiosk', 'manager', 'system'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `attendance_breaks_organisation_id_id_unique` ON `attendance_breaks` (`organisation_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `attendance_breaks_one_open_per_record` ON `attendance_breaks` (`attendance_id`) WHERE "attendance_breaks"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX `attendance_breaks_organisation_id_attendance_id_idx` ON `attendance_breaks` (`organisation_id`,`attendance_id`);--> statement-breakpoint
ALTER TABLE `organisations` ADD `clocking` text DEFAULT 'off' NOT NULL CONSTRAINT `organisations_clocking_known` CHECK (`clocking` IN ('off', 'teams', 'everyone'));
--> statement-breakpoint
ALTER TABLE `organisations` ADD `clocking_from` text CONSTRAINT `organisations_clocking_everyone_has_day` CHECK (`clocking` <> 'everyone' OR `clocking_from` IS NOT NULL);
--> statement-breakpoint
ALTER TABLE `teams` ADD `clocks_from` text;
--> statement-breakpoint
ALTER TABLE `time_entries` ADD `times_from` text DEFAULT 'unknown' NOT NULL CONSTRAINT `time_entries_times_from_known` CHECK (`times_from` IN ('timer', 'set', 'typed', 'import', 'unknown'));
--> statement-breakpoint
ALTER TABLE `time_entries` ADD `attendance_id` text;
--> statement-breakpoint
CREATE TRIGGER `time_entries_attendance_inserted`
BEFORE INSERT ON `time_entries`
FOR EACH ROW
WHEN NEW.`attendance_id` IS NOT NULL AND NOT EXISTS (
	SELECT 1 FROM `attendance_records` AS r
	WHERE r.`id` = NEW.`attendance_id`
		AND r.`organisation_id` = NEW.`organisation_id`
		AND r.`user_id` = NEW.`user_id`
)
BEGIN
	SELECT RAISE(ABORT, 'an entry''s attendance record is its own person''s, in its own organisation');
END;
--> statement-breakpoint
CREATE TRIGGER `time_entries_attendance_updated`
BEFORE UPDATE OF `attendance_id`, `organisation_id`, `user_id` ON `time_entries`
FOR EACH ROW
WHEN NEW.`attendance_id` IS NOT NULL AND NOT EXISTS (
	SELECT 1 FROM `attendance_records` AS r
	WHERE r.`id` = NEW.`attendance_id`
		AND r.`organisation_id` = NEW.`organisation_id`
		AND r.`user_id` = NEW.`user_id`
)
BEGIN
	SELECT RAISE(ABORT, 'an entry''s attendance record is its own person''s, in its own organisation');
END;
