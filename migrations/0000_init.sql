CREATE TABLE `alerts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`message` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`dismissed_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "alerts_kind_check" CHECK(length("alerts"."kind") > 0)
);
--> statement-breakpoint
CREATE INDEX `alerts_user_dismissed_idx` ON `alerts` (`user_id`,`dismissed_at`);--> statement-breakpoint
CREATE TABLE `invites` (
	`id` text PRIMARY KEY NOT NULL,
	`code_hash` text NOT NULL,
	`created_by` text,
	`expires_at` text NOT NULL,
	`used_by` text,
	`used_at` text,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`used_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invites_code_hash_unique` ON `invites` (`code_hash`);--> statement-breakpoint
CREATE TABLE `login_attempts` (
	`key` text PRIMARY KEY NOT NULL,
	`failed_count` integer NOT NULL,
	`locked_until` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "login_attempts_failed_count_check" CHECK("login_attempts"."failed_count" >= 1)
);
--> statement-breakpoint
CREATE INDEX `login_attempts_updated_at_idx` ON `login_attempts` (`updated_at`);--> statement-breakpoint
CREATE TABLE `push_channels` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`provider` text NOT NULL,
	`secret_encrypted` text NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`last_success_at` text,
	`last_error` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "push_channels_provider_check" CHECK("push_channels"."provider" in ('serverchan')),
	CONSTRAINT "push_channels_enabled_boolean_check" CHECK("push_channels"."enabled" in (0, 1))
);
--> statement-breakpoint
CREATE INDEX `push_channels_user_id_idx` ON `push_channels` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `push_channels_user_provider_unique` ON `push_channels` (`user_id`,`provider`);--> statement-breakpoint
CREATE TABLE `push_log` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`dedupe_key` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`items` text DEFAULT '[]' NOT NULL,
	`error` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "push_log_kind_check" CHECK("push_log"."kind" in (
        'summary', 'deadline', 'event', 'course', 'habit', 'period',
        'backup', 'holiday', 'alert', 'security', 'test'
      )),
	CONSTRAINT "push_log_status_check" CHECK("push_log"."status" in ('pending', 'sent', 'failed', 'skipped'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `push_log_user_dedupe_unique` ON `push_log` (`user_id`,`dedupe_key`);--> statement-breakpoint
CREATE INDEX `push_log_status_created_idx` ON `push_log` (`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `recovery_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`code_hash` text NOT NULL,
	`used_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `recovery_codes_user_id_idx` ON `recovery_codes` (`user_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`last_seen_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`user_agent` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_token_hash_unique` ON `sessions` (`token_hash`);--> statement-breakpoint
CREATE INDEX `sessions_user_id_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `sessions_expires_at_idx` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `shares` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`grantee_user_id` text NOT NULL,
	`module` text NOT NULL,
	`permission` text NOT NULL,
	`show_fertility` integer DEFAULT 1 NOT NULL,
	`share_intimacy` integer DEFAULT 0 NOT NULL,
	`grantee_notify` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`revoked_at` text,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`grantee_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "shares_module_check" CHECK("shares"."module" in ('period')),
	CONSTRAINT "shares_permission_check" CHECK("shares"."permission" in ('view', 'edit')),
	CONSTRAINT "shares_show_fertility_boolean_check" CHECK("shares"."show_fertility" in (0, 1)),
	CONSTRAINT "shares_share_intimacy_boolean_check" CHECK("shares"."share_intimacy" in (0, 1)),
	CONSTRAINT "shares_grantee_notify_boolean_check" CHECK("shares"."grantee_notify" in (0, 1)),
	CONSTRAINT "shares_owner_not_grantee_check" CHECK("shares"."owner_user_id" <> "shares"."grantee_user_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shares_active_unique` ON `shares` (`owner_user_id`,`grantee_user_id`,`module`) WHERE revoked_at is null;--> statement-breakpoint
CREATE INDEX `shares_owner_user_id_idx` ON `shares` (`owner_user_id`);--> statement-breakpoint
CREATE INDEX `shares_grantee_user_id_idx` ON `shares` (`grantee_user_id`);--> statement-breakpoint
CREATE TABLE `user_prefs` (
	`user_id` text PRIMARY KEY NOT NULL,
	`theme` text,
	`nav` text,
	`notify` text,
	`period_items` text,
	`calendar` text,
	`effects` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`nickname` text DEFAULT '' NOT NULL,
	`password_hash` text NOT NULL,
	`password_salt` text NOT NULL,
	`password_iterations` integer NOT NULL,
	`role` text DEFAULT 'user' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "users_username_format_check" CHECK("users"."username" = lower("users"."username")
        and "users"."username" not glob '*[^a-z0-9_]*'),
	CONSTRAINT "users_password_iterations_check" CHECK("users"."password_iterations" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_unique` ON `users` (`username`);