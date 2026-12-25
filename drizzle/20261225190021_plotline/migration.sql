CREATE TABLE `api_key` (
	`id` text PRIMARY KEY,
	`workspace_id` text NOT NULL,
	`name` text NOT NULL,
	`hash` text NOT NULL UNIQUE,
	`hint` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_used_at` integer,
	`minute` integer DEFAULT 0 NOT NULL,
	`hits` integer DEFAULT 0 NOT NULL,
	CONSTRAINT `fk_api_key_workspace_id_workspace_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `chart` (
	`id` text PRIMARY KEY,
	`workspace_id` text NOT NULL,
	`dashboard_id` text NOT NULL,
	`position` integer NOT NULL,
	`config` text NOT NULL,
	CONSTRAINT `fk_chart_workspace_id_workspace_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_chart_dashboard_id_dashboard_id_fk` FOREIGN KEY (`dashboard_id`) REFERENCES `dashboard`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `daily` (
	`table_id` text NOT NULL,
	`slot` text NOT NULL,
	`day` integer NOT NULL,
	`value` text NOT NULL,
	`rows` integer NOT NULL,
	`s1` integer DEFAULT 0 NOT NULL,
	`s2` integer DEFAULT 0 NOT NULL,
	`s3` integer DEFAULT 0 NOT NULL,
	`s4` integer DEFAULT 0 NOT NULL,
	`s5` integer DEFAULT 0 NOT NULL,
	`s6` integer DEFAULT 0 NOT NULL,
	`s7` integer DEFAULT 0 NOT NULL,
	`s8` integer DEFAULT 0 NOT NULL,
	`s9` integer DEFAULT 0 NOT NULL,
	`s10` integer DEFAULT 0 NOT NULL,
	`s11` integer DEFAULT 0 NOT NULL,
	`s12` integer DEFAULT 0 NOT NULL,
	`k1` integer DEFAULT 0 NOT NULL,
	`k2` integer DEFAULT 0 NOT NULL,
	`k3` integer DEFAULT 0 NOT NULL,
	`k4` integer DEFAULT 0 NOT NULL,
	`k5` integer DEFAULT 0 NOT NULL,
	`k6` integer DEFAULT 0 NOT NULL,
	`k7` integer DEFAULT 0 NOT NULL,
	`k8` integer DEFAULT 0 NOT NULL,
	`k9` integer DEFAULT 0 NOT NULL,
	`k10` integer DEFAULT 0 NOT NULL,
	`k11` integer DEFAULT 0 NOT NULL,
	`k12` integer DEFAULT 0 NOT NULL,
	CONSTRAINT `daily_pk` PRIMARY KEY(`table_id`, `slot`, `day`, `value`)
);
--> statement-breakpoint
CREATE TABLE `dashboard` (
	`id` text PRIMARY KEY,
	`workspace_id` text NOT NULL,
	`name` text NOT NULL,
	`about` text DEFAULT '' NOT NULL,
	`position` integer NOT NULL,
	CONSTRAINT `fk_dashboard_workspace_id_workspace_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `data_import` (
	`id` text PRIMARY KEY,
	`workspace_id` text NOT NULL,
	`table_id` text NOT NULL,
	`mode` text NOT NULL,
	`source` text NOT NULL,
	`file_name` text DEFAULT '' NOT NULL,
	`status` text NOT NULL,
	`added` integer DEFAULT 0 NOT NULL,
	`removed` integer DEFAULT 0 NOT NULL,
	`skipped` integer DEFAULT 0 NOT NULL,
	`mapped` text NOT NULL,
	`batch_id` text,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_data_import_workspace_id_workspace_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_data_import_table_id_data_table_id_fk` FOREIGN KEY (`table_id`) REFERENCES `data_table`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `data_row` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`table_id` text NOT NULL,
	`import_id` text NOT NULL,
	`removed_by` text,
	`day` integer NOT NULL,
	`hour` integer,
	`at` integer,
	`c1` text DEFAULT '' NOT NULL,
	`c2` text DEFAULT '' NOT NULL,
	`c3` text DEFAULT '' NOT NULL,
	`c4` text DEFAULT '' NOT NULL,
	`c5` text DEFAULT '' NOT NULL,
	`c6` text DEFAULT '' NOT NULL,
	`c7` text DEFAULT '' NOT NULL,
	`c8` text DEFAULT '' NOT NULL,
	`c9` text DEFAULT '' NOT NULL,
	`c10` text DEFAULT '' NOT NULL,
	`c11` text DEFAULT '' NOT NULL,
	`c12` text DEFAULT '' NOT NULL,
	`n1` integer,
	`n2` integer,
	`n3` integer,
	`n4` integer,
	`n5` integer,
	`n6` integer,
	`n7` integer,
	`n8` integer,
	`n9` integer,
	`n10` integer,
	`n11` integer,
	`n12` integer
);
--> statement-breakpoint
CREATE TABLE `data_table` (
	`id` text PRIMARY KEY,
	`workspace_id` text NOT NULL,
	`name` text NOT NULL,
	`date_name` text NOT NULL,
	`columns` text NOT NULL,
	`key_column` text,
	`partial_day` integer,
	`has_hours` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_data_table_workspace_id_workspace_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `email_log` (
	`id` text PRIMARY KEY,
	`workspace_id` text NOT NULL,
	`kind` text NOT NULL,
	`recipient` text NOT NULL,
	`day` integer NOT NULL,
	CONSTRAINT `fk_email_log_workspace_id_workspace_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `invitation` (
	`id` text PRIMARY KEY,
	`workspace_id` text NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`token_hash` text NOT NULL UNIQUE,
	`invited_by` text NOT NULL,
	`expires_at` integer NOT NULL,
	`accepted_at` integer,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_invitation_workspace_id_workspace_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `member` (
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `member_pk` PRIMARY KEY(`workspace_id`, `user_id`),
	CONSTRAINT `fk_member_workspace_id_workspace_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_member_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `metric` (
	`id` text PRIMARY KEY,
	`workspace_id` text NOT NULL,
	`name` text NOT NULL,
	`meaning` text NOT NULL,
	`unit` text NOT NULL,
	`up_is_good` integer NOT NULL,
	`followed` integer NOT NULL,
	`position` integer NOT NULL,
	`def` text NOT NULL,
	CONSTRAINT `fk_metric_workspace_id_workspace_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `note` (
	`id` text PRIMARY KEY,
	`workspace_id` text NOT NULL,
	`from_day` integer NOT NULL,
	`to_day` integer NOT NULL,
	`text` text NOT NULL,
	`author` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_note_workspace_id_workspace_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `picture` (
	`id` text PRIMARY KEY,
	`workspace_id` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_picture_workspace_id_workspace_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `share` (
	`id` text PRIMARY KEY,
	`workspace_id` text NOT NULL,
	`dashboard_id` text NOT NULL,
	`token` text NOT NULL UNIQUE,
	`password_hash` text,
	`secret` text NOT NULL,
	`expires_at` integer,
	`revoked_at` integer,
	`allowed` text NOT NULL,
	`fixed` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`minute` integer DEFAULT 0 NOT NULL,
	`tries` integer DEFAULT 0 NOT NULL,
	CONSTRAINT `fk_share_workspace_id_workspace_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_share_dashboard_id_dashboard_id_fk` FOREIGN KEY (`dashboard_id`) REFERENCES `dashboard`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `workspace` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`time_zone` text NOT NULL,
	`week_start` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `api_key_workspace_idx` ON `api_key` (`workspace_id`);--> statement-breakpoint
CREATE INDEX `chart_workspace_idx` ON `chart` (`workspace_id`);--> statement-breakpoint
CREATE INDEX `chart_dashboard_idx` ON `chart` (`dashboard_id`);--> statement-breakpoint
CREATE INDEX `dashboard_workspace_idx` ON `dashboard` (`workspace_id`);--> statement-breakpoint
CREATE INDEX `data_import_workspace_idx` ON `data_import` (`workspace_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `data_import_batch_idx` ON `data_import` (`table_id`,`batch_id`);--> statement-breakpoint
CREATE INDEX `data_row_day_idx` ON `data_row` (`table_id`,`day`);--> statement-breakpoint
CREATE INDEX `data_row_import_idx` ON `data_row` (`import_id`);--> statement-breakpoint
CREATE INDEX `data_row_removed_idx` ON `data_row` (`removed_by`);--> statement-breakpoint
CREATE INDEX `data_table_workspace_idx` ON `data_table` (`workspace_id`);--> statement-breakpoint
CREATE INDEX `email_log_day_idx` ON `email_log` (`workspace_id`,`day`);--> statement-breakpoint
CREATE INDEX `invitation_workspace_idx` ON `invitation` (`workspace_id`);--> statement-breakpoint
CREATE INDEX `member_user_idx` ON `member` (`user_id`);--> statement-breakpoint
CREATE INDEX `metric_workspace_idx` ON `metric` (`workspace_id`);--> statement-breakpoint
CREATE INDEX `note_workspace_idx` ON `note` (`workspace_id`);--> statement-breakpoint
CREATE INDEX `picture_workspace_idx` ON `picture` (`workspace_id`);--> statement-breakpoint
CREATE INDEX `share_dashboard_idx` ON `share` (`dashboard_id`);--> statement-breakpoint
CREATE INDEX `share_workspace_idx` ON `share` (`workspace_id`);