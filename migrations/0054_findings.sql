CREATE TABLE `compliance_findings` (
	`id` text PRIMARY KEY NOT NULL,
	`organisation_id` text NOT NULL,
	`user_id` text NOT NULL,
	`check` text NOT NULL,
	`opened_on` text NOT NULL,
	`closed_on` text,
	`window_starts_on` text NOT NULL,
	`window_ends_on` text NOT NULL,
	`figures` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`exception` text,
	`compensatory_minutes` integer,
	`compensated_on` text,
	`note` text,
	`decided_by` text,
	`decided_at` integer,
	`raised_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "compliance_findings_check_known" CHECK("compliance_findings"."check" IN ('average_48', 'night_average', 'night_hazard_8', 'rest_break', 'daily_rest', 'weekly_rest', 'young_day', 'young_week', 'young_restricted', 'young_break', 'young_daily_rest', 'young_weekly_rest', 'night_assessment')),
	CONSTRAINT "compliance_findings_status_known" CHECK("compliance_findings"."status" IN ('open', 'explained', 'compensated', 'acknowledged', 'cleared')),
	CONSTRAINT "compliance_findings_exception_known" CHECK("compliance_findings"."exception" IS NULL OR "compliance_findings"."exception" IN ('shift_change', 'split_shift', 'special_case', 'agreement', 'emergency', 'unmeasured')),
	CONSTRAINT "compliance_findings_explained_has_exception" CHECK("compliance_findings"."status" <> 'explained' OR "compliance_findings"."exception" IS NOT NULL),
	CONSTRAINT "compliance_findings_compensated_has_rest" CHECK("compliance_findings"."status" <> 'compensated' OR ("compliance_findings"."compensatory_minutes" IS NOT NULL AND "compliance_findings"."compensatory_minutes" > 0 AND "compliance_findings"."compensated_on" IS NOT NULL)),
	CONSTRAINT "compliance_findings_note_length" CHECK("compliance_findings"."note" IS NULL OR length("compliance_findings"."note") <= 500),
	CONSTRAINT "compliance_findings_days_are_days" CHECK(date("compliance_findings"."opened_on") IS "compliance_findings"."opened_on" AND date("compliance_findings"."window_starts_on") IS "compliance_findings"."window_starts_on" AND date("compliance_findings"."window_ends_on") IS "compliance_findings"."window_ends_on" AND "compliance_findings"."window_starts_on" <= "compliance_findings"."window_ends_on"),
	CONSTRAINT "compliance_findings_closed_on_is_a_day" CHECK("compliance_findings"."closed_on" IS NULL OR (date("compliance_findings"."closed_on") IS "compliance_findings"."closed_on" AND "compliance_findings"."closed_on" >= "compliance_findings"."opened_on")),
	CONSTRAINT "compliance_findings_compensated_on_is_a_day" CHECK("compliance_findings"."compensated_on" IS NULL OR date("compliance_findings"."compensated_on") IS "compliance_findings"."compensated_on"),
	CONSTRAINT "compliance_findings_figures_are_json" CHECK(json_valid("compliance_findings"."figures"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `compliance_findings_organisation_id_id_unique` ON `compliance_findings` (`organisation_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `compliance_findings_person_check_opened_on_unique` ON `compliance_findings` (`organisation_id`,`user_id`,`check`,`opened_on`);--> statement-breakpoint
CREATE TABLE `working_time_pass` (
	`name` text PRIMARY KEY NOT NULL,
	`day` text NOT NULL,
	`last_organisation` text,
	`finished` integer DEFAULT false NOT NULL
);
