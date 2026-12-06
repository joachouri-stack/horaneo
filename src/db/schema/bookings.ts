import { sql } from "drizzle-orm";
import { businessForeignKey } from "./tenants";
import {
  boolean,
  check,
  char,
  foreignKey,
  index,
  integer,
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
import { services, staffMembers } from "./content";
import { tenants } from "./tenants";

/**
 * Famille F : clientes et rendez-vous.
 *
 * Garde-fou anti-doublon : une contrainte d'exclusion (ajoutée dans une
 * migration SQL, voir drizzle/0002_*) interdit deux rendez-vous actifs qui se
 * chevauchent pour le même membre.
 */

const tenantRef = () =>
  uuid()
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" });

/** Clientes finales (sans compte). */
export const customers = pgTable(
  "customers",
  {
    id: id(),
    tenantId: tenantRef(),
    /** Rempli automatiquement avec l'entreprise en cours (app_current_business()). */
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    /** Civilité choisie par l'établissement : Madame (« mrs ») ou Monsieur (« mr »), sinon vide. */
    civility: text().$type<"mr" | "mrs">(),
    firstName: text().notNull(),
    lastName: text(),
    email: text(),
    /** Format international E.164 : +33612345678. */
    phone: text(),
    /**
     * Téléphone contesté : une réservation en ligne a donné un autre numéro pour la même
     * adresse e-mail. Il ne sert plus à se connecter par SMS tant que la gérante n'a pas
     * vérifié la fiche (l'enregistrer remet ce drapeau à faux).
     */
    phoneDisputed: boolean().notNull().default(false),
    locale: text().notNull().default("fr"),
    notes: text(),
    emailConsent: boolean().notNull().default(false),
    smsConsent: boolean().notNull().default(false),
    consentAt: utc(),
    /**
     * Le client a demandé à ne plus recevoir d'offres (lien des e-mails) : plus de relance
     * ni d'e-mail d'anniversaire, jusqu'à ce qu'il redonne son accord en réservant.
     */
    marketingOptOutAt: utc(),
    /**
     * Client bloqué par l'établissement : plus de réservation en ligne (reconnu aussi par son
     * téléphone), plus d'offres. La gérante peut toujours lui noter un rendez-vous.
     */
    blockedAt: utc(),
    /** Motif du blocage, visible par l'établissement seulement. */
    blockedReason: text(),
    /** Données effacées à sa demande : la fiche reste pour l'historique, sans coordonnées. */
    anonymizedAt: utc(),
    /** Anniversaire : mois (1 à 12) et jour seulement, jamais l'année (minimisation des données). */
    birthMonth: smallint(),
    birthDay: smallint(),
    ...timestamps(),
  },
  (t) => [
    businessForeignKey("customers_business_fk", t, "cascade"),
    unique("customers_business_id_key").on(t.businessId, t.id),
    unique("customers_tenant_id_key").on(t.tenantId, t.id),
    uniqueIndex("customers_business_email_key")
      .on(t.businessId, sql`lower(${t.email})`)
      .where(sql`${t.email} is not null`),
    index("customers_tenant_phone_idx").on(t.tenantId, t.phone),
    check("customers_phone_e164", sql`${t.phone} is null or ${t.phone} ~ '^\\+[1-9][0-9]{6,14}$'`),
    // Pas d'obligation de téléphone ni d'e-mail : une fiche peut n'avoir qu'un prénom.
    // Les deux vides, ou une date qui existe (le 29 février est permis).
    check(
      "customers_birthday",
      sql`(${t.birthMonth} is null and ${t.birthDay} is null) or (${t.birthMonth} between 1 and 12 and ${t.birthDay} between 1 and (case when ${t.birthMonth} = 2 then 29 when ${t.birthMonth} in (4, 6, 9, 11) then 30 else 31 end))`,
    ),
    index("customers_birthday_idx")
      .on(t.businessId, t.birthMonth, t.birthDay)
      .where(sql`${t.birthMonth} is not null`),
  ],
);

export const discountTypeEnum = pgEnum("discount_type", ["percent", "fixed"]);

export const promoCodes = pgTable(
  "promo_codes",
  {
    id: id(),
    tenantId: tenantRef(),
    /** Rempli automatiquement avec l'entreprise en cours (app_current_business()). */
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    code: text().notNull(),
    description: localized(),
    discountType: discountTypeEnum().notNull(),
    /** Pourcentage (10 = 10 %) ou montant en centimes. */
    discountValue: integer().notNull(),
    validFrom: utc(),
    validUntil: utc(),
    maxUses: integer(),
    usedCount: integer().notNull().default(0),
    isActive: boolean().notNull().default(true),
    /** Code personnel (ex. anniversaire) : seule cette cliente peut l'utiliser ; absent de la liste de la gérante. */
    customerId: uuid(),
    ...timestamps(),
  },
  (t) => [
    businessForeignKey("promo_codes_business_fk", t, "cascade"),
    foreignKey({
      name: "promo_codes_customer_fk",
      columns: [t.businessId, t.customerId],
      foreignColumns: [customers.businessId, customers.id],
    }).onDelete("cascade"),
    index("promo_codes_customer_idx")
      .on(t.businessId, t.customerId)
      .where(sql`${t.customerId} is not null`),
    unique("promo_codes_tenant_id_key").on(t.tenantId, t.id),
    uniqueIndex("promo_codes_business_code_key").on(t.businessId, sql`upper(${t.code})`),
    check("promo_codes_value", sql`${t.discountValue} > 0`),
    check("promo_codes_percent", sql`${t.discountType} <> 'percent' or ${t.discountValue} <= 100`),
    check("promo_codes_uses", sql`${t.maxUses} is null or ${t.usedCount} <= ${t.maxUses}`),
  ],
);

export const appointmentStatusEnum = pgEnum("appointment_status", [
  "pending_payment",
  "confirmed",
  "cancelled",
  "attended",
  "no_show",
  "expired",
]);
export const appointmentSourceEnum = pgEnum("appointment_source", ["online", "manual"]);
export const cancelledByEnum = pgEnum("cancelled_by", ["customer", "manager", "admin", "system"]);

export const appointments = pgTable(
  "appointments",
  {
    id: id(),
    tenantId: tenantRef(),
    /** Rempli automatiquement avec l'entreprise en cours (app_current_business()). */
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    customerId: uuid().notNull(),
    staffId: uuid().notNull(),
    /** Début et fin visibles par la cliente (somme des durées des prestations). */
    startsAt: utc().notNull(),
    endsAt: utc().notNull(),
    /** Fin réelle de l'occupation de l'agenda : endsAt + temps de battement. */
    blockedUntil: utc().notNull(),
    /**
     * Temps de pose : fenêtre libre au milieu du rendez-vous (le membre peut y prendre une autre
     * cliente). Les deux vides, ou les deux remplis, strictement entre le début et la fin.
     */
    gapStartsAt: utc(),
    gapEndsAt: utc(),
    status: appointmentStatusEnum().notNull(),
    source: appointmentSourceEnum().notNull(),
    /** Fin de la réservation temporaire du créneau pendant le paiement. */
    holdExpiresAt: utc(),
    totalCents: cents().notNull(),
    discountCents: cents().notNull().default(0),
    depositCents: cents().notNull().default(0),
    currency: currency().notNull().default("EUR"),
    promoCodeId: uuid(),
    /** Empreinte du lien « annuler / déplacer » envoyé par e-mail. */
    manageTokenHash: char({ length: 64 }),
    cancelledAt: utc(),
    cancelledBy: cancelledByEnum(),
    cancellationReason: text(),
    rescheduledFromId: uuid(),
    /**
     * Plusieurs prestations faites à la suite par des membres différents : un rendez-vous
     * par membre, reliés par l'identifiant du premier (qui porte le total, l'acompte, le
     * code promo et le lien de gestion). Vide pour un rendez-vous seul.
     */
    groupId: uuid(),
    /**
     * Rendez-vous répété (ajouté à la main « chaque semaine pendant 2 mois ») : même identifiant
     * pour toute la série. Vide pour un rendez-vous ponctuel.
     */
    seriesId: uuid(),
    locale: text().notNull().default("fr"),
    /** Prénom de la personne qui reçoit le soin, si la réservation est faite pour quelqu'un d'autre. */
    beneficiaryName: text(),
    customerNote: text(),
    internalNote: text(),
    ...timestamps(),
  },
  (t) => [
    businessForeignKey("appointments_business_fk", t, "restrict"),
    // Le membre et la cliente appartiennent à la même entreprise que le rendez-vous.
    foreignKey({
      name: "appointments_business_staff_fk",
      columns: [t.businessId, t.staffId],
      foreignColumns: [staffMembers.businessId, staffMembers.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "appointments_business_customer_fk",
      columns: [t.businessId, t.customerId],
      foreignColumns: [customers.businessId, customers.id],
    }).onDelete("restrict"),
    unique("appointments_business_id_key").on(t.businessId, t.id),
    unique("appointments_tenant_id_key").on(t.tenantId, t.id),
    uniqueIndex("appointments_manage_token_key").on(t.manageTokenHash),
    index("appointments_tenant_starts_idx").on(t.tenantId, t.startsAt),
    index("appointments_tenant_staff_starts_idx").on(t.tenantId, t.staffId, t.startsAt),
    index("appointments_tenant_customer_idx").on(t.tenantId, t.customerId),
    index("appointments_group_idx")
      .on(t.groupId)
      .where(sql`${t.groupId} is not null`),
    index("appointments_series_idx")
      .on(t.seriesId)
      .where(sql`${t.seriesId} is not null`),
    index("appointments_hold_idx")
      .on(t.holdExpiresAt)
      .where(sql`${t.status} = 'pending_payment'`),
    foreignKey({
      name: "appointments_customer_fk",
      columns: [t.tenantId, t.customerId],
      foreignColumns: [customers.tenantId, customers.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "appointments_staff_fk",
      columns: [t.tenantId, t.staffId],
      foreignColumns: [staffMembers.tenantId, staffMembers.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "appointments_promo_code_fk",
      columns: [t.tenantId, t.promoCodeId],
      foreignColumns: [promoCodes.tenantId, promoCodes.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "appointments_rescheduled_from_fk",
      columns: [t.tenantId, t.rescheduledFromId],
      foreignColumns: [t.tenantId, t.id],
    }).onDelete("restrict"),
    check("appointments_range", sql`${t.startsAt} < ${t.endsAt} and ${t.endsAt} <= ${t.blockedUntil}`),
    check(
      "appointments_gap",
      sql`(${t.gapStartsAt} IS NULL AND ${t.gapEndsAt} IS NULL) OR (${t.startsAt} < ${t.gapStartsAt} AND ${t.gapStartsAt} < ${t.gapEndsAt} AND ${t.gapEndsAt} < ${t.endsAt})`,
    ),
    check(
      "appointments_amounts",
      sql`${t.totalCents} >= 0 and ${t.discountCents} >= 0 and ${t.depositCents} >= 0 and ${t.depositCents} <= ${t.totalCents}`,
    ),
    check("appointments_hold", sql`${t.status} <> 'pending_payment' or ${t.holdExpiresAt} is not null`),
  ],
);

/** Prestations d'un rendez-vous (1 à 3), figées au moment de la réservation. */
export const appointmentItems = pgTable(
  "appointment_items",
  {
    id: id(),
    tenantId: tenantRef(),
    /** Rempli automatiquement avec l'entreprise en cours (app_current_business()). */
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    appointmentId: uuid().notNull(),
    serviceId: uuid(),
    position: smallint().notNull(),
    serviceName: localized().notNull(),
    durationMinutes: smallint().notNull(),
    bufferMinutes: smallint().notNull().default(0),
    priceCents: cents().notNull(),
    ...timestamps(),
  },
  (t) => [
    businessForeignKey("appointment_items_business_fk", t, "restrict"),
    foreignKey({
      name: "appointment_items_business_appointment_fk",
      columns: [t.businessId, t.appointmentId],
      foreignColumns: [appointments.businessId, appointments.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "appointment_items_business_service_fk",
      columns: [t.businessId, t.serviceId],
      foreignColumns: [services.businessId, services.id],
    }).onDelete("restrict"),
    uniqueIndex("appointment_items_position_key").on(t.appointmentId, t.position),
    foreignKey({
      name: "appointment_items_appointment_fk",
      columns: [t.tenantId, t.appointmentId],
      foreignColumns: [appointments.tenantId, appointments.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "appointment_items_service_fk",
      columns: [t.tenantId, t.serviceId],
      foreignColumns: [services.tenantId, services.id],
    }).onDelete("restrict"),
    check("appointment_items_duration", sql`${t.durationMinutes} > 0`),
    check("appointment_items_price", sql`${t.priceCents} >= 0`),
  ],
);

/** Compteurs mensuels par tenant (quota Basic, SMS, e-mails). */
export const usageCounters = pgTable(
  "usage_counters",
  {
    tenantId: tenantRef(),
    /** Mois concerné, au format AAAA-MM, dans le fuseau du tenant. */
    period: char({ length: 7 }).notNull(),
    onlineBookings: integer().notNull().default(0),
    /** SMS pris sur le quota du mois du pack (un message long compte pour chacun de ses SMS). */
    smsSent: integer().notNull().default(0),
    /** SMS pris sur les packs achetés, une fois le quota du mois épuisé. */
    smsFromPacks: integer().notNull().default(0),
    emailsSent: integer().notNull().default(0),
    /** E-mails de campagne envoyés (plafond mensuel des campagnes). */
    campaignEmailsSent: integer().notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.period] }),
    check("usage_counters_period", sql`${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  ],
);
