import { sql } from "drizzle-orm";
import { boolean, foreignKey, index, pgEnum, pgTable, uuid } from "drizzle-orm/pg-core";
import { id, utc } from "./_helpers";
import { customers } from "./bookings";
import { businessForeignKey, tenants } from "./tenants";
import { users } from "./users";

/**
 * D'où vient un accord (ou un retrait) pour recevoir les offres :
 * - booking : case cochée en réservant en ligne ;
 * - manager : déclaré par la gérante (fiche, action groupée), la cliente le lui a dit ;
 * - admin : déclaré par l'administratrice de la plateforme ;
 * - import : fichier importé, la gérante a confirmé l'accord des personnes ;
 * - offers_link : lien « Recevoir nos offres » d'un e-mail de rendez-vous ;
 * - unsubscribe : lien « Se désinscrire » (page ou bouton de la messagerie) ;
 * - bounce, complaint : adresse invalide ou plainte pour spam signalée par l'envoi.
 */
export const consentSourceEnum = pgEnum("consent_source", [
  "booking",
  "manager",
  "admin",
  "import",
  "offers_link",
  "unsubscribe",
  "bounce",
  "complaint",
]);

/**
 * Historique de l'accord des clientes pour recevoir les offres (e-mail et SMS) : chaque accord
 * et chaque retrait, avec sa date, son origine et la personne qui l'a enregistré. C'est la preuve
 * demandée par la CNIL : on n'y ajoute que des lignes, on ne les modifie jamais.
 */
export const customerConsentEvents = pgTable(
  "customer_consent_events",
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    customerId: uuid().notNull(),
    /** Vrai : accord donné ; faux : accord retiré. */
    granted: boolean().notNull(),
    source: consentSourceEnum().notNull(),
    /** Compte qui l'a enregistré (gérante, administratrice) ; vide quand c'est la cliente. */
    recordedBy: uuid().references(() => users.id, { onDelete: "set null" }),
    createdAt: utc().notNull().defaultNow(),
  },
  (t) => [
    businessForeignKey("customer_consent_events_business_fk", t, "cascade"),
    foreignKey({
      name: "customer_consent_events_customer_fk",
      columns: [t.businessId, t.customerId],
      foreignColumns: [customers.businessId, customers.id],
    }).onDelete("cascade"),
    index("customer_consent_events_customer_idx").on(t.tenantId, t.customerId, t.createdAt),
  ],
);
