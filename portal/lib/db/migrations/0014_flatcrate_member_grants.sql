ALTER TABLE `flat_crate_members` ADD `files` text NOT NULL DEFAULT 'read' CHECK (`files` IN ('read','write'));
--> statement-breakpoint
-- All existing members could upload, including members of files-only crates.
UPDATE `flat_crate_members` SET `files` = 'write';
--> statement-breakpoint
-- Keep personal fallback disabled even for services in an empty crate.
INSERT OR IGNORE INTO `flat_crate_managed_services` (`service`)
SELECT DISTINCT `service` FROM `flat_crate_services`;
--> statement-breakpoint
CREATE TABLE `flat_crate_member_services` (
  `crate_id` text NOT NULL,
  `user_id` text NOT NULL,
  `service` text NOT NULL,
  `mode` text NOT NULL CHECK (`mode` IN ('read','write')),
  PRIMARY KEY (`crate_id`, `user_id`, `service`),
  FOREIGN KEY (`crate_id`, `user_id`) REFERENCES `flat_crate_members` (`crate_id`, `user_id`) ON DELETE CASCADE
);
--> statement-breakpoint
INSERT INTO `flat_crate_member_services` (`crate_id`, `user_id`, `service`, `mode`)
SELECT m.`crate_id`, m.`user_id`, s.`service`, s.`mode`
FROM `flat_crate_members` m JOIN `flat_crate_services` s ON s.`crate_id` = m.`crate_id`;
--> statement-breakpoint
DROP TABLE `flat_crate_services`;
