import { and, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { CAMPAIGN_AUDIENCE } from "@/config/campaigns";
import type { Transaction } from "@/db/client";
import { customers, type CampaignAudience } from "@/db/schema";
import { hasMarketingConsent } from "@/modules/customers/consent";
import { customerActivity } from "@/modules/customers/customers";

/**
 * Destinataires d'une campagne e-mail : les clientes de l'entreprise qui ont une adresse e-mail,
 * ont accepté les offres sans s'être désinscrites depuis, ne sont pas bloquées ni anonymisées,
 * et appartiennent au groupe choisi (mêmes règles que la page « Clientes »). Une même adresse
 * portée par deux fiches ne reçoit qu'un e-mail.
 */

/** Fiche joignable par e-mail pour les offres. */
const reachable = (tenantId: string, businessId: string) =>
  and(
    eq(customers.tenantId, tenantId),
    eq(customers.businessId, businessId),
    isNull(customers.anonymizedAt),
    isNull(customers.blockedAt),
    sql`nullif(trim(${customers.email}), '') is not null`,
    hasMarketingConsent,
  );

function audienceSql(
  activity: ReturnType<typeof customerActivity>,
  audience: CampaignAudience,
): SQL | undefined {
  switch (audience.segment) {
    case "loyal":
      return activity.segments.loyal;
    case "new":
      return activity.segments.new;
    case "inactive":
      return activity.inactiveSinceMonths(audience.inactiveMonths ?? CAMPAIGN_AUDIENCE.defaultInactiveMonths);
    case "selected":
      // Clientes cochées dans la liste ; aucune cochée : personne.
      return audience.customerIds?.length ? inArray(customers.id, audience.customerIds) : sql`false`;
    default:
      return undefined;
  }
}

/** Nombre exact de destinataires d'un groupe, à cet instant. */
export async function countRecipients(
  tx: Transaction,
  tenantId: string,
  businessId: string,
  audience: CampaignAudience,
  now: Date,
) {
  const activity = customerActivity(tx, tenantId, { now });
  const [row] = await tx
    .select({ count: sql<number>`count(distinct lower(trim(${customers.email})))::int` })
    .from(customers)
    .leftJoin(activity.stats, eq(activity.stats.customerId, customers.id))
    .where(and(reachable(tenantId, businessId), audienceSql(activity, audience)));
  return row?.count ?? 0;
}

/**
 * Destinataires d'un groupe (une ligne par adresse), par prénom. `limit` pour un aperçu ;
 * sans limite pour l'envoi.
 */
export async function listRecipients(
  tx: Transaction,
  tenantId: string,
  businessId: string,
  audience: CampaignAudience,
  now: Date,
  limit?: number,
) {
  const activity = customerActivity(tx, tenantId, { now });
  const email = sql<string>`lower(trim(${customers.email}))`;
  const unique = tx
    .selectDistinctOn([email], {
      customerId: customers.id,
      firstName: customers.firstName,
      lastName: customers.lastName,
      email: sql<string>`${email}`.as("email"),
    })
    .from(customers)
    .leftJoin(activity.stats, eq(activity.stats.customerId, customers.id))
    .where(and(reachable(tenantId, businessId), audienceSql(activity, audience)))
    // Adresse partagée : la fiche la plus ancienne (son prénom est le plus sûr).
    .orderBy(email, customers.createdAt, customers.id)
    .as("unique_recipients");
  const query = tx
    .select()
    .from(unique)
    .orderBy(sql`lower(${unique.firstName})`, sql`lower(coalesce(${unique.lastName}, ''))`, unique.email);
  return limit ? query.limit(limit) : query;
}

/**
 * Nombre de destinataires de chaque groupe proposé dans l'éditeur (dont chaque choix de
 * « Pas revenues depuis X mois »), pour l'afficher à côté du choix pendant l'écriture.
 */
export async function audienceCounts(
  tx: Transaction,
  tenantId: string,
  businessId: string,
  now: Date,
  monthsChoices: readonly number[] = CAMPAIGN_AUDIENCE.inactiveMonthsChoices,
) {
  const activity = customerActivity(tx, tenantId, { now });
  const distinctWhere = (condition: SQL) =>
    sql<number>`count(distinct lower(trim(${customers.email}))) filter (where ${condition})::int`;
  const [row] = await tx
    .select({
      all: sql<number>`count(distinct lower(trim(${customers.email})))::int`,
      loyal: distinctWhere(activity.segments.loyal),
      new: distinctWhere(activity.segments.new),
      ...Object.fromEntries(
        monthsChoices.map((months) => [`m${months}`, distinctWhere(activity.inactiveSinceMonths(months))]),
      ),
    })
    .from(customers)
    .leftJoin(activity.stats, eq(activity.stats.customerId, customers.id))
    .where(reachable(tenantId, businessId));
  const counts = row as Record<string, number>;
  return {
    all: counts.all ?? 0,
    loyal: counts.loyal ?? 0,
    new: counts.new ?? 0,
    inactive: Object.fromEntries(
      monthsChoices.map((months) => [months, counts[`m${months}`] ?? 0]),
    ) as Record<number, number>,
  };
}

export type AudienceCounts = Awaited<ReturnType<typeof audienceCounts>>;
