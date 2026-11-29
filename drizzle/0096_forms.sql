CREATE TABLE "form_responses" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"business_id" uuid DEFAULT app_current_business() NOT NULL,
	"template_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"appointment_id" uuid,
	"snapshot" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"link_version" integer DEFAULT 1 NOT NULL,
	"answers" jsonb,
	"sent_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"ip_address" text,
	"user_agent" text,
	"document_id" uuid,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "form_responses_status" CHECK ("form_responses"."status" in ('pending', 'completed', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "form_templates" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"business_id" uuid DEFAULT app_current_business() NOT NULL,
	"kind" text DEFAULT 'form' NOT NULL,
	"title" text NOT NULL,
	"intro" text DEFAULT '' NOT NULL,
	"fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"require_signature" boolean DEFAULT true NOT NULL,
	"service_ids" uuid[] DEFAULT '{}' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"active_since" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "form_templates_business_id_key" UNIQUE("business_id","id"),
	CONSTRAINT "form_templates_title" CHECK (length("form_templates"."title") between 1 and 120),
	CONSTRAINT "form_templates_kind" CHECK ("form_templates"."kind" in ('form', 'waiver'))
);
--> statement-breakpoint
ALTER TABLE "form_responses" ADD CONSTRAINT "form_responses_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_responses" ADD CONSTRAINT "form_responses_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_responses" ADD CONSTRAINT "form_responses_business_fk" FOREIGN KEY ("tenant_id","business_id") REFERENCES "public"."businesses"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_responses" ADD CONSTRAINT "form_responses_template_fk" FOREIGN KEY ("business_id","template_id") REFERENCES "public"."form_templates"("business_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_responses" ADD CONSTRAINT "form_responses_customer_fk" FOREIGN KEY ("business_id","customer_id") REFERENCES "public"."customers"("business_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_templates" ADD CONSTRAINT "form_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_templates" ADD CONSTRAINT "form_templates_business_fk" FOREIGN KEY ("tenant_id","business_id") REFERENCES "public"."businesses"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "form_responses_appointment_key" ON "form_responses" USING btree ("template_id","appointment_id") WHERE "form_responses"."appointment_id" is not null;--> statement-breakpoint
CREATE INDEX "form_responses_customer_idx" ON "form_responses" USING btree ("tenant_id","customer_id");--> statement-breakpoint
CREATE INDEX "form_responses_appointment_idx" ON "form_responses" USING btree ("appointment_id");--> statement-breakpoint
CREATE INDEX "form_templates_business_idx" ON "form_templates" USING btree ("tenant_id","business_id");--> statement-breakpoint
ALTER TABLE form_templates ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE form_templates FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_access ON form_templates TO app_platform
  USING (app_current_business() IS NULL OR business_id = app_current_business())
  WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY tenant_isolation ON form_templates TO app_tenant
  USING (tenant_id = app_current_tenant()
         AND (app_current_business() IS NULL OR business_id = app_current_business()))
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
CREATE TRIGGER fill_business BEFORE INSERT ON form_templates FOR EACH ROW EXECUTE FUNCTION app_fill_business();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON form_templates TO app_platform;
--> statement-breakpoint
ALTER TABLE form_responses ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE form_responses FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_access ON form_responses TO app_platform
  USING (app_current_business() IS NULL OR business_id = app_current_business())
  WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY tenant_isolation ON form_responses TO app_tenant
  USING (tenant_id = app_current_tenant()
         AND (app_current_business() IS NULL OR business_id = app_current_business()))
  WITH CHECK (tenant_id = app_current_tenant() AND business_id = app_current_business());
--> statement-breakpoint
CREATE TRIGGER fill_business BEFORE INSERT ON form_responses FOR EACH ROW EXECUTE FUNCTION app_fill_business();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON form_responses TO app_platform;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON form_templates TO app_tenant;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON form_responses TO app_tenant;
--> statement-breakpoint
-- Formulaires et décharges : packs Pro et Business.
UPDATE plans SET features = features || '{"documentForms": true}'::jsonb WHERE code IN ('pro', 'business');
