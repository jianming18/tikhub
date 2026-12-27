ALTER TABLE "r2_budgets" RENAME COLUMN "node_id" TO "account_id";--> statement-breakpoint
ALTER TABLE "r2_budgets" DROP CONSTRAINT "r2_budgets_node_id_storage_nodes_id_fk";
--> statement-breakpoint
ALTER TABLE "r2_budgets" DROP CONSTRAINT "r2_budgets_node_id_period_kind_pk";--> statement-breakpoint
-- Keep already charged attempts when the node is disconnected and later re-added.
UPDATE "r2_budgets" AS b SET "account_id" = n."account_id"
FROM "storage_nodes" AS n WHERE b."account_id" = n."id";--> statement-breakpoint
ALTER TABLE "r2_budgets" ADD CONSTRAINT "r2_budgets_account_id_period_kind_pk" PRIMARY KEY("account_id","period","kind");