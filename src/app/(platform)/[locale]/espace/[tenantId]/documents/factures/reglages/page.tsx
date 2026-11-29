import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden, SelectField, TextArea, TextField, ToggleField } from "@/components/admin/fields";
import { panel } from "@/components/manager/DashboardWidgets";
import { ui } from "@/components/ui/styles";
import { INVOICE_VAT_RATES } from "@/config/documents";
import { Link } from "@/i18n/navigation";
import { managerPage } from "@/lib/manager/page";
import { invoicingSettings } from "@/modules/documents/invoices";
import { saveInvoicingSettingsAction } from "../../actions";

/** Réglages de facturation : identité (lue), régime de TVA, numérotation, mentions, automatismes. */
export default async function InvoicingSettingsPage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/documents/factures/reglages">) {
  const page = await managerPage(params, "owner");
  if (!page.tenant.features.documents || !page.tenant.features.documentInvoicing) notFound();
  const t = await getTranslations("manager.documents.invoices.settings");
  const settings = await page.db((tx) => invoicingSettings(tx, page.tenantId));
  const { seller } = settings;
  const percent = (rate: number) =>
    `${new Intl.NumberFormat(page.locale, { maximumFractionDigits: 2 }).format(rate / 100)} %`;
  const identity: [string, string | null][] = [
    [t("identity.name"), seller.legalName ?? seller.name],
    [t("identity.siret"), seller.siret],
    [t("identity.address"), seller.address],
    // Numéro de TVA : demandé seulement si l'entreprise facture la TVA.
    ...(settings.vatRegime === "standard" || seller.vatNumber
      ? [[t("identity.vatNumber"), seller.vatNumber] as [string, string | null]]
      : []),
  ];

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={`${page.base}/documents/factures`}
          className="inline-flex min-h-11 items-center text-sm font-medium text-accent underline"
        >
          {t("back")}
        </Link>
        <h1 className="font-display text-[1.6rem] font-semibold leading-tight tracking-[-0.025em] text-night">
          {t("title")}
        </h1>
        <p className="mt-1 text-ink-soft">{t("subtitle")}</p>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
        <section className={panel} aria-labelledby="invoicing-form">
          <h2 id="invoicing-form" className="sr-only">
            {t("title")}
          </h2>
          <ActionForm action={saveInvoicingSettingsAction} submitLabel={t("save")} className="space-y-5">
            <Hidden values={{ tenantId: page.tenantId }} />
            <SelectField
              name="vatRegime"
              label={t("vatRegime")}
              hint={t("vatRegimeHint")}
              defaultValue={settings.vatRegime ?? ""}
              required
              options={[
                { value: "", label: t("choose") },
                { value: "franchise", label: t("franchise") },
                { value: "standard", label: t("standard") },
              ]}
            />
            <SelectField
              name="vatRate"
              label={t("vatRate")}
              hint={t("vatRateHint")}
              defaultValue={String(settings.vatRate)}
              options={INVOICE_VAT_RATES.map((rate) => ({ value: String(rate), label: percent(rate) }))}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                name="invoicePrefix"
                label={t("invoicePrefix")}
                defaultValue={settings.invoicePrefix}
                required
                hint={t("prefixExample", {
                  example: `${settings.invoicePrefix}${new Date().getFullYear()}-0001`,
                })}
              />
              <TextField
                name="creditNotePrefix"
                label={t("creditNotePrefix")}
                defaultValue={settings.creditNotePrefix}
                required
                hint={t("prefixExample", {
                  example: `${settings.creditNotePrefix}${new Date().getFullYear()}-0001`,
                })}
              />
            </div>
            {page.tenant.features.documentQuotes && (
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  name="quotePrefix"
                  label={t("quotePrefix")}
                  defaultValue={settings.quotePrefix}
                  required
                  hint={t("prefixExample", {
                    example: `${settings.quotePrefix}${new Date().getFullYear()}-0001`,
                  })}
                />
                <TextField
                  name="quoteValidityDays"
                  type="number"
                  inputMode="numeric"
                  label={t("quoteValidityDays")}
                  defaultValue={String(settings.quoteValidityDays)}
                  required
                  hint={t("quoteValidityHint")}
                />
              </div>
            )}
            <TextArea
              name="footer"
              label={t("footer")}
              hint={t("footerHint")}
              defaultValue={settings.footer}
              rows={3}
            />
            <fieldset className="space-y-2">
              <legend className={ui.label}>{t("autoTitle")}</legend>
              <ToggleField
                name="autoAttended"
                label={t("autoAttended")}
                hint={t("autoAttendedHint")}
                defaultChecked={settings.autoAttended}
              />
              {page.tenant.features.commerce && (
                <ToggleField name="autoShop" label={t("autoShop")} defaultChecked={settings.autoShop} />
              )}
              <ToggleField
                name="autoSend"
                label={t("autoSend")}
                hint={t("autoSendHint")}
                defaultChecked={settings.autoSend}
              />
            </fieldset>
          </ActionForm>
        </section>

        <div className="space-y-4">
          <section className={panel} aria-labelledby="invoicing-identity">
            <h2 id="invoicing-identity" className="mb-3 font-display text-[1.1rem] font-semibold text-night">
              {t("identity.title")}
            </h2>
            <dl className="space-y-2 text-sm">
              {identity.map(([label, value]) => (
                <div key={label}>
                  <dt className="text-ink-soft">{label}</dt>
                  <dd className={value ? "text-night" : "text-danger-ink"}>
                    {value ?? t("identity.missing")}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 text-sm text-ink-soft">{t("identity.change")}</p>
          </section>
          <p className="text-sm text-ink-soft">{t("legal")}</p>
        </div>
      </div>
    </div>
  );
}
