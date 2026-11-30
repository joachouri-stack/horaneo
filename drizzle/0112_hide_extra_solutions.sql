-- Site commercial : une seule offre (site web avec réservation, packs Pro et Business).
-- Les solutions Commerce et Formation ne sont plus présentées à part (« Disponible bientôt ») :
-- la boutique et les pages formation font partie des packs. Elles restent réactivables dans
-- Admin → Réglages → Solutions.
UPDATE platform_settings
SET value = (
  SELECT jsonb_agg(
    CASE
      WHEN item->>'code' IN ('commerce', 'formation') THEN jsonb_set(item, '{status}', '"hidden"')
      ELSE item
    END
  )
  FROM jsonb_array_elements(value) AS item
)
WHERE key = 'solutions' AND jsonb_typeof(value) = 'array';
