import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden, SelectField, TextArea, TextField, ToggleField } from "@/components/admin/fields";
import { MoreOptions } from "@/components/admin/MoreOptions";
import { ui } from "@/components/ui/styles";
import { pickLocalized, type LocalizedText } from "@/i18n/locales";
import { adminQuery } from "@/lib/admin/mutation";
import { loadTenantOverview } from "@/lib/admin/tenant";
import {
  PAGE_PHOTO_FIELD,
  PAGE_TEXT_FIELDS,
  SITE_PAGE_KEYS,
  getPages,
  type PageContent,
} from "@/modules/content/pages";
import { listActiveAssets } from "@/modules/media/assets";
import { savePageAction } from "../../actions";

/** Textes des pages du site (dans la langue principale du client). */
export default async function PagesPage({ params }: PageProps<"/[locale]/admin/clients/[tenantId]/pages">) {
  const { tenantId } = await params;
  const [t, tPhotos, tCommon, tLanguages, overview, { pages, photos }] = await Promise.all([
    getTranslations("admin.tenant.pages"),
    getTranslations("admin.tenant.photos"),
    getTranslations("common"),
    getTranslations("languages"),
    loadTenantOverview(tenantId),
    adminQuery(async (tx) => ({
      pages: await getPages(tx, tenantId),
      photos: await listActiveAssets(tx, tenantId),
    })),
  ]);
  const locale = overview.tenant.defaultLocale as "fr";
  const photoOptions = [
    { value: "", label: t("noPhoto") },
    ...photos
      .filter((photo) => photo.kind !== "logo")
      .map((photo, index) => ({
        value: photo.id,
        label: pickLocalized(photo.alt, locale) || tPhotos("number", { n: index + 1 }),
      })),
  ];

  return (
    <>
      <p className="text-ink/70">{t("language", { language: tLanguages(locale) })}</p>
      {SITE_PAGE_KEYS.map((pageKey) => {
        const page = pages.find((item) => item.pageKey === pageKey);
        const content = (page?.content ?? {}) as PageContent;
        const photoField = PAGE_PHOTO_FIELD[pageKey];
        return (
          // Une ligne par page (nom et état), ouverte une à la fois.
          <details key={pageKey} name="page" className={`${ui.card} group !py-2`}>
            <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
              <h2 className="min-w-0 flex-1 truncate text-lg font-bold">{t(`pageNames.${pageKey}`)}</h2>
              <span
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${page?.isPublished ? "bg-success/15 text-[#1e6b48]" : "bg-navy/5 text-ink/70"}`}
              >
                {page?.isPublished ? t("publishedBadge") : t("hiddenBadge")}
              </span>
              <span aria-hidden="true" className="shrink-0 text-ink/50 transition group-open:rotate-180">
                ▾
              </span>
            </summary>
            <ActionForm action={savePageAction} submitLabel={tCommon("save")} className="mt-2 mb-3 space-y-4">
              <Hidden values={{ tenantId, pageKey }} />
              <div className="rounded-xl border border-navy/10 px-4">
                <ToggleField
                  name="isPublished"
                  label={t("published")}
                  defaultChecked={page?.isPublished ?? false}
                />
              </div>
              {PAGE_TEXT_FIELDS[pageKey].map((field) => (
                <TextArea
                  key={field}
                  id={`${pageKey}-${field}`}
                  name={`text.${field}`}
                  label={t(`fields.${field}`)}
                  defaultValue={pickLocalized(content[field] as LocalizedText | undefined, locale)}
                  rows={["intro", "body", "access", "extra"].includes(field) ? 4 : 1}
                />
              ))}
              {photoField && (
                <SelectField
                  id={`${pageKey}-photo`}
                  name="photoAssetId"
                  label={t("photo")}
                  options={photoOptions}
                  defaultValue={(content[photoField] as string) ?? ""}
                />
              )}
              {/* Titre et description pour Google : repliés, envoyés avec le formulaire. */}
              <MoreOptions>
                <TextField
                  id={`${pageKey}-seo-title`}
                  name="seoTitle"
                  label={t("seoTitle")}
                  defaultValue={pickLocalized(page?.seoTitle, locale)}
                />
                <TextField
                  id={`${pageKey}-seo-description`}
                  name="seoDescription"
                  label={t("seoDescription")}
                  defaultValue={pickLocalized(page?.seoDescription, locale)}
                />
              </MoreOptions>
            </ActionForm>
          </details>
        );
      })}
    </>
  );
}
