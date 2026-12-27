CREATE TABLE "publish_batches" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "publish_batches_user_id_id_key" UNIQUE("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "publish_records" RENAME COLUMN "quota_date" TO "quota_utc_date";--> statement-breakpoint
DROP INDEX "publish_records_user_quota_date_status_idx";--> statement-breakpoint
ALTER TABLE "publish_records" ALTER COLUMN "title" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "publish_records" ALTER COLUMN "description" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "publish_records" ALTER COLUMN "description" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "publish_records" ALTER COLUMN "tags" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "publish_records" ALTER COLUMN "tags" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "publish_records" ALTER COLUMN "scheduled_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "publish_records" ADD COLUMN "batch_id" text;--> statement-breakpoint
ALTER TABLE "publish_records" ADD COLUMN "caption" text;--> statement-breakpoint
ALTER TABLE "publish_records" ADD COLUMN "hashtags" jsonb;--> statement-breakpoint
ALTER TABLE "publish_records" ADD COLUMN "schedule_time_zone" text;--> statement-breakpoint
ALTER TABLE "publish_records" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "publish_records" ADD COLUMN "retry_of_id" text;--> statement-breakpoint
ALTER TABLE "publish_records" ALTER COLUMN "quota_utc_date" DROP NOT NULL;
--> statement-breakpoint
INSERT INTO "publish_batches" ("id", "user_id", "created_at", "updated_at")
SELECT "id", "user_id", "created_at", "updated_at" FROM "publish_records";
--> statement-breakpoint
UPDATE "publish_records"
SET "batch_id" = "id",
    "quota_utc_date" = CASE WHEN "status" = 'draft' THEN NULL ELSE "quota_utc_date" END;
--> statement-breakpoint
UPDATE "publish_records" AS record
SET "caption" = (
  SELECT coalesce(string_agg(character, '' ORDER BY position), '')
  FROM (
    SELECT character, position,
      sum(CASE WHEN octet_length(character) = 4 THEN 2 ELSE 1 END) OVER (ORDER BY position) AS utf16_length
    FROM regexp_split_to_table(
      concat_ws(' ', nullif(record."title", ''), nullif(record."description", ''), (
        SELECT string_agg('#' || tag, ' ' ORDER BY position)
        FROM jsonb_array_elements_text(record."tags") WITH ORDINALITY AS tags(tag, position)
      )), ''
    ) WITH ORDINALITY AS copy(character, position)
  ) AS measured
  WHERE utf16_length <= 2200
),
"hashtags" = '[]'::jsonb
WHERE "platform" = 'tiktok';
--> statement-breakpoint
ALTER TABLE "publish_batches" ADD CONSTRAINT "publish_batches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "publish_batches_user_updated_idx" ON "publish_batches" USING btree ("user_id","updated_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "publish_records" ADD CONSTRAINT "publish_records_owned_batch_fk" FOREIGN KEY ("user_id","batch_id") REFERENCES "public"."publish_batches"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "publish_records_user_batch_id_idx" ON "publish_records" USING btree ("user_id","batch_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "publish_records_initial_target_idx" ON "publish_records" USING btree ("batch_id","media_file_id","social_account_id") WHERE "publish_records"."retry_of_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "publish_records_retry_of_idx" ON "publish_records" USING btree ("retry_of_id") WHERE "publish_records"."retry_of_id" is not null;--> statement-breakpoint
CREATE INDEX "publish_records_draft_list_idx" ON "publish_records" USING btree ("user_id","updated_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "publish_records"."status" = 'draft';--> statement-breakpoint
CREATE INDEX "publish_records_user_quota_date_status_idx" ON "publish_records" USING btree ("user_id","quota_utc_date","status");--> statement-breakpoint
ALTER TABLE "publish_records" ADD CONSTRAINT "publish_records_retry_scope_key" UNIQUE("id","user_id","batch_id","media_file_id","social_account_id");--> statement-breakpoint
ALTER TABLE "publish_records" ADD CONSTRAINT "publish_records_retry_scope_fk" FOREIGN KEY ("retry_of_id","user_id","batch_id","media_file_id","social_account_id") REFERENCES "public"."publish_records"("id","user_id","batch_id","media_file_id","social_account_id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "publish_records" ADD CONSTRAINT "publish_records_retry_batch_check" CHECK ("publish_records"."retry_of_id" is null or "publish_records"."batch_id" is not null);--> statement-breakpoint
ALTER TABLE "publish_records" ADD CONSTRAINT "publish_records_quota_utc_date_check" CHECK (
      ("publish_records"."status" = 'draft' and "publish_records"."quota_utc_date" is null)
      or ("publish_records"."status" <> 'draft' and "publish_records"."scheduled_at" is not null
        and "publish_records"."quota_utc_date" is not null
        and "publish_records"."quota_utc_date" = ("publish_records"."scheduled_at" at time zone 'UTC')::date)
    );
--> statement-breakpoint
CREATE FUNCTION "increment_publish_target_version"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.version := OLD.version + 1;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "publish_target_version"
BEFORE UPDATE ON "publish_records"
FOR EACH ROW EXECUTE FUNCTION "increment_publish_target_version"();
