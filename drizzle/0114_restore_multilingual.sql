-- Site multilingue remis dans les packs qui l'annonçaient (annule 0113) : service fait
-- par l'équipe à la demande de la cliente (traduction dans la langue souhaitée).
UPDATE plans
SET features = features || '{"multilingual": true}'::jsonb
WHERE code IN ('serenite', 'signature', 'business', 'business-v2');
--> statement-breakpoint
UPDATE plans
SET limits = limits || '{"extraLanguages": 3}'::jsonb
WHERE code IN ('business', 'business-v2');
--> statement-breakpoint
UPDATE plans
SET highlights = CASE
  WHEN jsonb_array_length(highlights) >= 4 THEN jsonb_insert(highlights, '{4}', '"multilingual"')
  ELSE highlights || '["multilingual"]'::jsonb
END
WHERE code = 'signature' AND NOT highlights ? 'multilingual';
--> statement-breakpoint
-- 0113 avait ajouté « 0 langue en plus » aux autres packs : retour à l'absence de quota.
UPDATE plans
SET limits = limits - 'extraLanguages'
WHERE code NOT IN ('business', 'business-v2') AND limits->>'extraLanguages' = '0';
