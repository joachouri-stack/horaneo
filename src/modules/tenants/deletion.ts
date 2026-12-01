import { and, eq, isNotNull, lte, sql } from "drizzle-orm";
import type { Transaction } from "@/db/client";
import {
  assets,
  customers,
  documentAssets,
  documentVersions,
  documents,
  invoices,
  quotes,
  signatureSigners,
  tenants,
} from "@/db/schema";
import { getSubscription, isLive } from "@/modules/billing/subscriptions";
import { anonymizeCustomer } from "@/modules/customers/customers";
import { AppError } from "@/modules/errors";

/**
 * Suppression définitive d'un client, en deux temps :
 * 1. l'administratrice la programme : le site et l'espace ne sont plus accessibles tout de
 *    suite, et elle peut encore l'annuler pendant DELETION_DELAY_DAYS jours ;
 * 2. passé ce délai, la tâche planifiée efface ses données (fichiers compris).
 * Restent seulement, pour la comptabilité et les obligations légales : la fiche du client
 * (nom), ses entreprises, ses factures, avoirs et devis (10 ans), ses paiements, remboursements,
 * abonnements, commandes et le journal. Les clientes encore citées par ces pièces sont
 * anonymisées.
 */

export const DELETION_DELAY_DAYS = 30;

/** Tables gardées à l'effacement : comptabilité, obligations légales et historique de la plateforme. */
const KEPT_TABLES = new Set([
  "tenants",
  "businesses",
  "business_settings",
  "invoices",
  "invoice_counters",
  "quotes",
  "quote_counters",
  "payments",
  "refunds",
  "subscriptions",
  "orders",
  "sms_packs",
  "tenant_options",
  "launch_offer_claims",
  "referrals",
  "usage_counters",
  "audit_log",
]);

type Storage = { delete(key: string): Promise<void> };

/** Programme la suppression (nom du client retapé pour confirmer). */
export async function scheduleTenantDeletion(
  tx: Transaction,
  tenantId: string,
  input: { confirmName: string },
  now = new Date(),
) {
  const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
  if (!tenant || tenant.status === "deleted") throw new AppError("not_found");
  const typed = input.confirmName.trim().toLocaleLowerCase("fr");
  if (!typed || typed !== tenant.name.trim().toLocaleLowerCase("fr"))
    throw new AppError("invalid", "confirmName");
  // Abonnement payé par carte : il continuerait d'être prélevé. Résilier d'abord.
  const subscription = await getSubscription(tx, tenantId);
  if (subscription?.stripeSubscriptionId && isLive(subscription.status))
    throw new AppError("subscription_active");
  const scheduledFor = new Date(now.getTime() + DELETION_DELAY_DAYS * 24 * 60 * 60_000);
  await tx
    .update(tenants)
    .set({ status: "deleted", deletionScheduledAt: scheduledFor })
    .where(eq(tenants.id, tenantId));
  return { before: tenant.status, deletionScheduledAt: scheduledFor };
}

/** Annule une suppression programmée : le client revient suspendu (à remettre en ligne à la main). */
export async function cancelTenantDeletion(tx: Transaction, tenantId: string) {
  const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
  if (!tenant || tenant.status !== "deleted" || !tenant.deletionScheduledAt) throw new AppError("not_found");
  await tx
    .update(tenants)
    .set({ status: "suspended", deletionScheduledAt: null })
    .where(eq(tenants.id, tenantId));
  return { after: "suspended" as const };
}

/**
 * Efface les données d'un client supprimé (rôle plateforme). Les fichiers sont effacés
 * après coup par l'appelant (`files`), une fois la transaction validée.
 */
export async function eraseTenantData(
  tx: Transaction,
  tenantId: string,
  erasedName: string,
  now = new Date(),
) {
  const files: { media: string[]; documents: string[] } = { media: [], documents: [] };
  // Pièces comptables gardées (factures, avoirs, devis) : leurs PDF aussi.
  const keptDocuments = sql`(select ${invoices.documentId} from ${invoices} where ${invoices.tenantId} = ${tenantId} and ${invoices.documentId} is not null
    union select ${quotes.documentId} from ${quotes} where ${quotes.tenantId} = ${tenantId} and ${quotes.documentId} is not null)`;
  // Fichiers des documents, signatures et images : noms relevés avant d'effacer les fiches.
  const versions = await tx
    .delete(documentVersions)
    .where(
      and(
        eq(documentVersions.tenantId, tenantId),
        sql`${documentVersions.documentId} not in ${keptDocuments}`,
      ),
    )
    .returning({ key: documentVersions.storageKey });
  const signatures = await tx
    .select({ key: signatureSigners.signatureKey })
    .from(signatureSigners)
    .where(and(eq(signatureSigners.tenantId, tenantId), isNotNull(signatureSigners.signatureKey)));
  const documentImages = await tx
    .delete(documentAssets)
    .where(eq(documentAssets.tenantId, tenantId))
    .returning({ key: documentAssets.storageKey });
  await tx
    .delete(documents)
    .where(and(eq(documents.tenantId, tenantId), sql`${documents.id} not in ${keptDocuments}`));
  const photos = await tx
    .delete(assets)
    .where(eq(assets.tenantId, tenantId))
    .returning({ key: assets.storageKey });
  files.documents.push(
    ...versions.map((row) => row.key),
    ...signatures.map((row) => row.key!),
    ...documentImages.map((row) => row.key),
  );
  files.media.push(...photos.map((row) => row.key));

  // Le reste : chaque table du client, dans l'ordre que permettent les liens entre elles
  // (une fiche encore citée par une pièce gardée reste, et sera anonymisée).
  const tables = (
    (await tx.execute(
      sql`select table_name from information_schema.columns where table_schema = 'public' and column_name = 'tenant_id'`,
    )) as unknown as { table_name: string }[]
  )
    .map((row) => row.table_name)
    .filter((name) => !KEPT_TABLES.has(name));
  let remaining = tables;
  for (let pass = 0; pass < 10 && remaining.length > 0; pass += 1) {
    const blocked: string[] = [];
    for (const table of remaining) {
      try {
        await tx.transaction(async (savepoint) => {
          await savepoint.execute(sql`delete from ${sql.identifier(table)} where tenant_id = ${tenantId}`);
        });
      } catch {
        blocked.push(table);
      }
    }
    if (blocked.length === remaining.length) break;
    remaining = blocked;
  }
  // Clientes encore citées (paiements, factures) : anonymisées.
  const left = await tx.select({ id: customers.id }).from(customers).where(eq(customers.tenantId, tenantId));
  for (const customer of left) await anonymizeCustomer(tx, tenantId, customer.id, erasedName, now);
  // Adresse libérée : l'identifiant du site peut resservir à un autre client.
  await tx
    .update(tenants)
    .set({ slug: `supprime-${tenantId.slice(0, 8)}`, deletionScheduledAt: null })
    .where(eq(tenants.id, tenantId));
  return { files, blocked: remaining };
}

/** Tâche planifiée : efface les clients dont le délai de suppression est passé. */
export async function eraseDueTenants(
  platform: <T>(fn: (tx: Transaction) => Promise<T>) => Promise<T>,
  stores: { media: Storage; documents: Storage },
  erasedName: string,
  now = new Date(),
) {
  const due = await platform((tx) =>
    tx
      .select({ id: tenants.id })
      .from(tenants)
      .where(and(eq(tenants.status, "deleted"), lte(tenants.deletionScheduledAt, now))),
  );
  for (const { id } of due) {
    const { files } = await platform((tx) => eraseTenantData(tx, id, erasedName, now));
    // Un fichier qui ne s'efface pas n'est plus référencé : sans effet.
    for (const key of files.media) await stores.media.delete(key).catch(() => undefined);
    for (const key of files.documents) await stores.documents.delete(key).catch(() => undefined);
  }
  return due.length;
}
