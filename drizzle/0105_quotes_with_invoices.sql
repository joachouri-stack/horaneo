-- Devis : disponibles dans tous les packs qui comprennent les factures numérotées
-- (et plus seulement le Business), comme les factures.
UPDATE plans SET features = features || '{"documentQuotes": true}'::jsonb
WHERE (features ->> 'documentInvoicing')::boolean IS TRUE;
