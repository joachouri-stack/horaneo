import { canAccess } from "@/modules/team/access";
import { FeatureLocked } from "@/components/manager/FeatureLocked";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden, SelectField, TextArea, TextField, ToggleField } from "@/components/admin/fields";
import { panel } from "@/components/manager/DashboardWidgets";
import { ui } from "@/components/ui/styles";
import { INVOICE_VAT_RATES } from "@/config/documents";
import { BackLink } from "@/components/manager/BackLink";
import { managerPage } from "@/lib/manager/page";
import { TemplateHeader } from "@/components/manager/documents/TemplateHeader";
import { InvoiceHeaderField } from "@/components/manager/documents/InvoiceHeaderField";
import { invoiceLogoDataUrl } from "@/lib/documents/logo";
import { invoicingSettings } from "@/modules/documents/invoices";
import {
  removeInvoiceLogoAction,
  saveInvoiceLogoAction,
  saveInvoicingIdentityAction,
  saveInvoicingSettingsAction,
} from "../../actions";

/** Réglages de facturation : identité (lue), régime de TVA, numérotation, mentions, automatismes. */
export default async function InvoicingSettingsPage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/documents/factures/reglages">) {
  const page = await managerPage(params, "owner");
  // Rubrique hors du pack : ce qu'elle apporte et le pack qui la comprend.
  if (!page.tenant.features.documents || !page.tenant.features.documentInvoicing)
    return (
      <FeatureLocked
        area="invoices"
        feature="documentInvoicing"
        page={{ ...page, canSeePlans: canAccess(page.space, "owner") }}
      />
    );
  const t = await getTranslations("manager.documents.invoices.settings");
  const settings = await page.db((tx) => invoicingSettings(tx, page.tenantId));
  const { seller } = settings;
  const percent = (rate: number) =>
    `${new Intl.NumberFormat(page.locale, { maximumFractionDigits: 2 }).format(rate / 100)} %`;
  const logo = await invoiceLogoDataUrl(seller.logoKey);
  const missing = new Set(settings.missing);

  return (
    <div className="space-y-6">
      <div>
        <BackLink href={`${page.base}/documents/factures`}>{t("back")}</BackLink>
        <h1 className="font-display text-[1.6rem] font-semibold leading-tight tracking-[-0.025em] text-night">
          {t("title")}
        </h1>
        <p className="mt-1 text-ink-soft">{t("subtitle")}</p>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
        <section className={panel} aria-labelledby="invoicing-identity">
          <h2 id="invoicing-identity" className="font-display text-[1.1rem] font-semibold text-night">
            {t("identity.title")}
          </h2>
          <p className="mt-1 mb-4 text-sm text-ink-soft">
            {t("identity.intro", { name: settings.siteName })}
          </p>
          <ActionForm
            action={saveInvoicingIdentityAction}
            submitLabel={t("identity.save")}
            successMessage={t("identity.saved")}
            className="space-y-4"
          >
            <Hidden values={{ tenantId: page.tenantId }} />
            <InvoiceHeaderField
              defaultMode={settings.headerMode as "site" | "custom" | "none"}
              defaultName={settings.headerName}
              labels={{
                mode: t("identity.headerMode"),
                modeHint: t("identity.headerModeHint"),
                site: t("identity.headerSite", { name: settings.siteName }),
                custom: t("identity.headerCustom"),
                none: t("identity.headerNone"),
                name: t("identity.headerName"),
              }}
            />
            <TextField
              name="legalName"
              label={t("identity.legalName")}
              hint={t("identity.legalNameHint")}
              defaultValue={settings.legalName}
              autoComplete="organization"
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                name="siret"
                label={t("identity.siret")}
                hint={missing.has("siret") ? t("identity.required") : t("identity.siretHint")}
                defaultValue={settings.siret}
                inputMode="numeric"
              />
              <TextField
                name="vatNumber"
                label={t("identity.vatNumber")}
                hint={missing.has("vatNumber") ? t("identity.required") : t("identity.vatNumberHint")}
                defaultValue={settings.vatNumber}
              />
            </div>
            <TextField
              name="addressLine1"
              label={t("identity.address")}
              hint={missing.has("address") ? t("identity.required") : undefined}
              defaultValue={settings.addressLine1}
              placeholder={settings.addressLine1 ? undefined : (seller.address ?? undefined)}
              autoComplete="street-address"
            />
            <div className="grid gap-4 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
              <TextField
                name="postalCode"
                label={t("identity.postalCode")}
                defaultValue={settings.postalCode}
                inputMode="numeric"
                autoComplete="postal-code"
              />
              <TextField
                name="city"
                label={t("identity.city")}
                defaultValue={settings.city}
                autoComplete="address-level2"
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                name="email"
                type="email"
                label={t("identity.email")}
                defaultValue={settings.email}
                placeholder={settings.tenantEmail ?? undefined}
                inputMode="email"
                autoComplete="email"
              />
              <TextField
                name="phone"
                type="tel"
                label={t("identity.phone")}
                defaultValue={settings.phone}
                placeholder={settings.tenantPhone ?? undefined}
                autoComplete="tel"
              />
            </div>
            <p className="text-sm text-ink-soft">{t("identity.fallback")}</p>
          </ActionForm>
        </section>

        <div className="space-y-4">
          <TemplateHeader
            seller={seller}
            logo={logo}
            editHref={null}
            showVat={settings.vatRegime === "standard"}
          />
          <section className={panel} aria-labelledby="invoicing-logo">
            <h2 id="invoicing-logo" className="font-display text-[1.1rem] font-semibold text-night">
              {t("identity.logoTitle")}
            </h2>
            <p className="mt-1 mb-3 text-sm text-ink-soft">{t("identity.logoHint")}</p>
            <ActionForm
              action={saveInvoiceLogoAction}
              submitLabel={t("identity.logoSave")}
              variant="secondary"
              resetOnSuccess
              className="space-y-3"
            >
              <Hidden values={{ tenantId: page.tenantId }} />
              <label htmlFor="invoice-logo" className={ui.label}>
                {logo ? t("identity.logoReplace") : t("identity.logoChoose")}
              </label>
              <input
                id="invoice-logo"
                name="logo"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                required
                className={ui.fileInput}
              />
            </ActionForm>
            {logo && (
              <ActionForm
                action={removeInvoiceLogoAction}
                submitLabel={t("identity.logoRemove")}
                variant="secondary"
                confirm={t("identity.logoRemoveConfirm")}
                className="mt-3"
              >
                <Hidden values={{ tenantId: page.tenantId }} />
              </ActionForm>
            )}
          </section>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
        <section className={panel} aria-labelledby="invoicing-form">
          <h2 id="invoicing-form" className="mb-4 font-display text-[1.1rem] font-semibold text-night">
            {t("settingsTitle")}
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
          <p className="text-sm text-ink-soft">{t("legal")}</p>
        </div>
      </div>
    </div>
  );
}
