ALTER TABLE "media_files" DROP CONSTRAINT "media_files_storage_node_id_storage_nodes_id_fk";
--> statement-breakpoint
ALTER TABLE "media_files" ALTER COLUMN "storage_node_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "media_files" ADD CONSTRAINT "media_files_storage_node_id_storage_nodes_id_fk" FOREIGN KEY ("storage_node_id") REFERENCES "public"."storage_nodes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_files" ADD CONSTRAINT "media_files_live_node_check" CHECK ("media_files"."storage_node_id" is not null or "media_files"."status" = 'deleted');