CREATE TABLE "report_export_rate_limits" (
	"user_id" text PRIMARY KEY NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"request_count" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "media_files" ADD COLUMN "thumbnail_size_bytes" bigint;--> statement-breakpoint
ALTER TABLE "report_export_rate_limits" ADD CONSTRAINT "report_export_rate_limits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_files" ADD CONSTRAINT "media_files_thumbnail_size_check" CHECK ("media_files"."thumbnail_size_bytes" is null or ("media_files"."thumbnail_key" is not null and "media_files"."thumbnail_size_bytes" between 1 and 262144));