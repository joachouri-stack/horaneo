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
import { invoicingSettings } from "@/modules/documents/invoices";
import { appointmentQuoteDraft, getQuote, quoteCatalog } from "@/modules/documents/quotes";
import { canAccess } from "@/modules/team/access";

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * Nouveau devis : vide, prérempli à partir d'un rendez-vous (?rdv=), ou nouvelle version
 * d'un devis (?modifier=) ; prestations du catalogue en un clic.
 */
export default async function NewQuotePage({
  params,
  searchParams,
}: PageProps<"/[locale]/espace/[tenantId]/documents/devis/nouveau">) {
  const page = await managerPage(params, "documents");
  // Rubrique hors du pack : ce qu'elle apporte et le pack qui la comprend.
  if (!page.tenant.features.documents || !page.tenant.features.documentQuotes)
    return (
      <FeatureLocked
        area="quotes"
        feature="documentQuotes"
        page={{ ...page, canSeePlans: canAccess(page.space, "owner") }}
      />
    );
  const t = await getTranslations("manager.documents.quotes");
  const query = await searchParams;
  const appointmentId = typeof query.rdv === "string" && UUID.test(query.rdv) ? query.rdv : null;
  const editId = typeof query.modifier === "string" && UUID.test(query.modifier) ? query.modifier : null;
  const data = await page
    .db(async (tx) => {
      const settings = await invoicingSettings(tx, page.tenantId);
      const found = editId ? await getQuote(tx, page.tenantId, editId) : null;
      if (editId && !found) return null;
      if (found) {
        const { quote } = found;
        const draft: InvoiceDraft = {
          customerId: quote.customerId,
          customerName: quote.customerName,
          customerEmail: quote.customerEmail,
          customerAddress: quote.customerAddress ?? "",
          lines: quote.lines,
        };
        return {
          settings,
          draft,
          catalog: await quoteCatalog(tx, page.tenantId, page.locale),
          edit: {
            id: quote.id,
            number: quote.number,
            locked: quote.status === "invoiced" || quote.status === "replaced",
          },
        };
      }
      const draft: InvoiceDraft = appointmentId
        ? await appointmentQuoteDraft(tx, page.tenantId, appointmentId)
        : { customerId: null, customerName: "", customerEmail: null, customerAddress: "", lines: [] };
      return { settings, draft, catalog: await quoteCatalog(tx, page.tenantId, page.locale), edit: null };
    })
    .catch(() => null);
  if (!data) notFound();
  const { settings, draft, catalog, edit } = data;
  const back = `${page.base}/documents/devis`;
  const logo = await invoiceLogoDataUrl(settings.seller.logoKey);

  return (
    <div className="space-y-6">
      <div>
        <BackLink href={edit ? `${back}/${edit.id}` : back}>{t("backList")}</BackLink>
        <h1 className="font-display text-[1.6rem] font-semibold leading-tight tracking-[-0.025em] text-night">
          {edit ? t("editTitle", { number: edit.number }) : t("newTitle")}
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
      ) : edit?.locked ? (
        <p className={ui.warning}>{t("redoLocked")}</p>
      ) : (
        <div className="max-w-2xl space-y-6">
          <TemplateHeader
            seller={settings.seller}
            logo={logo}
            editHref={canAccess(page.space, "owner") ? `${page.base}/documents/factures/reglages` : null}
            showVat={settings.vatRegime === "standard"}
          />
          <InvoiceForm
            mode="quote"
            revisesQuote={edit ? { id: edit.id, number: edit.number } : null}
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
