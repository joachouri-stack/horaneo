-- Nom en haut des factures et des devis : celui du site (par défaut), un autre nom, ou aucun
-- (la raison sociale prend alors sa place). Les pièces déjà émises gardent le leur.
ALTER TABLE "business_settings" ADD COLUMN "invoice_header_mode" text DEFAULT 'site' NOT NULL;--> statement-breakpoint
ALTER TABLE "business_settings" ADD COLUMN "invoice_header_name" text;--> statement-breakpoint
ALTER TABLE "business_settings" ADD CONSTRAINT "business_settings_invoice_header_mode" CHECK ("business_settings"."invoice_header_mode" in ('site', 'custom', 'none'));