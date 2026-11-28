import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden, TextField } from "@/components/admin/fields";
import { panel } from "@/components/manager/DashboardWidgets";
import { managerPage } from "@/lib/manager/page";
import { listCategories } from "@/modules/documents/categories";
import { createCategoryAction, deleteCategoryAction, renameCategoryAction } from "../actions";

/** Catégories des documents : ajouter, renommer, supprimer (les documents restent). */
export default async function DocumentCategoriesPage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/documents/categories">) {
  const page = await managerPage(params, "documents");
  if (!page.tenant.features.documents) notFound();
  const t = await getTranslations("manager.documents.categories");
  const categories = await page.db((tx) => listCategories(tx, page.tenantId));

  return (
    <div className="space-y-6">
      <div>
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
          className="space-y-4"
        >
          <Hidden values={{ tenantId: page.tenantId }} />
          <TextField name="name" label={t("name")} required />
        </ActionForm>
      </section>
      {categories.length === 0 ? (
        <p className={`${panel} text-ink-soft`}>{t("empty")}</p>
      ) : (
        <ul className="space-y-3">
          {categories.map((category) => (
            <li key={category.id} className={`${panel} space-y-3`}>
              <p className="text-sm text-ink-soft">{t("documents", { count: category.documents })}</p>
              <ActionForm
                action={renameCategoryAction}
                submitLabel={t("rename")}
                variant="secondary"
                className="space-y-3"
              >
                <Hidden values={{ tenantId: page.tenantId, categoryId: category.id }} />
                <TextField
                  id={`name-${category.id}`}
                  name="name"
                  label={t("name")}
                  defaultValue={category.name}
                  required
                />
              </ActionForm>
              <ActionForm
                action={deleteCategoryAction}
                submitLabel={t("delete")}
                variant="link"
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
