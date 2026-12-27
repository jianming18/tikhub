CREATE TABLE "admin_alert_events" (
	"id" text PRIMARY KEY NOT NULL,
	"admin_user_id" text NOT NULL,
	"alert_type" text NOT NULL,
	"subject_key" text NOT NULL,
	"observed_value" bigint NOT NULL,
	"threshold_snapshot" jsonb NOT NULL,
	"triggered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"delivery_status" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"delivery_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"last_error_code" text,
	CONSTRAINT "admin_alert_event_status" CHECK ("admin_alert_events"."delivery_status" in ('pending', 'sending', 'sent', 'failed', 'suppressed', 'unknown')),
	CONSTRAINT "admin_alert_event_values" CHECK ("admin_alert_events"."attempts" >= 0 and "admin_alert_events"."observed_value" >= 0)
);
--> statement-breakpoint
CREATE TABLE "admin_alert_subscriptions" (
	"admin_user_id" text NOT NULL,
	"alert_type" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"threshold" jsonb NOT NULL,
	"cooldown_seconds" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_alert_subscriptions_admin_user_id_alert_type_pk" PRIMARY KEY("admin_user_id","alert_type"),
	CONSTRAINT "admin_subscription_type" CHECK ("admin_alert_subscriptions"."alert_type" in ('worker_offline', 'queue_backlog', 'storage_unhealthy', 'cleanup_consecutive_failures')),
	CONSTRAINT "admin_subscription_cooldown" CHECK ("admin_alert_subscriptions"."cooldown_seconds" > 0)
);
--> statement-breakpoint
CREATE TABLE "admin_audit_logs" (
	"id" text PRIMARY KEY NOT NULL,
	"actor_user_id" text NOT NULL,
	"action_type" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text,
	"change_summary" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_audit_action" CHECK ("admin_audit_logs"."action_type" in ('update_site_settings', 'create_quota_tier', 'update_quota_tier', 'delete_quota_tier', 'update_user', 'delete_user', 'create_storage_node', 'update_storage_node', 'delete_storage_node', 'recalibrate_storage', 'delete_media', 'update_alert_subscription', 'resolve_manual_review', 'retry_media_cleanup'))
);
--> statement-breakpoint
CREATE TABLE "admin_metric_events" (
	"event_key" text NOT NULL,
	"metric" text NOT NULL,
	"dimension_key" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"value" bigint NOT NULL,
	CONSTRAINT "admin_metric_events_metric_event_key_pk" PRIMARY KEY("metric","event_key"),
	CONSTRAINT "admin_metric_events_nonnegative" CHECK ("admin_metric_events"."value" >= 0)
);
--> statement-breakpoint
CREATE TABLE "admin_storage_metrics_daily" (
	"metric_date" date NOT NULL,
	"storage_node_id" text NOT NULL,
	"used_bytes" bigint NOT NULL,
	"collected_at" timestamp with time zone NOT NULL,
	CONSTRAINT "admin_storage_metrics_daily_metric_date_storage_node_id_pk" PRIMARY KEY("metric_date","storage_node_id"),
	CONSTRAINT "admin_storage_metrics_nonnegative" CHECK ("admin_storage_metrics_daily"."used_bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "video_performance_snapshots" (
	"user_id" text NOT NULL,
	"platform" text NOT NULL,
	"social_account_id" text NOT NULL,
	"platform_video_id" text NOT NULL,
	"media_file_id" text,
	"publish_record_id" text,
	"metric_date" date NOT NULL,
	"collected_at" timestamp with time zone NOT NULL,
	"view_count" bigint,
	"like_count" bigint,
	"comment_count" bigint,
	"data_status" text NOT NULL,
	"metric_states" jsonb NOT NULL,
	CONSTRAINT "video_performance_snapshots_social_account_id_platform_video_id_metric_date_pk" PRIMARY KEY("social_account_id","platform_video_id","metric_date"),
	CONSTRAINT "video_snapshot_platform" CHECK ("video_performance_snapshots"."platform" in ('tiktok', 'youtube')),
	CONSTRAINT "video_snapshot_status" CHECK ("video_performance_snapshots"."data_status" in ('available', 'platform_unavailable', 'sync_failed')),
	CONSTRAINT "video_snapshot_utc_day" CHECK ("video_performance_snapshots"."metric_date" = ("video_performance_snapshots"."collected_at" at time zone 'UTC')::date),
	CONSTRAINT "video_snapshot_views_state" CHECK (coalesce("video_performance_snapshots"."metric_states"->>'views' in ('available','platform_unavailable','sync_failed'), false) and (("video_performance_snapshots"."view_count" is not null) = ("video_performance_snapshots"."metric_states"->>'views' = 'available')) and ("video_performance_snapshots"."view_count" is null or ("video_performance_snapshots"."view_count" >= 0 and "video_performance_snapshots"."data_status" = 'available'))),
	CONSTRAINT "video_snapshot_likes_state" CHECK (coalesce("video_performance_snapshots"."metric_states"->>'likes' in ('available','platform_unavailable','sync_failed'), false) and (("video_performance_snapshots"."like_count" is not null) = ("video_performance_snapshots"."metric_states"->>'likes' = 'available')) and ("video_performance_snapshots"."like_count" is null or ("video_performance_snapshots"."like_count" >= 0 and "video_performance_snapshots"."data_status" = 'available'))),
	CONSTRAINT "video_snapshot_comments_state" CHECK (coalesce("video_performance_snapshots"."metric_states"->>'comments' in ('available','platform_unavailable','sync_failed'), false) and (("video_performance_snapshots"."comment_count" is not null) = ("video_performance_snapshots"."metric_states"->>'comments' = 'available')) and ("video_performance_snapshots"."comment_count" is null or ("video_performance_snapshots"."comment_count" >= 0 and "video_performance_snapshots"."data_status" = 'available')))
);
--> statement-breakpoint
ALTER TABLE "social_account_metrics_daily" ADD COLUMN "collected_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "social_account_metrics_daily" ADD COLUMN "data_status" text DEFAULT 'platform_unavailable' NOT NULL;--> statement-breakpoint
ALTER TABLE "social_account_metrics_daily" ADD COLUMN "metric_states" jsonb DEFAULT '{"followers":"platform_unavailable","views":"platform_unavailable","likes":"platform_unavailable","video_count":"platform_unavailable"}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "last_sync_failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "admin_alert_events" ADD CONSTRAINT "admin_alert_event_subscription_fk" FOREIGN KEY ("admin_user_id","alert_type") REFERENCES "public"."admin_alert_subscriptions"("admin_user_id","alert_type") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_alert_subscriptions" ADD CONSTRAINT "admin_alert_subscriptions_admin_user_id_users_id_fk" FOREIGN KEY ("admin_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_audit_logs" ADD CONSTRAINT "admin_audit_logs_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publish_records" ADD CONSTRAINT "publish_records_owned_account_id_key" UNIQUE("user_id","social_account_id","id");--> statement-breakpoint
ALTER TABLE "video_performance_snapshots" ADD CONSTRAINT "video_snapshot_account_fk" FOREIGN KEY ("user_id","social_account_id","platform") REFERENCES "public"."social_accounts"("user_id","id","platform") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_performance_snapshots" ADD CONSTRAINT "video_snapshot_media_fk" FOREIGN KEY ("user_id","media_file_id") REFERENCES "public"."media_files"("user_id","id") ON DELETE SET NULL ("media_file_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_performance_snapshots" ADD CONSTRAINT "video_snapshot_publish_fk" FOREIGN KEY ("user_id","social_account_id","publish_record_id") REFERENCES "public"."publish_records"("user_id","social_account_id","id") ON DELETE SET NULL ("publish_record_id") ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "admin_alert_event_open_idx" ON "admin_alert_events" USING btree ("admin_user_id","alert_type","subject_key") WHERE "admin_alert_events"."resolved_at" is null;--> statement-breakpoint
CREATE INDEX "admin_alert_event_history_idx" ON "admin_alert_events" USING btree ("admin_user_id","triggered_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "admin_audit_history_idx" ON "admin_audit_logs" USING btree ("created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "admin_audit_actor_idx" ON "admin_audit_logs" USING btree ("actor_user_id","action_type","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "admin_audit_target_idx" ON "admin_audit_logs" USING btree ("target_type","target_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "admin_metric_events_period_idx" ON "admin_metric_events" USING btree ("metric","occurred_at","dimension_key");--> statement-breakpoint
CREATE INDEX "video_snapshot_scope_idx" ON "video_performance_snapshots" USING btree ("user_id","platform","metric_date" DESC NULLS LAST,"social_account_id","platform_video_id");--> statement-breakpoint
CREATE INDEX "video_snapshot_media_idx" ON "video_performance_snapshots" USING btree ("user_id","media_file_id") WHERE "video_performance_snapshots"."media_file_id" is not null;--> statement-breakpoint
CREATE INDEX "video_snapshot_publish_idx" ON "video_performance_snapshots" USING btree ("user_id","social_account_id","publish_record_id") WHERE "video_performance_snapshots"."publish_record_id" is not null;--> statement-breakpoint
UPDATE "social_account_metrics_daily"
SET "collected_at" = CASE WHEN ("created_at" AT TIME ZONE 'UTC')::date = "metric_date"
    THEN "created_at" ELSE "metric_date"::timestamp AT TIME ZONE 'UTC' END,
    "data_status" = CASE WHEN greatest("follower_count", "total_views", "total_likes", "video_count") >= 0
    THEN 'available' ELSE 'platform_unavailable' END,
    "metric_states" = jsonb_build_object(
        'followers', CASE WHEN "follower_count" >= 0 THEN 'available' ELSE 'platform_unavailable' END,
        'views', CASE WHEN "total_views" >= 0 THEN 'available' ELSE 'platform_unavailable' END,
        'likes', CASE WHEN "total_likes" >= 0 THEN 'available' ELSE 'platform_unavailable' END,
        'video_count', CASE WHEN "video_count" >= 0 THEN 'available' ELSE 'platform_unavailable' END),
    "follower_count" = CASE WHEN "follower_count" >= 0 THEN "follower_count" END,
    "total_views" = CASE WHEN "total_views" >= 0 THEN "total_views" END,
    "total_likes" = CASE WHEN "total_likes" >= 0 THEN "total_likes" END,
    "video_count" = CASE WHEN "video_count" >= 0 THEN "video_count" END;
--> statement-breakpoint
ALTER TABLE "social_account_metrics_daily" ADD CONSTRAINT "account_snapshot_status" CHECK ("social_account_metrics_daily"."data_status" in ('available', 'platform_unavailable', 'sync_failed'));--> statement-breakpoint
ALTER TABLE "social_account_metrics_daily" ADD CONSTRAINT "account_snapshot_followers_state" CHECK (coalesce("social_account_metrics_daily"."metric_states"->>'followers' in ('available','platform_unavailable','sync_failed'), false) and (("social_account_metrics_daily"."follower_count" is not null) = ("social_account_metrics_daily"."metric_states"->>'followers' = 'available')) and ("social_account_metrics_daily"."follower_count" is null or ("social_account_metrics_daily"."follower_count" >= 0 and "social_account_metrics_daily"."data_status" = 'available')));--> statement-breakpoint
ALTER TABLE "social_account_metrics_daily" ADD CONSTRAINT "account_snapshot_views_state" CHECK (coalesce("social_account_metrics_daily"."metric_states"->>'views' in ('available','platform_unavailable','sync_failed'), false) and (("social_account_metrics_daily"."total_views" is not null) = ("social_account_metrics_daily"."metric_states"->>'views' = 'available')) and ("social_account_metrics_daily"."total_views" is null or ("social_account_metrics_daily"."total_views" >= 0 and "social_account_metrics_daily"."data_status" = 'available')));--> statement-breakpoint
ALTER TABLE "social_account_metrics_daily" ADD CONSTRAINT "account_snapshot_likes_state" CHECK (coalesce("social_account_metrics_daily"."metric_states"->>'likes' in ('available','platform_unavailable','sync_failed'), false) and (("social_account_metrics_daily"."total_likes" is not null) = ("social_account_metrics_daily"."metric_states"->>'likes' = 'available')) and ("social_account_metrics_daily"."total_likes" is null or ("social_account_metrics_daily"."total_likes" >= 0 and "social_account_metrics_daily"."data_status" = 'available')));--> statement-breakpoint
ALTER TABLE "social_account_metrics_daily" ADD CONSTRAINT "account_snapshot_video_count_state" CHECK (coalesce("social_account_metrics_daily"."metric_states"->>'video_count' in ('available','platform_unavailable','sync_failed'), false) and (("social_account_metrics_daily"."video_count" is not null) = ("social_account_metrics_daily"."metric_states"->>'video_count' = 'available')) and ("social_account_metrics_daily"."video_count" is null or ("social_account_metrics_daily"."video_count" >= 0 and "social_account_metrics_daily"."data_status" = 'available')));--> statement-breakpoint
INSERT INTO admin_metric_events (metric, event_key, dimension_key, occurred_at, value)
SELECT 'registration', id, 'user', created_at, 1 FROM users WHERE role = 'user'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO admin_metric_events (metric, event_key, dimension_key, occurred_at, value)
SELECT 'publish_' || status, id, platform, CASE WHEN status = 'published' THEN coalesce(published_at, updated_at) ELSE updated_at END, 1
FROM publish_records WHERE status IN ('published', 'failed')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
CREATE FUNCTION capture_registration_metric() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.role = 'user' THEN
    INSERT INTO admin_metric_events (metric, event_key, dimension_key, occurred_at, value)
    VALUES ('registration', NEW.id, 'user', NEW.created_at, 1) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER capture_registration_metric AFTER INSERT ON users
FOR EACH ROW EXECUTE FUNCTION capture_registration_metric();
--> statement-breakpoint
CREATE FUNCTION capture_publication_metric() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('published', 'failed') AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    INSERT INTO admin_metric_events (metric, event_key, dimension_key, occurred_at, value)
    VALUES ('publish_' || NEW.status, NEW.id, NEW.platform,
      CASE WHEN NEW.status = 'published' THEN coalesce(NEW.published_at, NEW.updated_at) ELSE NEW.updated_at END, 1)
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER capture_publication_metric AFTER INSERT OR UPDATE OF status ON publish_records
FOR EACH ROW EXECUTE FUNCTION capture_publication_metric();
