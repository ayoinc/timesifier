-- Written by hand: drizzle-kit would rebuild `leave_requests` between
-- `PRAGMA foreign_keys` statements D1 does not honour.
--
-- A person's requests for leave stay when they leave the organisation (TS-150,
-- decision 86). They are holiday records, which an employer keeps six years
-- from when each was made (Working Time Regulations 1998, regulation 16B, from
-- 6 April 2026), and absence records, which HMRC asks for three years after
-- the tax year. Until now `user_id` referred to the person's membership, so
-- removing a member deleted their requests through the reference. It refers
-- to their account now, as `contracts.user_id` does; an account is never
-- deleted, only emptied of its name and address.
--
-- A reference changes only by making the table again. No table refers to
-- `leave_requests` and none of its rows is named by a trigger, so it alone is
-- made again: the new table is filled from the old one, the old one is
-- dropped, which deletes nothing elsewhere, and the new one takes its name.
-- Every row, column, its order, every CHECK, index and other reference stays.
-- This migration ships alone, as one that drops must
-- (`.github/workflows/ci.yml`, "migration check").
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
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`organisation_id`,`kind_id`) REFERENCES `leave_kinds`(`organisation_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "leave_requests_status_known" CHECK("__new_leave_requests"."status" IN ('pending', 'approved', 'refused', 'withdrawn', 'cancelled')),
	CONSTRAINT "leave_requests_ends_on_or_after_start" CHECK("__new_leave_requests"."ends_on" >= "__new_leave_requests"."starts_on"),
	CONSTRAINT "leave_requests_one_half_on_one_day" CHECK("__new_leave_requests"."ends_on" > "__new_leave_requests"."starts_on" OR NOT "__new_leave_requests"."ends_half")
);
--> statement-breakpoint
INSERT INTO `__new_leave_requests`("id", "organisation_id", "user_id", "kind_id", "starts_on", "ends_on", "starts_half", "ends_half", "status", "note", "decided_by", "decided_at", "comment", "created_at", "updated_at", "notice_days", "short_notice", "notice_reason")
SELECT "id", "organisation_id", "user_id", "kind_id", "starts_on", "ends_on", "starts_half", "ends_half", "status", "note", "decided_by", "decided_at", "comment", "created_at", "updated_at", "notice_days", "short_notice", "notice_reason"
FROM `leave_requests`;
--> statement-breakpoint
DROP TABLE `leave_requests`;
--> statement-breakpoint
ALTER TABLE `__new_leave_requests` RENAME TO `leave_requests`;
--> statement-breakpoint
CREATE UNIQUE INDEX `leave_requests_organisation_id_id_unique` ON `leave_requests` (`organisation_id`,`id`);
--> statement-breakpoint
CREATE INDEX `leave_requests_organisation_id_user_id_starts_on_idx` ON `leave_requests` (`organisation_id`,`user_id`,`starts_on`);
--> statement-breakpoint
CREATE INDEX `leave_requests_organisation_id_status_starts_on_idx` ON `leave_requests` (`organisation_id`,`status`,`starts_on`);
