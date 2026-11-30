-- Site multilingue : pas encore réalisable (sites des clientes en français seulement).
-- Plus annoncé dans aucun pack ni aucune option : fonction retirée, langues en plus à 0.
-- Réactivable dans Admin → Packs le jour où il sera livré.
UPDATE plans
SET features = features || '{"multilingual": false}'::jsonb,
    limits = limits || '{"extraLanguages": 0}'::jsonb
WHERE features->>'multilingual' = 'true' OR COALESCE((limits->>'extraLanguages')::int, 0) > 0;
--> statement-breakpoint
UPDATE plan_options
SET features = features || '{"multilingual": false}'::jsonb
WHERE features->>'multilingual' = 'true';
--> statement-breakpoint
UPDATE plans SET highlights = highlights - 'multilingual' WHERE highlights ? 'multilingual';
