import { and, eq, isNotNull, lt, notExists } from "drizzle-orm";
import type { Transaction } from "@/db/client";
import {
  appointments,
  customers,
  payments,
  smsPacks,
  subscriptions,
  tenantDomains,
  tenants,
} from "@/db/schema";
import { getPlatformSetting } from "@/modules/settings";

/**
 * Site de démonstration (choisi dans Admin → Réglages) : les visiteurs du site commercial
 * l'essaient comme un vrai client. Les réservations y sont fictives : pas de paiement en
 * ligne, ni SMS ni alerte à la gérante (seulement les e-mails du rendez-vous à la personne qui
 * l'essaie), et elles sont effacées au bout d'un jour.
 */

/** Délai avant l'effacement d'une réservation faite sur le site de démonstration. */
export const DEMO_RETENTION_MS = 24 * 60 * 60_000;

export async function demoTenantId(tx: Transaction) {
  return String(await getPlatformSetting(tx, "demo_tenant_id")) || null;
}

export async function isDemoTenant(tx: Transaction, tenantId: string) {
  return (await demoTenantId(tx)) === tenantId;
}

/** Abonnement payant en cours (ou en retard de paiement) : celui d'un vrai client. */
const PAYING_STATUSES = ["active", "trialing", "past_due", "unpaid"];

/**
 * Garde-fou de l'admin : le site choisi pour la démonstration (ou `candidate`) semble être celui
 * d'un vrai salon (abonnement payant, nom de domaine à lui, SMS achetés ou offerts). Sur ce site,
 * ses vraies clientes n'auraient ni SMS, ni paiement, et leurs réservations seraient effacées le
 * lendemain. null : pas de site de démonstration, ou rien d'inquiétant.
 */
export async function demoTenantWarning(tx: Transaction, candidate?: string) {
  const tenantId = candidate ?? (await demoTenantId(tx));
  if (!tenantId) return null;
  const [tenant] = await tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, tenantId));
  if (!tenant) return null;
  const [domain] = await tx
    .select({ hostname: tenantDomains.hostname })
    .from(tenantDomains)
    .where(and(eq(tenantDomains.tenantId, tenantId), eq(tenantDomains.type, "custom")))
    .limit(1);
  const ownDomain = domain?.hostname ?? null;
  const subscription = await tx
    .select({ status: subscriptions.status })
    .from(subscriptions)
    .where(and(eq(subscriptions.tenantId, tenantId), isNotNull(subscriptions.stripeSubscriptionId)));
  const paying = subscription.some((row) => PAYING_STATUSES.includes(row.status));
  const [pack] = await tx
    .select({ id: smsPacks.id })
    .from(smsPacks)
    .where(eq(smsPacks.tenantId, tenantId))
    .limit(1);
  const smsBought = Boolean(pack);
  if (!ownDomain && !paying && !smsBought) return null;
  return { name: tenant.name, ownDomain, paying, smsBought };
}

/** Adresse publique du site de démonstration (en ligne seulement), pour le bouton de l'accueil. */
export async function demoSiteHostname(tx: Transaction) {
  const tenantId = await demoTenantId(tx);
  if (!tenantId) return null;
  const [row] = await tx
    .select({ hostname: tenantDomains.hostname })
    .from(tenantDomains)
    .innerJoin(tenants, eq(tenants.id, tenantDomains.tenantId))
    .where(
      and(
        eq(tenantDomains.tenantId, tenantId),
        eq(tenantDomains.isPrimary, true),
        eq(tenants.status, "active"),
      ),
    );
  return row?.hostname ?? null;
}

/**
 * Efface les réservations en ligne du site de démonstration faites il y a plus d'un jour,
 * puis les clients qui n'ont plus aucun rendez-vous. Rôle plateforme (tâche planifiée).
 */
export async function cleanDemoBookings(tx: Transaction, now = new Date()) {
  const tenantId = await demoTenantId(tx);
  if (!tenantId) return { appointments: 0, customers: 0 };
  const before = new Date(now.getTime() - DEMO_RETENTION_MS);
  const removed = await tx
    .delete(appointments)
    .where(
      and(
        eq(appointments.tenantId, tenantId),
        eq(appointments.source, "online"),
        lt(appointments.createdAt, before),
        notExists(
          tx.select({ id: payments.id }).from(payments).where(eq(payments.appointmentId, appointments.id)),
        ),
      ),
    )
    .returning({ customerId: appointments.customerId });
  const candidates = [...new Set(removed.map((row) => row.customerId))];
  let customersRemoved = 0;
  for (const customerId of candidates) {
    // Client lié à autre chose (carte cadeau, commande…) : gardé, sans bloquer le nettoyage.
    try {
      await tx.transaction(async (savepoint) => {
        const deleted = await savepoint
          .delete(customers)
          .where(
            and(
              eq(customers.tenantId, tenantId),
              eq(customers.id, customerId),
              notExists(
                savepoint
                  .select({ id: appointments.id })
                  .from(appointments)
                  .where(eq(appointments.customerId, customers.id)),
              ),
            ),
          )
          .returning({ id: customers.id });
        customersRemoved += deleted.length;
      });
    } catch {
      // Laissé tel quel.
    }
  }
  return { appointments: removed.length, customers: customersRemoved };
}
