CREATE TABLE "quote_counters" (
	"tenant_id" uuid NOT NULL,
	"business_id" uuid DEFAULT app_current_business() NOT NULL,
	"year" integer NOT NULL,
	"last" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "quote_counters_business_id_year_pk" PRIMARY KEY("business_id","year")
);
--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"business_id" uuid DEFAULT app_current_business() NOT NULL,
	"number" text NOT NULL,
	"year" integer NOT NULL,
	"sequence" integer NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"valid_until" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"customer_id" uuid,
	"customer_name" text NOT NULL,
	"customer_email" text,
	"customer_address" text,
	"lines" jsonb NOT NULL,
	"total_cents" integer NOT NULL,
	"vat_cents" integer NOT NULL,
	"vat_regime" text NOT NULL,
	"seller" jsonb NOT NULL,
	"footer" text,
	"appointment_id" uuid,
	"document_id" uuid,
	"sent_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"invoice_id" uuid,
	"created_by_user_id" uuid,
	CONSTRAINT "quotes_business_id_key" UNIQUE("business_id","id"),
	CONSTRAINT "quotes_number_key" UNIQUE("business_id","year","sequence"),
	CONSTRAINT "quotes_sequence" CHECK ("quotes"."sequence" >= 1),
	CONSTRAINT "quotes_status" CHECK ("quotes"."status" in ('pending', 'accepted', 'declined', 'invoiced')),
	CONSTRAINT "quotes_valid_until" CHECK ("quotes"."valid_until" ~ '^\d{4}-\d{2}-\d{2}$'),
	CONSTRAINT "quotes_invoiced" CHECK (("quotes"."status" = 'invoiced') = ("quotes"."invoice_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN "quote_prefix" text DEFAULT 'D' NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN "quote_validity_days" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "quote_counters" ADD CONSTRAINT "quote_counters_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_counters" ADD CONSTRAINT "quote_counters_business_fk" FOREIGN KEY ("tenant_id","business_id") REFERENCES "public"."businesses"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_business_fk" FOREIGN KEY ("tenant_id","business_id") REFERENCES "public"."businesses"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_invoice_fk" FOREIGN KEY ("business_id","invoice_id") REFERENCES "public"."invoices"("business_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quotes_business_idx" ON "quotes" USING btree ("tenant_id","business_id","issued_at");--> statement-breakpoint
CREATE INDEX "quotes_customer_idx" ON "quotes" USING btree ("tenant_id","customer_id");--> statement-breakpoint
-- Devis et compteurs : visibles seulement par l'entreprise.
ALTER TABLE quotes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE quotes FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_access ON quotes TO app_platform
  USING (app_current_business() IS NULL OR business_id = app_current_business())
  WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY tenant_isolation ON quotes TO app_tenant
  USING (tenant_id = app_current_tenant()
         AND (app_current_business() IS NULL OR business_id = app_current_business()))
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
CREATE TRIGGER fill_business BEFORE INSERT ON quotes FOR EACH ROW EXECUTE FUNCTION app_fill_business();
--> statement-breakpoint
ALTER TABLE quote_counters ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE quote_counters FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_access ON quote_counters TO app_platform
  USING (app_current_business() IS NULL OR business_id = app_current_business())
  WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY tenant_isolation ON quote_counters TO app_tenant
  USING (tenant_id = app_current_tenant()
         AND (app_current_business() IS NULL OR business_id = app_current_business()))
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
CREATE TRIGGER fill_business BEFORE INSERT ON quote_counters FOR EACH ROW EXECUTE FUNCTION app_fill_business();
--> statement-breakpoint
-- Un devis émis garde son contenu : seuls la réponse, l'envoi, le PDF rangé et la facture se complètent.
CREATE FUNCTION quotes_are_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Seule la suppression complète du site (en cascade) emporte ses devis.
    IF EXISTS (SELECT 1 FROM tenants WHERE id = OLD.tenant_id) THEN
      RAISE EXCEPTION 'quotes : un devis émis ne se supprime pas';
    END IF;
    RETURN OLD;
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'decided_at' - 'invoice_id' - 'document_id' - 'sent_at')
       IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'decided_at' - 'invoice_id' - 'document_id' - 'sent_at')
     OR (OLD.document_id IS NOT NULL AND NEW.document_id IS DISTINCT FROM OLD.document_id)
     OR (OLD.invoice_id IS NOT NULL AND NEW.invoice_id IS DISTINCT FROM OLD.invoice_id) THEN
    RAISE EXCEPTION 'quotes : un devis émis ne se modifie pas';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER quotes_final BEFORE UPDATE OR DELETE ON quotes FOR EACH ROW EXECUTE FUNCTION quotes_are_final();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON quotes TO app_platform;
--> statement-breakpoint
GRANT SELECT, INSERT ON quotes TO app_tenant;
--> statement-breakpoint
-- Seuls la réponse, l'envoi, le PDF rangé et la facture se complètent après l'émission.
GRANT UPDATE (status, decided_at, invoice_id, document_id, sent_at) ON quotes TO app_tenant;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON quote_counters TO app_platform;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON quote_counters TO app_tenant;
--> statement-breakpoint
-- Devis livrés : plus annoncés « Disponible bientôt ».
UPDATE platform_settings SET value = value - 'documentQuotes' WHERE key = 'features_soon';
