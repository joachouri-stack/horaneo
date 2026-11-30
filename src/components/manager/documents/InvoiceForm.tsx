"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import {
  issueInvoiceAction,
  issueQuoteAction,
  reviseQuoteAction,
} from "@/app/(platform)/[locale]/espace/[tenantId]/documents/actions";
import { ui } from "@/components/ui/styles";
import {
  INVOICE_MAX_LINES,
  INVOICE_VAT_RATES,
  QUOTE_VALIDITY_MAX_DAYS,
  QUOTE_VALIDITY_MIN_DAYS,
} from "@/config/documents";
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

/** Prestation du catalogue proposée en un clic (prix TTC en centimes). */
export type CatalogItem = { id: string; label: string; unitCents: number };

/**
 * Nouvelle facture ou nouveau devis : la cliente (fiche ou nom libre), les lignes
 * (prix TTC, prestations du catalogue en un clic), le total calculé en direct.
 * Une fois émis, le contenu ne se modifie plus.
 */
export function InvoiceForm({
  tenantId,
  draft,
  vatRegime,
  defaultVatRate,
  currency,
  locale,
  customerLabel,
  mode = "invoice",
  catalog = [],
  validityDays: initialValidity = 30,
  correctsInvoiceId = null,
  revisesQuote = null,
}: {
  tenantId: string;
  draft: InvoiceDraft;
  vatRegime: "franchise" | "standard";
  defaultVatRate: number;
  currency: string;
  locale: string;
  /** Nom de la fiche cliente reprise (rendez-vous). */
  customerLabel: string | null;
  mode?: "invoice" | "quote";
  catalog?: CatalogItem[];
  /** Devis : durée de validité proposée, en jours. */
  validityDays?: number;
  /** Modification d'une facture émise : elle sera annulée par un avoir et remplacée. */
  correctsInvoiceId?: string | null;
  /** Modification d'un devis : une nouvelle version remplace celui-ci. */
  revisesQuote?: { id: string; number: string } | null;
}) {
  const tInvoice = useTranslations("manager.documents.invoices.form");
  const tQuote = useTranslations("manager.documents.quotes.form");
  const tQuotes = useTranslations("manager.documents.quotes");
  const quote = mode === "quote";
  // Textes propres au devis (titre du bouton, confirmation…), le reste est commun.
  const t = (key: Parameters<typeof tInvoice>[0], values?: Record<string, string | number>) =>
    quote && tQuote.has(key as Parameters<typeof tQuote>[0])
      ? tQuote(key as Parameters<typeof tQuote>[0], values)
      : tInvoice(key, values);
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
  const [validity, setValidity] = useState(String(initialValidity));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const addLine = (line: Omit<Line, "key">) => {
    counter.current += 1;
    setLines((list) => {
      // Une seule ligne encore vide : remplacée par la prestation choisie.
      const blank = list.length === 1 && !list[0].label && !list[0].price;
      const next = { key: `l${counter.current}`, ...line };
      return blank ? [next] : [...list, next];
    });
  };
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
      correctsInvoiceId,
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
    const confirmText = revisesQuote
      ? tQuote("confirmEdit", { number: revisesQuote.number })
      : correctsInvoiceId
        ? tInvoice("confirmCorrection")
        : t("confirm");
    if (!window.confirm(confirmText)) return;
    setBusy(true);
    try {
      const quotePayload = { ...payload, validityDays: Number(validity) };
      const result = quote
        ? revisesQuote
          ? await reviseQuoteAction(tenantId, revisesQuote.id, quotePayload)
          : await issueQuoteAction(tenantId, quotePayload)
        : await issueInvoiceAction(tenantId, payload);
      if (!result.ok) {
        setError(tErrors(result.error));
        setBusy(false);
        return;
      }
      router.push(`/espace/${tenantId}/documents/${quote ? "devis" : "factures"}/${result.data?.id ?? ""}`);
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
        {lines.length < INVOICE_MAX_LINES && catalog.length > 0 && (
          <label className="block">
            <span className={ui.label}>{t("addService")}</span>
            <select
              value=""
              onChange={(event) => {
                const item = catalog.find((entry) => entry.id === event.target.value);
                if (item)
                  addLine({
                    label: item.label,
                    quantity: "1",
                    price: decimal(item.unitCents),
                    vatRate: standard ? defaultVatRate : 0,
                  });
              }}
              className={ui.input}
            >
              <option value="">{t("addServiceChoose")}</option>
              {catalog.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label} · {money(item.unitCents)}
                </option>
              ))}
            </select>
          </label>
        )}
        {lines.length < INVOICE_MAX_LINES && (
          <button
            type="button"
            onClick={() =>
              setLines((list) => {
                counter.current += 1;
                return [
                  ...list,
                  {
                    key: `l${counter.current}`,
                    label: "",
                    quantity: "1",
                    price: "",
                    vatRate: standard ? defaultVatRate : 0,
                  },
                ];
              })
            }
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
        {quote && (
          <label className="block">
            <span className={ui.label}>{tQuotes("validity")}</span>
            <input
              type="number"
              inputMode="numeric"
              min={QUOTE_VALIDITY_MIN_DAYS}
              max={QUOTE_VALIDITY_MAX_DAYS}
              value={validity}
              onChange={(event) => setValidity(event.target.value)}
              required
              className={`${ui.input} sm:max-w-40`}
            />
            <span className="mt-1 block text-sm text-ink-soft">{tQuotes("validityHint")}</span>
          </label>
        )}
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
          {busy
            ? t("issuing")
            : revisesQuote
              ? tQuote("issueEdit")
              : correctsInvoiceId
                ? tInvoice("issueCorrection")
                : t("issue")}
        </button>
        <p className="text-sm text-ink-soft">
          {revisesQuote ? tQuote("editHint", { number: revisesQuote.number }) : t("finalHint")}
        </p>
      </section>
    </form>
  );
}
