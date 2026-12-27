ALTER TABLE "social_accounts" DROP CONSTRAINT "social_accounts_schedule_timezone_check";--> statement-breakpoint
ALTER TABLE "social_accounts" DROP COLUMN "preferred_language";--> statement-breakpoint
ALTER TABLE "social_accounts" DROP COLUMN "target_region";--> statement-breakpoint
ALTER TABLE "social_accounts" DROP COLUMN "timezone";--> statement-breakpoint
ALTER TABLE "social_accounts" DROP COLUMN "default_publish_schedule";