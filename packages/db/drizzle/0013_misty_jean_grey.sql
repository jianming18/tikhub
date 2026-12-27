CREATE TABLE "youtube_daily_reports" (
	"social_account_id" text NOT NULL,
	"report_date" date NOT NULL,
	"views" integer NOT NULL,
	"minutes" integer NOT NULL,
	"gained" integer NOT NULL,
	"lost" integer NOT NULL,
	"likes" integer NOT NULL,
	"comments" integer NOT NULL,
	"shares" integer NOT NULL,
	"collected_at" timestamp with time zone NOT NULL,
	CONSTRAINT "youtube_daily_reports_social_account_id_report_date_pk" PRIMARY KEY("social_account_id","report_date")
);
--> statement-breakpoint
ALTER TABLE "jobs" DROP CONSTRAINT "jobs_type_check";--> statement-breakpoint
ALTER TABLE "video_performance_snapshots" ADD COLUMN "share_count" bigint;--> statement-breakpoint
ALTER TABLE "video_performance_snapshots" ADD COLUMN "platform_title" text;--> statement-breakpoint
ALTER TABLE "video_performance_snapshots" ADD COLUMN "platform_published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "platform_profile" jsonb;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "video_cursor" text;--> statement-breakpoint
ALTER TABLE "media_files" ADD COLUMN "video_codec" text;--> statement-breakpoint
ALTER TABLE "media_files" ADD COLUMN "audio_codec" text;--> statement-breakpoint
ALTER TABLE "media_files" ADD COLUMN "thumbnail_pending" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "youtube_daily_reports" ADD CONSTRAINT "youtube_daily_reports_social_account_id_social_accounts_id_fk" FOREIGN KEY ("social_account_id") REFERENCES "public"."social_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "youtube_report_expiry_idx" ON "youtube_daily_reports" USING btree ("collected_at");--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_type_check" CHECK ("jobs"."type" in ('publish_video', 'poll_publish_status', 'sync_account', 'cleanup_object', 'send_notification', 'inspect_media'));