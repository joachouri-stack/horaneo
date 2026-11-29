import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { InvoiceForm, type InvoiceDraft } from "@/components/manager/documents/InvoiceForm";
import { ui } from "@/components/ui/styles";
import { Link } from "@/i18n/navigation";
import { managerPage } from "@/lib/manager/page";
import { invoicingSettings } from "@/modules/documents/invoices";
import { appointmentQuoteDraft, quoteCatalog } from "@/modules/documents/quotes";
import { canAccess } from "@/modules/team/access";

const UUID = /^[0-9a-f-]{36}$/i;

/** Nouveau devis : vide, ou prérempli à partir d'un rendez-vous (?rdv=) ; prestations du catalogue en un clic. */
export default async function NewQuotePage({
  params,
  searchParams,
}: PageProps<"/[locale]/espace/[tenantId]/documents/devis/nouveau">) {
  const page = await managerPage(params, "documents");
  if (!page.tenant.features.documents || !page.tenant.features.documentQuotes) notFound();
  const t = await getTranslations("manager.documents.quotes");
  const query = await searchParams;
  const appointmentId = typeof query.rdv === "string" && UUID.test(query.rdv) ? query.rdv : null;
  const data = await page
    .db(async (tx) => {
      const settings = await invoicingSettings(tx, page.tenantId);
      const draft: InvoiceDraft = appointmentId
        ? await appointmentQuoteDraft(tx, page.tenantId, appointmentId)
        : { customerId: null, customerName: "", customerEmail: null, customerAddress: "", lines: [] };
      return { settings, draft, catalog: await quoteCatalog(tx, page.tenantId, page.locale) };
    })
    .catch(() => null);
  if (!data) notFound();
  const { settings, draft, catalog } = data;
  const back = `${page.base}/documents/devis`;

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={back}
          className="inline-flex min-h-11 items-center text-sm font-medium text-accent underline"
        >
          {t("backList")}
        </Link>
        <h1 className="font-display text-[1.6rem] font-semibold leading-tight tracking-[-0.025em] text-night">
          {t("newTitle")}
        </h1>
      </div>
      {settings.missing.length > 0 ? (
        <p className={ui.warning}>
          {t("notReady")}{" "}
          {canAccess(page.space, "owner") ? (
            <Link href={`${page.base}/documents/factures/reglages`} className="font-medium underline">
              {t("notReadyLink")}
            </Link>
          ) : (
            t("notReadyOwner")
          )}
        </p>
      ) : (
        <div className="max-w-2xl">
          <InvoiceForm
            mode="quote"
            tenantId={page.tenantId}
            draft={draft}
            catalog={catalog}
            validityDays={settings.quoteValidityDays}
            vatRegime={settings.vatRegime === "standard" ? "standard" : "franchise"}
            defaultVatRate={settings.vatRate}
            currency={settings.currency}
            locale={page.locale}
            customerLabel={draft.customerId ? draft.customerName : null}
          />
        </div>
      )}
    </div>
  );
}
