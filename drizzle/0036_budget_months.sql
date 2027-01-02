-- A budget gets a kind and the months it applies to. The defaults are what every budget already was:
-- ongoing, since always (0000-00), with no end (9999-99). The table is not rebuilt.
DROP INDEX `budgets_user_category_currency_period`;--> statement-breakpoint
ALTER TABLE `budgets` ADD `kind` text DEFAULT 'ongoing' NOT NULL;--> statement-breakpoint
ALTER TABLE `budgets` ADD `start_month` text DEFAULT '0000-00' NOT NULL;--> statement-breakpoint
ALTER TABLE `budgets` ADD `end_month` text DEFAULT '9999-99' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `budgets_user_target_months` ON `budgets` (`user_id`,`category_id`,`currency`,`period`,`kind`,`start_month`,`end_month`);