-- Pack Business : huit fonctions présentées comme incluses (plus « Bientôt disponible ») :
-- référencement avancé, gestion des stocks, suivi et relances avancés, campagnes automatisées,
-- export comptable, textes et images par IA, assistant WhatsApp. Réglable dans Admin → Réglages.
UPDATE plans
SET features = features || '{"advancedSeo": true, "stockManagement": true, "advancedCrm": true,
  "marketingAutomation": true, "accountingExport": true, "aiTexts": true, "aiImages": true,
  "whatsappAssistant": true}'::jsonb
WHERE code LIKE 'business%';
--> statement-breakpoint
-- Quotas à 0 ou absents : la ligne s'afficherait « non inclus ». Valeurs de départ du pack.
UPDATE plans
SET limits = limits
  || CASE WHEN COALESCE((limits->>'aiTexts')::int, 0) = 0 THEN '{"aiTexts": 100}'::jsonb ELSE '{}'::jsonb END
  || CASE WHEN COALESCE((limits->>'aiImages')::int, 0) = 0 THEN '{"aiImages": 20}'::jsonb ELSE '{}'::jsonb END
  || CASE WHEN COALESCE((limits->>'whatsappConversations')::int, 0) = 0 THEN '{"whatsappConversations": 200}'::jsonb ELSE '{}'::jsonb END
WHERE code LIKE 'business%';
--> statement-breakpoint
UPDATE platform_settings SET value = COALESCE((
  SELECT jsonb_agg(k ORDER BY k) FROM jsonb_array_elements_text(platform_settings.value) AS k
  WHERE k NOT IN ('advancedSeo', 'stockManagement', 'advancedCrm', 'marketingAutomation',
    'accountingExport', 'aiTexts', 'aiImages', 'whatsappAssistant')
), '[]'::jsonb)
WHERE key = 'features_soon' AND jsonb_typeof(value) = 'array';
