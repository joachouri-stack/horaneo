import { canAccess } from "@/modules/team/access";
import { FeatureLocked } from "@/components/manager/FeatureLocked";
import { getTranslations } from "next-intl/server";
import { FormBuilder } from "@/components/manager/documents/FormBuilder";
import { pickLocalized } from "@/i18n/locales";
import { managerPage } from "@/lib/manager/page";
import { listServices } from "@/modules/catalog/services";

/** Nouveau modèle de formulaire ou de décharge. */
export default async function NewFormPage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/documents/formulaires/nouveau">) {
  const page = await managerPage(params, "documents");
  // Rubrique hors du pack : ce qu'elle apporte et le pack qui la comprend.
  if (!page.tenant.features.documents || !page.tenant.features.documentForms)
    return (
      <FeatureLocked
        area="forms"
        feature="documentForms"
        page={{ ...page, canSeePlans: canAccess(page.space, "owner") }}
      />
    );
  const t = await getTranslations("manager.documents.forms");
  const services = await page.db((tx) => listServices(tx, page.tenantId));
  return (
    <div className="space-y-6">
      <div>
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
