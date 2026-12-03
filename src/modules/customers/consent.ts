import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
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
