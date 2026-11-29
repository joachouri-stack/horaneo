-- Rendez-vous répétés (ajout à la main « chaque semaine pendant 2 mois ») : identifiant commun à la série.
ALTER TABLE "appointments" ADD COLUMN "series_id" uuid;--> statement-breakpoint
CREATE INDEX "appointments_series_idx" ON "appointments" USING btree ("series_id") WHERE "appointments"."series_id" is not null;