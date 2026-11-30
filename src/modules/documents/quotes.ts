import { and, asc, desc, eq, or, sql } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { z } from "zod";
import {
  DOCUMENT_PAGE_SIZE,
  INVOICE_MAX_LINES,
  INVOICE_SHARE_DAYS,
  QUOTE_VALIDITY_MAX_DAYS,
  QUOTE_VALIDITY_MIN_DAYS,
} from "@/config/documents";
import type { Transaction } from "@/db/client";
import { customers, quoteCounters, quotes, services, tenants, type InvoiceLine } from "@/db/schema";
import { pickLocalized } from "@/i18n/locales";
import { getTranslator, resolveLocale } from "@/i18n/translator";
import { invoiceTotals } from "@/lib/documents/invoice-pdf";
import type { FileStorage } from "@/lib/storage/types";
import { addDays, utcToLocal } from "@/modules/booking/time";
import { AppError } from "@/modules/errors";
import { queueMessage } from "@/modules/messages/queue";
import { assertFeature } from "@/modules/quotas";
import { defaultCategoryId } from "./categories";
import { logDocumentEvent, storeGeneratedDocument } from "./documents";
import {
  appointmentInvoiceDraft,
  checkedLines,
  invoiceLogoBytes,
  invoicingSettings,
  issueInvoice,
  lineInput,
  renderBusinessPdf,
  yearIn,
  type InvoicingSettings,
} from "./invoices";
import { createShare } from "./sharing";

/**
 * Devis d'une entreprise (pack qui les inclut) : préremplis à partir des
 * prestations du catalogue ou d'un rendez-vous, numérotés par année, PDF rangé
 * dans Documents avec la mention « Bon pour accord ». La gérante note la réponse
 * de la cliente (accepté, refusé) ; un devis accepté devient une facture en un
 * clic, avec les mêmes lignes. Le contenu d'un devis émis ne change plus : pour le
 * corriger, on en refait un.
 */

const UUID = z.uuid();

export type QuoteRow = typeof quotes.$inferSelect;

export const quoteInput = z.object({
  customerId: UUID.nullable().default(null),
  customerName: z.string().trim().min(1).max(160),
  customerEmail: z.email().max(254).nullable().default(null),
  customerAddress: z.string().trim().max(300).default(""),
  lines: z.array(lineInput).min(1).max(INVOICE_MAX_LINES),
  appointmentId: UUID.nullable().default(null),
  validityDays: z.coerce.number().int().min(QUOTE_VALIDITY_MIN_DAYS).max(QUOTE_VALIDITY_MAX_DAYS),
  /** Envoyer aussitôt à la cliente par e-mail. */
  send: z.boolean().default(false),
});

/** Réglages de facturation complets et pack qui inclut les devis. */
async function readySettings(tx: Transaction, tenantId: string) {
  await assertFeature(tx, tenantId, "documentQuotes");
  const settings = await invoicingSettings(tx, tenantId);
  if (settings.missing.length > 0) throw new AppError("invoice_settings_missing");
  return settings;
}

/** Numéro suivant, réservé dans la transaction : jamais deux fois le même. */
async function nextNumber(tx: Transaction, tenantId: string, settings: InvoicingSettings, year: number) {
  const [row] = await tx
    .insert(quoteCounters)
    .values({ tenantId, businessId: settings.businessId, year, last: 1 })
    .onConflictDoUpdate({
      target: [quoteCounters.businessId, quoteCounters.year],
      set: { last: sql`${quoteCounters.last} + 1` },
    })
    .returning({ last: quoteCounters.last });
  return {
    sequence: row.last,
    number: `${settings.quotePrefix}${year}-${String(row.last).padStart(4, "0")}`,
  };
}

/** Le devis n'est plus valable (date dépassée dans le fuseau du site) et attend toujours une réponse. */
export function quoteExpired(
  quote: Pick<QuoteRow, "status" | "validUntil">,
  timezone: string,
  now = new Date(),
) {
  return quote.status === "pending" && quote.validUntil < utcToLocal(now, timezone).date;
}

/** PDF du devis, d'après son contenu figé. */
export async function renderQuotePdf(
  quote: QuoteRow,
  options: { locale: string; currency: string; timezone: string; logo?: Uint8Array | null },
) {
  const locale = resolveLocale(options.locale);
  const t = await getTranslator(locale);
  const [year, month, day] = quote.validUntil.split("-").map(Number);
  const until = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month - 1, day, 12)),
  );
  return renderBusinessPdf(quote, {
    ...options,
    title: t("quotes.pdf.title"),
    customerHeading: t("quotes.pdf.customer"),
    meta: [t("quotes.pdf.validUntil", { date: until })],
    notes: [],
    signature: {
      heading: t("quotes.pdf.signatureTitle"),
      lines: [t("quotes.pdf.agreement")],
    },
  });
}

/** Devis émis par la gérante : numéroté, PDF rangé dans Documents (verrouillé), envoi éventuel. */
export async function issueQuote(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  raw: z.input<typeof quoteInput> & { userId: string | null },
  now = new Date(),
) {
  const input = quoteInput.parse(raw);
  const settings = await readySettings(tx, tenantId);
  if (input.customerId) {
    const [customer] = await tx
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers.id, input.customerId), eq(customers.tenantId, tenantId)));
    if (!customer) throw new AppError("not_found", "customerId");
  }
  const lines = checkedLines(settings, input.lines);
  const totals = invoiceTotals(lines);
  const year = yearIn(settings.timezone, now);
  const { number, sequence } = await nextNumber(tx, tenantId, settings, year);
  const [quote] = await tx
    .insert(quotes)
    .values({
      tenantId,
      businessId: settings.businessId,
      number,
      year,
      sequence,
      issuedAt: now,
      validUntil: addDays(utcToLocal(now, settings.timezone).date, input.validityDays),
      customerId: input.customerId,
      customerName: input.customerName,
      customerEmail: input.customerEmail,
      customerAddress: input.customerAddress || null,
      lines,
      totalCents: totals.total,
      vatCents: totals.vat,
      vatRegime: settings.vatRegime!,
      seller: settings.seller,
      footer: settings.footer,
      appointmentId: input.appointmentId,
      createdByUserId: raw.userId,
    })
    .returning();
  const body = await renderQuotePdf(quote, {
    locale: settings.locale,
    currency: settings.currency,
    timezone: settings.timezone,
    logo: await invoiceLogoBytes(store, quote.seller.logoKey),
  });
  const t = await getTranslator(resolveLocale(settings.locale));
  const document = await storeGeneratedDocument(tx, store, tenantId, {
    body,
    pageCount: (await PDFDocument.load(body)).getPageCount(),
    title: t("quotes.documentTitle", { number, name: input.customerName }),
    categoryId: await defaultCategoryId(tx, tenantId, settings.locale, "quotes"),
    customerId: input.customerId,
    userId: raw.userId,
    lockReason: "issued_quote",
    details: { quote: number },
  });
  await tx.update(quotes).set({ documentId: document.id }).where(eq(quotes.id, quote.id));
  if (input.send && input.customerEmail)
    await sendQuote(tx, tenantId, { quoteId: quote.id, userId: raw.userId }, now);
  return { ...quote, documentId: document.id };
}

/** Envoi à la cliente : un lien de téléchargement du PDF (valable quelques semaines) par e-mail. */
export async function sendQuote(
  tx: Transaction,
  tenantId: string,
  input: { quoteId: string; userId: string | null },
  now = new Date(),
) {
  const [quote] = await tx
    .select()
    .from(quotes)
    .where(and(eq(quotes.id, input.quoteId), eq(quotes.tenantId, tenantId)));
  if (!quote || !quote.documentId) throw new AppError("not_found");
  if (!quote.customerEmail) throw new AppError("invoice_no_email");
  const share = await createShare(
    tx,
    tenantId,
    { documentId: quote.documentId, days: INVOICE_SHARE_DAYS, userId: input.userId },
    now,
  );
  const [tenant] = await tx
    .select({ locale: tenants.defaultLocale })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  await queueMessage(tx, {
    tenantId,
    businessId: quote.businessId,
    template: "customer.quote",
    locale: tenant?.locale ?? "fr",
    data: { quoteId: quote.id, shareId: share.id },
    dedupeKey: `customer.quote:${share.id}`,
  });
  await tx.update(quotes).set({ sentAt: now }).where(eq(quotes.id, quote.id));
  await logDocumentEvent(tx, tenantId, {
    documentId: quote.documentId,
    title: quote.number,
    action: "sent",
    userId: input.userId,
  });
}

async function quoteForUpdate(tx: Transaction, tenantId: string, quoteId: string) {
  if (!UUID.safeParse(quoteId).success) throw new AppError("not_found");
  const [quote] = await tx
    .select()
    .from(quotes)
    .where(and(eq(quotes.id, quoteId), eq(quotes.tenantId, tenantId)))
    .for("update");
  if (!quote) throw new AppError("not_found");
  return quote;
}

/**
 * Réponse de la cliente notée par la gérante : acceptation, refus, ou retour en
 * attente (erreur de clic). Un devis déjà facturé ne change plus.
 */
export async function setQuoteStatus(
  tx: Transaction,
  tenantId: string,
  input: { quoteId: string; status: "pending" | "accepted" | "declined" },
  now = new Date(),
) {
  await assertFeature(tx, tenantId, "documentQuotes");
  const quote = await quoteForUpdate(tx, tenantId, input.quoteId);
  if (quote.status === "invoiced") throw new AppError("quote_invoiced");
  if (quote.status === "replaced") throw new AppError("quote_replaced");
  if (quote.status === input.status) return quote;
  const [updated] = await tx
    .update(quotes)
    .set({ status: input.status, decidedAt: input.status === "pending" ? null : now })
    .where(eq(quotes.id, quote.id))
    .returning();
  return updated;
}

/**
 * Facture établie à partir du devis : mêmes cliente et lignes, numérotation des
 * factures. Le devis passe à « facturé » et renvoie vers sa facture.
 */
export async function invoiceQuote(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  input: { quoteId: string; send: boolean; userId: string | null },
  now = new Date(),
) {
  await assertFeature(tx, tenantId, "documentQuotes");
  const quote = await quoteForUpdate(tx, tenantId, input.quoteId);
  if (quote.status === "invoiced") throw new AppError("quote_invoiced");
  if (quote.status === "replaced") throw new AppError("quote_replaced");
  if (quote.status === "declined") throw new AppError("quote_declined");
  const invoice = await issueInvoice(
    tx,
    store,
    tenantId,
    {
      customerId: quote.customerId,
      customerName: quote.customerName,
      customerEmail: quote.customerEmail,
      customerAddress: quote.customerAddress ?? "",
      lines: quote.lines,
      appointmentId: quote.appointmentId,
      send: input.send && Boolean(quote.customerEmail),
      userId: input.userId,
    },
    now,
  );
  await tx
    .update(quotes)
    .set({ status: "invoiced", invoiceId: invoice.id, decidedAt: quote.decidedAt ?? now })
    .where(eq(quotes.id, quote.id));
  return invoice;
}

export const revisionInput = quoteInput.extend({ quoteId: UUID });

/**
 * « Modifier » un devis : un devis émis ne change plus (il a pu être envoyé). Une
 * nouvelle version est émise (nouveau numéro) avec le contenu corrigé ; l'ancienne
 * passe à « remplacé » et renvoie vers la nouvelle.
 */
export async function reviseQuote(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  raw: z.input<typeof revisionInput> & { userId: string | null },
  now = new Date(),
) {
  const input = revisionInput.parse(raw);
  await assertFeature(tx, tenantId, "documentQuotes");
  const previous = await quoteForUpdate(tx, tenantId, input.quoteId);
  if (previous.status === "invoiced") throw new AppError("quote_invoiced");
  if (previous.status === "replaced") throw new AppError("quote_replaced");
  const quote = await issueQuote(
    tx,
    store,
    tenantId,
    { ...input, appointmentId: previous.appointmentId, userId: raw.userId },
    now,
  );
  await tx
    .update(quotes)
    .set({ status: "replaced", replacedById: quote.id })
    .where(eq(quotes.id, previous.id));
  return quote;
}

// ─── Préremplissage ───────────────────────────────────────────────────────────

/** Contenu proposé pour le devis d'un rendez-vous : la cliente et ses prestations. */
export async function appointmentQuoteDraft(tx: Transaction, tenantId: string, appointmentId: string) {
  return appointmentInvoiceDraft(tx, tenantId, appointmentId);
}

/** Prestations du catalogue proposées en un clic dans le formulaire (prix au taux de TVA habituel). */
export async function quoteCatalog(tx: Transaction, tenantId: string, locale: string) {
  const rows = await tx
    .select({ id: services.id, name: services.name, priceCents: services.priceCents })
    .from(services)
    .where(and(eq(services.tenantId, tenantId), eq(services.isActive, true)))
    .orderBy(asc(services.sortOrder), asc(services.createdAt));
  const lang = resolveLocale(locale);
  return rows.map((row) => ({ id: row.id, label: pickLocalized(row.name, lang), unitCents: row.priceCents }));
}

// ─── Lecture ──────────────────────────────────────────────────────────────────

export const quoteListInput = z.object({
  q: z.string().trim().max(100).default(""),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

/** Devis, les plus récents d'abord. */
export async function listQuotes(tx: Transaction, tenantId: string, raw: z.input<typeof quoteListInput>) {
  const input = quoteListInput.parse(raw);
  const filters = [eq(quotes.tenantId, tenantId)];
  if (input.q) {
    const pattern = `%${input.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    filters.push(or(sql`${quotes.number} ILIKE ${pattern}`, sql`${quotes.customerName} ILIKE ${pattern}`)!);
  }
  const rows = await tx
    .select({
      id: quotes.id,
      number: quotes.number,
      issuedAt: quotes.issuedAt,
      validUntil: quotes.validUntil,
      status: quotes.status,
      customerName: quotes.customerName,
      totalCents: quotes.totalCents,
      sentAt: quotes.sentAt,
    })
    .from(quotes)
    .where(and(...filters))
    .orderBy(desc(quotes.issuedAt), desc(quotes.sequence))
    .limit(DOCUMENT_PAGE_SIZE + 1)
    .offset((input.page - 1) * DOCUMENT_PAGE_SIZE);
  return {
    items: rows.slice(0, DOCUMENT_PAGE_SIZE),
    hasMore: rows.length > DOCUMENT_PAGE_SIZE,
    page: input.page,
  };
}

export async function getQuote(tx: Transaction, tenantId: string, quoteId: string) {
  if (!UUID.safeParse(quoteId).success) return null;
  const [quote] = await tx
    .select()
    .from(quotes)
    .where(and(eq(quotes.id, quoteId), eq(quotes.tenantId, tenantId)));
  if (!quote) return null;
  return { quote, totals: invoiceTotals(quote.lines as InvoiceLine[]) };
}
