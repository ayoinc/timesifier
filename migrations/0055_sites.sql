-- Sites, and an entry's site (TS-140; attendance.md sections 2.2 and 3.13).
--
-- Only adds, so it ships with its code and the release before it runs
-- unchanged: three new tables, one column on `organisations` and one on
-- `time_entries`, both added in place. `organisations.sites` is 0 for every
-- organisation that exists, so none of them sees a site until an owner or
-- admin turns it on. `time_entries.site_id` has no reference and no index, as
-- `task_id` and `work_package_id` have none: a reference would rebuild the
-- table. Its triggers hold what a reference would: an entry's site is one of
-- its own organisation's. No row is written; existing entries have no site.
-- `sites` carries its position and fence for TS-145, which nothing reads yet.
CREATE TABLE `sites` (
	`id` text PRIMARY KEY NOT NULL,
	`organisation_id` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`code` text,
	`code_key` text,
	`address` text,
	`postcode` text,
	`time_zone` text,
	`latitude_e7` integer,
	`longitude_e7` integer,
	`geofence_m` integer,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "sites_address_length" CHECK("sites"."address" IS NULL OR length("sites"."address") <= 300),
	CONSTRAINT "sites_latitude_in_range" CHECK("sites"."latitude_e7" IS NULL OR "sites"."latitude_e7" BETWEEN -900000000 AND 900000000),
	CONSTRAINT "sites_longitude_in_range" CHECK("sites"."longitude_e7" IS NULL OR "sites"."longitude_e7" BETWEEN -1800000000 AND 1800000000),
	CONSTRAINT "sites_position_whole" CHECK(("sites"."latitude_e7" IS NULL) = ("sites"."longitude_e7" IS NULL)),
	CONSTRAINT "sites_geofence_in_range" CHECK("sites"."geofence_m" IS NULL OR ("sites"."latitude_e7" IS NOT NULL AND "sites"."geofence_m" BETWEEN 50 AND 2000))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sites_organisation_id_id_unique` ON `sites` (`organisation_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `sites_organisation_id_name_key_unique` ON `sites` (`organisation_id`,`name_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `sites_organisation_id_code_key_unique` ON `sites` (`organisation_id`,`code_key`);--> statement-breakpoint
CREATE TABLE `project_sites` (
	`organisation_id` text NOT NULL,
	`project_id` text NOT NULL,
	`site_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`project_id`, `site_id`),
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`organisation_id`,`project_id`) REFERENCES `projects`(`organisation_id`,`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`organisation_id`,`site_id`) REFERENCES `sites`(`organisation_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `project_sites_organisation_id_site_id_idx` ON `project_sites` (`organisation_id`,`site_id`);--> statement-breakpoint
CREATE TABLE `site_people` (
	`organisation_id` text NOT NULL,
	`site_id` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`site_id`, `user_id`),
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`organisation_id`,`site_id`) REFERENCES `sites`(`organisation_id`,`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`organisation_id`,`user_id`) REFERENCES `memberships`(`organisation_id`,`user_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `site_people_organisation_id_user_id_idx` ON `site_people` (`organisation_id`,`user_id`);--> statement-breakpoint
ALTER TABLE `organisations` ADD `sites` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `time_entries` ADD `site_id` text;
--> statement-breakpoint
CREATE TRIGGER `time_entries_site_inserted`
BEFORE INSERT ON `time_entries`
FOR EACH ROW
WHEN NEW.`site_id` IS NOT NULL AND NOT EXISTS (
	SELECT 1 FROM `sites` AS s
	WHERE s.`id` = NEW.`site_id`
		AND s.`organisation_id` = NEW.`organisation_id`
)
BEGIN
	SELECT RAISE(ABORT, 'an entry''s site is one of its own organisation''s');
END;
--> statement-breakpoint
CREATE TRIGGER `time_entries_site_updated`
BEFORE UPDATE OF `site_id`, `organisation_id` ON `time_entries`
FOR EACH ROW
WHEN NEW.`site_id` IS NOT NULL AND NOT EXISTS (
	SELECT 1 FROM `sites` AS s
	WHERE s.`id` = NEW.`site_id`
		AND s.`organisation_id` = NEW.`organisation_id`
)
BEGIN
	SELECT RAISE(ABORT, 'an entry''s site is one of its own organisation''s');
END;
