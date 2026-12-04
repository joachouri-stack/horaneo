import { FeatureLocked } from "@/components/manager/FeatureLocked";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { InvoiceForm, type InvoiceDraft } from "@/components/manager/documents/InvoiceForm";
import { TemplateHeader } from "@/components/manager/documents/TemplateHeader";
import { ui } from "@/components/ui/styles";
import { Link } from "@/i18n/navigation";
import { BackLink } from "@/components/manager/BackLink";
import { invoiceLogoDataUrl } from "@/lib/documents/logo";
import { managerPage } from "@/lib/manager/page";
import {
  appointmentInvoiceDraft,
  getInvoice,
  invoiceFor,
  invoicingSettings,
  shopOrderInvoiceDraft,
} from "@/modules/documents/invoices";
import { quoteCatalog } from "@/modules/documents/quotes";
import { canAccess } from "@/modules/team/access";

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * Nouvelle facture : vide, ou reprise d'un rendez-vous (?rdv=) ou d'une commande (?commande=).
 * Modification d'une facture émise (?corrige=) : le formulaire reprend son contenu ; à
 * l'émission, elle est annulée par un avoir et remplacée par la nouvelle.
 */
export default async function NewInvoicePage({
  params,
  searchParams,
}: PageProps<"/[locale]/espace/[tenantId]/documents/factures/nouvelle">) {
  const page = await managerPage(params, "documents");
  // Rubrique hors du pack : ce qu'elle apporte et le pack qui la comprend.
  if (!page.tenant.features.documents || !page.tenant.features.documentInvoicing)
    return (
      <FeatureLocked
        area="invoices"
        feature="documentInvoicing"
        page={{ ...page, canSeePlans: canAccess(page.space, "owner") }}
      />
    );
  const t = await getTranslations("manager.documents.invoices");
  const query = await searchParams;
  const appointmentId = typeof query.rdv === "string" && UUID.test(query.rdv) ? query.rdv : null;
  const orderId = typeof query.commande === "string" && UUID.test(query.commande) ? query.commande : null;
  const correctsId = typeof query.corrige === "string" && UUID.test(query.corrige) ? query.corrige : null;
  const data = await page
    .db(async (tx) => {
      const settings = await invoicingSettings(tx, page.tenantId);
      if (correctsId) {
        // Seule une facture (pas un avoir) encore valable peut être modifiée.
        const found = await getInvoice(tx, page.tenantId, correctsId);
        if (!found || found.invoice.kind !== "invoice" || found.related) return null;
        const { invoice } = found;
        const draft: InvoiceDraft = {
          appointmentId: invoice.appointmentId,
          shopOrderId: invoice.shopOrderId,
          customerId: invoice.customerId,
          customerName: invoice.customerName,
          customerEmail: invoice.customerEmail,
          customerAddress: invoice.customerAddress ?? "",
          lines: invoice.lines,
        };
        return {
          settings,
          existing: null,
          draft,
          catalog: await quoteCatalog(tx, page.tenantId, page.locale),
          corrects: { id: invoice.id, number: invoice.number },
        };
      }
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
      return {
        settings,
        existing,
        draft,
        catalog: await quoteCatalog(tx, page.tenantId, page.locale),
        corrects: null,
      };
    })
    .catch(() => null);
  if (!data) notFound();
  const { settings, existing, draft, catalog, corrects } = data;
  const back = `${page.base}/documents/factures`;
  const logo = await invoiceLogoDataUrl(settings.seller.logoKey);

  return (
    <div className="space-y-6">
      <div>
        <BackLink href={corrects ? `${back}/${corrects.id}` : back}>{t("backList")}</BackLink>
        <h1 className="font-display text-[1.6rem] font-semibold leading-tight tracking-[-0.025em] text-night">
          {corrects ? t("correctTitle", { number: corrects.number }) : t("newTitle")}
        </h1>
      </div>
      {corrects && (
        <p className={`${ui.warning} max-w-2xl`}>
          {t.rich("correctNotice", {
            number: corrects.number,
            nowrap: (chunks) => <span className="whitespace-nowrap">{chunks}</span>,
          })}
        </p>
      )}
      {settings.missing.length > 0 ? (
        <p className={ui.warning}>
          {t("notReady")}{" "}
          {canAccess(page.space, "owner") ? (
            <Link href={`${back}/reglages`} className="font-medium underline">
              {t("notReadyLink")}
            </Link>
          ) : (
            t("notReadyOwner")
          )}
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
        <div className="max-w-2xl space-y-6">
          <TemplateHeader
            seller={settings.seller}
            logo={logo}
            editHref={canAccess(page.space, "owner") ? `${back}/reglages` : null}
            showVat={settings.vatRegime === "standard"}
          />
          <InvoiceForm
            tenantId={page.tenantId}
            draft={draft}
            vatRegime={settings.vatRegime === "standard" ? "standard" : "franchise"}
            defaultVatRate={settings.vatRate}
            currency={settings.currency}
            locale={page.locale}
            catalog={catalog}
            customerLabel={draft.customerId ? draft.customerName : null}
            correctsInvoiceId={corrects?.id ?? null}
          />
        </div>
      )}
    </div>
  );
}
