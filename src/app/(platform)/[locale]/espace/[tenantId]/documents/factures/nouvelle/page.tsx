import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { InvoiceForm, type InvoiceDraft } from "@/components/manager/documents/InvoiceForm";
import { ui } from "@/components/ui/styles";
import { Link } from "@/i18n/navigation";
import { managerPage } from "@/lib/manager/page";
import {
  appointmentInvoiceDraft,
  invoiceFor,
  invoicingSettings,
  shopOrderInvoiceDraft,
} from "@/modules/documents/invoices";

const UUID = /^[0-9a-f-]{36}$/i;

/** Nouvelle facture : vide, ou reprise d'un rendez-vous (?rdv=) ou d'une commande (?commande=). */
export default async function NewInvoicePage({
  params,
  searchParams,
}: PageProps<"/[locale]/espace/[tenantId]/documents/factures/nouvelle">) {
  const page = await managerPage(params, "documents");
  if (!page.tenant.features.documents || !page.tenant.features.documentInvoicing) notFound();
  const t = await getTranslations("manager.documents.invoices");
  const query = await searchParams;
  const appointmentId = typeof query.rdv === "string" && UUID.test(query.rdv) ? query.rdv : null;
  const orderId = typeof query.commande === "string" && UUID.test(query.commande) ? query.commande : null;
  const data = await page
    .db(async (tx) => {
      const settings = await invoicingSettings(tx, page.tenantId);
      const existing = appointmentId
        ? await invoiceFor(tx, page.tenantId, { appointmentId })
        : orderId
          ? await invoiceFor(tx, page.tenantId, { shopOrderId: orderId })
          : null;
      const draft: InvoiceDraft = appointmentId
        ? await appointmentInvoiceDraft(tx, page.tenantId, appointmentId)
        : orderId
          ? await shopOrderInvoiceDraft(tx, page.tenantId, orderId)
          : { customerId: null, customerName: "", customerEmail: null, customerAddress: "", lines: [] };
      return { settings, existing, draft };
    })
    .catch(() => null);
  if (!data) notFound();
  const { settings, existing, draft } = data;
  const back = `${page.base}/documents/factures`;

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
          <Link href={`${back}/reglages`} className="font-medium underline">
            {t("notReadyLink")}
          </Link>
        </p>
      ) : existing ? (
        <p className={ui.warning}>
          {t.rich("alreadyInvoiced", {
            number: existing.number,
            nowrap: (chunks) => <span className="whitespace-nowrap">{chunks}</span>,
          })}{" "}
          <Link href={`${back}/${existing.id}`} className="font-medium underline">
            {t("openInvoice")}
          </Link>
        </p>
      ) : (
        <div className="max-w-2xl">
          <InvoiceForm
            tenantId={page.tenantId}
            draft={draft}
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
