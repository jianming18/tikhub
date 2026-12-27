DROP TABLE "r2_daily_peaks" CASCADE;--> statement-breakpoint
ALTER TABLE "storage_nodes" DROP COLUMN "auto_period";--> statement-breakpoint
ALTER TABLE "storage_nodes" DROP COLUMN "object_count";--> statement-breakpoint
ALTER TABLE "storage_nodes" DROP COLUMN "upload_count";--> statement-breakpoint
ALTER TABLE "storage_nodes" DROP COLUMN "free_requests";--> statement-breakpoint
ALTER TABLE "storage_nodes" DROP COLUMN "force_path_style";