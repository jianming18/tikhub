CREATE TABLE "tour_assets" (
	"id" text PRIMARY KEY NOT NULL,
	"storage_node_id" text NOT NULL,
	"mime" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"expires_at" timestamp with time zone,
	"retired" boolean DEFAULT false NOT NULL,
	CONSTRAINT "tour_assets_size" CHECK ("tour_assets"."size_bytes" > 0)
);
--> statement-breakpoint
ALTER TABLE "tour_assets" ADD CONSTRAINT "tour_assets_storage_node_id_storage_nodes_id_fk" FOREIGN KEY ("storage_node_id") REFERENCES "public"."storage_nodes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tour_assets_expiry" ON "tour_assets" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "tour_assets_node" ON "tour_assets" USING btree ("storage_node_id");