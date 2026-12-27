ALTER TABLE "storage_nodes" ADD COLUMN "auto_period" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "last_success_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "object_count" bigint;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "upload_count" bigint;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "free_requests" integer;