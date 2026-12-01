-- Dossier « Diplômes » ajouté aux Drive déjà ouverts (les nouveaux l'ont dès le départ,
-- voir DOCUMENT_DEFAULT_CATEGORIES). Seulement pour les entreprises qui ont déjà des
-- dossiers et pas encore de dossier de ce nom ; placé après les autres.
INSERT INTO "document_categories" ("tenant_id", "business_id", "name", "sort_order")
SELECT "tenant_id", "business_id", 'Diplômes', max("sort_order") + 1
FROM "document_categories"
GROUP BY "tenant_id", "business_id"
HAVING bool_and(lower("name") NOT IN ('diplômes', 'diplomes'));
