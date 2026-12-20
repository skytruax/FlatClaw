ALTER TABLE `flatcode_access` ADD `reasoning` text NOT NULL DEFAULT '{}';
--> statement-breakpoint
CREATE TABLE `flat_crate_managed_services` (`service` text PRIMARY KEY NOT NULL);
--> statement-breakpoint
INSERT INTO `flat_crate_managed_services` SELECT DISTINCT `service` FROM `flat_crate_services`;
