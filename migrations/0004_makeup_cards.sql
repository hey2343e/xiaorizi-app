CREATE TABLE `makeup_cards` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`source` text NOT NULL,
	`earned_date` text NOT NULL,
	`earned_habit_id` text,
	`used_habit_id` text,
	`used_date` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`earned_habit_id`) REFERENCES `habits`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`used_habit_id`) REFERENCES `habits`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `makeup_cards_user_id_idx` ON `makeup_cards` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `makeup_cards_task_once_unique` ON `makeup_cards` (`user_id`,`earned_date`) WHERE source = 'task';--> statement-breakpoint
CREATE UNIQUE INDEX `makeup_cards_streak_once_unique` ON `makeup_cards` (`earned_habit_id`,`earned_date`) WHERE source = 'streak';--> statement-breakpoint
CREATE UNIQUE INDEX `makeup_cards_used_once_unique` ON `makeup_cards` (`used_habit_id`,`used_date`) WHERE used_date is not null;