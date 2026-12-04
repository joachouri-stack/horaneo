-- Données privées d'une entreprise (documents, factures, devis, formulaires, signatures, notes) :
-- visibles seulement avec l'entreprise déclarée, comme les clientes et les rendez-vous.
-- Avant, « aucune entreprise déclarée » (site à plusieurs entreprises, ou vue « site ») laissait
-- voir celles de toutes les entreprises du site. Le catalogue public (prestations, équipe,
-- horaires, produits…) garde la règle souple : il s'affiche sur le site sans entreprise.
DROP POLICY tenant_isolation ON documents;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON documents TO app_tenant
  USING (tenant_id = app_current_tenant() AND business_id = app_current_business())
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
DROP POLICY tenant_isolation ON document_versions;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON document_versions TO app_tenant
  USING (tenant_id = app_current_tenant() AND business_id = app_current_business())
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
DROP POLICY tenant_isolation ON document_assets;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON document_assets TO app_tenant
  USING (tenant_id = app_current_tenant() AND business_id = app_current_business())
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
DROP POLICY tenant_isolation ON document_categories;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON document_categories TO app_tenant
  USING (tenant_id = app_current_tenant() AND business_id = app_current_business())
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
DROP POLICY tenant_isolation ON document_events;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON document_events TO app_tenant
  USING (tenant_id = app_current_tenant() AND business_id = app_current_business())
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
DROP POLICY tenant_isolation ON document_shares;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON document_shares TO app_tenant
  USING (tenant_id = app_current_tenant() AND business_id = app_current_business())
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
DROP POLICY tenant_isolation ON invoices;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON invoices TO app_tenant
  USING (tenant_id = app_current_tenant() AND business_id = app_current_business())
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
DROP POLICY tenant_isolation ON invoice_counters;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON invoice_counters TO app_tenant
  USING (tenant_id = app_current_tenant() AND business_id = app_current_business())
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
DROP POLICY tenant_isolation ON quotes;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON quotes TO app_tenant
  USING (tenant_id = app_current_tenant() AND business_id = app_current_business())
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
DROP POLICY tenant_isolation ON quote_counters;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON quote_counters TO app_tenant
  USING (tenant_id = app_current_tenant() AND business_id = app_current_business())
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
DROP POLICY tenant_isolation ON form_templates;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON form_templates TO app_tenant
  USING (tenant_id = app_current_tenant() AND business_id = app_current_business())
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
DROP POLICY tenant_isolation ON form_responses;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON form_responses TO app_tenant
  USING (tenant_id = app_current_tenant() AND business_id = app_current_business())
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
DROP POLICY tenant_isolation ON signature_requests;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON signature_requests TO app_tenant
  USING (tenant_id = app_current_tenant() AND business_id = app_current_business())
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
DROP POLICY tenant_isolation ON signature_signers;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON signature_signers TO app_tenant
  USING (tenant_id = app_current_tenant() AND business_id = app_current_business())
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
DROP POLICY tenant_isolation ON manager_notes;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON manager_notes TO app_tenant
  USING (tenant_id = app_current_tenant() AND business_id = app_current_business())
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
