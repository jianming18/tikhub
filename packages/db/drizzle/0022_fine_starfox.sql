CREATE TABLE "task_executions" (
	"job_id" text NOT NULL,
	"delivery_id" uuid NOT NULL,
	"worker_id" text NOT NULL,
	"attempt" integer NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"result" text,
	"error" text,
	CONSTRAINT "task_executions_job_id_delivery_id_pk" PRIMARY KEY("job_id","delivery_id")
);
--> statement-breakpoint
ALTER TABLE "report_export_rate_limits" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "report_export_rate_limits" CASCADE;--> statement-breakpoint
ALTER TABLE "jobs" RENAME TO "task_outbox";--> statement-breakpoint
ALTER TABLE "task_outbox" DROP CONSTRAINT "jobs_type_check";--> statement-breakpoint
ALTER TABLE "task_outbox" DROP CONSTRAINT "jobs_status_check";--> statement-breakpoint
DROP INDEX "jobs_poll_idx";--> statement-breakpoint
DROP INDEX "jobs_lease_idx";--> statement-breakpoint
DROP INDEX "jobs_active_dedupe_idx";--> statement-breakpoint
ALTER TABLE "task_outbox" ADD COLUMN "delivery_id" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "task_outbox" ADD COLUMN "dispatch_after" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "task_outbox" ADD COLUMN "dispatched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "task_outbox" ADD COLUMN "dispatch_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "task_outbox" ADD COLUMN "dispatch_owner" text;--> statement-breakpoint
ALTER TABLE "task_executions" ADD CONSTRAINT "task_executions_job_id_task_outbox_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."task_outbox"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "task_executions_active_idx" ON "task_executions" USING btree ("job_id") WHERE "task_executions"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "jobs_dispatch_idx" ON "task_outbox" USING btree ("dispatch_after","id") WHERE "task_outbox"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "jobs_poll_idx" ON "task_outbox" USING btree ("type","run_at") WHERE "task_outbox"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "jobs_lease_idx" ON "task_outbox" USING btree ("locked_until") WHERE "task_outbox"."status" = 'running';--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_active_dedupe_idx" ON "task_outbox" USING btree ("dedupe_key") WHERE "task_outbox"."status" in ('queued', 'running') and "task_outbox"."dedupe_key" is not null;--> statement-breakpoint
ALTER TABLE "task_outbox" ADD CONSTRAINT "jobs_type_check" CHECK ("task_outbox"."type" in ('publish_video', 'poll_publish_status', 'set_youtube_cover', 'sync_account', 'cleanup_object', 'send_notification', 'inspect_media'));--> statement-breakpoint
ALTER TABLE "task_outbox" ADD CONSTRAINT "jobs_status_check" CHECK ("task_outbox"."status" in ('queued', 'running', 'succeeded', 'failed', 'cancelled'));