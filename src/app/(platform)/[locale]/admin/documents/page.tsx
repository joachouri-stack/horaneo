import { AdminSubNav } from "@/components/admin/AdminSubNav";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden, TextArea, TextField } from "@/components/admin/fields";
import { ui } from "@/components/ui/styles";
import { resolveLocale } from "@/i18n/translator";
import { adminQuery } from "@/lib/admin/mutation";
import { requireAdmin } from "@/lib/auth/session";
import { formatDate } from "@/lib/format";
import { getLegalDocument, LEGAL_KEYS, legalIdentityInput, salesOpen } from "@/modules/legal/documents";
import { getPlatformSetting } from "@/modules/settings";
import { publishLegalAction, saveLegalIdentityAction } from "../commandes/actions";

const summaryClass = "flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden";
const badge = {
  done: "inline-block rounded-full bg-success/15 px-3 py-0.5 text-sm font-semibold text-[#1e6b48]",
  todo: "inline-block rounded-full bg-navy/10 px-3 py-0.5 text-sm font-semibold text-night",
};
const chevron = (
  <span aria-hidden="true" className="shrink-0 text-ink/50 transition group-open:rotate-180">
    ▾
  </span>
);

/**
 * Documents légaux du site commercial, par langue, versionnés. Une ligne par document
 * (titre et état), qui s'ouvre pour le modifier ; l'identité de l'entreprise en tête.
 */
export default async function LegalDocumentsPage({ params }: PageProps<"/[locale]/admin/documents">) {
  const locale = resolveLocale((await params).locale);
  setRequestLocale(locale);
  await requireAdmin(locale);
  const [t, tLegal] = await Promise.all([getTranslations("admin.documents"), getTranslations("legal")]);
  const { docs, identity, open } = await adminQuery(async (tx) => ({
    docs: await Promise.all(
      LEGAL_KEYS.map(async (key) => ({ key, doc: await getLegalDocument(tx, key, locale) })),
    ),
    identity: await getPlatformSetting(tx, "legal_identity"),
    open: await salesOpen(tx),
  }));
  const identityFields = Object.keys(legalIdentityInput.shape) as (keyof typeof identity)[];
  const filled = identityFields.filter((field) => (identity[field] ?? "").trim() !== "").length;
  return (
    <main id="contenu" className="mx-auto max-w-4xl space-y-6 px-4 py-8 lg:mx-0 lg:px-8">
      <h1 className="text-3xl font-extrabold">{t("title")}</h1>
      <AdminSubNav group="settings" current="/admin/documents" />
      <p className="text-ink/80">{t("intro")}</p>
      <p className={open ? ui.success : ui.error}>
        {open ? t("identity.salesOpen") : t("identity.salesClosed")}
      </p>
      {/* Une ligne par document : un seul ouvert à la fois. */}
      <ul className="space-y-3">
        <li>
          <details name="legal" className={`${ui.card} group`}>
            <summary className={summaryClass}>
              <span className="min-w-0 flex-1">
                <span className="block text-lg font-semibold text-night">{t("identity.title")}</span>
                <span className={`mt-1 ${filled === identityFields.length ? badge.done : badge.todo}`}>
                  {t("identity.filled", { count: filled, total: identityFields.length })}
                </span>
              </span>
              {chevron}
            </summary>
            <p className="mt-4 mb-4 text-sm text-ink/70">{t("identity.intro")}</p>
            <ActionForm
              action={saveLegalIdentityAction}
              submitLabel={t("identity.save")}
              className="space-y-4"
            >
              {identityFields.map((field) => (
                <TextField
                  key={field}
                  id={`identity-${field}`}
                  name={field}
                  label={tLegal(`identity.fields.${field}`)}
                  defaultValue={identity[field] ?? ""}
                />
              ))}
            </ActionForm>
          </details>
        </li>
        {docs.map(({ key, doc }) => {
          const published = doc && doc.locale === locale ? doc : null;
          return (
            <li key={key}>
              <details name="legal" className={`${ui.card} group`}>
                <summary className={summaryClass}>
                  <span className="min-w-0 flex-1">
                    <span className="block text-lg font-semibold text-night">{tLegal(`titles.${key}`)}</span>
                    <span className={`mt-1 ${published ? badge.done : badge.todo}`}>
                      {published
                        ? t("publishedOn", {
                            version: published.version,
                            date: formatDate(published.publishedAt ?? published.createdAt, locale),
                          })
                        : t("notPublished")}
                    </span>
                  </span>
                  {chevron}
                </summary>
                {!published && <p className="mt-4 text-sm text-ink/70">{t("none")}</p>}
                <ActionForm action={publishLegalAction} submitLabel={t("publish")} className="mt-4 space-y-4">
                  <Hidden values={{ key, locale }} />
                  <TextField
                    id={`title-${key}`}
                    name="title"
                    label={t("titleLabel")}
                    defaultValue={doc?.title ?? tLegal(`titles.${key}`)}
                    required
                  />
                  <TextArea
                    id={`content-${key}`}
                    name="content"
                    label={t("content")}
                    hint={t("contentHint")}
                    defaultValue={doc?.content ?? ""}
                    rows={12}
                  />
                </ActionForm>
              </details>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
