CREATE TABLE "social_account_views_hourly" (
	"social_account_id" text NOT NULL,
	"hour_start" timestamp with time zone NOT NULL,
	"views" bigint NOT NULL,
	"collected_at" timestamp with time zone NOT NULL,
	CONSTRAINT "social_account_views_hourly_social_account_id_hour_start_pk" PRIMARY KEY("social_account_id","hour_start"),
	CONSTRAINT "account_views_hourly_nonnegative" CHECK ("social_account_views_hourly"."views" >= 0)
);
--> statement-breakpoint
ALTER TABLE "task_outbox" DROP CONSTRAINT "jobs_type_check";--> statement-breakpoint
ALTER TABLE "social_account_views_hourly" ADD CONSTRAINT "social_account_views_hourly_social_account_id_social_accounts_id_fk" FOREIGN KEY ("social_account_id") REFERENCES "public"."social_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_views_hourly_hour_idx" ON "social_account_views_hourly" USING btree ("hour_start");--> statement-breakpoint
ALTER TABLE "task_outbox" ADD CONSTRAINT "jobs_type_check" CHECK ("task_outbox"."type" in ('publish_video', 'poll_publish_status', 'set_youtube_cover', 'sync_account', 'refresh_hourly_views', 'cleanup_object', 'revoke_youtube', 'r2_usage_sync', 'send_notification', 'inspect_media'));