CREATE TYPE "public"."deposit_scope" AS ENUM('all', 'often_absent');--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN "deposit_scope" "deposit_scope" DEFAULT 'all' NOT NULL;