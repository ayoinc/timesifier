-- Record holds (TS-150, decision 86): an owner or admin holds one person's
-- records, so that no retention job deletes them while it is open. Additive.
CREATE TABLE `record_holds` (
	`id` text PRIMARY KEY NOT NULL,
	`organisation_id` text NOT NULL,
	`user_id` text NOT NULL,
	`reason` text NOT NULL,
	`placed_by` text,
	`placed_at` integer NOT NULL,
	`lifted_by` text,
	`lifted_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`placed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`lifted_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "record_holds_reason_length" CHECK(length(trim("record_holds"."reason")) BETWEEN 1 AND 500),
	CONSTRAINT "record_holds_lifted_after_placed" CHECK("record_holds"."lifted_at" IS NULL OR "record_holds"."lifted_at" >= "record_holds"."placed_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `record_holds_organisation_id_id_unique` ON `record_holds` (`organisation_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `record_holds_one_open_per_person` ON `record_holds` (`organisation_id`,`user_id`) WHERE "record_holds"."lifted_at" IS NULL;