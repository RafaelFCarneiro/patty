ALTER TABLE `investment_events` ADD `fees` real;--> statement-breakpoint
ALTER TABLE `investment_events` ADD `cash_account_id` text REFERENCES accounts(id);--> statement-breakpoint
ALTER TABLE `investment_events` ADD `ratio_from` integer;--> statement-breakpoint
ALTER TABLE `investment_events` ADD `ratio_to` integer;--> statement-breakpoint
ALTER TABLE `transactions` ADD `asset_id` text REFERENCES assets(id);