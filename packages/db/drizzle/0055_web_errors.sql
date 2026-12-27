CREATE TABLE "web_errors" (
	"id" text PRIMARY KEY NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"label" text NOT NULL,
	"target" text NOT NULL,
	"level" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX "web_errors_period_idx" ON "web_errors" USING btree ("occurred_at","id");