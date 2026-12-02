CREATE TABLE "trial_offers" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"email" text NOT NULL,
	"months" integer NOT NULL,
	"order_id" uuid,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trial_offers_months" CHECK ("trial_offers"."months" between 1 and 12)
);
--> statement-breakpoint
ALTER TABLE "trial_offers" ADD CONSTRAINT "trial_offers_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "trial_offers_email_key" ON "trial_offers" USING btree ("email");--> statement-breakpoint
-- Essais offerts : réglés et utilisés par le rôle plateforme uniquement.
GRANT SELECT, INSERT, UPDATE, DELETE ON trial_offers TO app_platform;
