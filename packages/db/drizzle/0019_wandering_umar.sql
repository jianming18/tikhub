CREATE TABLE "tiktok_publish_events" (
	"publish_record_id" text NOT NULL,
	"event" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"poll_advanced" boolean DEFAULT false NOT NULL,
	CONSTRAINT "tiktok_event_record_key" UNIQUE("publish_record_id","event"),
	CONSTRAINT "tiktok_publish_event_type" CHECK ("tiktok_publish_events"."event" in ('post.publish.complete', 'post.publish.failed', 'post.publish.publicly_available'))
);
--> statement-breakpoint
ALTER TABLE "tiktok_publish_events" ADD CONSTRAINT "tiktok_publish_events_publish_record_id_publish_records_id_fk" FOREIGN KEY ("publish_record_id") REFERENCES "public"."publish_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "publish_platform_post_idx" ON "publish_records" USING btree ("platform","platform_post_id") WHERE "publish_records"."platform_post_id" is not null;