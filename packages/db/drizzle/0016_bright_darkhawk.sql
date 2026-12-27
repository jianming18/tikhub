ALTER TABLE "jobs" DROP CONSTRAINT "jobs_type_check";--> statement-breakpoint
ALTER TABLE "publish_records" ADD COLUMN "cover_status" text;--> statement-breakpoint
ALTER TABLE "media_files" ADD COLUMN "cover_for_id" text;--> statement-breakpoint
CREATE INDEX "publish_cover_lookup_idx" ON "publish_records" USING btree (("platform_params" #>> '{youtube,coverFileId}'));--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_type_check" CHECK ("jobs"."type" in ('publish_video', 'poll_publish_status', 'set_youtube_cover', 'sync_account', 'cleanup_object', 'send_notification', 'inspect_media'));--> statement-breakpoint
ALTER TABLE "publish_records" ADD CONSTRAINT "publish_cover_status" CHECK ("publish_records"."cover_status" in ('pending', 'applied', 'failed'));