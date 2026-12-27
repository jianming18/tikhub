ALTER TABLE "users" ALTER COLUMN "tier_id" DROP NOT NULL;--> statement-breakpoint
UPDATE "users" SET "tier_id" = NULL WHERE "role" = 'admin';--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_role_tier_check" CHECK (("users"."role" = 'admin') = ("users"."tier_id" IS NULL));
