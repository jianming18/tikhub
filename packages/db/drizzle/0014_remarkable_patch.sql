ALTER TABLE "video_performance_snapshots" ADD COLUMN "platform_details" jsonb;--> statement-breakpoint
ALTER TABLE "publish_records" ADD COLUMN "platform_unavailable" boolean DEFAULT false NOT NULL;