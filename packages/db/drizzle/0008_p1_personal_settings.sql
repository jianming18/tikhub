CREATE TABLE "content_templates" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"platform" text,
	"content" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "content_templates_kind_check" CHECK ("content_templates"."kind" in ('copy', 'ai_style')),
	CONSTRAINT "content_templates_platform_check" CHECK (("content_templates"."platform" in ('tiktok', 'youtube') or "content_templates"."platform" is null) and ("content_templates"."kind" <> 'copy' or "content_templates"."platform" is not null))
);
--> statement-breakpoint
CREATE TABLE "user_notification_deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"batch_id" text,
	"merge_key" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"send_after" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp with time zone,
	"last_error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_delivery_owner_id" UNIQUE("user_id","id"),
	CONSTRAINT "notification_delivery_window" UNIQUE("user_id","merge_key","window_start"),
	CONSTRAINT "notification_delivery_status_check" CHECK ("user_notification_deliveries"."status" in ('pending', 'sending', 'sent', 'failed', 'suppressed', 'unknown')),
	CONSTRAINT "notification_delivery_attempts_check" CHECK ("user_notification_deliveries"."attempts" >= 0),
	CONSTRAINT "notification_delivery_window_check" CHECK ("user_notification_deliveries"."send_after" >= "user_notification_deliveries"."window_start")
);
--> statement-breakpoint
CREATE TABLE "user_notification_events" (
	"user_id" text NOT NULL,
	"event_type" text NOT NULL,
	"event_key" text NOT NULL,
	"delivery_id" text NOT NULL,
	"target_id" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_notification_events_user_id_event_type_event_key_pk" PRIMARY KEY("user_id","event_type","event_key"),
	CONSTRAINT "notification_event_type_check" CHECK ("user_notification_events"."event_type" in ('publish_failed', 'manual_review', 'authorization_expired', 'storage_warning'))
);
--> statement-breakpoint
CREATE TABLE "user_notification_subscriptions" (
	"user_id" text NOT NULL,
	"event_type" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_notification_subscriptions_user_id_event_type_pk" PRIMARY KEY("user_id","event_type"),
	CONSTRAINT "notification_subscription_event_check" CHECK ("user_notification_subscriptions"."event_type" in ('publish_failed', 'manual_review', 'authorization_expired', 'storage_warning'))
);
--> statement-breakpoint
ALTER TABLE "jobs" DROP CONSTRAINT "jobs_type_check";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "display_timezone" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "date_format" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "common_tags" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "ai_output_preferences" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "storage_warning_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "content_templates" ADD CONSTRAINT "content_templates_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_notification_deliveries" ADD CONSTRAINT "user_notification_deliveries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_notification_deliveries" ADD CONSTRAINT "notification_delivery_batch_fk" FOREIGN KEY ("user_id","batch_id") REFERENCES "public"."publish_batches"("user_id","id") ON DELETE SET NULL ("batch_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_notification_events" ADD CONSTRAINT "notification_event_delivery_fk" FOREIGN KEY ("user_id","delivery_id") REFERENCES "public"."user_notification_deliveries"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_notification_subscriptions" ADD CONSTRAINT "user_notification_subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "content_templates_name_idx" ON "content_templates" USING btree ("user_id","kind",lower("name"));--> statement-breakpoint
CREATE INDEX "content_templates_list_idx" ON "content_templates" USING btree ("user_id","kind","updated_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "notification_delivery_pending_idx" ON "user_notification_deliveries" USING btree ("send_after","id") WHERE "user_notification_deliveries"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "notification_event_delivery_idx" ON "user_notification_events" USING btree ("user_id","delivery_id");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_date_format_check" CHECK ("users"."date_format" in ('YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY'));--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_type_check" CHECK ("jobs"."type" in ('publish_video', 'poll_publish_status', 'sync_account', 'cleanup_object', 'send_notification'));