-- Offre tablette : rattachée au Business de la grille à deux packs. Elle reste suspendue
-- (invisible des prospects, aucune place retenue) jusqu'à sa réactivation dans Admin → Offres.
-- Les places déjà attribuées restent sur l'offre.
UPDATE launch_offers
SET plan_id = (SELECT id FROM plans WHERE code = 'business-v2'), is_active = false
WHERE code = 'business-tablet' AND EXISTS (SELECT 1 FROM plans WHERE code = 'business-v2');
