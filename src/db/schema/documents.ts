import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { id, timestamps, utc } from "./_helpers";
import { customers } from "./bookings";
import { businessForeignKey, tenants } from "./tenants";
import { users } from "./users";

/**
 * Documents d'une entreprise (factures, contrats, décharges…) : fichiers privés,
 * chiffrés, jamais visibles par une autre entreprise. Chaque modification crée
 * une nouvelle version ; chaque action est notée dans le journal.
 */

/** Classement libre de l'entreprise (« Factures », « Contrats »…). */
export const documentCategories = pgTable(
  "document_categories",
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    name: text().notNull(),
    sortOrder: integer().notNull().default(0),
    /** Couleur du dossier (une des couleurs proposées, « #rrggbb ») ; vide : couleur par défaut. */
    color: text(),
    ...timestamps(),
  },
  (t) => [
    businessForeignKey("document_categories_business_fk", t, "cascade"),
    unique("document_categories_business_id_key").on(t.businessId, t.id),
    unique("document_categories_tenant_id_key").on(t.tenantId, t.id),
    index("document_categories_business_idx").on(t.tenantId, t.businessId, t.sortOrder),
    check("document_categories_name", sql`length(${t.name}) between 1 and 60`),
    check("document_categories_color", sql`${t.color} ~ '^#[0-9a-f]{6}$'`),
  ],
);

export const documentSourceEnum = pgEnum("document_source", ["upload", "scan", "generated"]);

export const documents = pgTable(
  "documents",
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    title: text().notNull(),
    /** Catégorie ; vide : « Sans catégorie » (catégorie supprimée, ou pas encore classé). */
    categoryId: uuid(),
    /** Fiche cliente rattachée (onglet Documents de la fiche). */
    customerId: uuid(),
    source: documentSourceEnum().notNull().default("upload"),
    /** Version affichée ; les anciennes restent consultables. */
    currentVersionId: uuid(),
    /** Type et taille de la version affichée (liste, recherche, quota de stockage). */
    mimeType: text().notNull(),
    bytes: bigint({ mode: "number" }).notNull(),
    pageCount: integer(),
    /** Texte lu sur le document (scanner : reconnaissance du texte), pour la recherche. */
    ocrText: text(),
    /** Nom du fichier envoyé (affiché, jamais utilisé comme chemin). */
    originalName: text(),
    createdByUserId: uuid().references(() => users.id, { onDelete: "set null" }),
    /**
     * Document verrouillé : plus aucune modification du contenu (ex. facture émise : la loi
     * impose un avoir). Raison : clé de texte (manager.documents.locked.<raison>).
     */
    lockedAt: utc(),
    lockedReason: text(),
    /** PDF protégé par un mot de passe ou des restrictions (non modifiable avant de l'enlever). */
    encrypted: boolean().notNull().default(false),
    /** Mis en favori (affiché dans « Favoris ») ; vide : pas en favori. */
    starredAt: utc(),
    /** Corbeille : supprimé définitivement après le délai de la configuration. */
    deletedAt: utc(),
    ...timestamps(),
  },
  (t) => [
    businessForeignKey("documents_business_fk", t, "cascade"),
    unique("documents_business_id_key").on(t.businessId, t.id),
    unique("documents_tenant_id_key").on(t.tenantId, t.id),
    index("documents_business_idx").on(t.tenantId, t.businessId, t.createdAt),
    index("documents_customer_idx").on(t.tenantId, t.customerId),
    // Catégorie et fiche cliente de la même entreprise ; leur suppression vide seulement la colonne
    // (ON DELETE SET NULL (colonne), écrit dans la migration).
    foreignKey({
      name: "documents_category_fk",
      columns: [t.businessId, t.categoryId],
      foreignColumns: [documentCategories.businessId, documentCategories.id],
    }).onDelete("set null"),
    foreignKey({
      name: "documents_customer_fk",
      columns: [t.businessId, t.customerId],
      foreignColumns: [customers.businessId, customers.id],
    }).onDelete("set null"),
    check("documents_title", sql`length(${t.title}) between 1 and 200`),
    check("documents_bytes", sql`${t.bytes} >= 0`),
  ],
);

/** Fichier d'une version (chiffré dans le stockage privé). */
export const documentVersions = pgTable(
  "document_versions",
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    documentId: uuid().notNull(),
    number: integer().notNull(),
    storageKey: text().notNull(),
    mimeType: text().notNull(),
    bytes: bigint({ mode: "number" }).notNull(),
    /** Empreinte SHA-256 du fichier en clair (preuve d'intégrité). */
    sha256: text().notNull(),
    /** Clé de chiffrement utilisée (voir src/lib/documents/crypto.ts). */
    keyId: text().notNull(),
    createdByUserId: uuid().references(() => users.id, { onDelete: "set null" }),
    createdAt: utc().notNull().defaultNow(),
  },
  (t) => [
    businessForeignKey("document_versions_business_fk", t, "cascade"),
    foreignKey({
      name: "document_versions_document_fk",
      columns: [t.businessId, t.documentId],
      foreignColumns: [documents.businessId, documents.id],
    }).onDelete("cascade"),
    unique("document_versions_number_key").on(t.documentId, t.number),
    check("document_versions_number", sql`${t.number} >= 1`),
  ],
);

/**
 * Journal des documents (import, consultation, téléchargement, déplacement,
 * corbeille…). Gardé même après la suppression définitive du document : il
 * en recopie le titre.
 */
export const documentEvents = pgTable(
  "document_events",
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    documentId: uuid(),
    documentTitle: text().notNull(),
    action: text().notNull(),
    actorUserId: uuid().references(() => users.id, { onDelete: "set null" }),
    details: jsonb().$type<Record<string, string | number | null>>().notNull().default({}),
    createdAt: utc().notNull().defaultNow(),
  },
  (t) => [
    businessForeignKey("document_events_business_fk", t, "cascade"),
    index("document_events_document_idx").on(t.tenantId, t.documentId, t.createdAt),
    index("document_events_business_idx").on(t.tenantId, t.businessId, t.createdAt),
  ],
);

export type DocumentSource = (typeof documentSourceEnum.enumValues)[number];
export type DocumentRow = typeof documents.$inferSelect;

export const documentAssetKindEnum = pgEnum("document_asset_kind", ["stamp", "signature"]);

/**
 * Images réutilisables dans les documents :
 * - « stamp » : tampon de l'entreprise (bibliothèque partagée, pack qui l'inclut) ;
 * - « signature » : signature d'une personne (dessinée, tapée ou photographiée),
 *   utilisable seulement par elle.
 * Fichier PNG transparent, chiffré dans le stockage privé.
 */
export const documentAssets = pgTable(
  "document_assets",
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    kind: documentAssetKindEnum().notNull(),
    /** Signature : la personne à qui elle appartient. */
    userId: uuid().references(() => users.id, { onDelete: "cascade" }),
    name: text().notNull(),
    storageKey: text().notNull(),
    keyId: text().notNull(),
    width: integer().notNull(),
    height: integer().notNull(),
    bytes: integer().notNull(),
    createdByUserId: uuid().references(() => users.id, { onDelete: "set null" }),
    createdAt: utc().notNull().defaultNow(),
  },
  (t) => [
    businessForeignKey("document_assets_business_fk", t, "cascade"),
    index("document_assets_business_idx").on(t.tenantId, t.businessId, t.kind),
    check("document_assets_name", sql`length(${t.name}) between 1 and 60`),
    check("document_assets_owner", sql`${t.kind} <> 'signature' or ${t.userId} is not null`),
  ],
);

export const signatureRequestStatusEnum = pgEnum("signature_request_status", [
  "pending",
  "completed",
  "declined",
  "cancelled",
  "expired",
]);

/**
 * Demande de signature d'un document par des personnes extérieures (clientes,
 * partenaires) : lien sécurisé par e-mail, sans compte. La version signée
 * reçoit les signatures et un certificat (piste d'audit), puis le document
 * est verrouillé.
 */
export const signatureRequests = pgTable(
  "signature_requests",
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    documentId: uuid().notNull(),
    /** Version envoyée à la signature (celle qui est signée, même si le document change). */
    sourceVersionId: uuid().notNull(),
    /** Empreinte SHA-256 de la version envoyée (reprise dans le certificat). */
    sourceSha256: text().notNull(),
    status: signatureRequestStatusEnum().notNull().default("pending"),
    /** Chaque personne signe à son tour (sinon : toutes en même temps). */
    sequential: boolean().notNull().default(false),
    message: text(),
    expiresAt: utc().notNull(),
    createdByUserId: uuid().references(() => users.id, { onDelete: "set null" }),
    completedAt: utc(),
    signedVersionId: uuid(),
    ...timestamps(),
  },
  (t) => [
    businessForeignKey("signature_requests_business_fk", t, "cascade"),
    foreignKey({
      name: "signature_requests_document_fk",
      columns: [t.businessId, t.documentId],
      foreignColumns: [documents.businessId, documents.id],
    }).onDelete("cascade"),
    unique("signature_requests_business_id_key").on(t.businessId, t.id),
    index("signature_requests_document_idx").on(t.tenantId, t.documentId),
    index("signature_requests_status_idx").on(t.status, t.expiresAt),
    check("signature_requests_message", sql`${t.message} is null or length(${t.message}) <= 1000`),
  ],
);

export const signerStatusEnum = pgEnum("signer_status", ["pending", "signed", "declined"]);

/** Une personne invitée à signer ; son lien est signé (rien de secret n'est stocké en clair). */
export const signatureSigners = pgTable(
  "signature_signers",
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    requestId: uuid().notNull(),
    position: integer().notNull(),
    name: text().notNull(),
    email: text().notNull(),
    customerId: uuid(),
    /** Emplacement de la signature (points PDF, origine en bas à gauche). */
    page: integer().notNull(),
    x: integer().notNull(),
    y: integer().notNull(),
    width: integer().notNull(),
    height: integer().notNull(),
    status: signerStatusEnum().notNull().default("pending"),
    /** Numéro du lien : l'augmenter rend l'ancien lien inutilisable. */
    linkVersion: integer().notNull().default(1),
    notifiedAt: utc(),
    remindersSent: integer().notNull().default(0),
    lastRemindedAt: utc(),
    viewedAt: utc(),
    signedAt: utc(),
    declinedAt: utc(),
    declineReason: text(),
    /** Piste d'audit : adresse IP et navigateur au moment de la signature. */
    ipAddress: text(),
    userAgent: text(),
    method: text(),
    signatureKey: text(),
    signatureKeyId: text(),
    ...timestamps(),
  },
  (t) => [
    businessForeignKey("signature_signers_business_fk", t, "cascade"),
    foreignKey({
      name: "signature_signers_request_fk",
      columns: [t.businessId, t.requestId],
      foreignColumns: [signatureRequests.businessId, signatureRequests.id],
    }).onDelete("cascade"),
    unique("signature_signers_position_key").on(t.requestId, t.position),
    check("signature_signers_name", sql`length(${t.name}) between 1 and 120`),
    check("signature_signers_email", sql`length(${t.email}) between 3 and 254`),
  ],
);

/**
 * Lien de partage d'un document : une adresse publique, valable quelques
 * jours, qui donne une version précise (celle du moment du partage). Le lien
 * est signé ; le mot de passe éventuel n'est gardé que sous forme d'empreinte.
 */
export const documentShares = pgTable(
  "document_shares",
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    documentId: uuid().notNull(),
    versionId: uuid().notNull(),
    expiresAt: utc().notNull(),
    revokedAt: utc(),
    /** Empreinte scrypt du mot de passe (le PDF donné est alors protégé par ce mot de passe). */
    passwordHash: text(),
    /** Avec mot de passe : impression, copie et modification interdites dans le PDF. */
    restrict: boolean().notNull().default(false),
    views: integer().notNull().default(0),
    downloads: integer().notNull().default(0),
    lastAccessAt: utc(),
    createdByUserId: uuid().references(() => users.id, { onDelete: "set null" }),
    createdAt: utc().notNull().defaultNow(),
  },
  (t) => [
    businessForeignKey("document_shares_business_fk", t, "cascade"),
    foreignKey({
      name: "document_shares_document_fk",
      columns: [t.businessId, t.documentId],
      foreignColumns: [documents.businessId, documents.id],
    }).onDelete("cascade"),
    index("document_shares_document_idx").on(t.tenantId, t.documentId),
  ],
);

export const invoiceKindEnum = pgEnum("invoice_kind", ["invoice", "credit_note"]);

/**
 * Facture ou avoir d'une entreprise : numéro continu par année, contenu figé
 * (lignes, montants, identité de l'entreprise et de la cliente au moment de
 * l'émission). Jamais modifiée ni supprimée : une erreur se corrige par un avoir.
 */
export const invoices = pgTable(
  "invoices",
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    kind: invoiceKindEnum().notNull(),
    /** Numéro affiché (« F2026-0001 »). */
    number: text().notNull(),
    year: integer().notNull(),
    sequence: integer().notNull(),
    issuedAt: utc().notNull().defaultNow(),
    customerId: uuid(),
    customerName: text().notNull(),
    customerEmail: text(),
    customerAddress: text(),
    /** Lignes : désignation, quantité, prix unitaire TTC (centimes), taux de TVA (centièmes de %). */
    lines: jsonb().$type<InvoiceLine[]>().notNull(),
    totalCents: integer().notNull(),
    vatCents: integer().notNull(),
    vatRegime: text().notNull(),
    /** Identité de l'entreprise au moment de l'émission (nom, SIRET, adresse, TVA). */
    seller: jsonb().$type<InvoiceSeller>().notNull(),
    footer: text(),
    appointmentId: uuid(),
    shopOrderId: uuid(),
    /** Avoir : la facture qu'il annule. */
    creditOfId: uuid(),
    reason: text(),
    /** PDF rangé dans Documents (verrouillé). */
    documentId: uuid(),
    sentAt: utc(),
    createdByUserId: uuid().references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    businessForeignKey("invoices_business_fk", t, "restrict"),
    unique("invoices_business_id_key").on(t.businessId, t.id),
    unique("invoices_number_key").on(t.businessId, t.kind, t.year, t.sequence),
    foreignKey({
      name: "invoices_credit_of_fk",
      columns: [t.businessId, t.creditOfId],
      foreignColumns: [t.businessId, t.id],
    }).onDelete("restrict"),
    uniqueIndex("invoices_one_credit_key")
      .on(t.creditOfId)
      .where(sql`${t.creditOfId} is not null`),
    index("invoices_business_idx").on(t.tenantId, t.businessId, t.issuedAt),
    index("invoices_customer_idx").on(t.tenantId, t.customerId),
    index("invoices_appointment_idx").on(t.appointmentId),
    index("invoices_shop_order_idx").on(t.shopOrderId),
    check("invoices_sequence", sql`${t.sequence} >= 1`),
    check("invoices_credit", sql`(${t.kind} = 'credit_note') = (${t.creditOfId} is not null)`),
  ],
);

export type InvoiceLine = { label: string; quantity: number; unitCents: number; vatRate: number };
export type InvoiceSeller = {
  name: string;
  legalName: string | null;
  siret: string | null;
  vatNumber: string | null;
  address: string | null;
  email: string | null;
  phone: string | null;
  /** Logo du modèle au moment de l'émission (stockage privé). */
  logoKey?: string | null;
};

/** Dernier numéro utilisé, par entreprise, type et année (numérotation continue, sans trou). */
export const invoiceCounters = pgTable(
  "invoice_counters",
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    kind: invoiceKindEnum().notNull(),
    year: integer().notNull(),
    last: integer().notNull().default(0),
  },
  (t) => [
    businessForeignKey("invoice_counters_business_fk", t, "cascade"),
    primaryKey({ columns: [t.businessId, t.kind, t.year] }),
  ],
);

/** Devis : en attente de réponse, accepté, refusé, transformé en facture, ou remplacé par une version modifiée. */
export const QUOTE_STATUSES = ["pending", "accepted", "declined", "invoiced", "replaced"] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

/**
 * Devis d'une entreprise : numéro continu par année, contenu figé à l'émission
 * (lignes, montants, identités), PDF rangé dans Documents. Seuls la réponse de la
 * cliente, l'envoi et la facture qui en découle se complètent ensuite ; un devis à
 * corriger se refait (le précédent est marqué refusé).
 */
export const quotes = pgTable(
  "quotes",
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    /** Numéro affiché (« D2026-0001 »). */
    number: text().notNull(),
    year: integer().notNull(),
    sequence: integer().notNull(),
    issuedAt: utc().notNull().defaultNow(),
    /** Dernier jour de validité (AAAA-MM-JJ, fuseau du site). */
    validUntil: text().notNull(),
    status: text().$type<QuoteStatus>().notNull().default("pending"),
    customerId: uuid(),
    customerName: text().notNull(),
    customerEmail: text(),
    customerAddress: text(),
    lines: jsonb().$type<InvoiceLine[]>().notNull(),
    totalCents: integer().notNull(),
    vatCents: integer().notNull(),
    vatRegime: text().notNull(),
    seller: jsonb().$type<InvoiceSeller>().notNull(),
    footer: text(),
    appointmentId: uuid(),
    documentId: uuid(),
    sentAt: utc(),
    /** Date de la réponse (acceptation ou refus) notée par la gérante. */
    decidedAt: utc(),
    /** Facture établie à partir du devis. */
    invoiceId: uuid(),
    /** Version modifiée qui remplace ce devis. */
    replacedById: uuid(),
    createdByUserId: uuid().references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    businessForeignKey("quotes_business_fk", t, "restrict"),
    foreignKey({
      name: "quotes_replaced_by_fk",
      columns: [t.businessId, t.replacedById],
      foreignColumns: [t.businessId, t.id],
    }).onDelete("restrict"),
    unique("quotes_business_id_key").on(t.businessId, t.id),
    unique("quotes_number_key").on(t.businessId, t.year, t.sequence),
    foreignKey({
      name: "quotes_invoice_fk",
      columns: [t.businessId, t.invoiceId],
      foreignColumns: [invoices.businessId, invoices.id],
    }).onDelete("restrict"),
    index("quotes_business_idx").on(t.tenantId, t.businessId, t.issuedAt),
    index("quotes_customer_idx").on(t.tenantId, t.customerId),
    check("quotes_sequence", sql`${t.sequence} >= 1`),
    check("quotes_status", sql`${t.status} in ('pending', 'accepted', 'declined', 'invoiced', 'replaced')`),
    check("quotes_replaced", sql`(${t.status} = 'replaced') = (${t.replacedById} is not null)`),
    check("quotes_valid_until", sql`${t.validUntil} ~ '^\\d{4}-\\d{2}-\\d{2}$'`),
    check("quotes_invoiced", sql`(${t.status} = 'invoiced') = (${t.invoiceId} is not null)`),
  ],
);

/** Dernier numéro de devis utilisé, par entreprise et année (numérotation continue). */
export const quoteCounters = pgTable(
  "quote_counters",
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    year: integer().notNull(),
    last: integer().notNull().default(0),
  },
  (t) => [
    businessForeignKey("quote_counters_business_fk", t, "cascade"),
    primaryKey({ columns: [t.businessId, t.year] }),
  ],
);

/** Champ d'un formulaire : texte court ou long, case à cocher, date, choix dans une liste. */
export type FormField = {
  id: string;
  type: "text" | "textarea" | "checkbox" | "date" | "choice";
  label: string;
  required: boolean;
  /** Choix proposés (type « choice »). */
  options?: string[];
};

/** Contenu d'un modèle au moment de l'envoi (le modèle peut changer ensuite). */
export type FormSnapshot = {
  title: string;
  intro: string;
  fields: FormField[];
  requireSignature: boolean;
  kind: "form" | "waiver";
};

/**
 * Modèle de formulaire ou de décharge d'une entreprise : envoyé à la cliente
 * quand elle réserve une des prestations choisies (ou à la main).
 */
export const formTemplates = pgTable(
  "form_templates",
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    /** « waiver » : décharge (rangée dans « Décharges ») ; « form » : fiche (« Fiches clientes »). */
    kind: text().notNull().default("form"),
    title: text().notNull(),
    intro: text().notNull().default(""),
    fields: jsonb().$type<FormField[]>().notNull().default([]),
    requireSignature: boolean().notNull().default(true),
    /** Prestations qui déclenchent l'envoi à la réservation. */
    serviceIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'`),
    isActive: boolean().notNull().default(true),
    /** Envoyé automatiquement pour les réservations faites depuis cette date. */
    activeSince: utc().notNull().defaultNow(),
    ...timestamps(),
  },
  (t) => [
    businessForeignKey("form_templates_business_fk", t, "cascade"),
    unique("form_templates_business_id_key").on(t.businessId, t.id),
    index("form_templates_business_idx").on(t.tenantId, t.businessId),
    check("form_templates_title", sql`length(${t.title}) between 1 and 120`),
    check("form_templates_kind", sql`${t.kind} in ('form', 'waiver')`),
  ],
);

/** Formulaire envoyé à une cliente : à remplir par son lien, puis rangé (PDF signé) dans Documents. */
export const formResponses = pgTable(
  "form_responses",
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    templateId: uuid().notNull(),
    customerId: uuid().notNull(),
    appointmentId: uuid(),
    snapshot: jsonb().$type<FormSnapshot>().notNull(),
    status: text().notNull().default("pending"),
    /** Numéro du lien : l'augmenter rend l'ancien lien inutilisable. */
    linkVersion: integer().notNull().default(1),
    answers: jsonb().$type<Record<string, string | boolean>>(),
    sentAt: utc(),
    completedAt: utc(),
    ipAddress: text(),
    userAgent: text(),
    documentId: uuid(),
    createdByUserId: uuid().references(() => users.id, { onDelete: "set null" }),
    ...timestamps(),
  },
  (t) => [
    businessForeignKey("form_responses_business_fk", t, "cascade"),
    foreignKey({
      name: "form_responses_template_fk",
      columns: [t.businessId, t.templateId],
      foreignColumns: [formTemplates.businessId, formTemplates.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "form_responses_customer_fk",
      columns: [t.businessId, t.customerId],
      foreignColumns: [customers.businessId, customers.id],
    }).onDelete("cascade"),
    uniqueIndex("form_responses_appointment_key")
      .on(t.templateId, t.appointmentId)
      .where(sql`${t.appointmentId} is not null`),
    index("form_responses_customer_idx").on(t.tenantId, t.customerId),
    index("form_responses_appointment_idx").on(t.appointmentId),
    check("form_responses_status", sql`${t.status} in ('pending', 'completed', 'cancelled')`),
  ],
);
