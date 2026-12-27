CREATE TABLE "youtube_subscriptions" (
	"social_account_id" text PRIMARY KEY NOT NULL,
	"callback_id" text NOT NULL,
	"channel_id" text NOT NULL,
	"origin" text NOT NULL,
	"secret_encrypted" text NOT NULL,
	"next_attempt_at" timestamp with time zone NOT NULL,
	"pending_until" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"last_received_at" timestamp with time zone,
	"last_entry_at" timestamp with time zone,
	CONSTRAINT "youtube_subscriptions_callback_id_unique" UNIQUE("callback_id")
);
--> statement-breakpoint
ALTER TABLE "youtube_subscriptions" ADD CONSTRAINT "youtube_subscriptions_social_account_id_social_accounts_id_fk" FOREIGN KEY ("social_account_id") REFERENCES "public"."social_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "youtube_subscription_due_idx" ON "youtube_subscriptions" USING btree ("next_attempt_at");