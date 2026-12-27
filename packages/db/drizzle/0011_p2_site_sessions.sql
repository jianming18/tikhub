CREATE INDEX "sessions_user_activity_idx" ON "sessions" USING btree ("user_id","updated_at" DESC NULLS LAST,"id" DESC NULLS LAST);
--> statement-breakpoint
ALTER TABLE "system_settings" ADD CONSTRAINT "system_settings_site_availability_no_secrets" CHECK ("system_settings"."key" <> 'site_availability' OR "system_settings"."secrets_encrypted" IS NULL);
