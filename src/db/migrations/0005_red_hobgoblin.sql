CREATE TABLE `scores` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` text NOT NULL,
	`replay_id` integer NOT NULL,
	`hard_checks` text NOT NULL,
	`hard_checks_passed` integer NOT NULL,
	`verdict` text,
	`method` text,
	`reasoning` text,
	`judge_model` text,
	`judge_votes` text,
	`judge_calls` integer DEFAULT 0 NOT NULL,
	`judge_cost_usd` real,
	`judge_catalog_cost_usd` real,
	`judge_error` text,
	`override_verdict` text,
	`override_note` text,
	`overridden_at` integer,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`replay_id`) REFERENCES `replays`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `scores_replay_uq` ON `scores` (`replay_id`);--> statement-breakpoint
CREATE INDEX `scores_run_idx` ON `scores` (`run_id`);