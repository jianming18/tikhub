CREATE TABLE "r2_budgets" (
	"node_id" text NOT NULL,
	"period" timestamp with time zone NOT NULL,
	"kind" text NOT NULL,
	"baseline" integer NOT NULL,
	"reserved" integer DEFAULT 0 NOT NULL,
	"consumed" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "r2_budgets_node_id_period_kind_pk" PRIMARY KEY("node_id","period","kind")
);
--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "account_id" text NOT NULL;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "analytics_encrypted" text NOT NULL;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "config_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "period_start" timestamp with time zone NOT NULL;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "period_end" timestamp with time zone NOT NULL;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "object_bytes" bigint;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "metadata_bytes" bigint;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "class_a" integer;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "class_b" integer;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "sample_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "operations_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "next_sync_at" timestamp with time zone DEFAULT now();--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "failures" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD COLUMN "sync_error" text;--> statement-breakpoint
ALTER TABLE "r2_budgets" ADD CONSTRAINT "r2_budgets_node_id_storage_nodes_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."storage_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "storage_sync_due" ON "storage_nodes" USING btree ("next_sync_at");--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD CONSTRAINT "storage_nodes_account_id_unique" UNIQUE("account_id");--> statement-breakpoint
ALTER TABLE "storage_nodes" ADD CONSTRAINT "storage_period" CHECK ("storage_nodes"."period_start"<"storage_nodes"."period_end");