import { ui } from "@/components/ui/styles";
import { SignOutButton } from "@/components/auth/SignOutButton";
import { getTranslations } from "next-intl/server";
import { MoreSearch } from "@/components/manager/MoreSearch";
import { Link } from "@/i18n/navigation";
import { managerPage } from "@/lib/manager/page";
import { canAccess, type ManagerArea } from "@/modules/team/access";
import type { PlanFeatures } from "@/db/schema";
import type { LocalizedText } from "@/i18n/locales";
import { dataExportAllowed } from "@/modules/export/business-data";
import { referralRewardMonths } from "@/modules/billing/referrals";
import { toolsOverview } from "@/modules/stats/tools";
import { and, eq } from "drizzle-orm";
import { assets } from "@/db/schema";
import { storage } from "@/lib/storage";
import { ownerCardMember } from "@/modules/team/staff";

/** Pictogrammes des rubriques (traits, même style que les onglets du bas). */
const ICONS = {
  stats: "M3 3v18h18M7 15l4-4 3 3 5-6",
  team: "M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 19v-1a4 4 0 0 0-3-3.87M16 2.13a4 4 0 0 1 0 7.75",
  calendar:
    "M8 3v4M16 3v4M3 10h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01",
  unavailability:
    "M8 3v4M16 3v4M3 10h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2M10 14l4 4M14 14l-4 4",
  shop: "M5.5 8.5h13l-1 11.5h-11zM9 8.5V7a3 3 0 0 1 6 0v1.5",
  orders: "M4 7.5 12 3.5l8 4v9l-8 4-8-4zM4 7.5l8 4 8-4M12 11.5v9",
  promotions: "M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8M7.5 7.5h.01",
  promo:
    "M3 9a3 3 0 0 0 0 6v3a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-3a3 3 0 0 0 0-6V6a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1zM14 5v2M14 11v2M14 17v2",
  giftCards:
    "M20 12v9H4v-9M2 7h20v5H2zM12 22V7M12 7H7.5a2.5 2.5 0 1 1 0-5C11 2 12 7 12 7M12 7h4.5a2.5 2.5 0 1 0 0-5C13 2 12 7 12 7",
  loyalty:
    "M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7z",
  payments: "M2 7a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2zM2 10h20M6 15h4",
  subscription: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M9 13h6M9 17h6",
  referral: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M19 8v6M22 11h-6",
  assistant: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM8 9h8M8 13h5",
  settings: "M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M16 4v4M10 10v4M16 16v4",
  requests: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",
  customerData: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10",
  export: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3",
  help: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01",
  documents:
    "M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z",
  forms: "M9 3h6v3H9zM7 4.5H5V21h14V4.5h-2M8 11h8M8 15h8M8 19h5",
  pdf: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 18l2.5-.5 5-5a1.4 1.4 0 0 0-2-2l-5 5z",
  billing: "M6 2h12v20l-3-2-3 2-3-2-3 2zM9 7h6M9 11h6M9 15h4",
  notes: "M4 4h16v12l-4 4H4zM16 20v-4h4M8 9h8M8 13h5",
} as const;

type Key = keyof typeof ICONS;

/** `feature` : rubrique affichée seulement si le pack de l'établissement la comprend (l'une d'elles, pour une liste). */
/** `area` : partie de l'espace (un collaborateur ne voit que celles que la gérante lui a ouvertes). */
type Item = {
  key: Key;
  href: string;
  area: ManagerArea;
  feature?: keyof PlanFeatures | (keyof PlanFeatures)[];
};

const GROUPS: { key: "activity" | "documents" | "sell" | "account" | "support"; items: Item[] }[] = [
  {
    key: "activity",
    items: [
      { key: "stats", href: "/plus/statistiques", area: "stats" },
      { key: "notes", href: "/plus/notes", area: "agenda" },
      { key: "team", href: "/plus/equipe", area: "owner" },
      { key: "unavailability", href: "/indisponibilites", area: "agenda" },
      { key: "calendar", href: "/plus/agenda-telephone", area: "owner" },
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
    key: "sell",
    items: [
      // Boutique : produits en vente (solution Commerce).
      { key: "shop", href: "/plus/boutique", area: "shop", feature: "commerce" },
      { key: "orders", href: "/plus/commandes", area: "shop", feature: "commerce" },
      { key: "promotions", href: "/plus/promotions", area: "marketing", feature: "promotions" },
      { key: "promo", href: "/plus/codes-promo", area: "marketing", feature: "promoCodes" },
      { key: "giftCards", href: "/plus/cartes-cadeaux", area: "marketing", feature: "giftCards" },
      // Fidélité et anniversaire des clientes (offert avec les codes promo).
      { key: "loyalty", href: "/plus/fidelite", area: "marketing", feature: ["loyalty", "promoCodes"] },
      // Assistant du site (chatbot) : packs qui le comprennent.
      { key: "assistant", href: "/plus/assistant", area: "owner", feature: "aiChatbot" },
    ],
  },
  {
    key: "account",
    items: [
      { key: "payments", href: "/plus/paiements", area: "owner", feature: "onlinePayment" },
      { key: "subscription", href: "/plus/abonnement", area: "owner" },
      { key: "referral", href: "/plus/parrainage", area: "owner" },
      { key: "settings", href: "/plus/reglages", area: "owner" },
      { key: "export", href: "/plus/exporter", area: "owner" },
    ],
  },
  {
    key: "support",
    items: [
      { key: "requests", href: "/plus/demandes", area: "site" },
      { key: "customerData", href: "/plus/donnees-clientes", area: "owner", feature: "customerSpace" },
      { key: "help", href: "/plus/aide", area: "agenda" },
    ],
  },
];

/** Couleur de chaque thème : pastille de l'icône. */
const TONES = {
  activity: "bg-[#e8ebfa] text-[#3a4bb8]",
  documents: "bg-[#e6f1fb] text-[#2a5f9e]",
  sell: "bg-[#fbe8ee] text-[#9c3458]",
  account: "bg-[#e3f4ee] text-[#1f7a5f]",
  support: "bg-[#fdf1e0] text-[#8a5212]",
} as const;

/** Rubriques dont la tuile affiche un compteur en direct. */
type CountKey = keyof Awaited<ReturnType<typeof toolsOverview>>;
const COUNTED = new Set<Key>([
  "orders",
  "team",
  "unavailability",
  "promotions",
  "promo",
  "giftCards",
  "requests",
  "customerData",
]);
/** Compteurs qui demandent une action de la gérante : mis en avant quand ils ne sont pas nuls. */
const TO_HANDLE = new Set<Key>(["customerData", "orders"]);

/**
 * Onglet « Plus » : la carte « Mon profil » (page à part), une recherche, puis tous les outils
 * en listes rangées par thème, avec leurs compteurs.
 */
export default async function MorePage({ params }: PageProps<"/[locale]/espace/[tenantId]/plus">) {
  const page = await managerPage(params, "agenda");
  const t = await getTranslations("manager.more");
  const counts = await page.db((tx) => toolsOverview(tx, page.tenantId, page.tenant.timezone));
  // Export : packs qui le comprennent, ou abonnement en cours de résiliation.
  const canExport = await page.db((tx) => dataExportAllowed(tx, page.tenantId, page.tenant.features));
  // Parrainage : rubrique affichée seulement s'il est activé (mois offerts réglés dans l'admin).
  const referralOn = (await page.db((tx) => referralRewardMonths(tx))) > 0;
  // Carte « Mon profil » : photo, nom et métier de la gérante.
  const owner = canAccess(page.space, "owner");
  const photoId = page.business.profile?.photoAssetId ?? null;
  const [photo] =
    owner && photoId
      ? await page.db((tx) =>
          tx
            .select({ storageKey: assets.storageKey })
            .from(assets)
            .where(
              and(eq(assets.tenantId, page.tenantId), eq(assets.id, photoId), eq(assets.status, "active")),
            ),
        )
      : [];
  const profileName = page.multiBusiness ? page.business.name : page.tenant.name;
  const profileText = (value: LocalizedText | null | undefined) =>
    value?.[page.tenant.defaultLocale as keyof typeof value] ?? "";
  const cardMember =
    owner && (page.tenant.templateKey === "atelier" || page.multiBusiness)
      ? await page.db((tx) => ownerCardMember(tx, page.tenantId, page.business))
      : null;
  const role = profileText(cardMember?.role) || profileText(page.business.profile?.role);

  const groups = GROUPS.map((group) => ({
    ...group,
    // Pas de rubrique pour une fonction que le pack ne comprend pas : le menu reste court.
    items: group.items.filter(
      (item) =>
        canAccess(page.space, item.area) &&
        (item.key !== "export" || canExport) &&
        (item.key !== "referral" || referralOn) &&
        (!item.feature || [item.feature].flat().some((feature) => page.tenant.features[feature])),
    ),
  })).filter((group) => group.items.length > 0);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
          {t("title")}
        </h1>
        <p className="mt-1 text-ink-soft">{t("subtitle")}</p>
      </div>

      {owner && (
        <Link
          href={`${page.base}/plus/profil`}
          className="group flex items-center gap-4 rounded-[1.25rem] border border-hairline bg-white p-4 shadow-[0_1px_2px_rgba(15,24,48,.04)] transition hover:border-accent-line sm:p-5"
        >
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={storage().publicUrl(photo.storageKey)}
              alt=""
              className="size-14 shrink-0 rounded-full object-cover ring-1 ring-hairline"
            />
          ) : (
            <span
              aria-hidden="true"
              className="flex size-14 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xl font-semibold text-accent-strong"
            >
              {profileName.trim().charAt(0).toUpperCase()}
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[1.0625rem] font-semibold text-night">{profileName}</span>
            <span className="block truncate text-sm text-ink-soft">{role || t("profileCard.empty")}</span>
          </span>
          <span className="hidden text-sm font-medium text-accent sm:inline">{t("profileCard.edit")}</span>
          <Chevron />
        </Link>
      )}

      <MoreSearch placeholder={t("search.placeholder")} empty={t("search.empty")} />

      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        {groups.map((group) => (
          <section
            key={group.key}
            aria-labelledby={`more-${group.key}`}
            data-tool-group=""
            className="min-w-0"
          >
            <h2
              id={`more-${group.key}`}
              className="mb-2 px-1 text-[0.8125rem] font-medium tracking-[0.08em] text-ink-soft uppercase"
            >
              {t(`groups.${group.key}`)}
            </h2>
            <ul className="divide-y divide-hairline overflow-hidden rounded-[1.25rem] border border-hairline bg-white shadow-[0_1px_2px_rgba(15,24,48,.04)]">
              {group.items.map((item) => {
                const count = COUNTED.has(item.key) ? counts[item.key as CountKey] : null;
                const urgent = count !== null && count > 0 && TO_HANDLE.has(item.key);
                return (
                  <li key={item.key} data-tool="" data-tool-text={`${t(item.key)} ${t(`desc.${item.key}`)}`}>
                    <Link
                      href={`${page.base}${item.href}`}
                      className="group flex min-h-16 items-center gap-3.5 px-4 py-3 transition hover:bg-mist-50"
                    >
                      <span
                        className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${TONES[group.key]}`}
                      >
                        <svg
                          aria-hidden="true"
                          viewBox="0 0 24 24"
                          className="size-5"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.7"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d={ICONS[item.key]} />
                        </svg>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium leading-snug text-night">{t(item.key)}</span>
                        <span className="block truncate text-[0.8125rem] leading-snug text-ink-soft">
                          {t(`desc.${item.key}`)}
                        </span>
                      </span>
                      {count !== null && (count > 0 || urgent) && (
                        <span
                          className={`shrink-0 rounded-full px-2.5 py-0.5 text-[0.8125rem] font-medium tabular-nums ${
                            urgent ? "bg-[#fdf3e2] text-[#8a5212]" : "bg-accent-soft text-accent-strong"
                          }`}
                        >
                          {t(`badge.${item.key as CountKey}`, { count })}
                        </span>
                      )}
                      <Chevron />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>

      {/* Déconnexion : ici sur téléphone (le bandeau du haut n'est affiché que sur ordinateur). */}
      <div className="lg:hidden">
        <SignOutButton className={ui.secondaryButton} />
      </div>
    </div>
  );
}

function Chevron() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-4 shrink-0 text-ink-soft/60 transition group-hover:translate-x-0.5 group-hover:text-accent"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}
