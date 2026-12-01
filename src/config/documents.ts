/** Réglages de la rubrique Documents (espace gérante). */

/** Poids maximal d'un fichier importé (vérifié dans le navigateur, puis par le serveur). */
export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;

/** Fichiers acceptés à l'import. Les images sont converties en PDF. */
export const DOCUMENT_ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,application/pdf,image/*";

/** Délai avant la suppression définitive d'un document mis à la corbeille, en jours. */
export const DOCUMENT_TRASH_DAYS = 30;

/** Durée de validité d'un lien de consultation ou de téléchargement, en secondes. */
export const DOCUMENT_LINK_SECONDS = 15 * 60;

/**
 * Couleurs proposées pour les dossiers du Drive (pastilles du menu « Couleur »). La première
 * est celle d'un dossier sans couleur choisie.
 */
export const DOCUMENT_FOLDER_COLORS = [
  "#5046e5",
  "#2563eb",
  "#0891b2",
  "#059669",
  "#65a30d",
  "#d97706",
  "#ea580c",
  "#dc2626",
  "#db2777",
  "#7c3aed",
  "#475569",
] as const;

/** Durée d'un lien de partage créé depuis le menu d'un document du Drive (jours). */
export const DOCUMENT_QUICK_SHARE_DAYS = 7;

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
  "diplomas",
] as const;

/**
 * Mots repérés dans le texte lu sur un document scanné pour proposer une
 * catégorie de départ (en plus du nom de la catégorie lui-même). La gérante
 * garde toujours le dernier mot.
 */
export const DOCUMENT_CATEGORY_KEYWORDS: Record<(typeof DOCUMENT_DEFAULT_CATEGORIES)[number], string[]> = {
  invoices: ["facture", "invoice", "total ttc", "montant ttc", "tva", "net a payer"],
  quotes: ["devis", "quote", "proposition commerciale", "bon pour accord", "valable jusqu"],
  contracts: ["contrat", "conditions generales", "entre les soussignes", "bail", "engagement"],
  waivers: ["decharge", "consentement", "j'autorise", "je soussigne", "droit a l'image"],
  customerForms: ["fiche cliente", "fiche client", "questionnaire", "date de naissance"],
  suppliers: ["bon de livraison", "bon de commande", "fournisseur", "livraison"],
  admin: ["urssaf", "impots", "attestation", "kbis", "assurance", "banque", "releve"],
  diplomas: [
    "diplome",
    "certificat",
    "certification",
    "attestation de formation",
    "brevet professionnel",
    "cap ",
  ],
};

/** Nombre maximal de pages d'un scan (envoyées en une fois). */
export const SCAN_MAX_PAGES = 20;

/** Côté le plus long d'une page scannée, en pixels (lisible, poids raisonnable). */
export const SCAN_PAGE_MAX_SIDE = 1800;

/** Tampons de la bibliothèque d'une entreprise, au plus. */
export const DOCUMENT_MAX_STAMPS = 30;

/** Signatures enregistrées par personne, au plus. */
export const DOCUMENT_MAX_SIGNATURES = 5;

/** Image importée dans un document (« Modifier ») : poids maximal. */
export const DOCUMENT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/** Signature par des tiers : délai par défaut pour signer, en jours. */
export const SIGNATURE_DEFAULT_DAYS = 14;

/** Relance automatique des personnes qui n'ont pas signé : tous les … jours. */
export const SIGNATURE_REMINDER_DAYS = 3;

/** Relances automatiques au plus, par personne. */
export const SIGNATURE_MAX_REMINDERS = 2;

/** Mot de passe d'un PDF protégé ou d'un lien de partage : longueur minimale et maximale. */
export const DOCUMENT_PASSWORD_MIN = 6;
export const DOCUMENT_PASSWORD_MAX = 100;

/** Durée maximale d'un traitement (PDF/A, mot de passe) sur le serveur, en millisecondes. */
export const DOCUMENT_TOOL_TIMEOUT_MS = 60_000;

/**
 * Profil de couleurs sRGB cherché sur le serveur pour le PDF/A (installé avec
 * Ghostscript). La variable DOCUMENTS_ICC_PROFILE peut donner un autre chemin.
 */
export const DOCUMENT_ICC_CANDIDATES = [
  "/usr/share/color/icc/ghostscript/srgb.icc",
  "/usr/share/color/icc/sRGB.icc",
  "/usr/share/color/icc/colord/sRGB.icc",
];

/** Liens de partage : durées proposées, en jours. */
export const DOCUMENT_SHARE_DAYS = [1, 7, 30] as const;

/** Liens de partage actifs au plus, par document. */
export const DOCUMENT_MAX_ACTIVE_SHARES = 10;

/** Export en images : résolution (points par pouce). */
export const DOCUMENT_IMAGE_EXPORT_DPI = 150;

/** Factures : lignes au plus par facture. */
export const INVOICE_MAX_LINES = 30;

/** Durée de validité d'un devis : bornes proposées à la gérante, en jours. */
export const QUOTE_VALIDITY_MIN_DAYS = 1;
export const QUOTE_VALIDITY_MAX_DAYS = 365;

/** Taux de TVA proposés, en centièmes de pour cent (20 %, 10 %, 5,5 %, 2,1 %). */
export const INVOICE_VAT_RATES = [2000, 1000, 550, 210] as const;

/** Lien envoyé à la cliente pour télécharger sa facture : valable … jours. */
export const INVOICE_SHARE_DAYS = 30;

/** Formulaires : champs au plus par modèle, choix au plus par liste. */
export const FORM_MAX_FIELDS = 30;
export const FORM_MAX_OPTIONS = 12;

/** Formulaire envoyé avant un rendez-vous : seulement s'il commence dans plus de … minutes. */
export const FORM_MIN_LEAD_MINUTES = 30;

/**
 * Éditeur : polices libres aux mêmes dimensions que les polices courantes des
 * documents (utilisées si la police incluse dans le PDF n'a pas toutes les
 * lettres du nouveau texte). Installées sur le serveur (nixpacks.toml).
 */
export const DOCUMENT_FONT_ALIASES: Record<string, string> = {
  arial: "Liberation Sans",
  helvetica: "Liberation Sans",
  "helvetica neue": "Liberation Sans",
  "times new roman": "Liberation Serif",
  times: "Liberation Serif",
  "courier new": "Liberation Mono",
  courier: "Liberation Mono",
  calibri: "Carlito",
  cambria: "Caladea",
};

/** Temps maximum pour trouver une police installée sur le serveur. */
export const DOCUMENT_FONT_LOOKUP_MS = 3000;

/** Drive rangé par l'IA : modèle utilisé pour choisir le dossier d'un document importé. */
export const DOCUMENT_AI_SORT_MODEL = "claude-haiku-5-5";
/** Texte du document envoyé à l'IA au plus (début du document : titre, en-tête). */
export const DOCUMENT_AI_SORT_MAX_CHARS = 6000;
/** Temps maximum pour la réponse de l'IA ; au-delà, le document reste « à classer ». */
export const DOCUMENT_AI_SORT_TIMEOUT_MS = 15_000;
