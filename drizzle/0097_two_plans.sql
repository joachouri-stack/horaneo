-- Grille à deux packs : le Starter et le Pro réunis dans un nouveau Pro, et un nouveau
-- Business. Aucun SMS inclus : la gérante active l'option « Rappels par SMS » depuis son
-- espace. Les nouveaux packs reprennent les réglages actuels du Pro et du Business (tels
-- que modifiés dans l'admin), avec leurs nouveaux prix, collaborateurs et fonctions.
-- Les anciens packs restent en base, hors vente : leurs abonnés les gardent, à leur prix.
INSERT INTO plans (code, name, description, price_cents, currency, interval, no_commitment_fee_cents,
  highlights, limits, features, is_public, sort_order)
SELECT 'pro-v2', name,
  '{"fr": "Tout pour gérer votre activité"}'::jsonb,
  1990, currency, interval, no_commitment_fee_cents, '[]'::jsonb,
  limits || '{"members": 2, "smsPerMonth": 0}'::jsonb,
  features || '{"documentInvoicing": false}'::jsonb,
  true, 1
FROM plans WHERE code = 'pro'
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO plans (code, name, description, price_cents, currency, interval, no_commitment_fee_cents,
  highlights, limits, features, is_public, sort_order)
SELECT 'business-v2', name,
  '{"fr": "Toutes les fonctions, pour une équipe"}'::jsonb,
  3290, currency, interval, no_commitment_fee_cents, '[]'::jsonb,
  limits || '{"members": 5, "smsPerMonth": 0}'::jsonb,
  features || '{"documentInvoicing": true, "documentQuotes": true}'::jsonb,
  true, 2
FROM plans WHERE code = 'business'
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
UPDATE plans SET is_public = false WHERE code IN ('starter', 'pro', 'business');
--> statement-breakpoint
-- Devis préremplis : annoncés (« Disponible bientôt ») tant qu'ils ne sont pas livrés.
UPDATE platform_settings SET value = value || '["documentQuotes"]'::jsonb
WHERE key = 'features_soon' AND NOT value ? 'documentQuotes';
