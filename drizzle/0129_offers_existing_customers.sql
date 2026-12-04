-- Offres par défaut pour les clients déjà enregistrés (décision de la plateforme, comme pour
-- les nouveaux clients) : chaque fiche sans accord passe « d'accord », sauf si le client s'est
-- désinscrit, a été bloqué ou effacé. Chaque accord est inscrit à l'historique, source « admin »,
-- tous à la même date : on peut les retrouver (et les retirer) d'une seule requête.
WITH "granted" AS (
  UPDATE "customers"
  SET "email_consent" = true, "sms_consent" = true, "consent_at" = '2026-12-04 17:00:00+00'
  WHERE "email_consent" = false
    AND "marketing_opt_out_at" IS NULL
    AND "anonymized_at" IS NULL
    AND "blocked_at" IS NULL
  RETURNING "id", "tenant_id", "business_id"
)
INSERT INTO "customer_consent_events" ("tenant_id", "business_id", "customer_id", "granted", "source", "recorded_by", "created_at")
SELECT "tenant_id", "business_id", "id", true, 'admin', NULL, '2026-12-04 17:00:00+00'
FROM "granted";
