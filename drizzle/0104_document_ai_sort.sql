-- Drive rangé par l'IA : compris dans le Business (un document importé sans dossier est
-- classé automatiquement). Réglable ensuite dans l'admin des packs.
UPDATE plans SET features = features || '{"documentAiSort": true}'::jsonb WHERE code = 'business-v2';
