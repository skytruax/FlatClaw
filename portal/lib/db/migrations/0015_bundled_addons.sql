ALTER TABLE `flat_crates` ADD `allow_addons` integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE `addon_defaults` (
  `service` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `personal_addons` (
  `user_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE CASCADE,
  `service` text NOT NULL,
  PRIMARY KEY (`user_id`, `service`)
);
--> statement-breakpoint
CREATE TABLE `team_addons` (
  `crate_id` text NOT NULL,
  `user_id` text NOT NULL,
  `service` text NOT NULL,
  PRIMARY KEY (`crate_id`, `user_id`, `service`),
  FOREIGN KEY (`crate_id`, `user_id`) REFERENCES `flat_crate_members` (`crate_id`, `user_id`) ON DELETE CASCADE
);
--> statement-breakpoint
-- Retire the old servers, not the account vault. Preserve the Google and
-- Atlassian identities, grants, and approval histories under their stable IDs.
UPDATE `service_settings` SET `enabled` = 0, `hidden` = 1 WHERE `service` IN ('caldav', 'cpanel', 'figma_canvas');
--> statement-breakpoint
UPDATE `flat_crates` SET `revision` = `revision` + 1 WHERE `id` IN
  (SELECT `crate_id` FROM `flat_crate_member_services` WHERE `service` IN ('caldav', 'cpanel', 'figma_canvas'));
--> statement-breakpoint
DELETE FROM `flat_crate_member_services` WHERE `service` IN ('caldav', 'cpanel', 'figma_canvas');
--> statement-breakpoint
UPDATE `flatcode_approvals` SET `status`='expired', `decided_at`=unixepoch()*1000, `sealed`=NULL
  WHERE `status`='pending' AND `service` IN ('caldav', 'cpanel', 'figma_canvas');
--> statement-breakpoint
DELETE FROM `agent_capabilities` WHERE `scope` IN ('caldav.token', 'cpanel.token', 'figma_canvas.token')
  OR `scope` GLOB 'flatcrate:*:caldav.token' OR `scope` GLOB 'flatcrate:*:cpanel.token' OR `scope` GLOB 'flatcrate:*:figma_canvas.token';
