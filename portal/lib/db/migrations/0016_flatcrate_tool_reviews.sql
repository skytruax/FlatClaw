-- No backfill: existing and new teams start with no required reviews.
CREATE TABLE `flat_crate_tool_reviews` (
  `crate_id` text NOT NULL REFERENCES `flat_crates`(`id`) ON DELETE CASCADE,
  `service` text NOT NULL,
  `tool` text NOT NULL,
  PRIMARY KEY (`crate_id`, `service`, `tool`)
);
