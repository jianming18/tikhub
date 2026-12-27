CREATE TABLE "media_file_tags" (
	"user_id" text NOT NULL,
	"media_file_id" text NOT NULL,
	"tag_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_file_tags_user_id_media_file_id_tag_id_pk" PRIMARY KEY("user_id","media_file_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "account_groups" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_groups_user_id_key" UNIQUE("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "media_folders" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_folders_user_id_key" UNIQUE("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "media_tags" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_tags_user_id_key" UNIQUE("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "media_files" ALTER COLUMN "duration_seconds" SET DATA TYPE numeric(12, 3);--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "group_id" text;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "alias" text;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "preferred_language" text;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "target_region" text;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "timezone" text;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "default_publish_schedule" jsonb;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "granted_scopes" jsonb;--> statement-breakpoint
ALTER TABLE "media_files" ADD COLUMN "folder_id" text;--> statement-breakpoint
ALTER TABLE "media_files" ADD COLUMN "is_favorite" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "media_files" ADD COLUMN "width" integer;--> statement-breakpoint
ALTER TABLE "media_files" ADD COLUMN "height" integer;--> statement-breakpoint
ALTER TABLE "media_files" ADD COLUMN "thumbnail_key" text;--> statement-breakpoint
ALTER TABLE "media_files" ADD COLUMN "metadata_status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "media_files" ADD CONSTRAINT "media_files_user_id_key" UNIQUE("user_id","id");--> statement-breakpoint
ALTER TABLE "media_file_tags" ADD CONSTRAINT "media_file_tags_owned_media_fk" FOREIGN KEY ("user_id","media_file_id") REFERENCES "public"."media_files"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_file_tags" ADD CONSTRAINT "media_file_tags_owned_tag_fk" FOREIGN KEY ("user_id","tag_id") REFERENCES "public"."media_tags"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_groups" ADD CONSTRAINT "account_groups_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_folders" ADD CONSTRAINT "media_folders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_tags" ADD CONSTRAINT "media_tags_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_file_tags_tag_idx" ON "media_file_tags" USING btree ("user_id","tag_id","media_file_id");--> statement-breakpoint
CREATE UNIQUE INDEX "account_groups_user_name_idx" ON "account_groups" USING btree ("user_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "media_folders_user_name_idx" ON "media_folders" USING btree ("user_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "media_tags_user_name_idx" ON "media_tags" USING btree ("user_id",lower("name"));--> statement-breakpoint
ALTER TABLE "social_accounts" ADD CONSTRAINT "social_accounts_owned_group_fk" FOREIGN KEY ("user_id","group_id") REFERENCES "public"."account_groups"("user_id","id") ON DELETE set null ("group_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_files" ADD CONSTRAINT "media_files_owned_folder_fk" FOREIGN KEY ("user_id","folder_id") REFERENCES "public"."media_folders"("user_id","id") ON DELETE set null ("folder_id") ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "publish_records_media_account_idx" ON "publish_records" USING btree ("user_id","media_file_id","social_account_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "social_accounts_user_group_idx" ON "social_accounts" USING btree ("user_id","group_id","id");--> statement-breakpoint
CREATE INDEX "media_files_user_folder_idx" ON "media_files" USING btree ("user_id","folder_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "media_files_user_favorite_idx" ON "media_files" USING btree ("user_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "media_files"."is_favorite";--> statement-breakpoint
ALTER TABLE "social_accounts" ADD CONSTRAINT "social_accounts_user_id_platform_key" UNIQUE("user_id","id","platform");--> statement-breakpoint
ALTER TABLE "social_accounts" ADD CONSTRAINT "social_accounts_schedule_timezone_check" CHECK ("social_accounts"."default_publish_schedule" is null or "social_accounts"."timezone" is not null);--> statement-breakpoint
ALTER TABLE "media_files" ADD CONSTRAINT "media_files_metadata_status_check" CHECK ("media_files"."metadata_status" in ('pending', 'ready', 'unavailable', 'failed'));--> statement-breakpoint
UPDATE "media_files" SET "duration_seconds" = NULL WHERE "duration_seconds" <= 0;--> statement-breakpoint
ALTER TABLE "media_files" ADD CONSTRAINT "media_files_duration_check" CHECK ("media_files"."duration_seconds" > 0);--> statement-breakpoint
ALTER TABLE "media_files" ADD CONSTRAINT "media_files_dimensions_check" CHECK (("media_files"."width" is null and "media_files"."height" is null) or ("media_files"."width" is not null and "media_files"."height" is not null and "media_files"."width" > 0 and "media_files"."height" > 0));
--> statement-breakpoint
-- Media survive user removal until object cleanup finishes. Drop classification before detaching the owner.
CREATE FUNCTION clear_detached_media_organization() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM public.media_file_tags WHERE user_id = OLD.user_id AND media_file_id = OLD.id;
  NEW.folder_id := NULL;
  NEW.is_favorite := false;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER media_files_clear_detached_organization
BEFORE UPDATE OF user_id ON media_files
FOR EACH ROW WHEN (OLD.user_id IS DISTINCT FROM NEW.user_id)
EXECUTE FUNCTION clear_detached_media_organization();
