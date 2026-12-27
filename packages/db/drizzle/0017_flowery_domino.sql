CREATE TABLE "platform_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"platform" text NOT NULL,
	"social_account_id" text,
	"endpoint" text NOT NULL,
	"outcome" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"elapsed_ms" integer NOT NULL,
	CONSTRAINT "platform_requests_platform" CHECK ("platform_requests"."platform" in ('tiktok', 'youtube')),
	CONSTRAINT "platform_requests_endpoint" CHECK ("platform_requests"."endpoint" in ('oauth_token', 'identity', 'creator_info', 'video_list', 'video_query', 'analytics', 'publish_init', 'publish_status', 'thumbnail', 'video_chunk')),
	CONSTRAINT "platform_requests_outcome" CHECK ("platform_requests"."outcome" in ('success', 'limited', 'rejected', 'upstream', 'network')),
	CONSTRAINT "platform_requests_duration" CHECK ("platform_requests"."elapsed_ms" >= 0)
);
--> statement-breakpoint
ALTER TABLE "platform_requests" ADD CONSTRAINT "platform_requests_social_account_id_social_accounts_id_fk" FOREIGN KEY ("social_account_id") REFERENCES "public"."social_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "platform_requests_time_idx" ON "platform_requests" USING btree ("occurred_at","platform");--> statement-breakpoint
CREATE INDEX "platform_requests_account_idx" ON "platform_requests" USING btree ("social_account_id","occurred_at");