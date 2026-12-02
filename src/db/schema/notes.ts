import { sql } from "drizzle-orm";
import { boolean, check, index, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { id, timestamps } from "./_helpers";
import { businessForeignKey, tenants } from "./tenants";
import { users } from "./users";

/**
 * Notes et rappels de l'espace gérante : chaque note appartient à la personne qui l'a écrite
 * (gérante ou collaborateur), dans son entreprise. Date de rappel facultative (AAAA-MM-JJ,
 * jour de l'entreprise) ; « faite » une fois traitée.
 */
export const managerNotes = pgTable(
  "manager_notes",
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    businessId: uuid()
      .notNull()
      .default(sql`app_current_business()`),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    body: text().notNull(),
    remindOn: text(),
    isDone: boolean().notNull().default(false),
    ...timestamps(),
  },
  (t) => [
    businessForeignKey("manager_notes_business_fk", t, "cascade"),
    index("manager_notes_user_idx").on(t.tenantId, t.businessId, t.userId),
    check("manager_notes_body", sql`length(${t.body}) between 1 and 2000`),
    check("manager_notes_remind_on", sql`${t.remindOn} is null or ${t.remindOn} ~ '^\\d{4}-\\d{2}-\\d{2}$'`),
  ],
);
