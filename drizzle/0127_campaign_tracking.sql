ALTER TABLE "tenants" ADD COLUMN "campaigns_suspended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "campaigns_suspended_reason" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "flagged_at" timestamp with time zone;