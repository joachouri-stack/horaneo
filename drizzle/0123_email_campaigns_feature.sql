-- Campagnes e-mail : comprises dans les packs qui ont déjà les campagnes marketing (Business).
-- L'administratrice peut ensuite les ajouter ou les retirer pack par pack (espace admin, Packs).
UPDATE plans SET features = features || '{"emailCampaigns": true}'::jsonb
  WHERE (features->>'marketingAutomation')::boolean IS TRUE;
