/** Réglages de la rubrique Documents (espace gérante). */

/** Poids maximal d'un fichier importé (vérifié dans le navigateur, puis par le serveur). */
export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;

/** Fichiers acceptés à l'import. Les images sont converties en PDF. */
export const DOCUMENT_ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,application/pdf,image/*";

/** Délai avant la suppression définitive d'un document mis à la corbeille, en jours. */
export const DOCUMENT_TRASH_DAYS = 30;

/** Durée de validité d'un lien de consultation ou de téléchargement, en secondes. */
export const DOCUMENT_LINK_SECONDS = 15 * 60;

/** Nombre de documents par page de la liste. */
export const DOCUMENT_PAGE_SIZE = 48;

/**
 * Données de santé (ordonnances, questionnaires médicaux) : désactivées tant que
 * l'hébergement certifié HDS n'est pas décidé. Aucune catégorie de santé n'est
 * proposée par défaut.
 */
export const DOCUMENT_HEALTH_DATA_ENABLED = false;

/** Catégories créées à la première ouverture de la rubrique (noms dans messages : documents.defaultCategories). */
export const DOCUMENT_DEFAULT_CATEGORIES = [
  "invoices",
  "quotes",
  "contracts",
  "waivers",
  "customerForms",
  "suppliers",
  "admin",
] as const;
