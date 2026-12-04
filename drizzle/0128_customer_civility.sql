-- Civilité de la fiche client : Madame (mrs) ou Monsieur (mr), choisie par l'établissement.
ALTER TABLE "customers" ADD COLUMN "civility" text;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_civility_check" CHECK ("civility" IN ('mr', 'mrs'));
