import { canAccess } from "@/modules/team/access";
import { FeatureLocked } from "@/components/manager/FeatureLocked";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden, TextField } from "@/components/admin/fields";
import { panel } from "@/components/manager/DashboardWidgets";
import { BackLink } from "@/components/manager/BackLink";
import { managerPage } from "@/lib/manager/page";
import { listCategories } from "@/modules/documents/categories";
import { createCategoryAction, deleteCategoryAction, renameCategoryAction } from "../actions";

/** Dossiers des documents : créer, renommer, supprimer (les documents restent). Une ligne par dossier. */
export default async function DocumentCategoriesPage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/documents/categories">) {
  const page = await managerPage(params, "documents");
  // Rubrique hors du pack : ce qu'elle apporte et le pack qui la comprend.
  if (!page.tenant.features.documents)
    return (
      <FeatureLocked
        area="documents"
        feature="documents"
        page={{ ...page, canSeePlans: canAccess(page.space, "owner") }}
      />
    );
  const t = await getTranslations("manager.documents.categories");
  const categories = await page.db((tx) => listCategories(tx, page.tenantId));

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <BackLink href={`${page.base}/documents`}>{t("back")}</BackLink>
        <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
          {t("title")}
        </h1>
        <p className="mt-1 text-ink-soft">{t("subtitle")}</p>
      </div>
      <section aria-labelledby="nouvelle" className={panel}>
        <h2 id="nouvelle" className="mb-3 font-display text-[1.1rem] font-semibold text-night">
          {t("add")}
        </h2>
        <ActionForm
          action={createCategoryAction}
          submitLabel={t("addButton")}
          resetOnSuccess
          className="space-y-3"
        >
          <Hidden values={{ tenantId: page.tenantId }} />
          <TextField name="name" label={t("name")} required />
        </ActionForm>
      </section>
      {categories.length === 0 ? (
        <p className={`${panel} text-ink-soft`}>{t("empty")}</p>
      ) : (
        <ul className="divide-y divide-hairline rounded-[1.4rem] border border-hairline bg-white">
          {categories.map((category) => (
            // Une ligne par dossier sur ordinateur : nom, « Renommer » et « Supprimer » côte à côte.
            <li key={category.id} className="space-y-2 px-4 py-4 sm:flex sm:items-end sm:gap-4 sm:space-y-0">
              <ActionForm
                action={renameCategoryAction}
                submitLabel={t("rename")}
                variant="secondary"
                successMessage={t("saved")}
                className="space-y-2 sm:flex sm:flex-1 sm:flex-wrap sm:items-end sm:gap-3 sm:space-y-0 sm:[&>button]:w-auto sm:[&>div:first-of-type]:min-w-0 sm:[&>div:first-of-type]:flex-1"
              >
                <Hidden values={{ tenantId: page.tenantId, categoryId: category.id }} />
                <TextField
                  id={`name-${category.id}`}
                  name="name"
                  label={t("documents", { count: category.documents })}
                  defaultValue={category.name}
                  required
                />
              </ActionForm>
              <ActionForm
                action={deleteCategoryAction}
                submitLabel={t("delete")}
                variant="link"
                className="sm:pb-2"
                confirm={t("deleteConfirm", { name: category.name, count: category.documents })}
              >
                <Hidden values={{ tenantId: page.tenantId, categoryId: category.id }} />
              </ActionForm>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
