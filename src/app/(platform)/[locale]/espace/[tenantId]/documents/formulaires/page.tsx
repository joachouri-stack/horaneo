import { FeatureLocked } from "@/components/manager/FeatureLocked";
import { getTranslations } from "next-intl/server";
import { panel } from "@/components/manager/DashboardWidgets";
import { ui } from "@/components/ui/styles";
import { Link } from "@/i18n/navigation";
import { managerPage } from "@/lib/manager/page";
import { listTemplates } from "@/modules/documents/forms";
import { canAccess } from "@/modules/team/access";

/** Formulaires et décharges : les modèles, et combien ont été remplis. */
export default async function FormsPage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/documents/formulaires">) {
  const page = await managerPage(params, "documents");
  // Rubrique hors du pack : ce qu'elle apporte et le pack qui la comprend.
  if (!page.tenant.features.documents)
    return (
      <FeatureLocked
        area="forms"
        feature="documents"
        page={{ ...page, canSeePlans: canAccess(page.space, "owner") }}
      />
    );
  const t = await getTranslations("manager.documents.forms");
  const heading = (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
          {t("title")}
        </h1>
        <p className="mt-1 text-ink-soft">{t("subtitle")}</p>
      </div>
    </div>
  );
  if (!page.tenant.features.documentForms) {
    return (
      <div className="space-y-6">
        {heading}
        <section className={`${panel} space-y-3`}>
          <p className="font-medium text-night">{t("upsell.title")}</p>
          <p className="text-ink-soft">{t("upsell.text")}</p>
          {canAccess(page.space, "owner") && (
            <Link href={`${page.base}/plus/abonnement`} className={`${ui.primaryButton} sm:w-auto`}>
              {t("upsell.cta")}
            </Link>
          )}
        </section>
      </div>
    );
  }
  const templates = await page.db((tx) => listTemplates(tx, page.tenantId));
  return (
    <div className="space-y-6">
      {heading}
      <Link href={`${page.base}/documents/formulaires/nouveau`} className={`${ui.primaryButton} sm:w-auto`}>
        {t("new")}
      </Link>
      {templates.length === 0 ? (
        <div className={`${panel} space-y-2`}>
          <p className="font-medium text-night">{t("empty")}</p>
          <p className="text-sm text-ink-soft">{t("emptyHint")}</p>
        </div>
      ) : (
        <ul className="divide-y divide-hairline rounded-[1.4rem] border border-hairline bg-white">
          {templates.map((template) => (
            <li key={template.id}>
              <Link
                href={`${page.base}/documents/formulaires/${template.id}`}
                className="flex min-h-16 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 hover:bg-mist-50"
              >
                <span className="min-w-0">
                  <span className="block font-medium text-night">{template.title}</span>
                  <span className="block text-sm text-ink-soft">
                    {[
                      t(`kinds.${template.kind as "form" | "waiver"}`),
                      t("services", { count: template.serviceIds.length }),
                      t("counts", { completed: template.completed, pending: template.pending }),
                    ].join(" · ")}
                  </span>
                </span>
                {!template.isActive && (
                  <span className="rounded-full bg-mist-50 px-2.5 py-0.5 text-[0.8125rem] font-medium text-ink-soft">
                    {t("inactive")}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
