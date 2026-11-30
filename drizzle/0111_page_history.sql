ALTER TABLE "site_pages" ADD COLUMN "history" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
GRANT UPDATE (history) ON site_pages TO app_tenant;