-- Add unknown operations before taking max(provider, ledger) so reservations cannot mask them.
UPDATE "r2_budgets" AS b
SET "baseline" = least(2147483647, b."baseline"::bigint + n."unclassified_requests")
FROM "storage_nodes" AS n
WHERE b."account_id" = n."account_id" AND b."period" = n."period_start"
  AND n."unclassified_requests" > 0;
--> statement-breakpoint
-- Preserve conservative totals and require fresh samples before allocating again.
UPDATE "storage_nodes" SET
  "object_bytes" = "object_bytes" + coalesce("metadata_bytes", 0),
  "class_a" = CASE WHEN "class_a" IS NOT NULL THEN least(2147483647, "class_a"::bigint + coalesce("unclassified_requests", 0)) END,
  "class_b" = CASE WHEN "class_b" IS NOT NULL THEN least(2147483647, "class_b"::bigint + coalesce("unclassified_requests", 0)) END,
  "sample_at" = NULL, "operations_at" = NULL,
  "next_sync_at" = CASE WHEN "status" = 'disabled' THEN NULL ELSE now() END;
--> statement-breakpoint
ALTER TABLE "storage_nodes" DROP COLUMN "metadata_bytes";--> statement-breakpoint
ALTER TABLE "storage_nodes" DROP COLUMN "unclassified_requests";--> statement-breakpoint
ALTER TABLE "storage_nodes" DROP COLUMN "verified_listing";--> statement-breakpoint
ALTER TABLE "storage_nodes" DROP COLUMN "endpoint";--> statement-breakpoint
ALTER TABLE "storage_nodes" DROP COLUMN "region";