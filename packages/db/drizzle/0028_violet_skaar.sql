CREATE TABLE "youtube_revocations" (
	"job_id" text PRIMARY KEY NOT NULL,
	"channel_key" text NOT NULL,
	"token_encrypted" text NOT NULL,
	"leased_until" timestamp with time zone,
	"expires_at" timestamp with time zone DEFAULT now() + interval '6 days' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "task_outbox" DROP CONSTRAINT "jobs_type_check";--> statement-breakpoint
ALTER TABLE "social_accounts" ALTER COLUMN "next_authorization_check_at" SET DEFAULT now() + interval '1 day';--> statement-breakpoint
ALTER TABLE "youtube_revocations" ADD CONSTRAINT "youtube_revocations_job_id_task_outbox_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."task_outbox"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "youtube_revocations_channel_idx" ON "youtube_revocations" USING btree ("channel_key");--> statement-breakpoint
CREATE INDEX "youtube_revocations_expiry_idx" ON "youtube_revocations" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "task_outbox" ADD CONSTRAINT "jobs_type_check" CHECK ("task_outbox"."type" in ('publish_video', 'poll_publish_status', 'set_youtube_cover', 'sync_account', 'cleanup_object', 'revoke_youtube', 'send_notification', 'inspect_media'));