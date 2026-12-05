import { ui } from "@/components/ui/styles";
import { SignOutButton } from "@/components/auth/SignOutButton";
import { getTranslations } from "next-intl/server";
import { MoreSearch } from "@/components/manager/MoreSearch";
import { Link } from "@/i18n/navigation";
import { managerPage } from "@/lib/manager/page";
import { canAccess } from "@/modules/team/access";
import { visibleToolGroups, type ToolKey } from "@/lib/manager/tools";
import { TOOL_ICONS } from "@/components/manager/tool-icons";
import type { LocalizedText } from "@/i18n/locales";
import { dataExportAllowed } from "@/modules/export/business-data";
import { referralRewardMonths } from "@/modules/billing/referrals";
import { toolsOverview } from "@/modules/stats/tools";
import { and, eq } from "drizzle-orm";
import { assets } from "@/db/schema";
import { storage } from "@/lib/storage";
import { ownerCardMember } from "@/modules/team/staff";

/** Couleur de chaque thème : pastille de l'icône. */
const TONES = {
  activity: "bg-[#e8ebfa] text-[#3a4bb8]",
  documents: "bg-[#e6f1fb] text-[#2a5f9e]",
  sell: "bg-[#fbe8ee] text-[#9c3458]",
  account: "bg-[#e3f4ee] text-[#1f7a5f]",
} as const;

/**
 * Compteurs affichés : seulement ce qui attend une action de la gérante (commandes à préparer,
 * demandes de clients sur leurs données), pour ne pas couvrir la page de pastilles.
 */
const TO_HANDLE = ["customerData", "orders"] as const;
type CountKey = (typeof TO_HANDLE)[number];
const isCounted = (key: ToolKey): key is CountKey => (TO_HANDLE as readonly ToolKey[]).includes(key);

/**
 * Onglet « Plus » : la carte « Mon profil » (page à part), une recherche, puis tous les outils
 * en listes rangées par thème (les mêmes que la barre latérale sur ordinateur).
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
  // Présentation sur le site seulement pour le modèle Atelier ou plusieurs établissements :
  // sinon la page « Mon profil » ne contient que la photo, la carte ne promet rien de plus.
  const withTexts = page.tenant.templateKey === "atelier" || page.multiBusiness;
  const cardMember =
    owner && withTexts ? await page.db((tx) => ownerCardMember(tx, page.tenantId, page.business)) : null;
  const role = profileText(cardMember?.role) || profileText(page.business.profile?.role);

  // Pas de rubrique pour une fonction que le pack ne comprend pas : le menu reste court.
  const groups = visibleToolGroups({
    space: page.space,
    features: page.tenant.features,
    canExport,
    referralOn,
  });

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
            <span className="block truncate text-sm text-ink-soft">
              {role ||
                t(
                  withTexts ? "profileCard.empty" : photo ? "profileCard.photoSet" : "profileCard.emptyPhoto",
                )}
            </span>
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
                const count = isCounted(item.key) ? counts[item.key] : 0;
                return (
                  <li
                    key={item.key}
                    data-tool=""
                    data-tool-text={`${t(item.key)} ${t(`desc.${item.key}`)} ${t(`keywords.${item.key}`)}`}
                  >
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
                          <path d={TOOL_ICONS[item.key]} />
                        </svg>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium leading-snug text-night">{t(item.key)}</span>
                        <span className="block truncate text-[0.8125rem] leading-snug text-ink-soft">
                          {t(`desc.${item.key}`)}
                        </span>
                      </span>
                      {count > 0 && (
                        <span className="shrink-0 rounded-full bg-[#fdf3e2] px-2.5 py-0.5 text-[0.8125rem] font-medium tabular-nums text-[#8a5212]">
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
