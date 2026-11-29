-- Option « Rappels par SMS » : 7,90 € HT par mois par défaut (100 SMS). Seulement si aucun
-- tarif n'a encore été fixé dans l'admin.
UPDATE plan_options SET price_cents = 790 WHERE code = 'sms-reminders' AND price_cents IS NULL;
