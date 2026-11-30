-- Time off in lieu for every organisation (TS-098c-3; docs/decisions.md entry
-- 83; research/contracts-model.md section 8, item 1).
--
-- Data only: no table changes. It ships after TS-098c-2, whose code reads the
-- `toil` kind, is live, so no Worker that cannot read the kind ever sees a
-- row of it. Every organisation that has no kind `toil` gets one: on, waiting
-- for a decision, no allowance (overtime earns it), the notice of annual
-- leave, paid. A second trigger gives a new organisation the same, beside
-- `organisations_leave_defaults`, which stays as 0045 made it, so nothing is
-- dropped. Ids are UUID version 7, as the first trigger makes them.
INSERT INTO `leave_kinds` (`id`, `organisation_id`, `key`, `name`, `enabled`, `needs_approval`, `allowance_half_days`, `notice_days`, `pay`, `created_at`, `updated_at`)
SELECT
	substr(printf('%012x', `t`.`now`), 1, 8) || '-' || substr(printf('%012x', `t`.`now`), 9, 4) || '-7'
		|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr('89ab', 1 + abs(random() % 4), 1)
		|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || lower(hex(randomblob(6))),
	`o`.`id`, 'toil', 'Time off in lieu', 1, 1, NULL, 14, 'paid', `t`.`now`, `t`.`now`
FROM `organisations` AS `o`, (SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS `now`) AS `t`
WHERE NOT EXISTS (
	SELECT 1 FROM `leave_kinds` AS `k` WHERE `k`.`organisation_id` = `o`.`id` AND `k`.`key` = 'toil'
);
--> statement-breakpoint
CREATE TRIGGER `organisations_leave_toil`
AFTER INSERT ON `organisations`
FOR EACH ROW
BEGIN
	INSERT INTO `leave_kinds` (`id`, `organisation_id`, `key`, `name`, `enabled`, `needs_approval`, `allowance_half_days`, `notice_days`, `pay`, `created_at`, `updated_at`)
	SELECT
		substr(printf('%012x', `now`), 1, 8) || '-' || substr(printf('%012x', `now`), 9, 4) || '-7'
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr('89ab', 1 + abs(random() % 4), 1)
			|| substr(lower(hex(randomblob(2))), 2, 3) || '-' || lower(hex(randomblob(6))),
		NEW.`id`, 'toil', 'Time off in lieu', 1, 1, NULL, 14, 'paid', `now`, `now`
	FROM (SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS `now`);
END;
