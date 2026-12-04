import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Transaction } from "@/db/client";
import { customerConsentEvents, customers } from "@/db/schema";

/**
 * Accord des clientes pour recevoir les offres (e-mail et SMS) : la fiche garde l'état actuel,
 * l'historique (customer_consent_events) garde chaque accord et chaque retrait, avec sa date,
 * son origine et le compte qui l'a enregistré. C'est la preuve à présenter en cas de contrôle.
 */

export type ConsentSource = (typeof customerConsentEvents.$inferInsert)["source"];

/** Champs de la fiche pour un accord donné ou retiré. */
export function consentFields(granted: boolean, now: Date) {
  return granted
    ? { emailConsent: true, smsConsent: true, consentAt: now, marketingOptOutAt: null }
    : { emailConsent: false, smsConsent: false, marketingOptOutAt: now };
}

/** Ajoute des lignes à l'historique (fiches déjà mises à jour par l'appelant). */
export async function recordConsentEvents(
  tx: Transaction,
  tenantId: string,
  rows: { customerId: string; businessId: string }[],
  event: { granted: boolean; source: ConsentSource; recordedBy?: string | null },
  now = new Date(),
) {
  if (rows.length === 0) return;
  await tx.insert(customerConsentEvents).values(
    rows.map((row) => ({
      tenantId,
      businessId: row.businessId,
      customerId: row.customerId,
      granted: event.granted,
      source: event.source,
      recordedBy: event.recordedBy ?? null,
      createdAt: now,
    })),
  );
}

/**
 * Donne ou retire l'accord de plusieurs fiches. Seules les fiches dont l'état change sont
 * modifiées et inscrites à l'historique (une fiche déjà d'accord ne reçoit pas un second accord) ;
 * les fiches effacées (anonymisées) ne sont jamais touchées. Rend les fiches modifiées.
 */
export async function setMarketingConsent(
  tx: Transaction,
  tenantId: string,
  customerIds: string[],
  event: { granted: boolean; source: ConsentSource; recordedBy?: string | null },
  now = new Date(),
) {
  if (customerIds.length === 0) return [];
  const changes = event.granted
    ? or(eq(customers.emailConsent, false), sql`${customers.marketingOptOutAt} is not null`)
    : or(
        eq(customers.emailConsent, true),
        eq(customers.smsConsent, true),
        isNull(customers.marketingOptOutAt),
      );
  const updated = await tx
    .update(customers)
    .set(consentFields(event.granted, now))
    .where(
      and(
        eq(customers.tenantId, tenantId),
        inArray(customers.id, customerIds),
        isNull(customers.anonymizedAt),
        changes,
      ),
    )
    .returning({ customerId: customers.id, businessId: customers.businessId });
  await recordConsentEvents(tx, tenantId, updated, event, now);
  return updated;
}

/**
 * Historique d'une fiche, du plus récent au plus ancien. Le compte qui l'a enregistré reste en
 * base (preuve) ; l'origine suffit à l'affichage (« déclaré par la gérante »).
 */
export async function consentHistory(tx: Transaction, tenantId: string, customerId: string) {
  return tx
    .select({
      id: customerConsentEvents.id,
      granted: customerConsentEvents.granted,
      source: customerConsentEvents.source,
      createdAt: customerConsentEvents.createdAt,
    })
    .from(customerConsentEvents)
    .where(
      and(eq(customerConsentEvents.tenantId, tenantId), eq(customerConsentEvents.customerId, customerId)),
    )
    .orderBy(desc(customerConsentEvents.createdAt), desc(customerConsentEvents.id));
}

/** Fiches comptées (effacées exclues) : établissement en cours, comme le reste de l'espace. */
const activeCustomer = (tenantId: string) =>
  and(
    eq(customers.tenantId, tenantId),
    isNull(customers.anonymizedAt),
    sql`${customers.businessId} = coalesce(app_current_business(), ${customers.businessId})`,
  );

/** La fiche a accepté les offres et ne s'est pas désinscrite depuis. */
export const hasMarketingConsent = and(eq(customers.emailConsent, true), isNull(customers.marketingOptOutAt));

/**
 * Qui l'établissement peut joindre par e-mail pour ses offres, et pourquoi les autres non :
 * pas d'adresse e-mail, pas d'accord, désinscrite, ou bloquée par l'établissement.
 * Chaque fiche n'entre que dans une seule case (dans cet ordre).
 */
export async function emailReach(tx: Transaction, tenantId: string) {
  const [row] = await tx
    .select({
      total: sql<number>`count(*)::int`,
      reachable: sql<number>`count(*) filter (where ${customers.email} is not null and ${customers.blockedAt} is null and ${hasMarketingConsent})::int`,
      noEmail: sql<number>`count(*) filter (where ${customers.email} is null)::int`,
      blocked: sql<number>`count(*) filter (where ${customers.email} is not null and ${customers.blockedAt} is not null)::int`,
      optedOut: sql<number>`count(*) filter (where ${customers.email} is not null and ${customers.blockedAt} is null and ${customers.marketingOptOutAt} is not null)::int`,
      noConsent: sql<number>`count(*) filter (where ${customers.email} is not null and ${customers.blockedAt} is null and ${customers.marketingOptOutAt} is null and not ${customers.emailConsent})::int`,
    })
    .from(customers)
    .where(activeCustomer(tenantId));
  return row;
}

/**
 * Fiches que la gérante peut déclarer d'accord en groupe : sans accord, avec une adresse e-mail
 * ou un téléphone, ni bloquées ni désinscrites. Une cliente qui s'est désinscrite redonne son
 * accord elle-même (réservation, lien) ou depuis sa fiche, jamais en groupe.
 */
const grantable = (tenantId: string) =>
  and(
    activeCustomer(tenantId),
    eq(customers.emailConsent, false),
    isNull(customers.marketingOptOutAt),
    isNull(customers.blockedAt),
    or(sql`${customers.email} is not null`, sql`${customers.phone} is not null`),
  );

/** Fiches proposées pour l'action groupée (les plus récentes d'abord), et leur nombre total. */
export async function grantableCustomers(tx: Transaction, tenantId: string, limit = 300) {
  const [rows, [count]] = await Promise.all([
    tx
      .select({
        id: customers.id,
        firstName: customers.firstName,
        lastName: customers.lastName,
        email: customers.email,
        phone: customers.phone,
      })
      .from(customers)
      .where(grantable(tenantId))
      .orderBy(desc(customers.createdAt), desc(customers.id))
      .limit(limit),
    tx
      .select({ total: sql<number>`count(*)::int` })
      .from(customers)
      .where(grantable(tenantId)),
  ]);
  return { rows, total: count?.total ?? 0 };
}

export const bulkConsentInput = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("all") }),
  z.object({ scope: z.literal("selected"), customerIds: z.array(z.uuid()).min(1).max(5000) }),
]);

/**
 * « Marquer comme ayant accepté les offres », sur toutes les fiches proposées ou sur une
 * sélection : la gérante (ou l'administratrice) déclare l'accord, inscrit à l'historique de
 * chaque fiche avec la date et le compte. Rend le nombre de fiches marquées.
 */
export async function bulkGrantConsent(
  tx: Transaction,
  tenantId: string,
  raw: z.input<typeof bulkConsentInput>,
  actor: { userId: string; admin: boolean },
  now = new Date(),
) {
  const input = bulkConsentInput.parse(raw);
  const ids = (
    await tx
      .select({ id: customers.id })
      .from(customers)
      .where(
        input.scope === "all"
          ? grantable(tenantId)
          : and(grantable(tenantId), inArray(customers.id, input.customerIds)),
      )
  ).map((row) => row.id);
  const changed = await setMarketingConsent(
    tx,
    tenantId,
    ids,
    { granted: true, source: actor.admin ? "admin" : "manager", recordedBy: actor.userId },
    now,
  );
  return { marked: changed.length };
}
