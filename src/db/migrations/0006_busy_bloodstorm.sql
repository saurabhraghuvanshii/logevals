ALTER TABLE `runs` ADD `share_token` text;--> statement-breakpoint
CREATE UNIQUE INDEX `runs_share_token_uq` ON `runs` (`share_token`);