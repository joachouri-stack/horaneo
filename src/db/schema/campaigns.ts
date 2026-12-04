import { sql } from "drizzle-orm";
import {
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { id, timestamps, utc } from "./_helpers";
import { businessForeignKey, tenants } from "./tenants";
import { users } from "./users";

/** Canal d'une campagne : l'e-mail d'abord, le SMS plus tard (même écran, autre canal). */
export const campaignChannelEnum = pgEnum("campaign_channel", ["email", "sms"]);

/**
 * Où en est une campagne : brouillon, programmée (date choisie), en cours d'envoi, envoyée.
 * Une campagne partie ne peut plus être annulée ; un brouillon ou une campagne programmée, si.
 */
export const campaignStatusEnum = pgEnum("campaign_status", [
  "draft",
  "scheduled",
  "sending",
  "sent",
  "cancelled",
]);

/** Offre déjà créée dans l'espace, mise en avant par la campagne (bouton vers le site). */
export type CampaignOffer =
  { kind: "promotion"; id: string } | { kind: "promo_code"; id: string } | { kind: "gift_card" };

/** Contenu d'une campagne e-mail (éditeur simple, sans glisser-déposer). */
export type CampaignContent = {
  title?: string;
  body?: string;
  /** Photo du site de l'établissement, affichée sous le titre. */
  imageAssetId?: string | null;
  /** Bouton : un lien libre, ou celui de l'offre choisie (libellé modifiable). */
  buttonLabel?: string;
  buttonUrl?: string;
  offer?: CampaignOffer | null;
  /** Remplace {prénom} quand la fiche n'a pas de prénom utilisable. */
  firstNameFallback?: string;
};

/**
 * Destinataires : toutes les clientes joignables, un groupe de la page Clientes, ou les
 * clientes cochées dans la liste (« selected »).
 */
export type CampaignAudience = {
  segment: "all" | "loyal" | "new" | "inactive" | "selected";
  /** Groupe « Pas revenues depuis X mois ». */
  inactiveMonths?: number;
  /** Clientes cochées dans la liste (seules les joignables reçoivent l'e-mail). */
  customerIds?: string[];
};

export const campaigns = pgTable(
  "campaigns",
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    channel: campaignChannelEnum().notNull().default("email"),
    status: campaignStatusEnum().notNull().default("draft"),
    subject: text().notNull().default(""),
    content: jsonb().$type<CampaignContent>().notNull().default({}),
    audience: jsonb().$type<CampaignAudience>().notNull().default({ segment: "all" }),
    /** Envoi programmé (date et heure choisies), sinon tout de suite. */
    scheduledAt: utc(),
    /** Départ de l'envoi (destinataires figés), puis fin. */
    startedAt: utc(),
    sentAt: utc(),
    /** Personne qui a confirmé l'envoi. */
    scheduledBy: uuid().references(() => users.id, { onDelete: "set null" }),
    /** Nombre exact de destinataires, figé au départ de l'envoi. */
    recipientsCount: integer().notNull().default(0),
    /** Taux de plaintes ou d'adresses invalides trop élevé : signalée une fois aux admins. */
    flaggedAt: utc(),
    createdBy: uuid().references(() => users.id, { onDelete: "set null" }),
    ...timestamps(),
  },
  (t) => [
    businessForeignKey("campaigns_business_fk", t, "cascade"),
    index("campaigns_tenant_created_idx").on(t.tenantId, t.businessId, t.createdAt),
    index("campaigns_scheduled_idx")
      .on(t.scheduledAt)
      .where(sql`${t.status} = 'scheduled'`),
  ],
);

/**
 * Où en est l'e-mail d'une destinataire : à envoyer, en cours (réservé par un envoi), envoyé,
 * écarté (accord retiré entre-temps), échoué, puis les retours de la messagerie : adresse
 * invalide, plainte pour courrier indésirable, désinscription.
 */
export const campaignRecipientStatusEnum = pgEnum("campaign_recipient_status", [
  "pending",
  "sending",
  "sent",
  "skipped",
  "failed",
  "bounced",
  "complained",
  "unsubscribed",
]);

/**
 * Destinataires d'une campagne, figés au départ de l'envoi : une ligne par adresse, jamais deux
 * (l'envoi peut reprendre après une interruption sans envoyer deux fois le même e-mail).
 */
export const campaignRecipients = pgTable(
  "campaign_recipients",
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    campaignId: uuid().notNull(),
    /** Fiche d'origine (vide si elle a été supprimée). */
    customerId: uuid(),
    /** Adresse en minuscules. */
    email: text().notNull(),
    firstName: text(),
    status: campaignRecipientStatusEnum().notNull().default("pending"),
    attempts: integer().notNull().default(0),
    /** Identifiant du message chez le service d'envoi (retours : erreur, plainte…). */
    providerMessageId: text(),
    claimedAt: utc(),
    sentAt: utc(),
    deliveredAt: utc(),
    openedAt: utc(),
    clickedAt: utc(),
    error: text(),
    ...timestamps(),
  },
  (t) => [
    businessForeignKey("campaign_recipients_business_fk", t, "cascade"),
    foreignKey({
      columns: [t.campaignId],
      foreignColumns: [campaigns.id],
      name: "campaign_recipients_campaign_fk",
    }).onDelete("cascade"),
    uniqueIndex("campaign_recipients_campaign_email_idx").on(t.campaignId, t.email),
    index("campaign_recipients_status_idx").on(t.campaignId, t.status),
    index("campaign_recipients_message_idx").on(t.providerMessageId),
    index("campaign_recipients_customer_idx").on(t.tenantId, t.customerId),
    // Plafond quotidien de la plateforme : e-mails partis depuis le début du jour.
    index("campaign_recipients_sent_idx").on(t.sentAt),
  ],
);
