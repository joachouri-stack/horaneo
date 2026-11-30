ALTER TABLE "document_categories" ADD COLUMN "color" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "starred_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "document_categories" ADD CONSTRAINT "document_categories_color" CHECK ("document_categories"."color" ~ '^#[0-9a-f]{6}$');