import type { PlanFeatures } from "@/db/schema";
import { canAccess, type ManagerArea, type SpaceAccess } from "@/modules/team/access";

/**
 * Outils de l'espace gérante rangés par thème : une seule liste pour l'onglet « Plus »
 * (téléphone) et la barre latérale (ordinateur), pour que la gérante retrouve partout
 * les mêmes rubriques, dans le même ordre.
 */
export type ToolKey =
  | "stats"
  | "notes"
  | "team"
  | "unavailability"
  | "loyalty"
  | "promotions"
  | "campaigns"
  | "promo"
  | "giftCards"
  | "shop"
  | "orders"
  | "assistant"
  | "billing"
  | "documents"
  | "forms"
  | "pdf"
  | "settings"
  | "calendar"
  | "payments"
  | "subscription"
  | "referral"
  | "export"
  | "customerData"
  | "help";

export type ToolGroupKey = "activity" | "sell" | "documents" | "account";

/** `feature` : rubrique affichée seulement si le pack la comprend (l'une d'elles, pour une liste). */
/** `area` : partie de l'espace (un collaborateur ne voit que celles que la gérante lui a ouvertes). */
type Tool = {
  key: ToolKey;
  href: string;
  area: ManagerArea;
  feature?: keyof PlanFeatures | (keyof PlanFeatures)[];
};

export const TOOL_GROUPS: { key: ToolGroupKey; items: Tool[] }[] = [
  {
    // Mon institut : le quotidien.
    key: "activity",
    items: [
      { key: "stats", href: "/plus/statistiques", area: "stats" },
      { key: "notes", href: "/plus/notes", area: "agenda" },
      { key: "team", href: "/plus/equipe", area: "owner" },
      { key: "unavailability", href: "/indisponibilites", area: "agenda" },
    ],
  },
  {
    // Faire revenir les clientes et vendre.
    key: "sell",
    items: [
      // Fidélité et anniversaire des clientes (offert avec les codes promo).
      { key: "loyalty", href: "/plus/fidelite", area: "marketing", feature: ["loyalty", "promoCodes"] },
      { key: "promotions", href: "/plus/promotions", area: "marketing", feature: "promotions" },
      // Campagnes e-mail : toujours visibles ; sans le pack qui les comprend, la page les présente.
      { key: "campaigns", href: "/plus/campagnes", area: "marketing" },
      { key: "promo", href: "/plus/codes-promo", area: "marketing", feature: "promoCodes" },
      { key: "giftCards", href: "/plus/cartes-cadeaux", area: "marketing", feature: "giftCards" },
      // Boutique : produits en vente (solution Commerce).
      { key: "shop", href: "/plus/boutique", area: "shop", feature: "commerce" },
      { key: "orders", href: "/plus/commandes", area: "shop", feature: "commerce" },
      // Assistant du site (chatbot) : packs qui le comprennent.
      { key: "assistant", href: "/plus/assistant", area: "owner", feature: "aiChatbot" },
    ],
  },
  {
    key: "documents",
    items: [
      { key: "billing", href: "/documents/factures", area: "documents", feature: "documents" },
      { key: "documents", href: "/documents", area: "documents", feature: "documents" },
      { key: "forms", href: "/documents/formulaires", area: "documents", feature: "documents" },
      { key: "pdf", href: "/documents/pdf", area: "documents", feature: "documents" },
    ],
  },
  {
    // Compte et réglages : ce qu'on ouvre rarement, en dernier.
    key: "account",
    items: [
      { key: "settings", href: "/plus/reglages", area: "owner" },
      { key: "calendar", href: "/plus/agenda-telephone", area: "owner" },
      { key: "payments", href: "/plus/paiements", area: "owner", feature: "onlinePayment" },
      { key: "subscription", href: "/plus/abonnement", area: "owner" },
      { key: "referral", href: "/plus/parrainage", area: "owner" },
      { key: "export", href: "/plus/exporter", area: "owner" },
      { key: "customerData", href: "/plus/donnees-clientes", area: "owner", feature: "customerSpace" },
      // Aide : questions fréquentes, contact et demandes à l'équipe.
      { key: "help", href: "/plus/aide", area: "agenda" },
    ],
  },
];

/** Rubriques ouvertes à cette personne, pour ce pack (sans groupe vide). */
export function visibleToolGroups(input: {
  space: SpaceAccess;
  features: PlanFeatures;
  /** Export des données : packs qui le comprennent, ou abonnement en cours de résiliation. */
  canExport: boolean;
  /** Parrainage : seulement s'il est activé (mois offerts réglés dans l'admin). */
  referralOn: boolean;
}) {
  return TOOL_GROUPS.map((group) => ({
    key: group.key,
    items: group.items
      .filter(
        (item) =>
          canAccess(input.space, item.area) &&
          (item.key !== "export" || input.canExport) &&
          (item.key !== "referral" || input.referralOn) &&
          (!item.feature || [item.feature].flat().some((feature) => input.features[feature])),
      )
      .map(({ key, href }) => ({ key, href })),
  })).filter((group) => group.items.length > 0);
}

export type VisibleToolGroups = ReturnType<typeof visibleToolGroups>;
