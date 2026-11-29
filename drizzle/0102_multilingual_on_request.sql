-- Site multilingue : proposé sur demande dans le pack Business (fait par l'équipe quand la
-- cliente le souhaite), et non plus annoncé « Bientôt ».
UPDATE platform_settings SET value = value - 'multilingual' WHERE key = 'features_soon';
