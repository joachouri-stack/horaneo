import { sql } from "drizzle-orm";
import { businessForeignKey } from "./tenants";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { cents, currency, id, localized, timestamps, utc } from "./_helpers";
import { tenants } from "./tenants";
import { users } from "./users";

/**
 * Famille D : contenus du site d'un tenant.
 *
 * Les liens entre tables d'un même tenant utilisent des clés composées
 * (tenant_id, id) : la base refuse qu'une prestation du tenant A pointe vers
 * une catégorie du tenant B, même en cas d'erreur dans le code.
 */

const tenantRef = () =>
  uuid()
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" });

export const assetKindEnum = pgEnum("asset_kind", [
  "logo",
  "cover",
  "gallery",
  "staff",
  "service",
  "other",
  "product",
]);
export const assetStatusEnum = pgEnum("asset_status", ["active", "replaced"]);

/** Photos et fichiers (stockés sur Cloudflare R2). */
export const assets = pgTable(
  "assets",
  {
    id: id(),
    tenantId: tenantRef(),
    kind: assetKindEnum().notNull(),
    storageKey: text().notNull(),
    mimeType: text().notNull(),
    bytes: integer().notNull(),
    width: integer(),
    height: integer(),
    alt: localized(),
    sortOrder: integer().notNull().default(0),
    status: assetStatusEnum().notNull().default("active"),
    replacedById: uuid(),
    /** Date après laquelle une photo remplacée est définitivement supprimée. */
    purgeAfter: utc(),
    uploadedByUserId: uuid().references(() => users.id, { onDelete: "set null" }),
    ...timestamps(),
  },
  (t) => [
    unique("assets_tenant_id_key").on(t.tenantId, t.id),
    uniqueIndex("assets_storage_key_key").on(t.storageKey),
    index("assets_tenant_kind_idx").on(t.tenantId, t.kind, t.status),
    check("assets_bytes_positive", sql`${t.bytes} > 0`),
  ],
);

export const sitePageKeyEnum = pgEnum("site_page_key", [
  "home",
  "about",
  "team",
  "gallery",
  "testimonials",
  "practical",
  "legal",
  "story",
]);

/** Pages du site : contenu sous forme de blocs JSON aux textes traduisibles. */
export const sitePages = pgTable(
  "site_pages",
  {
    id: id(),
    tenantId: tenantRef(),
    pageKey: sitePageKeyEnum().notNull(),
    content: jsonb().notNull().default({}),
    /**
     * Versions précédentes du contenu (les plus anciennes d'abord, 10 au plus) : « Revenir à la
     * version précédente » dans « Mon site ».
     */
    history: jsonb().$type<{ content: Record<string, unknown>; savedAt: string }[]>().notNull().default([]),
    seoTitle: localized(),
    seoDescription: localized(),
    /** Interrupteur de l'administratrice : une page vide est de toute façon masquée. */
    isPublished: boolean().notNull().default(true),
    ...timestamps(),
  },
  (t) => [uniqueIndex("site_pages_tenant_page_key").on(t.tenantId, t.pageKey)],
);

export const serviceCategories = pgTable(
  "service_categories",
  {
    id: id(),
    tenantId: tenantRef(),
    /** Rempli automatiquement avec l'entreprise en cours (app_current_business()). */
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    name: localized().notNull(),
    /** Adresse de la page de la catégorie, par langue : { "fr": "soins-visage" }. */
    slug: localized().notNull(),
    description: localized(),
    /**
     * Présentation détaillée, affichée quand on ouvre la catégorie (ex. une
     * formation : certification, programme…). Les lignes « - … » forment une liste.
     */
    details: localized(),
    /** Pictogramme affiché sur sa carte (clé d'une liste fixe, voir src/modules/catalog/icons.ts). */
    icon: text(),
    /** Catégorie mise en avant (« Spécialité ») : grande carte sur l'accueil. */
    isFeatured: boolean().notNull().default(false),
    /** Lien direct dans le menu du site (ex. « Formations »). */
    inMenu: boolean().notNull().default(false),
    /** Présentée comme une formation : page dédiée (programme, durée, financement, contact) sans liste de tarifs. */
    isTraining: boolean().notNull().default(false),
    /** Logos affichés sur sa page (ex. organismes de financement) : photos du site. */
    logoAssetIds: jsonb().$type<string[]>().notNull().default([]),
    sortOrder: integer().notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    businessForeignKey("service_categories_business_fk", t, "cascade"),
    unique("service_categories_tenant_id_key").on(t.tenantId, t.id),
  ],
);

/** Prestations. */
export const services = pgTable(
  "services",
  {
    id: id(),
    tenantId: tenantRef(),
    /** Rempli automatiquement avec l'entreprise en cours (app_current_business()). */
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    categoryId: uuid(),
    name: localized().notNull(),
    description: localized(),
    durationMinutes: smallint().notNull(),
    /** Temps de battement après la prestation, invisible pour la cliente. */
    bufferMinutes: smallint().notNull().default(0),
    /**
     * Temps de pose (ex. coloration) : `processingMinutes` minutes, `processingStartMinutes`
     * minutes après le début, pendant lesquelles le membre est libre pour une autre cliente.
     * 0 / null : pas de pose.
     */
    processingStartMinutes: smallint(),
    processingMinutes: smallint().notNull().default(0),
    priceCents: cents().notNull(),
    /**
     * Coût de revient (produits utilisés…), facultatif : sert seulement aux statistiques de
     * marge de la gérante, jamais affiché à la clientèle.
     */
    costCents: cents(),
    currency: currency().notNull().default("EUR"),
    /** Affiche « à partir de » devant le prix. */
    priceFrom: boolean().notNull().default(false),
    isOnlineBookable: boolean().notNull().default(true),
    isActive: boolean().notNull().default(true),
    /**
     * Forfait : plusieurs prestations vendues ensemble à un prix spécial (contenu dans
     * service_package_items). Sa durée est la somme de celles des prestations comprises.
     */
    isPackage: boolean().notNull().default(false),
    sortOrder: integer().notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    businessForeignKey("services_business_fk", t, "cascade"),
    unique("services_business_id_key").on(t.businessId, t.id),
    unique("services_tenant_id_key").on(t.tenantId, t.id),
    index("services_tenant_category_idx").on(t.tenantId, t.categoryId),
    foreignKey({
      name: "services_category_fk",
      columns: [t.tenantId, t.categoryId],
      foreignColumns: [serviceCategories.tenantId, serviceCategories.id],
    }).onDelete("restrict"),
    check("services_duration", sql`${t.durationMinutes} between 5 and 1440`),
    check("services_buffer", sql`${t.bufferMinutes} between 0 and 240`),
    check(
      "services_processing",
      sql`(${t.processingMinutes} = 0 AND ${t.processingStartMinutes} IS NULL) OR (${t.processingMinutes} between 5 and 480 AND ${t.processingStartMinutes} >= 5 AND ${t.processingStartMinutes} + ${t.processingMinutes} < ${t.durationMinutes})`,
    ),
    check("services_price", sql`${t.priceCents} >= 0`),
    check("services_cost", sql`${t.costCents} IS NULL OR ${t.costCents} >= 0`),
  ],
);

/** Prestations comprises dans un forfait, dans l'ordre où elles sont faites. */
export const servicePackageItems = pgTable(
  "service_package_items",
  {
    tenantId: tenantRef(),
    /** Rempli automatiquement avec l'entreprise en cours (app_current_business()). */
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    packageId: uuid().notNull(),
    serviceId: uuid().notNull(),
    position: smallint().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.packageId, t.serviceId] }),
    businessForeignKey("service_package_items_business_fk", t, "cascade"),
    foreignKey({
      name: "service_package_items_package_fk",
      columns: [t.businessId, t.packageId],
      foreignColumns: [services.businessId, services.id],
    }).onDelete("cascade"),
    // Une prestation comprise dans un forfait ne se supprime pas (elle est désactivée à la place).
    foreignKey({
      name: "service_package_items_service_fk",
      columns: [t.businessId, t.serviceId],
      foreignColumns: [services.businessId, services.id],
    }).onDelete("restrict"),
    index("service_package_items_service_idx").on(t.serviceId),
    check("service_package_items_not_self", sql`${t.packageId} <> ${t.serviceId}`),
  ],
);

/** Membres de l'équipe. */
export const staffMembers = pgTable(
  "staff_members",
  {
    id: id(),
    tenantId: tenantRef(),
    /** Rempli automatiquement avec l'entreprise en cours (app_current_business()). */
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    name: text().notNull(),
    /** Métier affiché sur le site (ex. « Esthéticienne, spécialiste du regard »). */
    role: localized(),
    bio: localized(),
    photoAssetId: uuid(),
    /** Renseigné si le membre se connecte un jour à l'espace gérante. */
    userId: uuid().references(() => users.id, { onDelete: "set null" }),
    color: text(),
    isActive: boolean().notNull().default(true),
    sortOrder: integer().notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    businessForeignKey("staff_members_business_fk", t, "cascade"),
    unique("staff_members_business_id_key").on(t.businessId, t.id),
    unique("staff_members_tenant_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "staff_members_photo_fk",
      columns: [t.tenantId, t.photoAssetId],
      foreignColumns: [assets.tenantId, assets.id],
    }).onDelete("restrict"),
  ],
);

/** Quel membre sait réaliser quelle prestation. */
export const staffServices = pgTable(
  "staff_services",
  {
    tenantId: tenantRef(),
    /** Rempli automatiquement avec l'entreprise en cours (app_current_business()). */
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    staffId: uuid().notNull(),
    serviceId: uuid().notNull(),
  },
  (t) => [
    businessForeignKey("staff_services_business_fk", t, "cascade"),
    // Un membre ne réalise que des prestations de sa propre entreprise.
    foreignKey({
      name: "staff_services_business_staff_fk",
      columns: [t.businessId, t.staffId],
      foreignColumns: [staffMembers.businessId, staffMembers.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "staff_services_business_service_fk",
      columns: [t.businessId, t.serviceId],
      foreignColumns: [services.businessId, services.id],
    }).onDelete("cascade"),
    primaryKey({ columns: [t.tenantId, t.staffId, t.serviceId] }),
    index("staff_services_service_idx").on(t.tenantId, t.serviceId),
    foreignKey({
      name: "staff_services_staff_fk",
      columns: [t.tenantId, t.staffId],
      foreignColumns: [staffMembers.tenantId, staffMembers.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "staff_services_service_fk",
      columns: [t.tenantId, t.serviceId],
      foreignColumns: [services.tenantId, services.id],
    }).onDelete("cascade"),
  ],
);

/** Témoignages saisis à la main. */
export const testimonials = pgTable(
  "testimonials",
  {
    id: id(),
    tenantId: tenantRef(),
    authorName: text().notNull(),
    text: localized().notNull(),
    rating: smallint(),
    date: utc(),
    isPublished: boolean().notNull().default(true),
    sortOrder: integer().notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    index("testimonials_tenant_idx").on(t.tenantId),
    check("testimonials_rating", sql`${t.rating} is null or ${t.rating} between 1 and 5`),
  ],
);
