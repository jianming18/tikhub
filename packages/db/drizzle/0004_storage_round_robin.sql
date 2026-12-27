ALTER TABLE "media_files" ADD COLUMN "cleanup_accounting_generation" bigint;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "capacity_limit_bytes" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "used_bytes" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "last_selected_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "accounting_generation" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "storage_nodes" DROP COLUMN "weight";--> statement-breakpoint
UPDATE "storage_nodes" AS node
SET "used_bytes" = totals.bytes
FROM (
  SELECT "storage_node_id", SUM("size_bytes") AS bytes
  FROM "media_files"
  WHERE "status" = 'ready'
  GROUP BY "storage_node_id"
) AS totals
WHERE node."id" = totals."storage_node_id";
