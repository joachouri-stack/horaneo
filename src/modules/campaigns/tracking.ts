import { and, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { CAMPAIGN_SAFETY, CAMPAIGN_SENDING } from "@/config/campaigns";
import type { Transaction } from "@/db/client";
import { campaignRecipients, campaigns, tenants } from "@/db/schema";
import { utcToLocal } from "@/modules/booking/time";
import { AppError } from "@/modules/errors";
import { queueMessage } from "@/modules/messages/queue";
import { getPlatformSetting } from "@/modules/settings";
import { assertCampaignsIncluded, getCampaign } from "./campaigns";

/**
 * Suivi des campagnes : résultats de chaque envoi, duplication, nombre de campagnes par jour,
 * et protection de la réputation des envois (suspension en cas de plaintes ou d'adresses
 * invalides trop nombreuses, levée par l'administratrice).
 */

export type CampaignStats = {
  recipients: number;
  sent: number;
  delivered: number;
  /** Estimation : certaines messageries ouvrent les e-mails d'elles-mêmes, d'autres masquent l'ouverture. */
  opened: number;
  clicked: number;
  unsubscribed: number;
  bounced: number;
  complained: number;
};

const EMPTY: CampaignStats = {
  recipients: 0,
  sent: 0,
  delivered: 0,
  opened: 0,
  clicked: 0,
  unsubscribed: 0,
  bounced: 0,
  complained: 0,
};

/** Résultats de plusieurs campagnes (destinataires figés au départ de l'envoi). */
export async function campaignStats(tx: Transaction, campaignIds: string[]) {
  const stats = new Map<string, CampaignStats>();
  if (campaignIds.length === 0) return stats;
  const rows = await tx
    .select({
      campaignId: campaignRecipients.campaignId,
      recipients: sql<number>`count(*)::int`,
      sent: sql<number>`count(${campaignRecipients.sentAt})::int`,
      delivered: sql<number>`count(${campaignRecipients.deliveredAt})::int`,
      opened: sql<number>`count(${campaignRecipients.openedAt})::int`,
      clicked: sql<number>`count(${campaignRecipients.clickedAt})::int`,
      unsubscribed: sql<number>`count(*) filter (where ${campaignRecipients.status} = 'unsubscribed')::int`,
      bounced: sql<number>`count(*) filter (where ${campaignRecipients.status} = 'bounced')::int`,
      complained: sql<number>`count(*) filter (where ${campaignRecipients.status} = 'complained')::int`,
    })
    .from(campaignRecipients)
    .where(inArray(campaignRecipients.campaignId, campaignIds))
    .groupBy(campaignRecipients.campaignId);
  for (const id of campaignIds) stats.set(id, { ...EMPTY });
  for (const { campaignId, ...row } of rows) stats.set(campaignId, row);
  return stats;
}

/** Pourcentage arrondi à une décimale (0 sans envoi). */
export function rate(part: number, total: number) {
  return total > 0 ? Math.round((part / total) * 1000) / 10 : 0;
}

/** Nouveau brouillon reprenant l'objet, le contenu et les destinataires d'une campagne. */
export async function duplicateCampaign(
  tx: Transaction,
  tenantId: string,
  campaignId: string,
  userId?: string | null,
) {
  await assertCampaignsIncluded(tx, tenantId);
  const source = await getCampaign(tx, tenantId, campaignId);
  if (!source) throw new AppError("not_found");
  const [copy] = await tx
    .insert(campaigns)
    .values({
      tenantId,
      businessId: source.businessId,
      channel: source.channel,
      subject: source.subject,
      content: source.content,
      audience: source.audience,
      createdBy: userId ?? null,
    })
    .returning();
  return copy;
}

// ─── Suspension ───────────────────────────────────────────────────────────────

/** Campagnes de l'établissement suspendues ? (date et raison, sinon null) */
export async function campaignsSuspension(tx: Transaction, tenantId: string) {
  const [row] = await tx
    .select({ at: tenants.campaignsSuspendedAt, reason: tenants.campaignsSuspendedReason })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  return row?.at ? { at: row.at, reason: row.reason ?? "admin" } : null;
}

/** Refuse une nouvelle campagne quand les campagnes de l'établissement sont suspendues. */
export async function assertCampaignsNotSuspended(tx: Transaction, tenantId: string) {
  if (await campaignsSuspension(tx, tenantId)) throw new AppError("campaigns_suspended");
}

/**
 * Suspend les campagnes d'un établissement (rôle plateforme) : les envois en cours s'arrêtent
 * au prochain passage, les campagnes programmées attendent, aucune nouvelle ne part.
 */
export async function suspendCampaigns(
  tx: Transaction,
  tenantId: string,
  reason: "complaints" | "bounces" | "admin",
  now = new Date(),
) {
  const updated = await tx
    .update(tenants)
    .set({ campaignsSuspendedAt: now, campaignsSuspendedReason: reason })
    .where(and(eq(tenants.id, tenantId), isNull(tenants.campaignsSuspendedAt)))
    .returning({ id: tenants.id });
  return updated.length > 0;
}

/** Lève la suspension (rôle plateforme) : les envois reprennent au prochain passage. */
export async function resumeCampaigns(tx: Transaction, tenantId: string) {
  await tx
    .update(tenants)
    .set({ campaignsSuspendedAt: null, campaignsSuspendedReason: null })
    .where(eq(tenants.id, tenantId));
}

/**
 * Arrête définitivement une campagne en cours ou programmée (rôle plateforme) : les e-mails
 * pas encore partis ne partiront pas.
 */
export async function stopCampaign(tx: Transaction, tenantId: string, campaignId: string, now = new Date()) {
  const [stopped] = await tx
    .update(campaigns)
    .set({ status: "cancelled", sentAt: now })
    .where(
      and(
        eq(campaigns.tenantId, tenantId),
        eq(campaigns.id, campaignId),
        inArray(campaigns.status, ["scheduled", "sending"]),
      ),
    )
    .returning({ id: campaigns.id });
  if (!stopped) throw new AppError("not_found");
  await tx
    .update(campaignRecipients)
    .set({ status: "skipped", error: "stopped" })
    .where(and(eq(campaignRecipients.campaignId, campaignId), eq(campaignRecipients.status, "pending")));
}

/** SQL : campagnes d'un établissement non suspendu (pour la tâche planifiée). */
export const notSuspended = sql`not exists (select 1 from ${tenants} where ${tenants.id} = ${campaigns.tenantId} and ${tenants.campaignsSuspendedAt} is not null)`;

// ─── Nombre de campagnes par jour ────────────────────────────────────────────

/**
 * Au plus `campaign_max_per_day` campagnes par établissement le même jour (jour de départ,
 * dans le fuseau de l'établissement), pour ne pas lasser les clientes.
 */
export async function assertDailyCampaignLimit(tx: Transaction, tenantId: string, sendAt: Date) {
  const max = Number(await getPlatformSetting(tx, "campaign_max_per_day"));
  const [tenant] = await tx
    .select({ timezone: tenants.timezone })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  const zone = tenant?.timezone ?? CAMPAIGN_SENDING.dayTimezone;
  const day = utcToLocal(sendAt, zone).date;
  const around = 36 * 60 * 60 * 1000;
  const start = sql`coalesce(${campaigns.startedAt}, ${campaigns.scheduledAt})`;
  const rows = await tx
    .select({ at: sql<Date>`${start}` })
    .from(campaigns)
    .where(
      and(
        eq(campaigns.tenantId, tenantId),
        inArray(campaigns.status, ["scheduled", "sending", "sent"]),
        sql`${start} between ${new Date(sendAt.getTime() - around).toISOString()}::timestamptz and ${new Date(sendAt.getTime() + around).toISOString()}::timestamptz`,
      ),
    );
  const sameDay = rows.filter((row) => utcToLocal(new Date(row.at), zone).date === day).length;
  if (sameDay >= max) throw new AppError("campaign_daily_limit");
}

// ─── Réputation des envois ───────────────────────────────────────────────────

/**
 * Passage de la tâche planifiée : une campagne dont les plaintes ou les adresses invalides
 * dépassent les seuils suspend les campagnes de son établissement, et les administratrices
 * sont alertées (une fois par campagne : une suspension levée ne revient pas pour elle).
 */
export async function checkCampaignHealth(tx: Transaction, now: Date) {
  const since = new Date(now.getTime() - CAMPAIGN_SAFETY.watchDays * 24 * 60 * 60 * 1000);
  const rows = await tx
    .select({
      id: campaigns.id,
      tenantId: campaigns.tenantId,
      sent: sql<number>`count(${campaignRecipients.sentAt})::int`,
      bounced: sql<number>`count(*) filter (where ${campaignRecipients.status} = 'bounced')::int`,
      complained: sql<number>`count(*) filter (where ${campaignRecipients.status} = 'complained')::int`,
    })
    .from(campaigns)
    .innerJoin(campaignRecipients, eq(campaignRecipients.campaignId, campaigns.id))
    .where(
      and(
        isNull(campaigns.flaggedAt),
        or(eq(campaigns.status, "sending"), and(eq(campaigns.status, "sent"), gte(campaigns.sentAt, since))),
      ),
    )
    .groupBy(campaigns.id, campaigns.tenantId);
  const flagged: { id: string; tenantId: string; reason: "complaints" | "bounces" }[] = [];
  for (const row of rows) {
    if (row.sent < CAMPAIGN_SAFETY.minSent) continue;
    const complaints = (row.complained / row.sent) * 100;
    const bounces = (row.bounced / row.sent) * 100;
    const reason =
      complaints > CAMPAIGN_SAFETY.maxComplaintPercent
        ? "complaints"
        : bounces > CAMPAIGN_SAFETY.maxBouncePercent
          ? "bounces"
          : null;
    if (!reason) continue;
    await tx.update(campaigns).set({ flaggedAt: now }).where(eq(campaigns.id, row.id));
    await suspendCampaigns(tx, row.tenantId, reason, now);
    await queueMessage(tx, {
      tenantId: row.tenantId,
      template: "admin.campaign_suspended",
      data: {
        campaignId: row.id,
        reason,
        sent: row.sent,
        complaints: rate(row.complained, row.sent),
        bounces: rate(row.bounced, row.sent),
      },
      dedupeKey: `admin.campaign_suspended:${row.id}`,
    });
    flagged.push({ id: row.id, tenantId: row.tenantId, reason });
  }
  return flagged;
}

// ─── Vue admin ───────────────────────────────────────────────────────────────

/** Campagnes de toute la plateforme (rôle plateforme), les plus récentes d'abord. */
export async function adminCampaigns(tx: Transaction, limit: number = CAMPAIGN_SAFETY.adminListLimit) {
  const rows = await tx
    .select({
      id: campaigns.id,
      tenantId: campaigns.tenantId,
      tenantName: tenants.name,
      suspendedAt: tenants.campaignsSuspendedAt,
      subject: campaigns.subject,
      status: campaigns.status,
      startedAt: campaigns.startedAt,
      scheduledAt: campaigns.scheduledAt,
      sentAt: campaigns.sentAt,
      flaggedAt: campaigns.flaggedAt,
      recipientsCount: campaigns.recipientsCount,
    })
    .from(campaigns)
    .innerJoin(tenants, eq(tenants.id, campaigns.tenantId))
    .where(inArray(campaigns.status, ["scheduled", "sending", "sent", "cancelled"]))
    .orderBy(desc(sql`coalesce(${campaigns.startedAt}, ${campaigns.scheduledAt})`), desc(campaigns.id))
    .limit(limit);
  const stats = await campaignStats(
    tx,
    rows.map((row) => row.id),
  );
  return rows.map((row) => ({ ...row, stats: stats.get(row.id) ?? { ...EMPTY } }));
}

/** Établissements dont les campagnes sont suspendues (rôle plateforme). */
export async function suspendedTenants(tx: Transaction) {
  return tx
    .select({
      id: tenants.id,
      name: tenants.name,
      at: tenants.campaignsSuspendedAt,
      reason: tenants.campaignsSuspendedReason,
    })
    .from(tenants)
    .where(isNotNull(tenants.campaignsSuspendedAt))
    .orderBy(desc(tenants.campaignsSuspendedAt));
}
