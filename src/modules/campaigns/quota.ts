import { and, eq, inArray, sql } from "drizzle-orm";
import { CAMPAIGN_SENDING } from "@/config/campaigns";
import type { Transaction } from "@/db/client";
import { campaignRecipients, campaigns, tenants, usageCounters } from "@/db/schema";
import { localToUtc, utcToLocal } from "@/modules/booking/time";
import { queueMessage } from "@/modules/messages/queue";
import { getPlatformSettings } from "@/modules/settings";
import { currentPeriod } from "@/modules/tenants/queries";

/**
 * Plafonds des campagnes e-mail (réglés dans l'admin) :
 * - par client et par mois (`campaign_monthly_cap`) : au-delà, la suite part le mois suivant ;
 * - pour toute la plateforme et par jour (`campaign_daily_cap`) : au-delà, le lendemain ;
 * - alerte aux administratrices à `brevo_warning_percent` % du forfait Brevo du mois.
 * Une campagne trop grosse n'est jamais coupée : la gérante accepte qu'elle soit étalée.
 */

/** Premier jour du mois suivant (AAAA-MM-01), d'après un mois AAAA-MM. */
function nextPeriodStart(period: string) {
  const [year, month] = period.split("-").map(Number);
  return month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;
}

/** Début du jour en cours pour le plafond quotidien de la plateforme. */
function startOfDay(now: Date) {
  const zone = CAMPAIGN_SENDING.dayTimezone;
  return localToUtc(utcToLocal(now, zone).date, "00:00", zone);
}

/** E-mails de campagne envoyés ce mois-ci par un client, son plafond, et ce qui est déjà prévu. */
export async function tenantAllowance(tx: Transaction, tenantId: string, now: Date) {
  const [tenant] = await tx
    .select({ timezone: tenants.timezone })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  const period = currentPeriod(tenant?.timezone ?? CAMPAIGN_SENDING.dayTimezone, now);
  const { campaign_monthly_cap: cap } = await getPlatformSettings(tx, ["campaign_monthly_cap"]);
  const [counter] = await tx
    .select({ used: usageCounters.campaignEmailsSent })
    .from(usageCounters)
    .where(and(eq(usageCounters.tenantId, tenantId), eq(usageCounters.period, period)));
  const used = counter?.used ?? 0;
  // Déjà prévu : adresses pas encore parties des campagnes en cours, et campagnes programmées.
  const [pending] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(campaignRecipients)
    .innerJoin(campaigns, eq(campaigns.id, campaignRecipients.campaignId))
    .where(
      and(
        eq(campaignRecipients.tenantId, tenantId),
        eq(campaigns.status, "sending"),
        inArray(campaignRecipients.status, ["pending", "sending"]),
      ),
    );
  const [scheduled] = await tx
    .select({ count: sql<number>`coalesce(sum(${campaigns.recipientsCount}), 0)::int` })
    .from(campaigns)
    .where(and(eq(campaigns.tenantId, tenantId), eq(campaigns.status, "scheduled")));
  const reserved = (pending?.count ?? 0) + (scheduled?.count ?? 0);
  return {
    cap: Number(cap),
    used,
    reserved,
    /** Ce qui peut encore partir ce mois-ci (envoi en cours compris). */
    remainingToSend: Math.max(0, Number(cap) - used),
    /** Ce qui reste pour une nouvelle campagne, une fois les envois prévus comptés. */
    remaining: Math.max(0, Number(cap) - used - reserved),
    period,
    nextPeriodStart: nextPeriodStart(period),
  };
}

/** E-mails de campagne partis aujourd'hui sur toute la plateforme, et le plafond du jour. */
export async function platformDailyAllowance(tx: Transaction, now: Date) {
  const { campaign_daily_cap: cap } = await getPlatformSettings(tx, ["campaign_daily_cap"]);
  // Fonction sûre : compte toute la plateforme, même depuis l'espace d'une gérante (RLS).
  const result = await tx.execute<{ count: number }>(
    sql`SELECT app_campaign_emails_since(${startOfDay(now).toISOString()}::timestamptz) AS count`,
  );
  const sentToday = Number(result[0]?.count ?? 0);
  return { cap: Number(cap), sentToday, remaining: Math.max(0, Number(cap) - sentToday) };
}

/**
 * Comment partira une campagne de `count` e-mails : combien ce mois-ci, combien au début du
 * mois suivant (plafond du client), et en combien de jours environ (plafond de la plateforme).
 * `needsSpread` : la gérante doit accepter que l'envoi soit étalé.
 */
export async function campaignSendPlan(
  tx: Transaction,
  tenantId: string,
  count: number,
  sendNow: boolean,
  now: Date,
) {
  const allowance = await tenantAllowance(tx, tenantId, now);
  const daily = await platformDailyAllowance(tx, now);
  const thisMonth = Math.min(count, allowance.remaining);
  const nextMonth = count - thisMonth;
  const firstDay = sendNow ? Math.min(daily.remaining, thisMonth) : Math.min(daily.cap, thisMonth);
  const days = thisMonth <= firstDay ? 1 : 1 + Math.ceil((thisMonth - firstDay) / Math.max(1, daily.cap));
  return {
    count,
    thisMonth,
    nextMonth,
    days,
    nextPeriodStart: allowance.nextPeriodStart,
    cap: allowance.cap,
    remaining: allowance.remaining,
    needsSpread: nextMonth > 0 || days > 1,
  };
}

export type CampaignSendPlan = Awaited<ReturnType<typeof campaignSendPlan>>;

/** Compte les e-mails de campagne envoyés (mois du client), pour le plafond et l'admin. */
export async function countCampaignEmails(tx: Transaction, sentByTenant: Map<string, number>, now: Date) {
  for (const [tenantId, count] of sentByTenant) {
    if (count <= 0) continue;
    const [tenant] = await tx
      .select({ timezone: tenants.timezone })
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    if (!tenant) continue;
    await tx
      .insert(usageCounters)
      .values({ tenantId, period: currentPeriod(tenant.timezone, now), campaignEmailsSent: count })
      .onConflictDoUpdate({
        target: [usageCounters.tenantId, usageCounters.period],
        set: { campaignEmailsSent: sql`${usageCounters.campaignEmailsSent} + ${count}`, updatedAt: now },
      });
  }
}

/** E-mails envoyés ce mois-ci sur toute la plateforme (rendez-vous, rappels… et campagnes). */
export async function platformEmailsThisMonth(tx: Transaction, now: Date) {
  const period = currentPeriod(CAMPAIGN_SENDING.dayTimezone, now);
  const [row] = await tx
    .select({
      messages: sql<number>`coalesce(sum(${usageCounters.emailsSent}), 0)::int`,
      campaigns: sql<number>`coalesce(sum(${usageCounters.campaignEmailsSent}), 0)::int`,
    })
    .from(usageCounters)
    .where(eq(usageCounters.period, period));
  const { brevo_monthly_emails: plan, brevo_warning_percent: percent } = await getPlatformSettings(tx, [
    "brevo_monthly_emails",
    "brevo_warning_percent",
  ]);
  const messages = row?.messages ?? 0;
  const campaignEmails = row?.campaigns ?? 0;
  const total = messages + campaignEmails;
  return {
    period,
    messages,
    campaigns: campaignEmails,
    total,
    plan: Number(plan),
    warningPercent: Number(percent),
    percent: Number(plan) > 0 ? Math.round((total / Number(plan)) * 100) : null,
  };
}

/**
 * Forfait Brevo presque épuisé : e-mail et notification aux administratrices, une fois par mois
 * (sans forfait renseigné dans l'admin, pas d'alerte).
 */
export async function queueEmailQuotaAlert(tx: Transaction, now: Date) {
  const usage = await platformEmailsThisMonth(tx, now);
  if (usage.percent === null || usage.percent < usage.warningPercent) return false;
  await queueMessage(tx, {
    tenantId: null,
    template: "admin.email_quota",
    data: { total: usage.total, plan: usage.plan, percent: usage.percent, campaigns: usage.campaigns },
    dedupeKey: `admin.email_quota:${usage.period}`,
  });
  return true;
}
