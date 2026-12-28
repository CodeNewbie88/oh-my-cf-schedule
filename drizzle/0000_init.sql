CREATE TABLE IF NOT EXISTS `tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`start_time` text,
	`end_time` text,
	`color` text NOT NULL,
	`is_completed` integer DEFAULT false NOT NULL,
	`is_hidden` integer DEFAULT false NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `user_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`locale` text DEFAULT 'zh' NOT NULL,
	`expand_all` integer DEFAULT false NOT NULL,
	`hide_completed` integer DEFAULT false NOT NULL,
	`hide_expired` integer DEFAULT false NOT NULL,
	`daily_push_enabled` integer DEFAULT true NOT NULL,
	`daily_push_time` text DEFAULT '09:00' NOT NULL,
	`tomorrow_push_enabled` integer DEFAULT false NOT NULL,
	`tomorrow_push_time` text DEFAULT '22:00' NOT NULL,
	`last_daily_push_date` text,
	`last_tomorrow_push_date` text,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
INSERT OR IGNORE INTO `user_settings` (`id`) VALUES (1);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `user_wallpaper` (
	`id` integer PRIMARY KEY NOT NULL,
	`image_data` text,
	`mime_type` text,
	`opacity` integer DEFAULT 35 NOT NULL,
	`blur` integer DEFAULT 0 NOT NULL,
	`scope` text DEFAULT 'full' NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
INSERT OR IGNORE INTO `user_wallpaper` (`id`) VALUES (1);
