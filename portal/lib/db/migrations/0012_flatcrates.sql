CREATE TABLE `flat_crates` (
  `id` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL COLLATE NOCASE UNIQUE,
  `seed` text UNIQUE,
  `revision` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `flat_crate_members` (
  `crate_id` text NOT NULL REFERENCES `flat_crates`(`id`) ON DELETE CASCADE,
  `user_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE CASCADE,
  PRIMARY KEY (`crate_id`, `user_id`)
);
--> statement-breakpoint
CREATE INDEX `flat_crate_user` ON `flat_crate_members` (`user_id`);
--> statement-breakpoint
CREATE TABLE `flat_crate_services` (
  `crate_id` text NOT NULL REFERENCES `flat_crates`(`id`) ON DELETE CASCADE,
  `service` text NOT NULL,
  `mode` text NOT NULL CHECK (`mode` IN ('read','write')),
  PRIMARY KEY (`crate_id`, `service`)
);
--> statement-breakpoint
ALTER TABLE `flatcode_approvals` ADD `crate_id` text REFERENCES `flat_crates`(`id`);
