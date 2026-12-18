-- The key that signs delete confirmations (ADR-040 §8): random, made once here, so every process on this database
-- accepts a confirmation another one issued. It never leaves the database.
ALTER TABLE `settings` ADD `confirmation_key` text;--> statement-breakpoint
UPDATE `settings` SET `confirmation_key` = lower(hex(randomblob(32))) WHERE `confirmation_key` IS NULL;
