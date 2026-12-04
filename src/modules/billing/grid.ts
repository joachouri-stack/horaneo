import type { PlanFeatures, PlanLimits } from "@/db/schema";

/**
 * Catalogue unique de ce que comprennent les packs : il alimente les cartes
 * des packs ET le tableau comparatif, à partir des réglages des packs
 * (fonctions et quotas en base). Aucun prix ni quota n'est écrit ici.
 * - Une ligne « feature » est incluse si le pack a la fonction.
 * - Une ligne « limit » donne le quota (null : illimité ; 0 : non inclus).
 * - « solution » : la ligne ne concerne qu'une solution (Réservation,
 *   Commerce, Formation) ; sans solution, elle concerne les trois.
 * - « soon » : fonction annoncée mais pas livrée (réglage features_soon).
 */

export const GRID_CATEGORIES = [
  "site",
  "booking",
  "commerce",
  "formation",
  "crm",
  "documents",
  "marketing",
  "payments",
  "ai",
  "messaging",
  "stats",
  "hosting",
  "support",
] as const;
export type GridCategory = (typeof GRID_CATEGORIES)[number];

export const SOLUTIONS = ["booking", "commerce", "formation"] as const;
export type Solution = (typeof SOLUTIONS)[number];

type GridPlan = { code: string; features: PlanFeatures; limits: PlanLimits };

type RowDef = {
  key: string;
  category: GridCategory;
  solution?: Solution;
  /** Fonction qui décide de l'inclusion (et de « Disponible bientôt »). */
  feature?: keyof PlanFeatures;
  /** Quota affiché (la fonction, si elle est donnée, doit aussi être incluse). */
  limit?: keyof PlanLimits;
  /** Inclus dans tous les packs, sans réglage (ex. sous-domaine). */
  always?: boolean;
  /** Inclus seulement si la fonction est absente. */
  unless?: keyof PlanFeatures;
  /** Inclus seulement si ce quota est à 0 (ex. SMS proposés en option quand aucun n'est inclus). */
  whenZero?: keyof PlanLimits;
  /** Ligne détaillée, affichée dans le comparatif mais pas sur les cartes. */
  detail?: boolean;
  /** Listée dans « Non inclus » même si elle est annoncée (« Bientôt »), en plus des 3 lignes. */
  notIncludedEvenIfSoon?: boolean;
  /** Quota stocké dans une autre unité : divisé par ce nombre à l'affichage (Mo → Go). */
  scale?: number;
  /** Proposée en option payante (ex. SMS) : « En option » dans le comparatif plutôt qu'une coche. */
  optional?: boolean;
};

const ROWS: RowDef[] = [
  // Site web et présence en ligne
  // Site vitrine : remplacé par le site multipage quand le pack l'inclut.
  { key: "miniSite", category: "site", always: true, unless: "fullSite" },
  { key: "fullSite", category: "site", feature: "fullSite" },
  // Tous les packs : le site est créé par l'équipe (puis modifiable par le client).
  { key: "siteCreation", category: "site", always: true },
  { key: "setupAssistance", category: "site", feature: "setupAssistance" },
  { key: "photos", category: "site", limit: "photos", always: true },
  { key: "services", category: "site", limit: "services", always: true },
  { key: "localSeo", category: "site", feature: "localSeo" },
  // Faits à la main par l'équipe au démarrage (Pro et Business).
  { key: "searchConsole", category: "site", feature: "searchConsole" },
  { key: "googleBusiness", category: "site", feature: "googleBusiness" },
  { key: "favicon", category: "site", feature: "logoCreation" },
  { key: "responsive", category: "site", feature: "mobileReady" },
  { key: "advancedSeo", category: "site", feature: "advancedSeo" },
  {
    key: "multilingual",
    category: "site",
    feature: "multilingual",
    limit: "extraLanguages",
  },
  // Réservations et agenda
  {
    key: "bookings",
    category: "booking",
    solution: "booking",
    feature: "onlineBooking",
    limit: "onlineBookingsPerMonth",
  },
  { key: "agenda", category: "booking", solution: "booking", feature: "onlineBooking" },
  { key: "socialBooking", category: "booking", solution: "booking", feature: "socialBooking" },
  { key: "staffPlanning", category: "booking", solution: "booking", feature: "staffPlanning" },
  { key: "customerSpace", category: "booking", solution: "booking", feature: "customerSpace", detail: true },
  // Commerce et Formation : modules en préparation
  // Boutique en ligne : livrée et incluse dans les packs qui l'ont, quelle que soit la solution choisie.
  { key: "commerce", category: "commerce", feature: "commerce" },
  { key: "stockManagement", category: "commerce", feature: "stockManagement" },
  { key: "formation", category: "formation", solution: "formation", feature: "formation" },
  // Clients et collaborateurs
  { key: "customers", category: "crm", limit: "customers", always: true },
  { key: "members", category: "crm", limit: "members", always: true },
  { key: "customerImport", category: "crm", always: true },
  // Comparatif seulement : sur les cartes, il se confondait avec le fichier clients.
  { key: "customerFollowUp", category: "crm", feature: "customerFollowUp", detail: true },
  { key: "advancedCrm", category: "crm", feature: "advancedCrm" },
  { key: "dataExport", category: "crm", feature: "dataExport" },
  // Documents : rangement, signature, factures et formulaires (quotas des packs)
  { key: "documents", category: "documents", feature: "documents", limit: "documents" },
  {
    key: "documentStorage",
    category: "documents",
    feature: "documents",
    limit: "documentStorageMb",
    scale: 1024,
  },
  { key: "documentAiSort", category: "documents", feature: "documentAiSort" },
  { key: "documentScan", category: "documents", feature: "documents", detail: true },
  { key: "documentEdit", category: "documents", feature: "documents" },
  { key: "documentSign", category: "documents", feature: "documents" },
  {
    key: "documentSignatures",
    category: "documents",
    feature: "documents",
    limit: "signatureRequestsPerMonth",
  },
  { key: "documentExport", category: "documents", feature: "documents" },
  { key: "documentInvoicing", category: "documents", feature: "documentInvoicing" },
  { key: "documentQuotes", category: "documents", feature: "documentQuotes" },
  { key: "documentForms", category: "documents", feature: "documentForms" },
  { key: "documentProtection", category: "documents", feature: "documentProtection", detail: true },
  { key: "documentStamps", category: "documents", feature: "documentStamps" },
  // Marketing et fidélisation
  { key: "promoCodes", category: "marketing", feature: "promoCodes" },
  { key: "birthdayOffer", category: "marketing", feature: "promoCodes" },
  { key: "winback", category: "marketing", feature: "promoCodes" },
  { key: "googleReviews", category: "marketing", feature: "googleReviews" },
  { key: "loyalty", category: "marketing", feature: "loyalty" },
  { key: "giftCards", category: "marketing", feature: "giftCards" },
  { key: "marketingAutomation", category: "marketing", feature: "marketingAutomation" },
  // Paiements
  { key: "onlinePayment", category: "payments", feature: "onlinePayment" },
  { key: "accountingExport", category: "payments", feature: "accountingExport" },
  // Intelligence artificielle
  { key: "aiChatbot", category: "ai", feature: "aiChatbot", limit: "aiChatConversations" },
  { key: "aiTexts", category: "ai", feature: "aiTexts", limit: "aiTexts" },
  { key: "aiImages", category: "ai", feature: "aiImages", limit: "aiImages" },
  // WhatsApp et SMS
  { key: "emailReminders", category: "messaging", feature: "onlineBooking" },
  { key: "sms", category: "messaging", limit: "smsPerMonth", always: true },
  // Aucun SMS inclus : rappels par SMS à activer en option depuis l'espace gérante.
  {
    key: "smsOption",
    category: "messaging",
    feature: "onlineBooking",
    whenZero: "smsPerMonth",
    optional: true,
  },
  { key: "whatsapp", category: "messaging", feature: "whatsappAssistant", limit: "whatsappConversations" },
  // Statistiques
  { key: "basicStats", category: "stats", always: true },
  { key: "stats", category: "stats", feature: "stats" },
  { key: "reports", category: "stats", feature: "monthlySummary" },
  { key: "occupancy", category: "stats", feature: "performanceInsights" },
  { key: "profitability", category: "stats", feature: "performanceInsights" },
  // Hébergement et domaines
  { key: "hosting", category: "hosting", feature: "mobileReady" },
  { key: "subdomain", category: "hosting", always: true, detail: true },
  { key: "customDomain", category: "hosting", feature: "customDomain" },
  { key: "freeDomain", category: "hosting", feature: "freeDomain" },
  { key: "maintenance", category: "hosting", feature: "maintenance" },
  // Assistance
  { key: "helpCenter", category: "support", feature: "helpCenter", detail: true },
  { key: "technicalSupport247", category: "support", feature: "technicalSupport247" },
  { key: "whatsappSupport", category: "support", feature: "whatsappSupport" },
  { key: "ticketSupport", category: "support", feature: "ticketSupport" },
  { key: "priorityHumanSupport", category: "support", feature: "priorityHumanSupport" },
];

/** Valeur d'une case : non inclus, inclus, ou un quota (null = illimité). */
export type GridCell = { included: false } | { included: true; count?: number | null; optional?: boolean };

function cellOf(def: RowDef, plan: GridPlan): GridCell {
  if (def.unless && plan.features[def.unless]) return { included: false };
  if (def.whenZero && plan.limits[def.whenZero] !== 0) return { included: false };
  if (def.feature && !plan.features[def.feature]) return { included: false };
  if (!def.feature && !def.always) return { included: false };
  if (def.optional) return { included: true, optional: true };
  if (!def.limit) return { included: true };
  const value = plan.limits[def.limit];
  // Quota à 0 : non inclus (ex. SMS du Basic).
  if (value === 0) return { included: false };
  if (value === null || value === undefined) return { included: true, count: null };
  return { included: true, count: def.scale ? Math.round((value / def.scale) * 10) / 10 : value };
}

const sameCell = (a: GridCell, b: GridCell) => JSON.stringify(a) === JSON.stringify(b);

export type GridRow = {
  key: string;
  category: GridCategory;
  solution: Solution | null;
  soon: boolean;
  cells: GridCell[];
};

/** Tableau comparatif : lignes rangées par catégorie, une case par pack. */
export function gridComparison(plans: GridPlan[], soon: ReadonlySet<string>) {
  const rows: GridRow[] = ROWS.map((def) => ({
    key: def.key,
    category: def.category,
    solution: def.solution ?? null,
    soon: Boolean(def.feature && soon.has(String(def.feature))),
    cells: plans.map((plan) => cellOf(def, plan)),
  })).filter((row) => row.cells.some((cell) => cell.included));
  return GRID_CATEGORIES.map((category) => ({
    category,
    rows: rows.filter((row) => row.category === category),
  })).filter((group) => group.rows.length > 0);
}

export type CardLine = { key: string; count?: number | null; soon: boolean; solution: Solution | null };

const MAX_MISSING = 3;

/**
 * Ordre des lignes en tête des cartes : ce qui fait choisir un pack d'abord (réservation,
 * paiement, rappels, clients, équipe…), puis le reste dans l'ordre du catalogue.
 */
const CARD_ORDER = [
  // Ce qui fait choisir un pack à un institut, du plus important au moins important : le site
  // fait pour elle, la réservation, les rappels et les acomptes, puis l'équipe.
  "fullSite",
  "siteCreation",
  "bookings",
  "emailReminders",
  "onlinePayment",
  "members",
  "multilingual",
  "aiChatbot",
  "giftCards",
  "loyalty",
  "documentAiSort",
  "documentEdit",
  "documentSign",
  "documentSignatures",
  "documentExport",
  "documentInvoicing",
  "documentQuotes",
  "documents",
  "documentStamps",
  "profitability",
  "occupancy",
  "reports",
  "freeDomain",
  "smsOption",
  "sms",
  "customers",
  "customerImport",
  "priorityHumanSupport",
  "googleBusiness",
  "searchConsole",
  "setupAssistance",
  "favicon",
  "winback",
];

const cardRank = (key: string) => {
  const index = CARD_ORDER.indexOf(key);
  return index === -1 ? CARD_ORDER.length : index;
};

/**
 * Contenu d'une carte : « Tout le pack précédent », puis ce que le pack
 * ajoute (ou améliore), les fonctions annoncées à part ; et ce qui lui manque
 * par rapport au pack suivant (« Non inclus » : 3 lignes au plus, plus les
 * fonctions annoncées marquées notIncludedEvenIfSoon). Les lignes
 * de détail ne figurent que dans le comparatif.
 */
export function gridCard(plan: GridPlan, plans: GridPlan[], soon: ReadonlySet<string>) {
  const index = plans.findIndex((item) => item.code === plan.code);
  const previous = index > 0 ? plans[index - 1] : undefined;
  const next = plans[index + 1];
  const line = (def: RowDef, target: GridPlan): CardLine => {
    const cell = cellOf(def, target);
    return {
      key: def.key,
      count: cell.included ? cell.count : undefined,
      soon: Boolean(def.feature && soon.has(String(def.feature))),
      solution: def.solution ?? null,
    };
  };
  const added = ROWS.filter((def) => {
    if (def.detail) return false;
    const cell = cellOf(def, plan);
    // Seulement ce que le pack ajoute au précédent : pas de répétition d'une carte à l'autre.
    return cell.included && (!previous || !sameCell(cell, cellOf(def, previous)));
  })
    // L'ordre des cartes (le plus important d'abord), puis celui du catalogue (tri stable).
    .sort((a, b) => cardRank(a.key) - cardRank(b.key))
    .map((def) => line(def, plan));
  // Ce que le pack suivant ajoute : 3 lignes disponibles au plus. Les fonctions annoncées
  // (« Bientôt ») n'y figurent que si elles sont marquées notIncludedEvenIfSoon.
  const gaps = next
    ? ROWS.filter((def) => !def.detail && !cellOf(def, plan).included && cellOf(def, next).included).map(
        (def) => ({ def, item: line(def, next) }),
      )
    : [];
  const missing = [
    ...gaps
      .filter(({ item }) => !item.soon)
      .slice(0, MAX_MISSING)
      .map(({ item }) => item),
    ...gaps.filter(({ def, item }) => item.soon && def.notIncludedEvenIfSoon).map(({ item }) => item),
  ];
  return {
    previous: previous?.code ?? null,
    /** Disponible aujourd'hui. */
    included: added.filter((item) => !item.soon),
    /** Annoncé (« Bientôt »), présenté à part. */
    upcoming: added.filter((item) => item.soon),
    missing,
  };
}
