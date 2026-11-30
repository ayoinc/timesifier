-- The entry's history and the reason for a correction (TS-151, decision 87).
-- Written by hand: drizzle-kit would make `time_entries` again to give it a
-- table CHECK, and a migration that does so ships alone. Both columns are
-- added in place, each with a column CHECK, which SQLite tests on every row,
-- old and new. The trigger that refuses an UPDATE of `activity_records`
-- stays: a reason is written with its row, never after.
--
-- `time_entries.times_from` says how an entry's start and end were made:
-- `timer`, `set`, `typed`, `import` or `unknown`. Every entry starts
-- `unknown`, whose times are placed. An entry the timer started, as its
-- `time_entry.started` row in the activity log says, is then `timer`, or
-- `set` where a later `time_entry.updated` row moved its start or end: the
-- person stated those times. The log keeps rows for 730 days, so an older
-- timer entry stays `unknown`, as does an invoiced one, whose row 0016's
-- backstop (`time_entries_invoiced_unchanged`) keeps exactly as it is.
--
-- `activity_records.reason` holds why a change was made, at most 500
-- characters; earlier rows have none.
ALTER TABLE `time_entries` ADD `times_from` text DEFAULT 'unknown' NOT NULL CONSTRAINT `time_entries_times_from_known` CHECK (`times_from` IN ('timer', 'set', 'typed', 'import', 'unknown'));
--> statement-breakpoint
ALTER TABLE `activity_records` ADD `reason` text CONSTRAINT `activity_records_reason_length` CHECK (`reason` IS NULL OR length(`reason`) <= 500);
--> statement-breakpoint
UPDATE `time_entries`
SET `times_from` = CASE
	WHEN EXISTS (
		SELECT 1 FROM `activity_records` AS a
		WHERE a.`organisation_id` = `time_entries`.`organisation_id`
			AND a.`subject_type` = 'time_entry'
			AND a.`subject_id` = `time_entries`.`id`
			AND a.`action` = 'time_entry.updated'
			AND (
				json_extract(a.`summary`, '$.after.startedAt') IS NOT NULL
				OR json_extract(a.`summary`, '$.after.endedAt') IS NOT NULL
			)
	) THEN 'set'
	ELSE 'timer'
END
WHERE EXISTS (
	SELECT 1 FROM `activity_records` AS a
	WHERE a.`organisation_id` = `time_entries`.`organisation_id`
		AND a.`subject_type` = 'time_entry'
		AND a.`subject_id` = `time_entries`.`id`
		AND a.`action` = 'time_entry.started'
)
AND NOT EXISTS (
	SELECT 1 FROM `invoice_line_sources` AS s
	WHERE s.`organisation_id` = `time_entries`.`organisation_id`
		AND s.`time_entry_id` = `time_entries`.`id`
);
