import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { FormBuilder } from "@/components/manager/documents/FormBuilder";
import { pickLocalized } from "@/i18n/locales";
import { Link } from "@/i18n/navigation";
import { managerPage } from "@/lib/manager/page";
import { listServices } from "@/modules/catalog/services";

/** Nouveau modèle de formulaire ou de décharge. */
export default async function NewFormPage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/documents/formulaires/nouveau">) {
  const page = await managerPage(params, "documents");
  if (!page.tenant.features.documents || !page.tenant.features.documentForms) notFound();
  const t = await getTranslations("manager.documents.forms");
  const services = await page.db((tx) => listServices(tx, page.tenantId));
  return (
    <div className="space-y-6">
      <div>
        <Link
          href={`${page.base}/documents/formulaires`}
          className="inline-flex min-h-11 items-center text-sm font-medium text-accent underline"
        >
          {t("backList")}
        </Link>
        <h1 className="font-display text-[1.6rem] font-semibold leading-tight tracking-[-0.025em] text-night">
          {t("newTitle")}
        </h1>
      </div>
      <div className="max-w-2xl">
        <FormBuilder
          tenantId={page.tenantId}
          services={services
            .filter((service) => service.isActive)
            .map((service) => ({ id: service.id, name: pickLocalized(service.name, page.locale) }))}
          value={{
            id: null,
            kind: "waiver",
            title: "",
            intro: "",
            fields: [],
            requireSignature: true,
            serviceIds: [],
            isActive: true,
          }}
        />
      </div>
    </div>
  );
}
