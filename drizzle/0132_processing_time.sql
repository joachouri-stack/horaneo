ALTER TABLE "services" ADD COLUMN "processing_start_minutes" smallint;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "processing_minutes" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "gap_starts_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "gap_ends_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "services" ADD CONSTRAINT "services_processing" CHECK (("services"."processing_minutes" = 0 AND "services"."processing_start_minutes" IS NULL) OR ("services"."processing_minutes" between 5 and 480 AND "services"."processing_start_minutes" >= 5 AND "services"."processing_start_minutes" + "services"."processing_minutes" < "services"."duration_minutes"));--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_gap" CHECK (("appointments"."gap_starts_at" IS NULL AND "appointments"."gap_ends_at" IS NULL) OR ("appointments"."starts_at" < "appointments"."gap_starts_at" AND "appointments"."gap_starts_at" < "appointments"."gap_ends_at" AND "appointments"."gap_ends_at" < "appointments"."ends_at"));--> statement-breakpoint
-- Garde-fou anti-doublon : le rendez-vous occupe son membre en deux morceaux, du début au
-- temps de pose, puis de la fin de la pose à la fin du battement (un seul morceau sans pose).
-- Une autre cliente peut ainsi être prise pendant la pose. Mêmes statuts qu'avant ; si
-- l'ancien garde-fou (sans « venue ») avait été conservé, on garde ses statuts.
DO $$
DECLARE
  with_attended boolean;
BEGIN
  SELECT pg_get_constraintdef(oid) LIKE '%attended%' INTO with_attended
  FROM pg_constraint WHERE conname = 'appointments_no_overlap';
  ALTER TABLE "appointments" DROP CONSTRAINT IF EXISTS "appointments_no_overlap";
  IF coalesce(with_attended, true) THEN
    ALTER TABLE "appointments"
      ADD CONSTRAINT "appointments_no_overlap"
      EXCLUDE USING gist (
        "tenant_id" WITH =,
        "staff_id" WITH =,
        tstzmultirange(
          tstzrange("starts_at", coalesce("gap_starts_at", "blocked_until"), '[)'),
          tstzrange(coalesce("gap_ends_at", "blocked_until"), "blocked_until", '[)')
        ) WITH &&
      )
      WHERE ("status" IN ('pending_payment', 'confirmed', 'attended'));
  ELSE
    ALTER TABLE "appointments"
      ADD CONSTRAINT "appointments_no_overlap"
      EXCLUDE USING gist (
        "tenant_id" WITH =,
        "staff_id" WITH =,
        tstzmultirange(
          tstzrange("starts_at", coalesce("gap_starts_at", "blocked_until"), '[)'),
          tstzrange(coalesce("gap_ends_at", "blocked_until"), "blocked_until", '[)')
        ) WITH &&
      )
      WHERE ("status" IN ('pending_payment', 'confirmed'));
  END IF;
END $$;
