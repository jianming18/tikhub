CREATE TABLE "r2_daily_peaks" (
	"node_id" text NOT NULL,
	"period" timestamp with time zone NOT NULL,
	"day" date NOT NULL,
	"peak_bytes" bigint NOT NULL,
	CONSTRAINT "r2_daily_peaks_node_id_period_day_pk" PRIMARY KEY("node_id","period","day")
);
--> statement-breakpoint
ALTER TABLE "storage_nodes" RENAME COLUMN "verified_empty" TO "verified_listing";--> statement-breakpoint
ALTER TABLE "media_files" ADD COLUMN "multipart_started" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "media_files" ADD COLUMN "upload_lease" text;--> statement-breakpoint
ALTER TABLE "media_files" ADD COLUMN "upload_lease_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "r2_upload_holds" ADD COLUMN "issued_steps" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "r2_daily_peaks" ADD CONSTRAINT "r2_daily_peaks_node_id_storage_nodes_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."storage_nodes"("id") ON DELETE cascade ON UPDATE no action;