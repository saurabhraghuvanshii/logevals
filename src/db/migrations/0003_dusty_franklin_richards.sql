CREATE TABLE `eval_cases` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`cluster_id` text NOT NULL,
	`record_id` integer NOT NULL,
	`stratum` text NOT NULL,
	`rank` integer NOT NULL,
	`pinned` integer DEFAULT false NOT NULL,
	`excluded` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`cluster_id`) REFERENCES `clusters`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`record_id`) REFERENCES `log_records`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `eval_cases_project_record_uq` ON `eval_cases` (`project_id`,`record_id`);--> statement-breakpoint
CREATE INDEX `eval_cases_cluster_idx` ON `eval_cases` (`cluster_id`);--> statement-breakpoint
ALTER TABLE `embeddings` ADD `query_vector` blob;