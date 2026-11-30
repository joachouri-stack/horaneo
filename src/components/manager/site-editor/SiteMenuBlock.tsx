import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden, TextField, ToggleField } from "@/components/admin/fields";
import { SiteBlock } from "@/components/manager/site-editor/SiteBlock";
import type { ActionResult } from "@/lib/actions/result";
import type { Transaction } from "@/db/client";
import { pickLocalized } from "@/i18n/locales";
import { Link } from "@/i18n/navigation";
import { arrangeMenu, siteMenuState, type MenuPageKey } from "@/modules/site/menu";
import { loadSiteData } from "@/modules/site/data";
import { menuCandidates } from "@/components/site/menuLinks";
import { MenuEditor, type MenuEditorItem } from "./MenuEditor";
import { STORY_ANCHOR } from "./anchors";

type Action = (previous: ActionResult<unknown> | null, data: FormData) => Promise<ActionResult<unknown>>;

function MenuIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
    >
      <path d="M4 7h16M4 12h16M4 17h10" />
    </svg>
  );
}

/**
 * « Mon site » → Menu du site : le nom de sa page dans le menu, les catégories de prestations
 * qui y ont un lien direct, et les pages facultatives affichées ou non. Infos pratiques, Mes
 * rendez-vous et l'espace professionnel y restent toujours.
 */
export async function SiteMenuBlock({
  tenantId,
  businessId,
  templateKey,
  contentLocale,
  db,
  action,
  servicesHref,
  sendBusinessId = false,
}: {
  tenantId: string;
  /** Entreprise de la gérante : seule sa page et ses catégories sont modifiables ici. */
  businessId: string;
  templateKey: string;
  contentLocale: string;
  db: <T>(fn: (tx: Transaction) => Promise<T>) => Promise<T>;
  action: Action;
  servicesHref: string;
  /** Admin : l'entreprise réglée part avec le formulaire. */
  sendBusinessId?: boolean;
}) {
  const t = await getTranslations("manager.site.editor.menu");
  const [state, site] = await db(
    async (tx) =>
      [await siteMenuState(tx, tenantId), await loadSiteData(tx, tenantId, contentLocale as "fr")] as const,
  );
  const text = (value: Parameters<typeof pickLocalized>[0]) => pickLocalized(value, contentLocale as "fr");
  const atelier = templateKey === "atelier";
  const own = state.businesses.find((business) => business.id === businessId);
  const others = state.businesses.filter((business) => business.id !== businessId && business.slug);
  // Liens directs vers une catégorie : menu du modèle Atelier seulement.
  const categories = atelier ? state.categories.filter((category) => category.businessId === businessId) : [];
  // Modèle Atelier : pas de page Galerie dans le menu.
  const pageKeys: MenuPageKey[] = atelier
    ? ["story", "about", "testimonials"]
    : ["story", "about", "gallery", "testimonials"];
  const published = (key: MenuPageKey) => state.pages.find((page) => page.key === key)?.isPublished !== false;
  const shown = [
    ...(atelier && own?.slug && text(own.profile?.title ?? null) ? [text(own.profile?.title ?? null)] : []),
    ...categories.filter((category) => category.inMenu).map((category) => text(category.name)),
    ...pageKeys.filter(published).map((key) => t(`pages.${key}`)),
  ];

  // Entreprise principale : le menu complet, comme sur le site (ordre, noms, liens affichés).
  const editor: MenuEditorItem[] | null =
    own?.isPrimary && site
      ? arrangeMenu(await menuCandidates(site), site.tenant.menu, contentLocale).map((item) => ({
          key: item.key,
          defaultLabel: item.defaultLabel,
          label: item.label === item.defaultLabel ? "" : item.label,
          visible: item.visible,
          categoryId: item.category ? item.key.slice("category:".length) : undefined,
          last: item.last,
          kind: item.kind,
          empty: item.empty,
          // « À propos » : sa page s'écrit dans le bloc du même nom, juste en dessous.
          editHref: item.key === "story" ? `#${STORY_ANCHOR}` : undefined,
        }))
      : null;
  const summary = editor
    ? editor.filter((item) => item.visible).map((item) => item.label || item.defaultLabel)
    : shown;

  if (editor) {
    return (
      <SiteBlock
        title={t("title")}
        icon={<MenuIcon className="size-5" />}
        summary={summary.join(" · ") || t("summaryEmpty")}
      >
        <p className="text-sm text-ink-soft">{t("editorIntro")}</p>
        <ActionForm action={action} submitLabel={t("save")} successMessage={t("saved")} className="space-y-4">
          <Hidden values={{ tenantId, ...(sendBusinessId ? { businessId } : {}) }} />
          <MenuEditor items={editor} />
          <p className="text-sm text-ink-soft">
            {t("renameHint")}{" "}
            <Link href={servicesHref} className="font-medium text-accent underline">
              {t("servicesLink")}
            </Link>
          </p>
        </ActionForm>
      </SiteBlock>
    );
  }

  return (
    <SiteBlock
      title={t("title")}
      icon={<MenuIcon className="size-5" />}
      summary={shown.join(" · ") || t("summaryEmpty")}
    >
      <p className="text-sm text-ink-soft">{t("intro")}</p>
      <ActionForm action={action} submitLabel={t("save")} successMessage={t("saved")} className="space-y-5">
        <Hidden values={{ tenantId, ...(sendBusinessId ? { businessId } : {}) }} />

        {atelier && own?.slug && (
          <TextField
            name="businessTitle"
            label={t("businessTitle")}
            hint={t("businessTitleHint")}
            defaultValue={text(own.profile?.title ?? null)}
          />
        )}
        {atelier && others.length > 0 && (
          <p className="-mt-2 text-sm text-ink-soft">
            {t("others", {
              names: others
                .map(
                  (business) =>
                    `${text(business.profile?.title ?? null) || business.name} (${business.name})`,
                )
                .join(", "),
            })}
          </p>
        )}

        {categories.length > 0 && (
          <fieldset>
            <legend className="font-medium text-night">{t("categories")}</legend>
            <p className="mt-0.5 text-sm text-ink-soft">{t("categoriesHint")}</p>
            <div className="mt-2 divide-y divide-hairline rounded-xl border border-navy/10 px-4">
              {categories.map((category) => (
                <div key={category.id}>
                  <Hidden values={{ categoryIds: category.id }} />
                  <ToggleField
                    name="inMenu"
                    value={category.id}
                    label={text(category.name)}
                    hint={category.isTraining ? t("training") : undefined}
                    defaultChecked={category.inMenu}
                  />
                </div>
              ))}
            </div>
            <p className="mt-2 text-sm text-ink-soft">
              {t("renameHint")}{" "}
              <Link href={servicesHref} className="font-medium text-accent underline">
                {t("servicesLink")}
              </Link>
            </p>
          </fieldset>
        )}

        {own?.isPrimary && (
          <fieldset>
            <legend className="font-medium text-night">{t("pagesTitle")}</legend>
            <p className="mt-0.5 text-sm text-ink-soft">{t("pagesHint")}</p>
            <div className="mt-2 divide-y divide-hairline rounded-xl border border-navy/10 px-4">
              {pageKeys.map((key) => (
                <div key={key}>
                  <Hidden values={{ pageKeys: key }} />
                  <ToggleField
                    name="published"
                    value={key}
                    label={t(`pages.${key}`)}
                    defaultChecked={published(key)}
                  />
                </div>
              ))}
            </div>
          </fieldset>
        )}

        <p className="text-sm text-ink-soft">{t("always")}</p>
      </ActionForm>
    </SiteBlock>
  );
}
