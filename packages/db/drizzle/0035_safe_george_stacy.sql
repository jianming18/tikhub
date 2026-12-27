ALTER TABLE "storage_nodes" ADD COLUMN "unclassified_requests" integer;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "verified_empty" boolean DEFAULT false NOT NULL;