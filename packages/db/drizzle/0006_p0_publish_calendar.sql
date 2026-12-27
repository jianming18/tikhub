CREATE INDEX "publish_records_calendar_idx" ON "publish_records" USING btree ("user_id","scheduled_at","id") WHERE "publish_records"."status" <> 'draft';
