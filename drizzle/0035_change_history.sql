CREATE TABLE `history_actions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`at` text NOT NULL,
	`via` text NOT NULL,
	`credential_id` text,
	`caller_name` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `history_actions_user_at` ON `history_actions` (`user_id`,`at`,`id`);--> statement-breakpoint
CREATE TABLE `history_changes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`action_id` text NOT NULL,
	`user_id` text NOT NULL,
	`record_type` text NOT NULL,
	`record_id` text NOT NULL,
	`label` text NOT NULL,
	`change` text NOT NULL,
	`currency` text,
	`is_detail` integer NOT NULL,
	`fields` text NOT NULL,
	FOREIGN KEY (`action_id`) REFERENCES `history_actions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `history_changes_action` ON `history_changes` (`action_id`,`id`);--> statement-breakpoint
CREATE INDEX `history_changes_record` ON `history_changes` (`user_id`,`record_type`,`record_id`);--> statement-breakpoint
CREATE INDEX `merchant_category_category` ON `merchant_category` (`category_id`,`user_id`,`merchant_key`);--> statement-breakpoint
CREATE INDEX `transaction_tags_tag` ON `transaction_tags` (`tag_id`);