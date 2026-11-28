import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  unique,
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
    ...timestamps(),
  },
  (t) => [
    businessForeignKey("document_categories_business_fk", t, "cascade"),
    unique("document_categories_business_id_key").on(t.businessId, t.id),
    unique("document_categories_tenant_id_key").on(t.tenantId, t.id),
    index("document_categories_business_idx").on(t.tenantId, t.businessId, t.sortOrder),
    check("document_categories_name", sql`length(${t.name}) between 1 and 60`),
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
