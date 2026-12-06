import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { declareBusiness } from "@/db/access";
import { PDFDocument } from "pdf-lib";
import { z } from "zod";
import {
  DOCUMENT_PAGE_SIZE,
  INVOICE_MAX_LINES,
  INVOICE_SHARE_DAYS,
  INVOICE_VAT_RATES,
  QUOTE_VALIDITY_MAX_DAYS,
  QUOTE_VALIDITY_MIN_DAYS,
} from "@/config/documents";
import type { Transaction } from "@/db/client";
import {
  appointmentItems,
  appointments,
  businesses,
  businessSettings,
  customers,
  invoiceCounters,
  invoices,
  shopOrderItems,
  shopOrders,
  tenants,
  type InvoiceLine,
  type InvoiceSeller,
} from "@/db/schema";
import { pickLocalized } from "@/i18n/locales";
import { getTranslator, resolveLocale } from "@/i18n/translator";
import { buildInvoicePdf, invoiceTotals } from "@/lib/documents/invoice-pdf";
import { formatMoney } from "@/lib/format";
import type { FileStorage } from "@/lib/storage/types";
import { prepareAssetImage } from "@/lib/documents/assets";
import { decryptDocument, encryptDocument } from "@/lib/documents/crypto";
import { AppError } from "@/modules/errors";
import { queueMessage } from "@/modules/messages/queue";
import { assertFeature, getTenantPlan } from "@/modules/quotas";
import { logDocumentEvent, storeGeneratedDocument } from "./documents";
import { defaultCategoryId } from "./categories";
import { assetImageError } from "./assets";
import { createShare } from "./sharing";

/**
 * Factures et avoirs d'une entreprise : numérotation continue par année (sans
 * trou ni doublon), contenu figé à l'émission, PDF rangé dans Documents et
 * verrouillé. Une facture ne se modifie ni ne se supprime : on l'annule par
 * un avoir. Les factures n'enregistrent aucun encaissement.
 */

const UUID = z.uuid();

// ─── Réglages ─────────────────────────────────────────────────────────────────

/** Identité de l'entreprise et réglages de facturation ; « missing » : ce qui manque pour facturer. */
export async function invoicingSettings(tx: Transaction, tenantId: string, businessId?: string) {
  const [row] = await tx
    .select({
      businessId: businesses.id,
      name: businesses.name,
      legalName: businesses.legalName,
      siret: businesses.siret,
      vatNumber: businesses.vatNumber,
      email: businesses.email,
      phone: businesses.phone,
      addressLine1: businesses.addressLine1,
      postalCode: businesses.postalCode,
      city: businesses.city,
      tenantName: tenants.name,
      tenantAddress: tenants.addressLine1,
      tenantPostalCode: tenants.postalCode,
      tenantCity: tenants.city,
      tenantEmail: tenants.email,
      tenantPhone: tenants.phone,
      timezone: tenants.timezone,
      locale: tenants.defaultLocale,
      currency: tenants.currency,
      vatRegime: businessSettings.invoiceVatRegime,
      vatRate: businessSettings.invoiceVatRate,
      invoicePrefix: businessSettings.invoicePrefix,
      creditNotePrefix: businessSettings.creditNotePrefix,
      footer: businessSettings.invoiceFooter,
      logoKey: businessSettings.invoiceLogoKey,
      headerMode: businessSettings.invoiceHeaderMode,
      headerName: businessSettings.invoiceHeaderName,
      autoAttended: businessSettings.invoiceAutoAttended,
      autoShop: businessSettings.invoiceAutoShop,
      autoSend: businessSettings.invoiceAutoSend,
      quotePrefix: businessSettings.quotePrefix,
      quoteValidityDays: businessSettings.quoteValidityDays,
    })
    .from(businesses)
    .innerJoin(tenants, eq(tenants.id, businesses.tenantId))
    .innerJoin(businessSettings, eq(businessSettings.businessId, businesses.id))
    .where(
      and(
        eq(businesses.tenantId, tenantId),
        businessId ? eq(businesses.id, businessId) : sql`${businesses.id} = app_current_business()`,
      ),
    );
  if (!row) throw new AppError("not_found");
  // Adresse légale de l'entreprise, sinon celle du site.
  const street = row.addressLine1 ?? row.tenantAddress;
  const town = [
    row.addressLine1 ? row.postalCode : row.tenantPostalCode,
    row.addressLine1 ? row.city : row.tenantCity,
  ]
    .filter(Boolean)
    .join(" ");
  const address = [street, town].filter(Boolean).join(", ") || null;
  // Nom en haut des pièces : celui du site, un autre nom, ou la raison sociale seule.
  const siteName = row.name || row.tenantName;
  const headerName =
    row.headerMode === "custom" && row.headerName
      ? row.headerName
      : row.headerMode === "none" && row.legalName
        ? row.legalName
        : siteName;
  const seller: InvoiceSeller = {
    name: headerName,
    legalName: row.legalName,
    siret: row.siret,
    vatNumber: row.vatNumber,
    address,
    email: row.email ?? row.tenantEmail,
    phone: row.phone ?? row.tenantPhone,
    logoKey: row.logoKey,
  };
  const missing = [
    !row.vatRegime && "vatRegime",
    !row.siret && "siret",
    !address && "address",
    row.vatRegime === "standard" && !row.vatNumber && "vatNumber",
  ].filter((item): item is string => Boolean(item));
  return { ...row, siteName, seller, missing };
}

export const invoicingSettingsInput = z.object({
  vatRegime: z.enum(["franchise", "standard"]),
  vatRate: z.coerce
    .number()
    .int()
    .refine((value) => (INVOICE_VAT_RATES as readonly number[]).includes(value)),
  invoicePrefix: z
    .string()
    .trim()
    .regex(/^[A-Z0-9-]{1,8}$/i),
  creditNotePrefix: z
    .string()
    .trim()
    .regex(/^[A-Z0-9-]{1,8}$/i),
  footer: z.string().trim().max(1000).default(""),
  autoAttended: z.boolean().default(false),
  autoShop: z.boolean().default(false),
  autoSend: z.boolean().default(false),
  /** Devis (pack qui les inclut) : absents du formulaire sinon, et alors inchangés. */
  quotePrefix: z
    .string()
    .trim()
    .regex(/^[A-Z0-9-]{1,8}$/i)
    .optional(),
  quoteValidityDays: z.coerce
    .number()
    .int()
    .min(QUOTE_VALIDITY_MIN_DAYS)
    .max(QUOTE_VALIDITY_MAX_DAYS)
    .optional(),
});

export async function updateInvoicingSettings(
  tx: Transaction,
  tenantId: string,
  raw: z.input<typeof invoicingSettingsInput>,
) {
  const input = invoicingSettingsInput.parse(raw);
  await assertFeature(tx, tenantId, "documentInvoicing");
  if (input.invoicePrefix.toUpperCase() === input.creditNotePrefix.toUpperCase())
    throw new AppError("invoice_prefix_same", "creditNotePrefix");
  const quotePrefix = input.quotePrefix?.toUpperCase();
  if (
    quotePrefix &&
    [input.invoicePrefix, input.creditNotePrefix].some((p) => p.toUpperCase() === quotePrefix)
  )
    throw new AppError("invoice_prefix_same", "quotePrefix");
  const [current] = await tx
    .select({ attended: businessSettings.invoiceAutoAttended, shop: businessSettings.invoiceAutoShop })
    .from(businessSettings)
    .where(
      and(
        eq(businessSettings.tenantId, tenantId),
        sql`${businessSettings.businessId} = app_current_business()`,
      ),
    );
  if (!current) throw new AppError("not_found");
  // Activation : seuls les rendez-vous et commandes qui suivent sont facturés automatiquement.
  const since = (was: boolean, now: boolean) => (now ? (was ? undefined : new Date()) : null);
  const [updated] = await tx
    .update(businessSettings)
    .set({
      invoiceAutoAttendedSince: since(current.attended, input.autoAttended),
      invoiceAutoShopSince: since(current.shop, input.autoShop),
      invoiceVatRegime: input.vatRegime,
      invoiceVatRate: input.vatRate,
      invoicePrefix: input.invoicePrefix.toUpperCase(),
      creditNotePrefix: input.creditNotePrefix.toUpperCase(),
      invoiceFooter: input.footer || null,
      invoiceAutoAttended: input.autoAttended,
      invoiceAutoShop: input.autoShop,
      invoiceAutoSend: input.autoSend,
      ...(quotePrefix ? { quotePrefix } : {}),
      ...(input.quoteValidityDays ? { quoteValidityDays: input.quoteValidityDays } : {}),
    })
    .where(
      and(
        eq(businessSettings.tenantId, tenantId),
        sql`${businessSettings.businessId} = app_current_business()`,
      ),
    )
    .returning({ businessId: businessSettings.businessId });
  if (!updated) throw new AppError("not_found");
}

// ─── Modèle (identité et logo) ────────────────────────────────────────────────

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .default("")
    .transform((value) => value || null);

/** Identité de l'entreprise reprise sur chaque facture et chaque devis (aussi ses mentions légales). */
export const invoicingIdentityInput = z.object({
  /** Nom en haut des pièces : celui du site, un autre nom (headerName) ou aucun (raison sociale). */
  headerMode: z.enum(["site", "custom", "none"]).default("site"),
  headerName: optionalText(160),
  legalName: optionalText(160),
  /** 14 chiffres (espaces acceptés à la saisie). */
  siret: z
    .string()
    .trim()
    .default("")
    .transform((value) => value.replace(/\s+/g, ""))
    .pipe(z.string().regex(/^(\d{14})?$/))
    .transform((value) => value || null),
  vatNumber: z
    .string()
    .trim()
    .default("")
    .transform((value) => value.replace(/\s+/g, "").toUpperCase())
    .pipe(z.string().regex(/^([A-Z]{2}[A-Z0-9]{2,13})?$/))
    .transform((value) => value || null),
  addressLine1: optionalText(200),
  postalCode: optionalText(12),
  city: optionalText(100),
  email: z
    .union([z.literal(""), z.email().max(254)])
    .default("")
    .transform((value) => value || null),
  phone: optionalText(30),
});

/** La gérante tient à jour l'identité de l'entreprise affichée sur ses factures et devis. */
export async function updateInvoicingIdentity(
  tx: Transaction,
  tenantId: string,
  raw: z.input<typeof invoicingIdentityInput>,
) {
  const { headerMode, headerName, ...identity } = invoicingIdentityInput.parse(raw);
  // Une facture porte toujours le nom de l'entreprise : sans nom en haut, la raison sociale le remplace.
  if (headerMode === "custom" && !headerName) throw new AppError("invalid", "headerName");
  if (headerMode === "none" && !identity.legalName)
    throw new AppError("invoice_header_needs_legal_name", "legalName");
  await assertFeature(tx, tenantId, "documentInvoicing");
  const [updated] = await tx
    .update(businesses)
    .set({ ...identity, updatedAt: new Date() })
    .where(and(eq(businesses.tenantId, tenantId), sql`${businesses.id} = app_current_business()`))
    .returning({ id: businesses.id });
  if (!updated) throw new AppError("not_found");
  await tx
    .update(businessSettings)
    .set({ invoiceHeaderMode: headerMode, invoiceHeaderName: headerMode === "custom" ? headerName : null })
    .where(
      and(
        eq(businessSettings.tenantId, tenantId),
        sql`${businessSettings.businessId} = app_current_business()`,
      ),
    );
}

/** Logo du modèle : image contrôlée, PNG chiffré. L'ancien fichier est gardé (pièces déjà émises). */
export async function saveInvoiceLogo(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  input: { bytes: Uint8Array },
) {
  await assertFeature(tx, tenantId, "documentInvoicing");
  const image = await prepareAssetImage(input.bytes, { removeBackground: false, maxSide: 600 }).catch(
    assetImageError,
  );
  const sealed = encryptDocument(image.body);
  // La clé de chiffrement utilisée est rappelée dans le nom du fichier.
  const key = `documents/${tenantId}/logos/${sealed.keyId}-${randomUUID()}.bin`;
  await store.put(key, sealed.body, "application/octet-stream");
  const [updated] = await tx
    .update(businessSettings)
    .set({ invoiceLogoKey: key })
    .where(
      and(
        eq(businessSettings.tenantId, tenantId),
        sql`${businessSettings.businessId} = app_current_business()`,
      ),
    )
    .returning({ businessId: businessSettings.businessId });
  if (!updated) throw new AppError("not_found");
  return { key };
}

/** Retire le logo des prochaines pièces (celles déjà émises le gardent). */
export async function removeInvoiceLogo(tx: Transaction, tenantId: string) {
  await assertFeature(tx, tenantId, "documentInvoicing");
  await tx
    .update(businessSettings)
    .set({ invoiceLogoKey: null })
    .where(
      and(
        eq(businessSettings.tenantId, tenantId),
        sql`${businessSettings.businessId} = app_current_business()`,
      ),
    );
}

/** Image PNG du logo (déchiffrée), ou null si absente ou illisible. */
export async function invoiceLogoBytes(store: FileStorage, key: string | null | undefined) {
  if (!key) return null;
  try {
    const keyId = /\/logos\/([a-z0-9]+)-[^/]+\.bin$/.exec(key)?.[1];
    const stored = keyId ? await store.get(key) : null;
    return stored && keyId ? decryptDocument(stored.body, keyId) : null;
  } catch {
    return null;
  }
}

// ─── Émission ─────────────────────────────────────────────────────────────────

export const lineInput = z.object({
  label: z.string().trim().min(1).max(200),
  quantity: z.coerce.number().positive().max(10_000),
  /** Prix unitaire TTC en centimes (négatif : remise). */
  unitCents: z.coerce.number().int().min(-10_000_000).max(10_000_000),
  vatRate: z.coerce.number().int().min(0).max(10_000).default(0),
});

export const invoiceInput = z.object({
  customerId: UUID.nullable().default(null),
  customerName: z.string().trim().min(1).max(160),
  customerEmail: z.email().max(254).nullable().default(null),
  customerAddress: z.string().trim().max(300).default(""),
  lines: z.array(lineInput).min(1).max(INVOICE_MAX_LINES),
  appointmentId: UUID.nullable().default(null),
  shopOrderId: UUID.nullable().default(null),
  /** Envoyer aussitôt à la cliente par e-mail. */
  send: z.boolean().default(false),
});

export type InvoicingSettings = Awaited<ReturnType<typeof invoicingSettings>>;
type Settings = InvoicingSettings;

/** Année en cours dans le fuseau du site (la numérotation repart à 1 chaque année). */
export function yearIn(timezone: string, date: Date) {
  return Number(new Intl.DateTimeFormat("en", { timeZone: timezone, year: "numeric" }).format(date));
}

/** Numéro suivant, réservé dans la transaction : jamais deux fois le même, jamais de trou. */
async function nextNumber(
  tx: Transaction,
  tenantId: string,
  settings: Settings,
  kind: "invoice" | "credit_note",
  year: number,
) {
  const [row] = await tx
    .insert(invoiceCounters)
    .values({ tenantId, businessId: settings.businessId, kind, year, last: 1 })
    .onConflictDoUpdate({
      target: [invoiceCounters.businessId, invoiceCounters.kind, invoiceCounters.year],
      set: { last: sql`${invoiceCounters.last} + 1` },
    })
    .returning({ last: invoiceCounters.last });
  const prefix = kind === "invoice" ? settings.invoicePrefix : settings.creditNotePrefix;
  return { sequence: row.last, number: `${prefix}${year}-${String(row.last).padStart(4, "0")}` };
}

type InvoiceRow = typeof invoices.$inferSelect;

/** Contenu figé commun aux factures, avoirs et devis, pour leur PDF. */
export type BusinessPdfContent = Pick<
  InvoiceRow,
  | "number"
  | "issuedAt"
  | "customerName"
  | "customerAddress"
  | "customerEmail"
  | "lines"
  | "vatRegime"
  | "seller"
  | "footer"
>;

/**
 * PDF d'une pièce de l'entreprise (facture, avoir, devis) : en-tête, cliente,
 * lignes, totaux et mentions. Le titre, les lignes d'en-tête propres à la pièce
 * et les mentions ajoutées sont fournis par l'appelant (déjà traduits).
 */
export async function renderBusinessPdf(
  content: BusinessPdfContent,
  options: {
    locale: string;
    currency: string;
    timezone: string;
    title: string;
    customerHeading: string;
    /** Lignes ajoutées sous le numéro et la date. */
    meta: string[];
    /** Mentions ajoutées après celle de la franchise de TVA. */
    notes: string[];
    /** Cadre de signature de la cliente (devis). */
    signature?: { heading: string; lines: string[] };
    /** Logo du modèle (PNG), en haut à gauche. */
    logo?: Uint8Array | null;
  },
) {
  const locale = resolveLocale(options.locale);
  const t = await getTranslator(locale);
  const money = (cents: number) => formatMoney(cents, options.currency, locale, { cents: true });
  const date = (value: Date) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: options.timezone }).format(value);
  const standard = content.vatRegime === "standard";
  const totals = invoiceTotals(content.lines);
  const percent = (rate: number) =>
    `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(rate / 100)} %`;
  const seller = content.seller;
  return buildInvoicePdf({
    title: options.title,
    meta: [
      t("invoices.pdf.number", { number: content.number }),
      t("invoices.pdf.date", { date: date(content.issuedAt) }),
      ...options.meta,
    ],
    seller: {
      name: seller.name,
      lines: [
        ...(seller.legalName && seller.legalName !== seller.name ? [seller.legalName] : []),
        ...(seller.address ? [seller.address] : []),
        ...(seller.siret ? [t("invoices.pdf.siret", { value: seller.siret })] : []),
        ...(standard && seller.vatNumber ? [t("invoices.pdf.vatNumber", { value: seller.vatNumber })] : []),
        ...[seller.email, seller.phone].filter((value): value is string => Boolean(value)),
      ],
    },
    customer: {
      heading: options.customerHeading,
      lines: [
        content.customerName,
        ...(content.customerAddress ? [content.customerAddress] : []),
        ...(content.customerEmail ? [content.customerEmail] : []),
      ],
    },
    columns: {
      label: t("invoices.pdf.columns.label"),
      quantity: t("invoices.pdf.columns.quantity"),
      unit: t(standard ? "invoices.pdf.columns.unitTtc" : "invoices.pdf.columns.unit"),
      vat: standard ? t("invoices.pdf.columns.vat") : null,
      total: t(standard ? "invoices.pdf.columns.totalTtc" : "invoices.pdf.columns.total"),
    },
    lines: content.lines.map((line) => ({
      label: line.label,
      quantity: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(line.quantity),
      unit: money(line.unitCents),
      vat: standard ? percent(line.vatRate) : null,
      total: money(Math.round(line.unitCents * line.quantity)),
    })),
    totals: standard
      ? [
          [t("invoices.pdf.totalHt"), money(totals.ht)],
          ...totals.rates.map((rate): [string, string] => [
            t("invoices.pdf.vatAt", { rate: percent(rate.rate) }),
            money(rate.vat),
          ]),
          [t("invoices.pdf.totalTtc"), money(totals.total)],
        ]
      : [[t("invoices.pdf.total"), money(totals.total)]],
    notes: [...(standard ? [] : [t("invoices.pdf.franchise")]), ...options.notes],
    signature: options.signature,
    logo: options.logo ?? null,
    footer: [
      ...(content.footer ? [content.footer] : []),
      [
        seller.legalName ?? seller.name,
        seller.siret ? t("invoices.pdf.siret", { value: seller.siret }) : null,
      ]
        .filter(Boolean)
        .join(" · "),
    ],
  });
}

/** PDF de la facture ou de l'avoir, d'après son contenu figé. */
export async function renderInvoicePdf(
  invoice: InvoiceRow,
  options: {
    locale: string;
    currency: string;
    timezone: string;
    creditOfNumber?: string | null;
    logo?: Uint8Array | null;
  },
) {
  const t = await getTranslator(resolveLocale(options.locale));
  const credit = invoice.kind === "credit_note";
  return renderBusinessPdf(invoice, {
    ...options,
    title: t(credit ? "invoices.pdf.creditTitle" : "invoices.pdf.title"),
    customerHeading: t("invoices.pdf.customer"),
    meta:
      credit && options.creditOfNumber
        ? [t("invoices.pdf.creditOf", { number: options.creditOfNumber })]
        : [],
    notes: credit && invoice.reason ? [t("invoices.pdf.reason", { reason: invoice.reason })] : [],
  });
}

/** Facture enregistrée, PDF rangé dans Documents (verrouillé), envoi éventuel. */
async function createInvoice(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  settings: Settings,
  input: {
    kind: "invoice" | "credit_note";
    customerId: string | null;
    customerName: string;
    customerEmail: string | null;
    customerAddress: string | null;
    lines: InvoiceLine[];
    appointmentId: string | null;
    shopOrderId: string | null;
    creditOf: InvoiceRow | null;
    reason: string | null;
    userId: string | null;
  },
  now = new Date(),
) {
  const totals = invoiceTotals(input.lines);
  // Deux factures émises en même temps reçoivent deux numéros qui se suivent.
  const year = yearIn(settings.timezone, now);
  const { number, sequence } = await nextNumber(tx, tenantId, settings, input.kind, year);
  const [invoice] = await tx
    .insert(invoices)
    .values({
      tenantId,
      businessId: settings.businessId,
      kind: input.kind,
      number,
      year,
      sequence,
      issuedAt: now,
      customerId: input.customerId,
      customerName: input.customerName,
      customerEmail: input.customerEmail,
      customerAddress: input.customerAddress,
      lines: input.lines,
      totalCents: totals.total,
      vatCents: totals.vat,
      vatRegime: input.creditOf?.vatRegime ?? settings.vatRegime!,
      seller: input.creditOf?.seller ?? settings.seller,
      footer: settings.footer,
      appointmentId: input.appointmentId,
      shopOrderId: input.shopOrderId,
      creditOfId: input.creditOf?.id ?? null,
      reason: input.reason,
      createdByUserId: input.userId,
    })
    .returning();
  const body = await renderInvoicePdf(invoice, {
    locale: settings.locale,
    currency: settings.currency,
    timezone: settings.timezone,
    creditOfNumber: input.creditOf?.number ?? null,
    logo: await invoiceLogoBytes(store, invoice.seller.logoKey),
  });
  const t = await getTranslator(resolveLocale(settings.locale));
  const document = await storeGeneratedDocument(tx, store, tenantId, {
    body,
    pageCount: (await PDFDocument.load(body)).getPageCount(),
    title: t(input.kind === "invoice" ? "invoices.documentTitle" : "invoices.creditDocumentTitle", {
      number,
      name: input.customerName,
    }),
    categoryId: await defaultCategoryId(tx, tenantId, settings.locale, "invoices"),
    customerId: input.customerId,
    userId: input.userId,
    lockReason: "issued_invoice",
    details: { invoice: number },
  });
  await tx.update(invoices).set({ documentId: document.id }).where(eq(invoices.id, invoice.id));
  return { ...invoice, documentId: document.id };
}

async function readySettings(tx: Transaction, tenantId: string, businessId?: string) {
  await assertFeature(tx, tenantId, "documentInvoicing");
  const settings = await invoicingSettings(tx, tenantId, businessId);
  if (settings.missing.length > 0) throw new AppError("invoice_settings_missing");
  return settings;
}

/** Lignes contrôlées : TVA à 0 en franchise, taux proposés sinon ; total positif. */
export function checkedLines(settings: Settings, lines: z.infer<typeof lineInput>[]): InvoiceLine[] {
  const rates = INVOICE_VAT_RATES as readonly number[];
  const result = lines.map((line) => ({
    label: line.label,
    quantity: Math.round(line.quantity * 100) / 100,
    unitCents: line.unitCents,
    vatRate: settings.vatRegime === "franchise" ? 0 : rates.includes(line.vatRate) ? line.vatRate : -1,
  }));
  if (result.some((line) => line.vatRate < 0)) throw new AppError("invalid", "lines");
  if (invoiceTotals(result).total <= 0) throw new AppError("invoice_total_invalid", "lines");
  return result;
}

/** Facture saisie par la gérante (lignes libres, ou reprises d'un rendez-vous ou d'une commande). */
export async function issueInvoice(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  raw: z.input<typeof invoiceInput> & { userId: string | null },
  now = new Date(),
) {
  const input = invoiceInput.parse(raw);
  const settings = await readySettings(tx, tenantId);
  if (input.customerId) {
    const [customer] = await tx
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers.id, input.customerId), eq(customers.tenantId, tenantId)));
    if (!customer) throw new AppError("not_found", "customerId");
  }
  if (input.appointmentId) await assertNotInvoiced(tx, tenantId, { appointmentId: input.appointmentId });
  if (input.shopOrderId) await assertNotInvoiced(tx, tenantId, { shopOrderId: input.shopOrderId });
  const invoice = await createInvoice(
    tx,
    store,
    tenantId,
    settings,
    {
      kind: "invoice",
      customerId: input.customerId,
      customerName: input.customerName,
      customerEmail: input.customerEmail,
      customerAddress: input.customerAddress || null,
      lines: checkedLines(settings, input.lines),
      appointmentId: input.appointmentId,
      shopOrderId: input.shopOrderId,
      creditOf: null,
      reason: null,
      userId: raw.userId,
    },
    now,
  );
  if (input.send) await sendInvoice(tx, tenantId, { invoiceId: invoice.id, userId: raw.userId });
  return invoice;
}

/** Déjà facturé (facture non annulée par un avoir) : refusé. */
async function assertNotInvoiced(
  tx: Transaction,
  tenantId: string,
  target: { appointmentId?: string; shopOrderId?: string },
) {
  const existing = await activeInvoiceFor(tx, tenantId, target);
  if (existing) throw new AppError("invoice_exists");
}

async function activeInvoiceFor(
  tx: Transaction,
  tenantId: string,
  target: { appointmentId?: string; shopOrderId?: string },
) {
  const credits = tx
    .select({ id: invoices.creditOfId })
    .from(invoices)
    .where(and(eq(invoices.tenantId, tenantId), eq(invoices.kind, "credit_note")));
  const [row] = await tx
    .select({ id: invoices.id, number: invoices.number })
    .from(invoices)
    .where(
      and(
        eq(invoices.tenantId, tenantId),
        eq(invoices.kind, "invoice"),
        target.appointmentId
          ? eq(invoices.appointmentId, target.appointmentId)
          : eq(invoices.shopOrderId, target.shopOrderId!),
        sql`${invoices.id} NOT IN (${credits})`,
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * Contenu proposé pour la facture d'un rendez-vous : la cliente, les
 * prestations (toutes les parties d'une réservation à plusieurs) et la remise.
 */
export async function appointmentInvoiceDraft(tx: Transaction, tenantId: string, appointmentId: string) {
  const settings = await invoicingSettings(tx, tenantId);
  const [part] = await tx
    .select()
    .from(appointments)
    .where(and(eq(appointments.id, appointmentId), eq(appointments.tenantId, tenantId)));
  if (!part) throw new AppError("not_found");
  const leadId = part.groupId ?? part.id;
  const [lead] = await tx
    .select()
    .from(appointments)
    .where(and(eq(appointments.id, leadId), eq(appointments.tenantId, tenantId)));
  if (!lead) throw new AppError("not_found");
  const parts = await tx
    .select({ id: appointments.id })
    .from(appointments)
    .where(
      and(
        eq(appointments.tenantId, tenantId),
        or(eq(appointments.id, lead.id), eq(appointments.groupId, lead.id)),
      ),
    );
  const items = await tx
    .select({ name: appointmentItems.serviceName, priceCents: appointmentItems.priceCents })
    .from(appointmentItems)
    .where(
      inArray(
        appointmentItems.appointmentId,
        parts.map((row) => row.id),
      ),
    )
    .orderBy(asc(appointmentItems.appointmentId), asc(appointmentItems.position));
  const [customer] = await tx
    .select({
      id: customers.id,
      firstName: customers.firstName,
      lastName: customers.lastName,
      email: customers.email,
    })
    .from(customers)
    .where(eq(customers.id, lead.customerId));
  const locale = resolveLocale(settings.locale);
  const t = await getTranslator(locale);
  const rate = settings.vatRegime === "standard" ? settings.vatRate : 0;
  const lines: InvoiceLine[] = items.map((item) => ({
    label: pickLocalized(item.name, locale),
    quantity: 1,
    unitCents: item.priceCents,
    vatRate: rate,
  }));
  if (lead.discountCents > 0)
    lines.push({
      label: t("invoices.discountLine"),
      quantity: 1,
      unitCents: -lead.discountCents,
      vatRate: rate,
    });
  // Montant réellement demandé corrigé par la gérante (geste commercial, prestation ajoutée…).
  const adjustment = lead.totalCents - invoiceTotals(lines).total;
  if (adjustment !== 0)
    lines.push({ label: t("invoices.adjustmentLine"), quantity: 1, unitCents: adjustment, vatRate: rate });
  return {
    appointmentId: lead.id,
    customerId: customer?.id ?? null,
    customerName: [customer?.firstName, customer?.lastName].filter(Boolean).join(" "),
    customerEmail: customer?.email ?? null,
    customerAddress: "",
    lines,
  };
}

/** Contenu proposé pour la facture d'une commande de la boutique (articles, livraison, adresse). */
export async function shopOrderInvoiceDraft(tx: Transaction, tenantId: string, orderId: string) {
  const settings = await invoicingSettings(tx, tenantId);
  const [order] = await tx
    .select()
    .from(shopOrders)
    .where(and(eq(shopOrders.id, orderId), eq(shopOrders.tenantId, tenantId)));
  if (!order) throw new AppError("not_found");
  const items = await tx
    .select({
      name: shopOrderItems.name,
      unitCents: shopOrderItems.unitPriceCents,
      quantity: shopOrderItems.quantity,
    })
    .from(shopOrderItems)
    .where(eq(shopOrderItems.orderId, order.id))
    .orderBy(asc(shopOrderItems.createdAt));
  const t = await getTranslator(resolveLocale(settings.locale));
  const rate = settings.vatRegime === "standard" ? settings.vatRate : 0;
  const lines: InvoiceLine[] = items.map((item) => ({
    label: item.name,
    quantity: item.quantity,
    unitCents: item.unitCents,
    vatRate: rate,
  }));
  if (order.deliveryFeeCents > 0)
    lines.push({
      label: t("invoices.deliveryLine"),
      quantity: 1,
      unitCents: order.deliveryFeeCents,
      vatRate: rate,
    });
  const address = [
    order.deliveryAddressLine1,
    order.deliveryAddressLine2,
    [order.deliveryPostalCode, order.deliveryCity].filter(Boolean).join(" "),
  ]
    .filter(Boolean)
    .join(", ");
  return {
    shopOrderId: order.id,
    customerId: null,
    customerName: order.customerName,
    customerEmail: order.customerEmail,
    customerAddress: address,
    lines,
  };
}

/**
 * Factures automatiques (tâche planifiée) : rendez-vous marqués « venus » et
 * commandes payées depuis l'activation de l'option, pas encore facturés. Un
 * échec n'arrête pas les autres ; la gérante peut toujours facturer à la main.
 */
export async function processAutoInvoices(
  tx: Transaction,
  store: FileStorage,
  now = new Date(),
  limit = 100,
) {
  const attended = await tx
    .select({ tenantId: appointments.tenantId, businessId: appointments.businessId, id: appointments.id })
    .from(appointments)
    .innerJoin(businessSettings, eq(businessSettings.businessId, appointments.businessId))
    .where(
      and(
        eq(businessSettings.invoiceAutoAttended, true),
        eq(appointments.status, "attended"),
        or(isNull(appointments.groupId), eq(appointments.groupId, appointments.id)),
        sql`${appointments.endsAt} >= ${businessSettings.invoiceAutoAttendedSince}`,
        lt(appointments.endsAt, now),
        sql`NOT EXISTS (SELECT 1 FROM invoices i WHERE i.appointment_id = ${appointments.id} AND i.kind = 'invoice')`,
      ),
    )
    .limit(limit);
  const paid = await tx
    .select({ tenantId: shopOrders.tenantId, businessId: shopOrders.businessId, id: shopOrders.id })
    .from(shopOrders)
    .innerJoin(businessSettings, eq(businessSettings.businessId, shopOrders.businessId))
    .where(
      and(
        eq(businessSettings.invoiceAutoShop, true),
        inArray(shopOrders.status, ["paid", "ready", "collected"]),
        sql`${shopOrders.paidAt} >= ${businessSettings.invoiceAutoShopSince}`,
        sql`NOT EXISTS (SELECT 1 FROM invoices i WHERE i.shop_order_id = ${shopOrders.id} AND i.kind = 'invoice')`,
      ),
    )
    .limit(limit);
  const jobs = [
    ...attended.map((row) => ({ ...row, kind: "appointment" as const })),
    ...paid.map((row) => ({ ...row, kind: "shop" as const })),
  ];
  const plans = new Map<string, boolean>();
  let created = 0;
  for (const job of jobs) {
    if (!plans.has(job.tenantId))
      plans.set(job.tenantId, Boolean((await getTenantPlan(tx, job.tenantId)).features.documentInvoicing));
    if (!plans.get(job.tenantId)) continue;
    try {
      // Point de sauvegarde : une facture qui échoue n'annule pas les autres.
      const invoice = await tx.transaction(async (inner) => {
        await declareBusiness(inner, job.businessId);
        const settings = await invoicingSettings(inner, job.tenantId, job.businessId);
        if (settings.missing.length > 0) return null;
        const draft =
          job.kind === "appointment"
            ? await appointmentInvoiceDraft(inner, job.tenantId, job.id)
            : await shopOrderInvoiceDraft(inner, job.tenantId, job.id);
        if (!draft.customerName || invoiceTotals(draft.lines).total <= 0) return null;
        const invoice = await createInvoice(
          inner,
          store,
          job.tenantId,
          settings,
          {
            kind: "invoice",
            customerId: draft.customerId,
            customerName: draft.customerName,
            customerEmail: draft.customerEmail,
            customerAddress: draft.customerAddress || null,
            lines: draft.lines,
            appointmentId: job.kind === "appointment" ? job.id : null,
            shopOrderId: job.kind === "shop" ? job.id : null,
            creditOf: null,
            reason: null,
            userId: null,
          },
          now,
        );
        if (settings.autoSend && invoice.customerEmail)
          await sendInvoice(inner, job.tenantId, { invoiceId: invoice.id, userId: null }, now);
        return invoice;
      });
      if (invoice) created += 1;
    } catch (error) {
      console.error("[factures] facture automatique", job.kind, job.id, error);
    }
  }
  await declareBusiness(tx, null);
  return created;
}

// ─── Avoirs ───────────────────────────────────────────────────────────────────

export const creditInput = z.object({
  invoiceId: UUID,
  reason: z.string().trim().min(1).max(300),
  send: z.boolean().default(false),
});

/** Annule une facture par un avoir du même montant (numérotation des avoirs). */
export async function creditInvoice(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  raw: z.input<typeof creditInput> & { userId: string | null },
  now = new Date(),
) {
  const input = creditInput.parse(raw);
  await assertFeature(tx, tenantId, "documentInvoicing");
  const [invoice] = await tx
    .select()
    .from(invoices)
    .where(
      and(eq(invoices.id, input.invoiceId), eq(invoices.tenantId, tenantId), eq(invoices.kind, "invoice")),
    )
    .for("update");
  if (!invoice) throw new AppError("not_found");
  const [existing] = await tx
    .select({ id: invoices.id })
    .from(invoices)
    .where(eq(invoices.creditOfId, invoice.id));
  if (existing) throw new AppError("invoice_already_credited");
  // Numérotation et identité : réglages actuels de l'entreprise (préfixe des avoirs).
  const settings = await invoicingSettings(tx, tenantId, invoice.businessId);
  if (!settings.vatRegime) throw new AppError("invoice_settings_missing");
  const credit = await createInvoice(
    tx,
    store,
    tenantId,
    settings,
    {
      kind: "credit_note",
      customerId: invoice.customerId,
      customerName: invoice.customerName,
      customerEmail: invoice.customerEmail,
      customerAddress: invoice.customerAddress,
      lines: invoice.lines.map((line) => ({ ...line, unitCents: -line.unitCents })),
      appointmentId: invoice.appointmentId,
      shopOrderId: invoice.shopOrderId,
      creditOf: invoice,
      reason: input.reason,
      userId: raw.userId,
    },
    now,
  );
  if (input.send && credit.customerEmail)
    await sendInvoice(tx, tenantId, { invoiceId: credit.id, userId: raw.userId });
  return credit;
}

/**
 * Modification d'une facture : une facture émise ne se modifie pas (obligation légale).
 * On l'annule donc par un avoir, puis on émet la facture corrigée sous un nouveau numéro,
 * en une seule fois. Rien n'est émis si l'une des deux étapes échoue.
 */
export async function correctInvoice(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  raw: z.input<typeof invoiceInput> & { invoiceId: string; userId: string | null },
  now = new Date(),
) {
  const [original] = await tx
    .select({ locale: tenants.defaultLocale })
    .from(invoices)
    .innerJoin(tenants, eq(tenants.id, invoices.tenantId))
    .where(and(eq(invoices.id, raw.invoiceId), eq(invoices.tenantId, tenantId)));
  if (!original) throw new AppError("not_found");
  const t = await getTranslator(resolveLocale(original.locale));
  const credit = await creditInvoice(
    tx,
    store,
    tenantId,
    { invoiceId: raw.invoiceId, reason: t("invoices.correctionReason"), userId: raw.userId },
    now,
  );
  const invoice = await issueInvoice(tx, store, tenantId, raw, now);
  return { invoice, credit };
}

// ─── Envoi ────────────────────────────────────────────────────────────────────

/** Envoi à la cliente : un lien de téléchargement (valable quelques semaines) par e-mail. */
export async function sendInvoice(
  tx: Transaction,
  tenantId: string,
  input: { invoiceId: string; userId: string | null },
  now = new Date(),
) {
  const [invoice] = await tx
    .select()
    .from(invoices)
    .where(and(eq(invoices.id, input.invoiceId), eq(invoices.tenantId, tenantId)));
  if (!invoice || !invoice.documentId) throw new AppError("not_found");
  if (!invoice.customerEmail) throw new AppError("invoice_no_email");
  const share = await createShare(
    tx,
    tenantId,
    { documentId: invoice.documentId, days: INVOICE_SHARE_DAYS, userId: input.userId },
    now,
  );
  const [tenant] = await tx
    .select({ locale: tenants.defaultLocale })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  await queueMessage(tx, {
    tenantId,
    businessId: invoice.businessId,
    template: "customer.invoice",
    locale: tenant?.locale ?? "fr",
    data: { invoiceId: invoice.id, shareId: share.id },
    dedupeKey: `customer.invoice:${share.id}`,
  });
  await tx.update(invoices).set({ sentAt: now }).where(eq(invoices.id, invoice.id));
  await logDocumentEvent(tx, tenantId, {
    documentId: invoice.documentId,
    title: invoice.number,
    action: "sent",
    userId: input.userId,
  });
}

// ─── Lecture ──────────────────────────────────────────────────────────────────

export const invoiceListInput = z.object({
  q: z.string().trim().max(100).default(""),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

/** Factures et avoirs, les plus récents d'abord ; une facture annulée porte le numéro de son avoir. */
export async function listInvoices(tx: Transaction, tenantId: string, raw: z.input<typeof invoiceListInput>) {
  const input = invoiceListInput.parse(raw);
  const credit = sql<string | null>`(SELECT c.number FROM invoices c WHERE c.credit_of_id = "invoices"."id")`;
  const filters = [eq(invoices.tenantId, tenantId)];
  if (input.q) {
    const pattern = `%${input.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    filters.push(
      or(sql`${invoices.number} ILIKE ${pattern}`, sql`${invoices.customerName} ILIKE ${pattern}`)!,
    );
  }
  const rows = await tx
    .select({
      id: invoices.id,
      kind: invoices.kind,
      number: invoices.number,
      issuedAt: invoices.issuedAt,
      customerName: invoices.customerName,
      totalCents: invoices.totalCents,
      sentAt: invoices.sentAt,
      creditedBy: credit,
    })
    .from(invoices)
    .where(and(...filters))
    .orderBy(desc(invoices.issuedAt), desc(invoices.sequence))
    .limit(DOCUMENT_PAGE_SIZE + 1)
    .offset((input.page - 1) * DOCUMENT_PAGE_SIZE);
  return {
    items: rows.slice(0, DOCUMENT_PAGE_SIZE),
    hasMore: rows.length > DOCUMENT_PAGE_SIZE,
    page: input.page,
  };
}

export async function getInvoice(tx: Transaction, tenantId: string, invoiceId: string) {
  if (!UUID.safeParse(invoiceId).success) return null;
  const [invoice] = await tx
    .select()
    .from(invoices)
    .where(and(eq(invoices.id, invoiceId), eq(invoices.tenantId, tenantId)));
  if (!invoice) return null;
  const [related] = await tx
    .select({ id: invoices.id, number: invoices.number })
    .from(invoices)
    .where(
      invoice.kind === "invoice"
        ? eq(invoices.creditOfId, invoice.id)
        : and(eq(invoices.id, invoice.creditOfId!), eq(invoices.tenantId, tenantId)),
    );
  return { invoice, related: related ?? null, totals: invoiceTotals(invoice.lines) };
}

/** Factures d'un rendez-vous ou d'une commande (bouton « Faire la facture » ou lien vers elle). */
export async function invoiceFor(
  tx: Transaction,
  tenantId: string,
  target: { appointmentId?: string; shopOrderId?: string },
) {
  return activeInvoiceFor(tx, tenantId, target);
}

/** Export pour la comptabilité : factures et avoirs d'une période (dates incluses). */
export async function invoicesForPeriod(tx: Transaction, tenantId: string, from: Date, to: Date) {
  return tx
    .select()
    .from(invoices)
    .where(and(eq(invoices.tenantId, tenantId), gte(invoices.issuedAt, from), lt(invoices.issuedAt, to)))
    .orderBy(asc(invoices.kind), asc(invoices.year), asc(invoices.sequence));
}
