import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { CheckboxField, Hidden, TextField } from "@/components/admin/fields";
import { panel } from "@/components/manager/DashboardWidgets";
import { ui } from "@/components/ui/styles";
import { documents } from "@/db/schema";
import { Link } from "@/i18n/navigation";
import { SendPdf } from "@/components/manager/documents/SendPdf";
import { BackLink } from "@/components/manager/BackLink";
import { documentFileUrl } from "@/lib/documents/link";
import { formatMoney } from "@/lib/format";
import { managerPage } from "@/lib/manager/page";
import { getInvoice, invoicingSettings } from "@/modules/documents/invoices";
import { and, eq } from "drizzle-orm";
import { creditInvoiceAction, sendInvoiceAction } from "../../actions";

/** Une facture ou un avoir : contenu, PDF, envoi par e-mail, annulation par un avoir. */
export default async function InvoicePage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/documents/factures/[invoiceId]">) {
  const page = await managerPage(params, "documents");
  const { invoiceId } = await params;
  if (!page.tenant.features.documents) notFound();
  const t = await getTranslations("manager.documents.invoices");
  const data = await page.db(async (tx) => {
    const found = await getInvoice(tx, page.tenantId, invoiceId);
    if (!found) return null;
    const settings = await invoicingSettings(tx, page.tenantId);
    const [document] = found.invoice.documentId
      ? await tx
          .select({
            id: documents.id,
            title: documents.title,
            versionId: documents.currentVersionId,
            businessId: documents.businessId,
          })
          .from(documents)
          .where(and(eq(documents.id, found.invoice.documentId), eq(documents.tenantId, page.tenantId)))
      : [];
    return { ...found, settings, document: document ?? null };
  });
  if (!data) notFound();
  const { invoice, related, totals, settings, document } = data;
  const credit = invoice.kind === "credit_note";
  const standard = invoice.vatRegime === "standard";
  const money = (cents: number) => formatMoney(cents, settings.currency, page.locale, { cents: true });
  const percent = (rate: number) =>
    `${new Intl.NumberFormat(page.locale, { maximumFractionDigits: 2 }).format(rate / 100)} %`;
  const file = (disposition: "inline" | "attachment") =>
    document?.versionId
      ? documentFileUrl({
          tenantId: page.tenantId,
          businessId: document.businessId,
          versionId: document.versionId,
          disposition,
          userId: page.userId,
        })
      : null;
  const button =
    "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 text-[0.95rem] font-medium transition";

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
      <div className="min-w-0 space-y-4">
        <div>
          <BackLink href={`${page.base}/documents/factures`}>{t("backList")}</BackLink>
          <h1 className="font-display text-[1.6rem] font-semibold leading-tight tracking-[-0.025em] text-night">
            {t(credit ? "creditNumber" : "invoiceNumber", { number: invoice.number })}
          </h1>
          <p className="mt-1 text-sm text-ink-soft">
            {[invoice.customerName, page.fmt.short(invoice.issuedAt)].join(" · ")}
          </p>
        </div>
        {related && (
          <p className={`${credit ? ui.success : ui.warning} flex flex-wrap items-center gap-x-2`}>
            <span>
              {t.rich(credit ? "creditOf" : "creditedBy", {
                number: related.number,
                nowrap: (chunks) => <span className="whitespace-nowrap">{chunks}</span>,
              })}
            </span>
            <Link
              href={`${page.base}/documents/factures/${related.id}`}
              className="-mx-1 inline-flex min-h-11 min-w-11 items-center justify-center px-1 font-medium underline"
            >
              {t("open")}
            </Link>
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {file("inline") && (
            <a
              href={file("inline")!}
              target="_blank"
              rel="noopener"
              className={`${button} bg-brand text-white`}
            >
              {t("openPdf")}
            </a>
          )}
          {file("attachment") && (
            <a
              href={file("attachment")!}
              className={`${button} border border-hairline bg-white text-night hover:border-accent-line`}
            >
              {t("downloadPdf")}
            </a>
          )}
          {document && (
            <Link
              href={`${page.base}/documents/${document.id}`}
              className={`${button} border border-hairline bg-white text-night hover:border-accent-line`}
            >
              {t("inDocuments")}
            </Link>
          )}
        </div>
        <section className={panel} aria-labelledby="invoice-content">
          <h2 id="invoice-content" className="mb-3 font-display text-[1.1rem] font-semibold text-night">
            {t("content")}
          </h2>
          <ul className="divide-y divide-hairline text-sm">
            {invoice.lines.map((line, index) => (
              <li key={index} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2">
                <span className="min-w-0 text-night">
                  {line.label}
                  {line.quantity !== 1 && <span className="text-ink-soft"> × {line.quantity}</span>}
                  {standard && (
                    <span className="text-ink-soft"> · {t("vatRate", { rate: percent(line.vatRate) })}</span>
                  )}
                </span>
                <span className="tabular-nums text-night">
                  {money(Math.round(line.unitCents * line.quantity))}
                </span>
              </li>
            ))}
          </ul>
          <dl className="mt-3 space-y-1 border-t border-hairline pt-3 text-sm">
            {standard && (
              <>
                <div className="flex justify-between">
                  <dt className="text-ink-soft">{t("totalHt")}</dt>
                  <dd className="tabular-nums">{money(totals.ht)}</dd>
                </div>
                {totals.rates.map((rate) => (
                  <div key={rate.rate} className="flex justify-between">
                    <dt className="text-ink-soft">{t("vatAt", { rate: percent(rate.rate) })}</dt>
                    <dd className="tabular-nums">{money(rate.vat)}</dd>
                  </div>
                ))}
              </>
            )}
            <div className="flex justify-between text-base font-semibold text-night">
              <dt>{t(standard ? "totalTtc" : "total")}</dt>
              <dd className="tabular-nums">{money(totals.total)}</dd>
            </div>
          </dl>
          {credit && invoice.reason && (
            <p className="mt-3 text-sm text-ink-soft">{t("reasonShown", { reason: invoice.reason })}</p>
          )}
        </section>
      </div>

      <div className="min-w-0 space-y-6">
        <section className={panel} aria-labelledby="invoice-send">
          <h2 id="invoice-send" className="mb-2 font-display text-[1.1rem] font-semibold text-night">
            {t("sendTitle")}
          </h2>
          {invoice.customerEmail ? (
            <>
              <p className="mb-3 text-sm text-ink-soft">
                {invoice.sentAt
                  ? t("sentOn", { date: page.fmt.short(invoice.sentAt), email: invoice.customerEmail })
                  : t("sendIntro", { email: invoice.customerEmail })}
              </p>
              <ActionForm
                action={sendInvoiceAction}
                submitLabel={invoice.sentAt ? t("sendAgain") : t("send")}
                variant="secondary"
                successMessage={t("sendDone")}
              >
                <Hidden values={{ tenantId: page.tenantId, invoiceId: invoice.id }} />
              </ActionForm>
            </>
          ) : (
            <p className="text-sm text-ink-soft">{t("noEmail")}</p>
          )}
          {/* Envoyer soi-même le PDF (WhatsApp, SMS…) : le fichier seul, jamais un lien. */}
          {document && file("attachment") && (
            <div className="mt-5 border-t border-hairline pt-5">
              <SendPdf fileUrl={file("attachment")!} title={document.title} />
            </div>
          )}
        </section>

        {!credit && !related && (
          <section aria-labelledby="invoice-edit" className={panel}>
            <h2 id="invoice-edit" className="mb-2 font-display text-[1.1rem] font-semibold text-night">
              {t("editTitle")}
            </h2>
            <p className="mb-4 text-sm text-ink-soft">{t("editIntro")}</p>
            <Link
              href={`${page.base}/documents/factures/nouvelle?corrige=${invoice.id}`}
              className={`${button} w-full border border-hairline bg-white text-night hover:border-accent-line sm:w-auto`}
            >
              {t("editLink")}
            </Link>
          </section>
        )}
        {!credit && !related && (
          <section className={panel} aria-labelledby="invoice-credit">
            <h2 id="invoice-credit" className="mb-2 font-display text-[1.1rem] font-semibold text-night">
              {t("creditTitle")}
            </h2>
            <p className="mb-4 text-sm text-ink-soft">{t("creditIntro")}</p>
            <ActionForm
              action={creditInvoiceAction}
              submitLabel={t("creditSubmit")}
              variant="dangerOutline"
              confirm={t("creditConfirm", { number: invoice.number })}
              successMessage={t("creditDone")}
              className="space-y-4"
            >
              <Hidden values={{ tenantId: page.tenantId, invoiceId: invoice.id }} />
              <TextField name="reason" label={t("reason")} required placeholder={t("reasonPlaceholder")} />
              {invoice.customerEmail && <CheckboxField name="send" label={t("creditSend")} />}
            </ActionForm>
          </section>
        )}
        {!credit && related && <p className="text-sm text-ink-soft">{t("redoHint")}</p>}
      </div>
    </div>
  );
}
