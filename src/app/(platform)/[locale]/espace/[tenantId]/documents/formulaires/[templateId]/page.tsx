import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden } from "@/components/admin/fields";
import { panel } from "@/components/manager/DashboardWidgets";
import { FormBuilder } from "@/components/manager/documents/FormBuilder";
import { pickLocalized } from "@/i18n/locales";
import { Link } from "@/i18n/navigation";
import { managerPage } from "@/lib/manager/page";
import { listServices } from "@/modules/catalog/services";
import { getTemplate, responsesOf } from "@/modules/documents/forms";
import { deleteFormTemplateAction } from "../../actions";

/** Un modèle : modification, formulaires envoyés et remplis, suppression. */
export default async function FormTemplatePage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/documents/formulaires/[templateId]">) {
  const page = await managerPage(params, "documents");
  const { templateId } = await params;
  if (!page.tenant.features.documents || !page.tenant.features.documentForms) notFound();
  const t = await getTranslations("manager.documents.forms");
  const data = await page.db(async (tx) => {
    const template = await getTemplate(tx, page.tenantId, templateId);
    if (!template) return null;
    return {
      template,
      services: await listServices(tx, page.tenantId),
      responses: await responsesOf(tx, page.tenantId, { templateId: template.id }),
    };
  });
  if (!data) notFound();
  const { template, services, responses } = data;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
      <div className="min-w-0 space-y-6">
        <div>
          <Link
            href={`${page.base}/documents/formulaires`}
            className="inline-flex min-h-11 items-center text-sm font-medium text-accent underline"
          >
            {t("backList")}
          </Link>
          <h1 className="break-words font-display text-[1.6rem] font-semibold leading-tight tracking-[-0.025em] text-night">
            {template.title}
          </h1>
        </div>
        <FormBuilder
          tenantId={page.tenantId}
          services={services
            .filter((service) => service.isActive || template.serviceIds.includes(service.id))
            .map((service) => ({ id: service.id, name: pickLocalized(service.name, page.locale) }))}
          value={{
            id: template.id,
            kind: template.kind === "form" ? "form" : "waiver",
            title: template.title,
            intro: template.intro,
            fields: template.fields,
            requireSignature: template.requireSignature,
            serviceIds: template.serviceIds,
            isActive: template.isActive,
          }}
        />
      </div>
      <div className="min-w-0 space-y-6">
        <section className={panel} aria-labelledby="form-responses">
          <h2 id="form-responses" className="mb-3 font-display text-[1.1rem] font-semibold text-night">
            {t("responsesTitle")}
          </h2>
          {responses.length === 0 ? (
            <p className="text-sm text-ink-soft">{t("noResponses")}</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {responses.map((response) => (
                <li key={response.id} className="flex flex-wrap justify-between gap-x-3">
                  <span className="text-night">
                    {[response.customerFirstName, response.customerLastName].filter(Boolean).join(" ")}
                  </span>
                  {response.documentId ? (
                    <Link
                      href={`${page.base}/documents/${response.documentId}`}
                      className="font-medium text-accent underline"
                    >
                      {t("completedOn", { date: page.fmt.short(response.completedAt!) })}
                    </Link>
                  ) : (
                    <span className="text-ink-soft">
                      {t(`status.${response.status as "pending" | "cancelled"}`)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
        <ActionForm
          action={deleteFormTemplateAction}
          submitLabel={t("delete")}
          variant="dangerOutline"
          confirm={t("deleteConfirm")}
        >
          <Hidden values={{ tenantId: page.tenantId, templateId: template.id }} />
        </ActionForm>
      </div>
    </div>
  );
}
