CREATE TABLE `replays` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` text NOT NULL,
	`eval_case_id` text NOT NULL,
	`model_id` text NOT NULL,
	`status` text NOT NULL,
	`output` text,
	`finish_reason` text,
	`ttft_ms` real,
	`total_ms` real,
	`prompt_tokens` integer,
	`completion_tokens` integer,
	`cost_usd` real,
	`catalog_cost_usd` real,
	`cost_mismatch` integer DEFAULT false NOT NULL,
	`attempts` integer,
	`retries` integer DEFAULT 0 NOT NULL,
	`dropped_params` text DEFAULT '[]' NOT NULL,
	`error_kind` text,
	`error_message` text,
	`skip_reason` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`eval_case_id`) REFERENCES `eval_cases`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `replays_run_case_model_uq` ON `replays` (`run_id`,`eval_case_id`,`model_id`);--> statement-breakpoint
CREATE INDEX `replays_run_model_idx` ON `replays` (`run_id`,`model_id`);--> statement-breakpoint
CREATE TABLE `run_candidates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` text NOT NULL,
	`model_id` text NOT NULL,
	`label` text NOT NULL,
	`role` text NOT NULL,
	`supports_tools` integer NOT NULL,
	`supports_json_mode` integer NOT NULL,
	`input_price_per_mtok` real,
	`output_price_per_mtok` real,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `run_candidates_run_model_uq` ON `run_candidates` (`run_id`,`model_id`);--> statement-breakpoint
CREATE TABLE `runs` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`profile` text NOT NULL,
	`quality_bar` real NOT NULL,
	`rerun_incumbent` integer NOT NULL,
	`estimate_usd` real,
	`prices_as_of` text NOT NULL,
	`job_id` text,
	`error` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`started_at` integer,
	`finished_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `runs_project_idx` ON `runs` (`project_id`);