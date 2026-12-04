import { sql } from "drizzle-orm";
import { index, integer, jsonb, pgEnum, pgTable, text, uuid } from "drizzle-orm/pg-core";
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

/** Destinataires : toutes les clientes joignables, ou un groupe de la page Clientes. */
export type CampaignAudience = {
  segment: "all" | "loyal" | "new" | "inactive";
  /** Groupe « Pas revenues depuis X mois ». */
  inactiveMonths?: number;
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
    sentAt: utc(),
    /** Nombre exact de destinataires, figé au départ de l'envoi. */
    recipientsCount: integer().notNull().default(0),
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
