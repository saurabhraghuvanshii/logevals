CREATE TABLE `log_records` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` text NOT NULL,
	`external_id` text,
	`hash` text NOT NULL,
	`ts` integer,
	`incumbent_model` text NOT NULL,
	`request` text NOT NULL,
	`incumbent_output` text NOT NULL,
	`prompt_tokens` integer NOT NULL,
	`completion_tokens` integer NOT NULL,
	`tokens_estimated` integer NOT NULL,
	`latency_ms` integer,
	`task_kind` text NOT NULL,
	`cluster_id` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `log_records_project_hash_uq` ON `log_records` (`project_id`,`hash`);--> statement-breakpoint
CREATE INDEX `log_records_project_cluster_idx` ON `log_records` (`project_id`,`cluster_id`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`redact` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL
);
