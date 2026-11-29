-- Recharge de 100 SMS : 9 € par défaut (plus chère que l'option mensuelle « Rappels par SMS »).
-- Seulement si le prix n'a pas été modifié dans l'admin (ancienne valeur par défaut).
UPDATE platform_settings SET value = '900'::jsonb WHERE key = 'sms_pack_price_cents' AND value = '800'::jsonb;
