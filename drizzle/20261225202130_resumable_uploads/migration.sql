CREATE TABLE `import_part` (
	`import_id` text NOT NULL,
	`part` integer NOT NULL,
	CONSTRAINT `import_part_pk` PRIMARY KEY(`import_id`, `part`),
	CONSTRAINT `fk_import_part_import_id_data_import_id_fk` FOREIGN KEY (`import_id`) REFERENCES `data_import`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `sample_load` (
	`workspace_id` text PRIMARY KEY,
	`id` text NOT NULL,
	`version` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_sample_load_workspace_id_workspace_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `data_import` ADD `parts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `data_import` ADD `total` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `data_import` ADD `fingerprint` text;--> statement-breakpoint
ALTER TABLE `data_import` ADD `zone` text;--> statement-breakpoint
ALTER TABLE `data_import` ADD `plan` text;--> statement-breakpoint
ALTER TABLE `data_table` ADD `draft` integer DEFAULT false NOT NULL;