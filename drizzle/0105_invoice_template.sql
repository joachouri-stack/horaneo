ALTER TABLE "quotes" DROP CONSTRAINT "quotes_status";--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN "invoice_logo_key" text;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "replaced_by_id" uuid;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_replaced_by_fk" FOREIGN KEY ("business_id","replaced_by_id") REFERENCES "public"."quotes"("business_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_replaced" CHECK (("quotes"."status" = 'replaced') = ("quotes"."replaced_by_id" is not null));--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_status" CHECK ("quotes"."status" in ('pending', 'accepted', 'declined', 'invoiced', 'replaced'));--> statement-breakpoint
-- Modèle des factures et devis : la gérante tient à jour l'identité de son entreprise
-- (raison sociale, SIRET, TVA, adresse, e-mail, téléphone), sans toucher au reste.
GRANT UPDATE (legal_name, siret, vat_number, email, phone, address_line1, postal_code, city, updated_at) ON businesses TO app_tenant;
--> statement-breakpoint
-- Un devis émis garde son contenu : seuls la réponse, l'envoi, le PDF rangé, la facture
-- et la version modifiée qui le remplace se complètent.
CREATE OR REPLACE FUNCTION quotes_are_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Seule la suppression complète du site (en cascade) emporte ses devis.
    IF EXISTS (SELECT 1 FROM tenants WHERE id = OLD.tenant_id) THEN
      RAISE EXCEPTION 'quotes : un devis émis ne se supprime pas';
    END IF;
    RETURN OLD;
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'decided_at' - 'invoice_id' - 'document_id' - 'sent_at' - 'replaced_by_id')
       IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'decided_at' - 'invoice_id' - 'document_id' - 'sent_at' - 'replaced_by_id')
     OR (OLD.document_id IS NOT NULL AND NEW.document_id IS DISTINCT FROM OLD.document_id)
     OR (OLD.invoice_id IS NOT NULL AND NEW.invoice_id IS DISTINCT FROM OLD.invoice_id)
     OR (OLD.replaced_by_id IS NOT NULL AND NEW.replaced_by_id IS DISTINCT FROM OLD.replaced_by_id) THEN
    RAISE EXCEPTION 'quotes : un devis émis ne se modifie pas';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
GRANT UPDATE (status, decided_at, invoice_id, document_id, sent_at, replaced_by_id) ON quotes TO app_tenant;
