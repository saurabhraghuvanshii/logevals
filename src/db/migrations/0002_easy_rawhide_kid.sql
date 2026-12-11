CREATE TABLE `clusters` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`label` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`label_source` text NOT NULL,
	`task_kind` text NOT NULL,
	`size` integer NOT NULL,
	`traffic_share` real NOT NULL,
	`centroid` blob NOT NULL,
	`x` real,
	`y` real,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `clusters_project_idx` ON `clusters` (`project_id`);--> statement-breakpoint
CREATE TABLE `embeddings` (
	`record_id` integer PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`model` text NOT NULL,
	`vector` blob NOT NULL,
	`x` real,
	`y` real,
	FOREIGN KEY (`record_id`) REFERENCES `log_records`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `embeddings_project_idx` ON `embeddings` (`project_id`);