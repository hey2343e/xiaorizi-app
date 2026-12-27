PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_push_channels` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`provider` text NOT NULL,
	`secret_encrypted` text NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`last_success_at` text,
	`last_error` text,
	`session_encrypted` text,
	`updates_cursor` text,
	`last_spoke_at` text,
	`state` text DEFAULT 'ok',
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "push_channels_provider_check" CHECK("__new_push_channels"."provider" in ('serverchan', 'clawbot')),
	CONSTRAINT "push_channels_enabled_boolean_check" CHECK("__new_push_channels"."enabled" in (0, 1)),
	CONSTRAINT "push_channels_state_check" CHECK("__new_push_channels"."state" in ('ok', 'paused', 'broken'))
);
--> statement-breakpoint
INSERT INTO `__new_push_channels`("id", "user_id", "provider", "secret_encrypted", "enabled", "last_success_at", "last_error", "created_at") SELECT "id", "user_id", "provider", "secret_encrypted", "enabled", "last_success_at", "last_error", "created_at" FROM `push_channels`;--> statement-breakpoint
DROP TABLE `push_channels`;--> statement-breakpoint
ALTER TABLE `__new_push_channels` RENAME TO `push_channels`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `push_channels_user_id_idx` ON `push_channels` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `push_channels_user_provider_unique` ON `push_channels` (`user_id`,`provider`);