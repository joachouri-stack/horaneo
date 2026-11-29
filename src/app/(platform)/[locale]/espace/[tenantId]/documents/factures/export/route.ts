import { getTranslations } from "next-intl/server";
import { resolveLocale } from "@/i18n/translator";
import { toCsv } from "@/lib/export/csv";
import { invoiceTotals } from "@/lib/documents/invoice-pdf";
import { loadManagerTenant, managerQuery } from "@/lib/manager/access";
import { invoicesForPeriod, invoicingSettings } from "@/modules/documents/invoices";

/**
 * Factures et avoirs pour la comptabilité (CSV) : l'année choisie (?annee=),
 * par défaut l'année en cours ; une ligne par taux de TVA.
 */
export async function GET(
  request: Request,
  context: RouteContext<"/[locale]/espace/[tenantId]/documents/factures/export">,
) {
  const { locale: rawLocale, tenantId } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(tenantId)) return new Response(null, { status: 404 });
  const locale = resolveLocale(rawLocale);
  const requested = Number(new URL(request.url).searchParams.get("annee"));
  const year =
    Number.isInteger(requested) && requested > 2000 && requested < 3000
      ? requested
      : new Date().getFullYear();
  let loaded;
  try {
    loaded = await managerQuery(tenantId, "documents", async (tx) => {
      const tenant = await loadManagerTenant(tx, tenantId);
      if (!tenant?.features.documentInvoicing) return null;
      const settings = await invoicingSettings(tx, tenantId);
      // Année civile dans le fuseau du site (marge d'un jour de chaque côté, filtrée ensuite).
      const rows = await invoicesForPeriod(
        tx,
        tenantId,
        new Date(Date.UTC(year - 1, 11, 31)),
        new Date(Date.UTC(year + 1, 0, 2)),
      );
      return { settings, rows: rows.filter((row) => row.year === year) };
    });
  } catch {
    return new Response(null, { status: 404 });
  }
  if (!loaded) return new Response(null, { status: 404 });
  const { settings, rows } = loaded;
  const t = await getTranslations({ locale, namespace: "manager.documents.invoices.csv" });
  const date = (value: Date) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "short", timeZone: settings.timezone }).format(value);
  const money = (cents: number) =>
    new Intl.NumberFormat(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      useGrouping: false,
    }).format(cents / 100);
  const byId = new Map(rows.map((row) => [row.id, row.number]));
  const lines = rows.flatMap((row) =>
    invoiceTotals(row.lines).rates.map((rate) => [
      date(row.issuedAt),
      row.number,
      t(row.kind),
      row.customerName,
      money(rate.ht),
      (rate.rate / 100).toLocaleString(locale),
      money(rate.vat),
      money(rate.ttc),
      row.creditOfId ? (byId.get(row.creditOfId) ?? "") : "",
      row.reason ?? "",
    ]),
  );
  const csv = toCsv(t.raw("columns") as string[], lines);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${t("fileName", { year })}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
