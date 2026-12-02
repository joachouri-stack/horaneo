import { FeatureLocked } from "@/components/manager/FeatureLocked";
import { BillingTabs } from "@/components/manager/documents/DocumentsTabs";
import { getTranslations } from "next-intl/server";
import { panel } from "@/components/manager/DashboardWidgets";
import { ui } from "@/components/ui/styles";
import { Link } from "@/i18n/navigation";
import { managerPage } from "@/lib/manager/page";
import { formatMoney } from "@/lib/format";
import { listPublicPlans, planNamesWith } from "@/modules/billing/plans";
import { invoicingSettings } from "@/modules/documents/invoices";
import { listQuotes, quoteExpired } from "@/modules/documents/quotes";
import { canAccess } from "@/modules/team/access";
import { QuoteStatusBadge } from "@/components/manager/documents/QuoteStatusBadge";

/** Devis de l'entreprise : liste, recherche, nouveau devis. */
export default async function QuotesPage({
  params,
  searchParams,
}: PageProps<"/[locale]/espace/[tenantId]/documents/devis">) {
  const page = await managerPage(params, "documents");
  // Rubrique hors du pack : ce qu'elle apporte et le pack qui la comprend.
  if (!page.tenant.features.documents)
    return (
      <FeatureLocked
        area="quotes"
        feature="documents"
        page={{ ...page, canSeePlans: canAccess(page.space, "owner") }}
      />
    );
  const t = await getTranslations("manager.documents.quotes");
  const owner = canAccess(page.space, "owner");
  const heading = (
    <div className="space-y-4">
      <BillingTabs base={page.base} current="quotes" />
      <div>
        <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
          {t("title")}
        </h1>
        <p className="mt-1 text-ink-soft">{t("subtitle")}</p>
      </div>
    </div>
  );
  if (!page.tenant.features.documentQuotes) {
    const plans = await page.db((tx) => listPublicPlans(tx));
    return (
      <div className="space-y-6">
        {heading}
        <section className={`${panel} space-y-3`}>
          <p className="font-medium text-night">{t("upsell.title")}</p>
          <p className="text-ink-soft">
            {t("upsell.text", { plans: planNamesWith(plans, "documentQuotes", page.locale) })}
          </p>
          {owner && (
            <Link href={`${page.base}/plus/abonnement`} className={`${ui.primaryButton} sm:w-auto`}>
              {t("upsell.cta")}
            </Link>
          )}
        </section>
      </div>
    );
  }
  const query = await searchParams;
  const q = typeof query.q === "string" ? query.q.slice(0, 100) : "";
  const pageNumber = Math.min(Math.max(Number(query.page) || 1, 1), 10_000);
  const { settings, list } = await page.db(async (tx) => ({
    settings: await invoicingSettings(tx, page.tenantId),
    list: await listQuotes(tx, page.tenantId, { q, page: pageNumber }),
  }));
  const ready = settings.missing.length === 0;
  const money = (cents: number) => formatMoney(cents, settings.currency, page.locale, { cents: true });
  const href = (change: Record<string, string | number>) => {
    const next = new URLSearchParams({
      ...(q ? { q } : {}),
      ...Object.fromEntries(Object.entries(change).map(([k, v]) => [k, String(v)])),
    });
    const text = next.toString();
    return `${page.base}/documents/devis${text ? `?${text}` : ""}`;
  };

  return (
    <div className="space-y-6">
      {heading}
      {!ready && (
        <p role="status" className={ui.warning}>
          {t("notReady")}{" "}
          {owner ? (
            <Link href={`${page.base}/documents/factures/reglages`} className="font-medium underline">
              {t("notReadyLink")}
            </Link>
          ) : (
            t("notReadyOwner")
          )}
        </p>
      )}
      {(ready || owner) && (
        <div className="flex flex-wrap gap-2">
          {ready && (
            <Link href={`${page.base}/documents/devis/nouveau`} className={`${ui.primaryButton} sm:w-auto`}>
              {t("new")}
            </Link>
          )}
          {owner && (
            <Link
              href={`${page.base}/documents/factures/reglages`}
              className={`${ui.secondaryButton} sm:w-auto`}
            >
              {t("templateLink")}
            </Link>
          )}
        </div>
      )}
      <form className="flex gap-2" action={`/${page.locale}${page.base}/documents/devis`}>
        <label htmlFor="quote-search" className="sr-only">
          {t("search")}
        </label>
        <input
          id="quote-search"
          name="q"
          type="search"
          defaultValue={q}
          placeholder={t("search")}
          className={`${ui.input} min-w-0 flex-1`}
        />
        <button
          type="submit"
          className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-xl border border-hairline bg-white px-5 font-medium text-night transition hover:border-accent-line hover:text-accent"
        >
          {t("searchButton")}
        </button>
      </form>
      {list.items.length === 0 ? (
        <div className={`${panel} text-center`}>
          <p className="font-medium text-night">{q ? t("emptySearch") : t("empty")}</p>
          {!q && <p className="mt-1 text-sm text-ink-soft">{t("emptyHint")}</p>}
        </div>
      ) : (
        <ul className="divide-y divide-hairline rounded-[1.4rem] border border-hairline bg-white">
          {list.items.map((item) => (
            <li key={item.id}>
              <Link
                href={`${page.base}/documents/devis/${item.id}`}
                className="flex min-h-16 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 hover:bg-mist-50"
              >
                <span className="min-w-0">
                  <span className="block font-medium text-night">
                    {t("quoteNumber", { number: item.number })}
                  </span>
                  <span className="block truncate text-sm text-ink-soft">
                    {[item.customerName, page.fmt.short(item.issuedAt)].join(" · ")}
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  <QuoteStatusBadge
                    status={quoteExpired(item, page.tenant.timezone) ? "expired" : item.status}
                    label={t(`status.${quoteExpired(item, page.tenant.timezone) ? "expired" : item.status}`)}
                  />
                  <span className="font-medium tabular-nums text-night">{money(item.totalCents)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {(pageNumber > 1 || list.hasMore) && (
        <nav aria-label={t("pagination")} className="flex justify-between gap-3">
          {pageNumber > 1 ? (
            <Link href={href({ page: pageNumber - 1 })} className={`${ui.secondaryButton} sm:w-auto`}>
              {t("previous")}
            </Link>
          ) : (
            <span />
          )}
          {list.hasMore && (
            <Link href={href({ page: pageNumber + 1 })} className={`${ui.secondaryButton} sm:w-auto`}>
              {t("next")}
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}
