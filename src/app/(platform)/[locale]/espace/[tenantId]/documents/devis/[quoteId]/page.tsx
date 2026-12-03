import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { CheckboxField, Hidden } from "@/components/admin/fields";
import { panel } from "@/components/manager/DashboardWidgets";
import { QuoteStatusBadge } from "@/components/manager/documents/QuoteStatusBadge";
import { ui } from "@/components/ui/styles";
import { documents, invoices, quotes } from "@/db/schema";
import { Link } from "@/i18n/navigation";
import { SendPdf } from "@/components/manager/documents/SendPdf";
import { BackLink } from "@/components/manager/BackLink";
import { documentFileUrl } from "@/lib/documents/link";
import { formatMoney } from "@/lib/format";
import { managerPage } from "@/lib/manager/page";
import { listPublicPlans, planNamesWith } from "@/modules/billing/plans";
import { invoicingSettings } from "@/modules/documents/invoices";
import { getQuote, quoteExpired } from "@/modules/documents/quotes";
import { and, eq } from "drizzle-orm";
import { invoiceQuoteAction, sendQuoteAction, setQuoteStatusAction } from "../../actions";

/** Un devis : contenu, PDF, envoi par e-mail, réponse de la cliente, transformation en facture. */
export default async function QuotePage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/documents/devis/[quoteId]">) {
  const page = await managerPage(params, "documents");
  const { quoteId } = await params;
  if (!page.tenant.features.documents) notFound();
  const t = await getTranslations("manager.documents.quotes");
  const tInvoices = await getTranslations("manager.documents.invoices");
  const data = await page.db(async (tx) => {
    const found = await getQuote(tx, page.tenantId, quoteId);
    if (!found) return null;
    const settings = await invoicingSettings(tx, page.tenantId);
    const [document] = found.quote.documentId
      ? await tx
          .select({
            id: documents.id,
            title: documents.title,
            versionId: documents.currentVersionId,
            businessId: documents.businessId,
          })
          .from(documents)
          .where(and(eq(documents.id, found.quote.documentId), eq(documents.tenantId, page.tenantId)))
      : [];
    const [invoice] = found.quote.invoiceId
      ? await tx
          .select({ id: invoices.id, number: invoices.number })
          .from(invoices)
          .where(and(eq(invoices.id, found.quote.invoiceId), eq(invoices.tenantId, page.tenantId)))
      : [];
    const [replacement] = found.quote.replacedById
      ? await tx
          .select({ id: quotes.id, number: quotes.number })
          .from(quotes)
          .where(and(eq(quotes.id, found.quote.replacedById), eq(quotes.tenantId, page.tenantId)))
      : [];
    return {
      ...found,
      settings,
      document: document ?? null,
      invoice: invoice ?? null,
      replacement: replacement ?? null,
      plans: await listPublicPlans(tx),
    };
  });
  if (!data) notFound();
  const { quote, totals, settings, document, invoice, replacement } = data;
  const replaced = quote.status === "replaced";
  // Modifiable tant qu'il n'est ni facturé ni déjà remplacé : une nouvelle version le remplace.
  const editable = quote.status !== "invoiced" && !replaced;
  const standard = quote.vatRegime === "standard";
  const expired = quoteExpired(quote, page.tenant.timezone);
  const status = expired ? "expired" : quote.status;
  const canInvoice = Boolean(page.tenant.features.documentInvoicing);
  const money = (cents: number) => formatMoney(cents, settings.currency, page.locale, { cents: true });
  const percent = (rate: number) =>
    `${new Intl.NumberFormat(page.locale, { maximumFractionDigits: 2 }).format(rate / 100)} %`;
  const [year, month, day] = quote.validUntil.split("-").map(Number);
  const validUntil = page.fmt.short(new Date(Date.UTC(year, month - 1, day, 12)));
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
  const statusForm = (
    target: "pending" | "accepted" | "declined",
    label: string,
    variant: "primary" | "secondary",
  ) => (
    <ActionForm
      key={target}
      action={setQuoteStatusAction}
      submitLabel={label}
      variant={variant}
      successMessage={t("answerDone")}
    >
      <Hidden values={{ tenantId: page.tenantId, quoteId: quote.id, status: target }} />
    </ActionForm>
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
      <div className="min-w-0 space-y-4">
        <div>
          <BackLink href={`${page.base}/documents/devis`}>{t("backList")}</BackLink>
          <h1 className="font-display text-[1.6rem] font-semibold leading-tight tracking-[-0.025em] text-night">
            {t("quoteNumber", { number: quote.number })}
          </h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-soft">
            <span>{[quote.customerName, page.fmt.short(quote.issuedAt)].join(" · ")}</span>
            <QuoteStatusBadge status={status} label={t(`status.${status}`)} />
          </p>
          <p className="mt-1 text-sm text-ink-soft">{t("validUntil", { date: validUntil })}</p>
        </div>
        {invoice && (
          <p className={`${ui.success} flex flex-wrap items-center gap-x-2`}>
            <span>
              {t.rich("invoicedBy", {
                number: invoice.number,
                nowrap: (chunks) => <span className="whitespace-nowrap">{chunks}</span>,
              })}
            </span>
            <Link
              href={`${page.base}/documents/factures/${invoice.id}`}
              className="inline-flex min-h-11 items-center font-medium underline"
            >
              {t("openInvoice")}
            </Link>
          </p>
        )}
        {replacement && (
          <p className={`${ui.warning} flex flex-wrap items-center gap-x-2`}>
            <span>{t("replacedBy", { number: replacement.number })}</span>
            <Link
              href={`${page.base}/documents/devis/${replacement.id}`}
              className="inline-flex min-h-11 items-center font-medium underline"
            >
              {t("openReplacement")}
            </Link>
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {file("inline") && (
            <a
              href={file("inline")!}
              target="_blank"
              rel="noopener"
              className={`${button} bg-accent text-white hover:bg-accent-strong`}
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
          {editable && (
            <Link
              href={`${page.base}/documents/devis/nouveau?modifier=${quote.id}`}
              className={`${button} border border-accent-line bg-accent-soft text-accent hover:border-accent`}
            >
              {t("edit")}
            </Link>
          )}
        </div>
        <section className={panel} aria-labelledby="quote-content">
          <h2 id="quote-content" className="mb-3 font-display text-[1.1rem] font-semibold text-night">
            {t("content")}
          </h2>
          <ul className="divide-y divide-hairline text-sm">
            {quote.lines.map((line, index) => (
              <li key={index} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2">
                <span className="min-w-0 text-night">
                  {line.label}
                  {line.quantity !== 1 && <span className="text-ink-soft"> × {line.quantity}</span>}
                  {standard && (
                    <span className="text-ink-soft">
                      {" "}
                      · {tInvoices("vatRate", { rate: percent(line.vatRate) })}
                    </span>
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
                  <dt className="text-ink-soft">{tInvoices("totalHt")}</dt>
                  <dd className="tabular-nums">{money(totals.ht)}</dd>
                </div>
                {totals.rates.map((rate) => (
                  <div key={rate.rate} className="flex justify-between">
                    <dt className="text-ink-soft">{tInvoices("vatAt", { rate: percent(rate.rate) })}</dt>
                    <dd className="tabular-nums">{money(rate.vat)}</dd>
                  </div>
                ))}
              </>
            )}
            <div className="flex justify-between text-base font-semibold text-night">
              <dt>{tInvoices(standard ? "totalTtc" : "total")}</dt>
              <dd className="tabular-nums">{money(totals.total)}</dd>
            </div>
          </dl>
        </section>
        {editable && <p className="text-sm text-ink-soft">{t("redoHint")}</p>}
      </div>

      <div className="min-w-0 space-y-6">
        <section className={panel} aria-labelledby="quote-send">
          <h2 id="quote-send" className="mb-2 font-display text-[1.1rem] font-semibold text-night">
            {t("sendTitle")}
          </h2>
          {quote.customerEmail ? (
            <>
              <p className="mb-3 text-sm text-ink-soft">
                {quote.sentAt
                  ? t("sentOn", { date: page.fmt.short(quote.sentAt), email: quote.customerEmail })
                  : t("sendIntro", { email: quote.customerEmail })}
              </p>
              <ActionForm
                action={sendQuoteAction}
                submitLabel={quote.sentAt ? t("sendAgain") : t("send")}
                variant="secondary"
                successMessage={t("sendDone")}
              >
                <Hidden values={{ tenantId: page.tenantId, quoteId: quote.id }} />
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

        {editable && (
          <section className={panel} aria-labelledby="quote-answer">
            <h2 id="quote-answer" className="mb-2 font-display text-[1.1rem] font-semibold text-night">
              {t("answerTitle")}
            </h2>
            {quote.decidedAt && quote.status !== "pending" ? (
              <p className="mb-3 text-sm text-ink-soft">
                {t("decidedOn", {
                  status: t(`status.${quote.status}`),
                  date: page.fmt.short(quote.decidedAt),
                })}
              </p>
            ) : (
              <p className="mb-3 text-sm text-ink-soft">{expired ? t("expiredHint") : t("answerIntro")}</p>
            )}
            <div className="flex flex-col gap-2">
              {quote.status === "pending" ? (
                <>
                  {statusForm("accepted", t("accept"), "primary")}
                  {statusForm("declined", t("decline"), "secondary")}
                </>
              ) : (
                statusForm("pending", t("reopen"), "secondary")
              )}
            </div>
          </section>
        )}

        {editable && quote.status !== "declined" && (
          <section className={panel} aria-labelledby="quote-invoice">
            <h2 id="quote-invoice" className="mb-2 font-display text-[1.1rem] font-semibold text-night">
              {t("invoiceTitle")}
            </h2>
            {canInvoice ? (
              <>
                <p className="mb-4 text-sm text-ink-soft">{t("invoiceIntro")}</p>
                <ActionForm
                  action={invoiceQuoteAction}
                  submitLabel={t("invoiceSubmit")}
                  variant={quote.status === "accepted" ? "primary" : "secondary"}
                  confirm={t("invoiceConfirm", { number: quote.number })}
                  successMessage={t("invoiceDone")}
                  className="space-y-4"
                >
                  <Hidden values={{ tenantId: page.tenantId, quoteId: quote.id }} />
                  {quote.customerEmail && <CheckboxField name="send" label={t("invoiceSend")} />}
                </ActionForm>
              </>
            ) : (
              <p className="text-sm text-ink-soft">
                {t("invoiceNeedsPlan", {
                  plans: planNamesWith(data.plans, "documentInvoicing", page.locale),
                })}
              </p>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
