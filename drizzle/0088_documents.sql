CREATE TYPE "public"."document_source" AS ENUM('upload', 'scan', 'generated');--> statement-breakpoint
CREATE TABLE "document_categories" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"business_id" uuid DEFAULT app_current_business() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_categories_business_id_key" UNIQUE("business_id","id"),
	CONSTRAINT "document_categories_tenant_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "document_categories_name" CHECK (length("document_categories"."name") between 1 and 60)
);
--> statement-breakpoint
CREATE TABLE "document_events" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"business_id" uuid DEFAULT app_current_business() NOT NULL,
	"document_id" uuid,
	"document_title" text NOT NULL,
	"action" text NOT NULL,
	"actor_user_id" uuid,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_versions" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"business_id" uuid DEFAULT app_current_business() NOT NULL,
	"document_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"storage_key" text NOT NULL,
	"mime_type" text NOT NULL,
	"bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"key_id" text NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_versions_number_key" UNIQUE("document_id","number"),
	CONSTRAINT "document_versions_number" CHECK ("document_versions"."number" >= 1)
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"business_id" uuid DEFAULT app_current_business() NOT NULL,
	"title" text NOT NULL,
	"category_id" uuid,
	"customer_id" uuid,
	"source" "document_source" DEFAULT 'upload' NOT NULL,
	"current_version_id" uuid,
	"mime_type" text NOT NULL,
	"bytes" bigint NOT NULL,
	"page_count" integer,
	"original_name" text,
	"created_by_user_id" uuid,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documents_business_id_key" UNIQUE("business_id","id"),
	CONSTRAINT "documents_tenant_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "documents_title" CHECK (length("documents"."title") between 1 and 200),
	CONSTRAINT "documents_bytes" CHECK ("documents"."bytes" >= 0)
);
--> statement-breakpoint
ALTER TABLE "document_categories" ADD CONSTRAINT "document_categories_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_categories" ADD CONSTRAINT "document_categories_business_fk" FOREIGN KEY ("tenant_id","business_id") REFERENCES "public"."businesses"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_events" ADD CONSTRAINT "document_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_events" ADD CONSTRAINT "document_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_events" ADD CONSTRAINT "document_events_business_fk" FOREIGN KEY ("tenant_id","business_id") REFERENCES "public"."businesses"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_business_fk" FOREIGN KEY ("tenant_id","business_id") REFERENCES "public"."businesses"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_document_fk" FOREIGN KEY ("business_id","document_id") REFERENCES "public"."documents"("business_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_business_fk" FOREIGN KEY ("tenant_id","business_id") REFERENCES "public"."businesses"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_category_fk" FOREIGN KEY ("business_id","category_id") REFERENCES "public"."document_categories"("business_id","id") ON DELETE SET NULL ("category_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_customer_fk" FOREIGN KEY ("business_id","customer_id") REFERENCES "public"."customers"("business_id","id") ON DELETE SET NULL ("customer_id") ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_categories_business_idx" ON "document_categories" USING btree ("tenant_id","business_id","sort_order");--> statement-breakpoint
CREATE INDEX "document_events_document_idx" ON "document_events" USING btree ("tenant_id","document_id","created_at");--> statement-breakpoint
CREATE INDEX "document_events_business_idx" ON "document_events" USING btree ("tenant_id","business_id","created_at");--> statement-breakpoint
CREATE INDEX "documents_business_idx" ON "documents" USING btree ("tenant_id","business_id","created_at");--> statement-breakpoint
CREATE INDEX "documents_customer_idx" ON "documents" USING btree ("tenant_id","customer_id");
--> statement-breakpoint
-- ─── Documents : privés, visibles seulement par l'entreprise qui les a créés ───
ALTER TABLE document_categories ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE document_categories FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_access ON document_categories TO app_platform
  USING (app_current_business() IS NULL OR business_id = app_current_business())
  WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY tenant_isolation ON document_categories TO app_tenant
  USING (tenant_id = app_current_tenant()
         AND (app_current_business() IS NULL OR business_id = app_current_business()))
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
CREATE TRIGGER fill_business BEFORE INSERT ON document_categories FOR EACH ROW EXECUTE FUNCTION app_fill_business();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON document_categories TO app_platform;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON document_categories TO app_tenant;
--> statement-breakpoint
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE documents FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_access ON documents TO app_platform
  USING (app_current_business() IS NULL OR business_id = app_current_business())
  WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY tenant_isolation ON documents TO app_tenant
  USING (tenant_id = app_current_tenant()
         AND (app_current_business() IS NULL OR business_id = app_current_business()))
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
CREATE TRIGGER fill_business BEFORE INSERT ON documents FOR EACH ROW EXECUTE FUNCTION app_fill_business();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON documents TO app_platform;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON documents TO app_tenant;
--> statement-breakpoint
ALTER TABLE document_versions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE document_versions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_access ON document_versions TO app_platform
  USING (app_current_business() IS NULL OR business_id = app_current_business())
  WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY tenant_isolation ON document_versions TO app_tenant
  USING (tenant_id = app_current_tenant()
         AND (app_current_business() IS NULL OR business_id = app_current_business()))
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
CREATE TRIGGER fill_business BEFORE INSERT ON document_versions FOR EACH ROW EXECUTE FUNCTION app_fill_business();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON document_versions TO app_platform;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON document_versions TO app_tenant;
--> statement-breakpoint
ALTER TABLE document_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE document_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_access ON document_events TO app_platform
  USING (app_current_business() IS NULL OR business_id = app_current_business())
  WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY tenant_isolation ON document_events TO app_tenant
  USING (tenant_id = app_current_tenant()
         AND (app_current_business() IS NULL OR business_id = app_current_business()))
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
CREATE TRIGGER fill_business BEFORE INSERT ON document_events FOR EACH ROW EXECUTE FUNCTION app_fill_business();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON document_events TO app_platform;
--> statement-breakpoint
GRANT SELECT, INSERT ON document_events TO app_tenant;
--> statement-breakpoint
-- Packs : rubrique Documents dès le Starter (documents et stockage limités, illimités en Business).
UPDATE plans SET features = features || '{"documents": true}'::jsonb,
  limits = limits || '{"documents": 200, "documentStorageMb": 1024}'::jsonb WHERE code = 'starter';
--> statement-breakpoint
UPDATE plans SET features = features || '{"documents": true}'::jsonb,
  limits = limits || '{"documents": 1000, "documentStorageMb": 5120}'::jsonb WHERE code = 'pro';
--> statement-breakpoint
UPDATE plans SET features = features || '{"documents": true}'::jsonb,
  limits = limits || '{"documents": null, "documentStorageMb": 20480}'::jsonb WHERE code = 'business';
--> statement-breakpoint
-- Limites du pack comptées pour tout le site (toutes entreprises), même quand la transaction
-- ne voit que les documents d'une entreprise : nombre de documents (corbeille comprise) et
-- poids de toutes les versions stockées.
CREATE OR REPLACE FUNCTION app_document_usage(p_tenant uuid) RETURNS TABLE (documents integer, bytes bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (SELECT count(*)::int FROM documents WHERE tenant_id = p_tenant),
         (SELECT coalesce(sum(bytes), 0)::bigint FROM document_versions WHERE tenant_id = p_tenant)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_document_usage(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_document_usage(uuid) TO app_tenant, app_platform;
