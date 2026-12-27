CREATE TABLE "r2_upload_holds" (
	"file_id" text PRIMARY KEY NOT NULL,
	"node_id" text NOT NULL,
	"period" timestamp with time zone NOT NULL,
	"remaining_a" integer NOT NULL,
	"remaining_b" integer NOT NULL,
	CONSTRAINT "r2_nonnegative_hold" CHECK ("r2_upload_holds"."remaining_a">=0 and "r2_upload_holds"."remaining_b">=0)
);
--> statement-breakpoint
ALTER TABLE "r2_upload_holds" ADD CONSTRAINT "r2_upload_holds_file_id_media_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."media_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "r2_upload_holds" ADD CONSTRAINT "r2_upload_holds_node_id_storage_nodes_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."storage_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "r2_holds_period" ON "r2_upload_holds" USING btree ("node_id","period");