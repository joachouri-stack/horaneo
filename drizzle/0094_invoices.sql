CREATE TYPE "public"."invoice_kind" AS ENUM('invoice', 'credit_note');--> statement-breakpoint
CREATE TABLE "invoice_counters" (
	"tenant_id" uuid NOT NULL,
	"business_id" uuid DEFAULT app_current_business() NOT NULL,
	"kind" "invoice_kind" NOT NULL,
	"year" integer NOT NULL,
	"last" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "invoice_counters_business_id_kind_year_pk" PRIMARY KEY("business_id","kind","year")
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"business_id" uuid DEFAULT app_current_business() NOT NULL,
	"kind" "invoice_kind" NOT NULL,
	"number" text NOT NULL,
	"year" integer NOT NULL,
	"sequence" integer NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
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
	"shop_order_id" uuid,
	"credit_of_id" uuid,
	"reason" text,
	"document_id" uuid,
	"sent_at" timestamp with time zone,
	"created_by_user_id" uuid,
	CONSTRAINT "invoices_business_id_key" UNIQUE("business_id","id"),
	CONSTRAINT "invoices_number_key" UNIQUE("business_id","kind","year","sequence"),
	CONSTRAINT "invoices_sequence" CHECK ("invoices"."sequence" >= 1),
	CONSTRAINT "invoices_credit" CHECK (("invoices"."kind" = 'credit_note') = ("invoices"."credit_of_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN "invoice_vat_regime" text;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN "invoice_vat_rate" integer DEFAULT 2000 NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN "invoice_prefix" text DEFAULT 'F' NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN "credit_note_prefix" text DEFAULT 'A' NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN "invoice_footer" text;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN "invoice_auto_attended" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN "invoice_auto_shop" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN "invoice_auto_send" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice_counters" ADD CONSTRAINT "invoice_counters_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_counters" ADD CONSTRAINT "invoice_counters_business_fk" FOREIGN KEY ("tenant_id","business_id") REFERENCES "public"."businesses"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_business_fk" FOREIGN KEY ("tenant_id","business_id") REFERENCES "public"."businesses"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_credit_of_fk" FOREIGN KEY ("business_id","credit_of_id") REFERENCES "public"."invoices"("business_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_one_credit_key" ON "invoices" USING btree ("credit_of_id") WHERE "invoices"."credit_of_id" is not null;--> statement-breakpoint
CREATE INDEX "invoices_business_idx" ON "invoices" USING btree ("tenant_id","business_id","issued_at");--> statement-breakpoint
CREATE INDEX "invoices_customer_idx" ON "invoices" USING btree ("tenant_id","customer_id");--> statement-breakpoint
CREATE INDEX "invoices_appointment_idx" ON "invoices" USING btree ("appointment_id");--> statement-breakpoint
CREATE INDEX "invoices_shop_order_idx" ON "invoices" USING btree ("shop_order_id");--> statement-breakpoint
-- Factures, avoirs et compteurs : visibles seulement par l'entreprise.
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE invoices FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_access ON invoices TO app_platform
  USING (app_current_business() IS NULL OR business_id = app_current_business())
  WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY tenant_isolation ON invoices TO app_tenant
  USING (tenant_id = app_current_tenant()
         AND (app_current_business() IS NULL OR business_id = app_current_business()))
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
CREATE TRIGGER fill_business BEFORE INSERT ON invoices FOR EACH ROW EXECUTE FUNCTION app_fill_business();
--> statement-breakpoint
ALTER TABLE invoice_counters ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE invoice_counters FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_access ON invoice_counters TO app_platform
  USING (app_current_business() IS NULL OR business_id = app_current_business())
  WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY tenant_isolation ON invoice_counters TO app_tenant
  USING (tenant_id = app_current_tenant()
         AND (app_current_business() IS NULL OR business_id = app_current_business()))
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
CREATE TRIGGER fill_business BEFORE INSERT ON invoice_counters FOR EACH ROW EXECUTE FUNCTION app_fill_business();
--> statement-breakpoint
-- Une facture émise ne change plus : seuls le PDF rangé et la date d'envoi se complètent.
CREATE FUNCTION invoices_are_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Seule la suppression complète du site (en cascade) emporte ses factures.
    IF EXISTS (SELECT 1 FROM tenants WHERE id = OLD.tenant_id) THEN
      RAISE EXCEPTION 'invoices : une facture émise ne se supprime pas';
    END IF;
    RETURN OLD;
  END IF;
  IF (to_jsonb(NEW) - 'document_id' - 'sent_at') IS DISTINCT FROM (to_jsonb(OLD) - 'document_id' - 'sent_at')
     OR (OLD.document_id IS NOT NULL AND NEW.document_id IS DISTINCT FROM OLD.document_id) THEN
    RAISE EXCEPTION 'invoices : une facture émise ne se modifie pas';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER invoices_final BEFORE UPDATE OR DELETE ON invoices FOR EACH ROW EXECUTE FUNCTION invoices_are_final();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON invoices TO app_platform;
--> statement-breakpoint
GRANT SELECT, INSERT ON invoices TO app_tenant;
--> statement-breakpoint
-- Seuls le PDF rangé et la date d'envoi se complètent après l'émission.
GRANT UPDATE (document_id, sent_at) ON invoices TO app_tenant;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON invoice_counters TO app_platform;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON invoice_counters TO app_tenant;
--> statement-breakpoint
-- Factures et avoirs : packs Pro et Business.
UPDATE plans SET features = features || '{"documentInvoicing": true}'::jsonb WHERE code IN ('pro', 'business');
