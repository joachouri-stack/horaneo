CREATE TYPE "public"."consent_source" AS ENUM('booking', 'manager', 'admin', 'import', 'offers_link', 'unsubscribe', 'bounce', 'complaint');--> statement-breakpoint
CREATE TABLE "customer_consent_events" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"business_id" uuid DEFAULT app_current_business() NOT NULL,
	"customer_id" uuid NOT NULL,
	"granted" boolean NOT NULL,
	"source" "consent_source" NOT NULL,
	"recorded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customer_consent_events" ADD CONSTRAINT "customer_consent_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_consent_events" ADD CONSTRAINT "customer_consent_events_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_consent_events" ADD CONSTRAINT "customer_consent_events_business_fk" FOREIGN KEY ("tenant_id","business_id") REFERENCES "public"."businesses"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_consent_events" ADD CONSTRAINT "customer_consent_events_customer_fk" FOREIGN KEY ("business_id","customer_id") REFERENCES "public"."customers"("business_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_consent_events_customer_idx" ON "customer_consent_events" USING btree ("tenant_id","customer_id","created_at");--> statement-breakpoint
ALTER TABLE customer_consent_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE customer_consent_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_access ON customer_consent_events TO app_platform
  USING (app_current_business() IS NULL OR business_id = app_current_business())
  WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY tenant_isolation ON customer_consent_events TO app_tenant
  USING (tenant_id = app_current_tenant()
         AND (app_current_business() IS NULL OR business_id = app_current_business()))
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
CREATE TRIGGER fill_business BEFORE INSERT ON customer_consent_events FOR EACH ROW EXECUTE FUNCTION app_fill_business();
--> statement-breakpoint
-- Historique de preuve : on ajoute des lignes, on ne les modifie ni ne les efface (la suppression
-- de la fiche ou de l'établissement les emporte par cascade).
GRANT SELECT, INSERT ON customer_consent_events TO app_platform;
--> statement-breakpoint
GRANT SELECT, INSERT ON customer_consent_events TO app_tenant;
--> statement-breakpoint
-- Seule modification permise : rattacher l'historique à la fiche gardée quand deux fiches sont
-- fusionnées (par le rôle plateforme, comme l'historique de fidélité).
GRANT UPDATE (customer_id) ON customer_consent_events TO app_platform;
