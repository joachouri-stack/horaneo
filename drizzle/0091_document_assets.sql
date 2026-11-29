CREATE TYPE "public"."document_asset_kind" AS ENUM('stamp', 'signature');--> statement-breakpoint
CREATE TABLE "document_assets" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"business_id" uuid DEFAULT app_current_business() NOT NULL,
	"kind" "document_asset_kind" NOT NULL,
	"user_id" uuid,
	"name" text NOT NULL,
	"storage_key" text NOT NULL,
	"key_id" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"bytes" integer NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_assets_name" CHECK (length("document_assets"."name") between 1 and 60),
	CONSTRAINT "document_assets_owner" CHECK ("document_assets"."kind" <> 'signature' or "document_assets"."user_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "document_assets" ADD CONSTRAINT "document_assets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_assets" ADD CONSTRAINT "document_assets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_assets" ADD CONSTRAINT "document_assets_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_assets" ADD CONSTRAINT "document_assets_business_fk" FOREIGN KEY ("tenant_id","business_id") REFERENCES "public"."businesses"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_assets_business_idx" ON "document_assets" USING btree ("tenant_id","business_id","kind");--> statement-breakpoint
-- Tampons et signatures : privés, visibles seulement par l'entreprise qui les a créés.
ALTER TABLE document_assets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE document_assets FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_access ON document_assets TO app_platform
  USING (app_current_business() IS NULL OR business_id = app_current_business())
  WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY tenant_isolation ON document_assets TO app_tenant
  USING (tenant_id = app_current_tenant()
         AND (app_current_business() IS NULL OR business_id = app_current_business()))
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
CREATE TRIGGER fill_business BEFORE INSERT ON document_assets FOR EACH ROW EXECUTE FUNCTION app_fill_business();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON document_assets TO app_platform;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON document_assets TO app_tenant;
--> statement-breakpoint
-- Tampon électronique : pack Business.
UPDATE plans SET features = features || '{"documentStamps": true}'::jsonb WHERE code = 'business';
