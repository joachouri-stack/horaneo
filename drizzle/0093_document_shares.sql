CREATE TABLE "document_shares" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"business_id" uuid DEFAULT app_current_business() NOT NULL,
	"document_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"password_hash" text,
	"restrict" boolean DEFAULT false NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	"downloads" integer DEFAULT 0 NOT NULL,
	"last_access_at" timestamp with time zone,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "encrypted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "document_shares" ADD CONSTRAINT "document_shares_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_shares" ADD CONSTRAINT "document_shares_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_shares" ADD CONSTRAINT "document_shares_business_fk" FOREIGN KEY ("tenant_id","business_id") REFERENCES "public"."businesses"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_shares" ADD CONSTRAINT "document_shares_document_fk" FOREIGN KEY ("business_id","document_id") REFERENCES "public"."documents"("business_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_shares_document_idx" ON "document_shares" USING btree ("tenant_id","document_id");--> statement-breakpoint
-- Liens de partage : visibles seulement par l'entreprise du document.
ALTER TABLE document_shares ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE document_shares FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_access ON document_shares TO app_platform
  USING (app_current_business() IS NULL OR business_id = app_current_business())
  WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY tenant_isolation ON document_shares TO app_tenant
  USING (tenant_id = app_current_tenant()
         AND (app_current_business() IS NULL OR business_id = app_current_business()))
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
CREATE TRIGGER fill_business BEFORE INSERT ON document_shares FOR EACH ROW EXECUTE FUNCTION app_fill_business();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON document_shares TO app_platform;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON document_shares TO app_tenant;
--> statement-breakpoint
-- PDF protégé par mot de passe (et liens de partage avec mot de passe) : packs Pro et Business.
UPDATE plans SET features = features || '{"documentProtection": true}'::jsonb WHERE code IN ('pro', 'business');
