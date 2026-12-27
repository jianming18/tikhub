ALTER TABLE "users" DROP CONSTRAINT "users_date_format_check";--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "display_timezone";--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "date_format";--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "common_tags";--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "ai_output_preferences";