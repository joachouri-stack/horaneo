"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { issueInvoiceAction } from "@/app/(platform)/[locale]/espace/[tenantId]/documents/actions";
import { ui } from "@/components/ui/styles";
import { INVOICE_MAX_LINES, INVOICE_VAT_RATES } from "@/config/documents";
import { useRouter } from "@/i18n/navigation";
import { CustomerPicker } from "./CustomerPicker";

type Line = { key: string; label: string; quantity: string; price: string; vatRate: number };

export type InvoiceDraft = {
  appointmentId?: string | null;
  shopOrderId?: string | null;
  customerId: string | null;
  customerName: string;
  customerEmail: string | null;
  customerAddress: string;
  lines: { label: string; quantity: number; unitCents: number; vatRate: number }[];
};

/** « 12,50 » ou « 12.5 » → 1250 centimes ; NaN si illisible. */
function toCents(value: string) {
  const clean = value.replace(/\s/g, "").replace(",", ".");
  if (!/^-?\d+(\.\d{0,2})?$/.test(clean)) return Number.NaN;
  return Math.round(Number(clean) * 100);
}

/**
 * Nouvelle facture : la cliente (fiche ou nom libre), les lignes (prix TTC),
 * le total calculé en direct. Une fois émise, elle ne se modifie plus.
 */
export function InvoiceForm({
  tenantId,
  draft,
  vatRegime,
  defaultVatRate,
  currency,
  locale,
  customerLabel,
}: {
  tenantId: string;
  draft: InvoiceDraft;
  vatRegime: "franchise" | "standard";
  defaultVatRate: number;
  currency: string;
  locale: string;
  /** Nom de la fiche cliente reprise (rendez-vous). */
  customerLabel: string | null;
}) {
  const t = useTranslations("manager.documents.invoices.form");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const counter = useRef(draft.lines.length + 1);
  const standard = vatRegime === "standard";
  const decimal = (cents: number) =>
    new Intl.NumberFormat(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      useGrouping: false,
    }).format(cents / 100);
  const money = (cents: number) =>
    new Intl.NumberFormat(locale, { style: "currency", currency }).format(cents / 100);
  const [customerId, setCustomerId] = useState(draft.customerId);
  const [name, setName] = useState(draft.customerName);
  const [email, setEmail] = useState(draft.customerEmail ?? "");
  const [address, setAddress] = useState(draft.customerAddress);
  const [lines, setLines] = useState<Line[]>(
    draft.lines.length > 0
      ? draft.lines.map((line, index) => ({
          key: `l${index + 1}`,
          label: line.label,
          quantity: String(line.quantity),
          price: decimal(line.unitCents),
          vatRate: standard ? line.vatRate || defaultVatRate : 0,
        }))
      : [{ key: "l1", label: "", quantity: "1", price: "", vatRate: standard ? defaultVatRate : 0 }],
  );
  const [send, setSend] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const update = (key: string, change: Partial<Line>) =>
    setLines((list) => list.map((line) => (line.key === key ? { ...line, ...change } : line)));
  const amounts = lines.map((line) => {
    const unit = toCents(line.price);
    const quantity = Number(line.quantity.replace(",", "."));
    return Number.isFinite(unit) && Number.isFinite(quantity) ? Math.round(unit * quantity) : 0;
  });
  const total = amounts.reduce((sum, amount) => sum + amount, 0);

  const submit = async () => {
    setError("");
    const payload = {
      customerId,
      customerName: name,
      customerEmail: email.trim() || null,
      customerAddress: address,
      appointmentId: draft.appointmentId ?? null,
      shopOrderId: draft.shopOrderId ?? null,
      send: send && Boolean(email.trim()),
      lines: lines.map((line) => ({
        label: line.label,
        quantity: Number(line.quantity.replace(",", ".")),
        unitCents: toCents(line.price),
        vatRate: line.vatRate,
      })),
    };
    if (payload.lines.some((line) => !Number.isFinite(line.unitCents) || !Number.isFinite(line.quantity))) {
      setError(t("amountError"));
      return;
    }
    if (!window.confirm(t("confirm"))) return;
    setBusy(true);
    try {
      const result = await issueInvoiceAction(tenantId, payload);
      if (!result.ok) {
        setError(tErrors(result.error));
        setBusy(false);
        return;
      }
      router.push(`/espace/${tenantId}/documents/factures/${result.data?.id ?? ""}`);
    } catch {
      setError(t("networkError"));
      setBusy(false);
    }
  };

  return (
    <form
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <section className={`${ui.card} space-y-4`} aria-labelledby="invoice-customer">
        <h2 id="invoice-customer" className="font-display text-[1.1rem] font-semibold text-night">
          {t("customerTitle")}
        </h2>
        <CustomerPicker
          tenantId={tenantId}
          name="customerId"
          initial={customerId && customerLabel ? { id: customerId, label: customerLabel } : null}
          onChange={(customer) => {
            setCustomerId(customer?.id ?? null);
            if (customer) {
              setName(customer.name);
              if (customer.email) setEmail(customer.email);
            }
          }}
        />
        <label className="block">
          <span className={ui.label}>{t("name")}</span>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={160}
            required
            className={ui.input}
          />
        </label>
        <label className="block">
          <span className={ui.label}>{t("email")}</span>
          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            maxLength={254}
            className={ui.input}
          />
        </label>
        <label className="block">
          <span className={ui.label}>{t("address")}</span>
          <input
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            maxLength={300}
            placeholder={t("addressPlaceholder")}
            className={ui.input}
          />
        </label>
      </section>

      <section className={`${ui.card} space-y-4`} aria-labelledby="invoice-lines">
        <h2 id="invoice-lines" className="font-display text-[1.1rem] font-semibold text-night">
          {t("linesTitle")}
        </h2>
        <p className="text-sm text-ink-soft">{t(standard ? "linesIntroVat" : "linesIntro")}</p>
        <ol className="space-y-4">
          {lines.map((line, index) => (
            <li key={line.key} className="space-y-3 rounded-xl border border-hairline p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-ink-soft">
                  {t("lineNumber", { number: index + 1 })}
                </span>
                {lines.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setLines((list) => list.filter((item) => item.key !== line.key))}
                    className="min-h-11 text-sm font-medium text-danger-ink underline"
                  >
                    {t("removeLine")}
                  </button>
                )}
              </div>
              <label className="block">
                <span className={ui.label}>{t("label")}</span>
                <input
                  value={line.label}
                  onChange={(event) => update(line.key, { label: event.target.value })}
                  maxLength={200}
                  required
                  className={ui.input}
                />
              </label>
              <div className={`grid gap-3 ${standard ? "grid-cols-3" : "grid-cols-2"}`}>
                <label className="block min-w-0">
                  <span className={ui.label}>{t("quantity")}</span>
                  <input
                    inputMode="decimal"
                    value={line.quantity}
                    onChange={(event) => update(line.key, { quantity: event.target.value })}
                    required
                    className={ui.input}
                  />
                </label>
                <label className="block min-w-0">
                  <span className={ui.label}>{t(standard ? "priceTtc" : "price")}</span>
                  <input
                    inputMode="decimal"
                    value={line.price}
                    onChange={(event) => update(line.key, { price: event.target.value })}
                    placeholder="0,00"
                    required
                    className={ui.input}
                  />
                </label>
                {standard && (
                  <label className="block min-w-0">
                    <span className={ui.label}>{t("vat")}</span>
                    <select
                      value={line.vatRate}
                      onChange={(event) => update(line.key, { vatRate: Number(event.target.value) })}
                      className={ui.input}
                    >
                      {INVOICE_VAT_RATES.map((rate) => (
                        <option key={rate} value={rate}>
                          {new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(rate / 100)} %
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              <p className="text-right text-sm text-ink-soft">
                {t("lineTotal", { amount: money(amounts[index]) })}
              </p>
            </li>
          ))}
        </ol>
        {lines.length < INVOICE_MAX_LINES && (
          <button
            type="button"
            onClick={() => {
              counter.current += 1;
              setLines((list) => [
                ...list,
                {
                  key: `l${counter.current}`,
                  label: "",
                  quantity: "1",
                  price: "",
                  vatRate: standard ? defaultVatRate : 0,
                },
              ]);
            }}
            className={`${ui.secondaryButton} sm:w-auto`}
          >
            {t("addLine")}
          </button>
        )}
        <p className="flex items-baseline justify-between border-t border-hairline pt-3 text-night">
          <span className="font-medium">{t(standard ? "totalTtc" : "total")}</span>
          <span className="font-display text-xl font-semibold">{money(total)}</span>
        </p>
        {!standard && <p className="text-sm text-ink-soft">{t("franchise")}</p>}
      </section>

      <section className={`${ui.card} space-y-4`}>
        <label className="flex min-h-11 items-start gap-3 text-night">
          <input
            type="checkbox"
            checked={send}
            disabled={!email.trim()}
            onChange={(event) => setSend(event.target.checked)}
            className="mt-1 size-5 accent-[var(--color-accent)]"
          />
          <span>{email.trim() ? t("send", { email: email.trim() }) : t("sendNoEmail")}</span>
        </label>
        {error && (
          <p role="alert" className={ui.error}>
            {error}
          </p>
        )}
        <button type="submit" disabled={busy} className={`${ui.primaryButton} sm:w-auto`}>
          {busy ? t("issuing") : t("issue")}
        </button>
        <p className="text-sm text-ink-soft">{t("finalHint")}</p>
      </section>
    </form>
  );
}
