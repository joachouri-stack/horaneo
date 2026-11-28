CREATE TYPE "public"."signature_request_status" AS ENUM('pending', 'completed', 'declined', 'cancelled', 'expired');--> statement-breakpoint
CREATE TYPE "public"."signer_status" AS ENUM('pending', 'signed', 'declined');--> statement-breakpoint
CREATE TABLE "signature_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"business_id" uuid DEFAULT app_current_business() NOT NULL,
	"document_id" uuid NOT NULL,
	"source_version_id" uuid NOT NULL,
	"source_sha256" text NOT NULL,
	"status" "signature_request_status" DEFAULT 'pending' NOT NULL,
	"sequential" boolean DEFAULT false NOT NULL,
	"message" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_by_user_id" uuid,
	"completed_at" timestamp with time zone,
	"signed_version_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "signature_requests_business_id_key" UNIQUE("business_id","id"),
	CONSTRAINT "signature_requests_message" CHECK ("signature_requests"."message" is null or length("signature_requests"."message") <= 1000)
);
--> statement-breakpoint
CREATE TABLE "signature_signers" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"business_id" uuid DEFAULT app_current_business() NOT NULL,
	"request_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"customer_id" uuid,
	"page" integer NOT NULL,
	"x" integer NOT NULL,
	"y" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"status" "signer_status" DEFAULT 'pending' NOT NULL,
	"link_version" integer DEFAULT 1 NOT NULL,
	"notified_at" timestamp with time zone,
	"reminders_sent" integer DEFAULT 0 NOT NULL,
	"last_reminded_at" timestamp with time zone,
	"viewed_at" timestamp with time zone,
	"signed_at" timestamp with time zone,
	"declined_at" timestamp with time zone,
	"decline_reason" text,
	"ip_address" text,
	"user_agent" text,
	"method" text,
	"signature_key" text,
	"signature_key_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "signature_signers_position_key" UNIQUE("request_id","position"),
	CONSTRAINT "signature_signers_name" CHECK (length("signature_signers"."name") between 1 and 120),
	CONSTRAINT "signature_signers_email" CHECK (length("signature_signers"."email") between 3 and 254)
);
--> statement-breakpoint
ALTER TABLE "signature_requests" ADD CONSTRAINT "signature_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_requests" ADD CONSTRAINT "signature_requests_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_requests" ADD CONSTRAINT "signature_requests_business_fk" FOREIGN KEY ("tenant_id","business_id") REFERENCES "public"."businesses"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_requests" ADD CONSTRAINT "signature_requests_document_fk" FOREIGN KEY ("business_id","document_id") REFERENCES "public"."documents"("business_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_signers" ADD CONSTRAINT "signature_signers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_signers" ADD CONSTRAINT "signature_signers_business_fk" FOREIGN KEY ("tenant_id","business_id") REFERENCES "public"."businesses"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_signers" ADD CONSTRAINT "signature_signers_request_fk" FOREIGN KEY ("business_id","request_id") REFERENCES "public"."signature_requests"("business_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "signature_requests_document_idx" ON "signature_requests" USING btree ("tenant_id","document_id");--> statement-breakpoint
CREATE INDEX "signature_requests_status_idx" ON "signature_requests" USING btree ("status","expires_at");
--> statement-breakpoint
-- ─── Signatures par des tiers : privées, visibles seulement par l'entreprise ───
ALTER TABLE signature_requests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE signature_requests FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_access ON signature_requests TO app_platform
  USING (app_current_business() IS NULL OR business_id = app_current_business())
  WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY tenant_isolation ON signature_requests TO app_tenant
  USING (tenant_id = app_current_tenant()
         AND (app_current_business() IS NULL OR business_id = app_current_business()))
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
CREATE TRIGGER fill_business BEFORE INSERT ON signature_requests FOR EACH ROW EXECUTE FUNCTION app_fill_business();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON signature_requests TO app_platform;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON signature_requests TO app_tenant;
--> statement-breakpoint
ALTER TABLE signature_signers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE signature_signers FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_access ON signature_signers TO app_platform
  USING (app_current_business() IS NULL OR business_id = app_current_business())
  WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY tenant_isolation ON signature_signers TO app_tenant
  USING (tenant_id = app_current_tenant()
         AND (app_current_business() IS NULL OR business_id = app_current_business()))
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
CREATE TRIGGER fill_business BEFORE INSERT ON signature_signers FOR EACH ROW EXECUTE FUNCTION app_fill_business();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON signature_signers TO app_platform;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON signature_signers TO app_tenant;
--> statement-breakpoint
-- Demandes de signature du mois pour tout le site (limite du pack, toutes entreprises).
CREATE OR REPLACE FUNCTION app_signature_requests_since(p_tenant uuid, p_since timestamptz) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*)::int FROM signature_requests WHERE tenant_id = p_tenant AND created_at >= p_since
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_signature_requests_since(uuid, timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_signature_requests_since(uuid, timestamptz) TO app_tenant, app_platform;
--> statement-breakpoint
-- Packs : signatures par un tiers, par mois.
UPDATE plans SET limits = limits || '{"signatureRequestsPerMonth": 10}'::jsonb WHERE code = 'starter';
--> statement-breakpoint
UPDATE plans SET limits = limits || '{"signatureRequestsPerMonth": 50}'::jsonb WHERE code = 'pro';
--> statement-breakpoint
UPDATE plans SET limits = limits || '{"signatureRequestsPerMonth": 200}'::jsonb WHERE code = 'business';
