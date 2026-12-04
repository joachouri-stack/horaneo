import { and, asc, eq, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { CAMPAIGN_SENDING } from "@/config/campaigns";
import type { Transaction } from "@/db/client";
import {
  businesses,
  campaignRecipients,
  campaigns,
  customers,
  memberships,
  tenants,
  users,
} from "@/db/schema";
import { localToUtc } from "@/modules/booking/time";
import { setMarketingConsent } from "@/modules/customers/consent";
import { unsubscribeUrls } from "@/modules/customers/unsubscribe";
import { AppError } from "@/modules/errors";
import type { PlatformRunner } from "@/modules/messages/dispatch";
import { prepareCampaignEmail, type RenderOptions } from "@/modules/messages/render";
import type { MessageSenders } from "@/modules/messages/senders";
import { getTenantPlan } from "@/modules/quotas";
import { assertCampaignsIncluded, getCampaign } from "./campaigns";
import {
  campaignSendPlan,
  countCampaignEmails,
  platformDailyAllowance,
  queueEmailQuotaAlert,
  tenantAllowance,
} from "./quota";
import { countRecipients, listRecipients } from "./recipients";
import {
  assertCampaignsNotSuspended,
  assertDailyCampaignLimit,
  checkCampaignHealth,
  notSuspended,
} from "./tracking";

/**
 * Envoi d'une campagne e-mail :
 * 1. la gérante confirme « Envoyer à 412 clientes ? » (tout de suite ou à une date choisie) ;
 * 2. à l'heure dite, la tâche planifiée fige la liste des destinataires (une ligne par adresse) ;
 * 3. elle envoie ensuite les e-mails par lots, au rythme réglé dans la configuration, chacun au
 *    nom de l'établissement, réponses à la gérante, lien de désinscription personnel ;
 * 4. les retours de la messagerie (adresse invalide, plainte, désinscription) retirent la cliente
 *    des envois suivants.
 * Chaque adresse est réservée avant l'appel au service d'envoi : un envoi interrompu reprend
 * sans jamais envoyer deux fois le même e-mail.
 */

export const scheduleCampaignInput = z.object({
  when: z.enum(["now", "later"]),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .or(z.literal("")),
  time: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .optional()
    .or(z.literal("")),
  /** Nombre affiché à la gérante au moment de confirmer. */
  expected: z.coerce.number().int().min(0),
  /** La gérante accepte que l'envoi soit étalé (plafond du mois ou de la journée dépassé). */
  spread: z.boolean().default(false),
});

/** Confirme l'envoi d'un brouillon : tout de suite (prochain passage de la tâche) ou programmé. */
export async function scheduleCampaign(
  tx: Transaction,
  tenantId: string,
  campaignId: string,
  raw: z.input<typeof scheduleCampaignInput>,
  userId: string | null,
  now = new Date(),
) {
  await assertCampaignsIncluded(tx, tenantId);
  const input = scheduleCampaignInput.parse(raw);
  const campaign = await getCampaign(tx, tenantId, campaignId);
  if (!campaign) throw new AppError("not_found");
  if (campaign.status !== "draft") throw new AppError("campaign_not_draft");
  if (!campaign.subject.trim() || !campaign.content.body?.trim()) throw new AppError("invalid", "subject");
  await assertCampaignsNotSuspended(tx, tenantId);

  let sendAt = now;
  if (input.when === "later") {
    if (!input.date || !input.time) throw new AppError("invalid", "date");
    const [tenant] = await tx
      .select({ timezone: tenants.timezone })
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    sendAt = localToUtc(input.date, input.time, tenant?.timezone ?? "UTC");
    if (sendAt.getTime() <= now.getTime()) throw new AppError("campaign_date_past", "date");
    if (sendAt.getTime() > now.getTime() + CAMPAIGN_SENDING.maxScheduleDays * 24 * 60 * 60 * 1000)
      throw new AppError("campaign_date_far", "date");
  }

  // Pas plus de campagnes le même jour que ce que prévoient les réglages.
  await assertDailyCampaignLimit(tx, tenantId, sendAt);
  const count = await countRecipients(tx, tenantId, campaign.businessId, campaign.audience, now);
  if (count === 0) throw new AppError("campaign_no_recipients");
  // Le nombre a changé depuis l'affichage (désinscription, nouvelle cliente) : on le redit.
  if (count !== input.expected) throw new AppError("campaign_count_changed");
  // Plus que le plafond du mois ou de la journée : envoi étalé, seulement si la gérante l'accepte.
  const plan = await campaignSendPlan(tx, tenantId, count, input.when === "now", now);
  if (plan.needsSpread && !input.spread) throw new AppError("campaign_over_cap");

  const [updated] = await tx
    .update(campaigns)
    .set({ status: "scheduled", scheduledAt: sendAt, scheduledBy: userId, recipientsCount: count })
    .where(and(eq(campaigns.tenantId, tenantId), eq(campaigns.id, campaignId), eq(campaigns.status, "draft")))
    .returning();
  if (!updated) throw new AppError("campaign_not_draft");
  return { count, sendAt, plan };
}

/**
 * Annule un envoi programmé : la campagne redevient un brouillon. Une campagne partie (envoi
 * commencé ou terminé) ne s'annule plus.
 */
export async function cancelScheduledCampaign(tx: Transaction, tenantId: string, campaignId: string) {
  const [updated] = await tx
    .update(campaigns)
    .set({ status: "draft", scheduledAt: null, scheduledBy: null })
    .where(
      and(eq(campaigns.tenantId, tenantId), eq(campaigns.id, campaignId), eq(campaigns.status, "scheduled")),
    )
    .returning({ id: campaigns.id });
  if (updated) return;
  const campaign = await getCampaign(tx, tenantId, campaignId);
  if (!campaign) throw new AppError("not_found");
  throw new AppError("campaign_already_started");
}

/** Avancement d'une campagne : adresses par état. */
export async function campaignProgress(tx: Transaction, tenantId: string, campaignId: string) {
  const rows = await tx
    .select({ status: campaignRecipients.status, count: sql<number>`count(*)::int` })
    .from(campaignRecipients)
    .where(and(eq(campaignRecipients.tenantId, tenantId), eq(campaignRecipients.campaignId, campaignId)))
    .groupBy(campaignRecipients.status);
  const by = Object.fromEntries(rows.map((row) => [row.status, row.count])) as Partial<
    Record<(typeof rows)[number]["status"], number>
  >;
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  const waiting = (by.pending ?? 0) + (by.sending ?? 0);
  return { total, waiting, done: total - waiting, ...by };
}

// ─── Tâche planifiée ──────────────────────────────────────────────────────────

/** Adresses réservées depuis trop longtemps (envoi interrompu) : en échec, jamais renvoyées. */
async function failStaleClaims(tx: Transaction, now: Date) {
  const before = new Date(now.getTime() - CAMPAIGN_SENDING.staleClaimMinutes * 60 * 1000);
  const rows = await tx
    .update(campaignRecipients)
    .set({ status: "failed", error: "interrupted" })
    .where(and(eq(campaignRecipients.status, "sending"), lt(campaignRecipients.claimedAt, before)))
    .returning({ id: campaignRecipients.id });
  return rows.length;
}

/** Campagnes arrivées à l'heure : liste des destinataires figée, envoi commencé. */
async function startDueCampaigns(tx: Transaction, now: Date) {
  const due = await tx
    .select()
    .from(campaigns)
    // Campagnes suspendues (plaintes, adresses invalides) : elles attendent la levée.
    .where(and(eq(campaigns.status, "scheduled"), lte(campaigns.scheduledAt, now), notSuspended))
    .orderBy(asc(campaigns.scheduledAt))
    .limit(10)
    .for("update", { skipLocked: true });
  let started = 0;
  for (const campaign of due) {
    // Pack changé entre-temps : la campagne redevient un brouillon, rien ne part.
    const { features } = await getTenantPlan(tx, campaign.tenantId);
    if (!features.emailCampaigns) {
      await tx
        .update(campaigns)
        .set({ status: "draft", scheduledAt: null })
        .where(eq(campaigns.id, campaign.id));
      continue;
    }
    const rows = await listRecipients(tx, campaign.tenantId, campaign.businessId, campaign.audience, now);
    for (let index = 0; index < rows.length; index += 1000) {
      await tx
        .insert(campaignRecipients)
        .values(
          rows.slice(index, index + 1000).map((row) => ({
            tenantId: campaign.tenantId,
            businessId: campaign.businessId,
            campaignId: campaign.id,
            customerId: row.customerId,
            email: row.email,
            firstName: row.firstName,
          })),
        )
        .onConflictDoNothing();
    }
    const [{ count }] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(campaignRecipients)
      .where(eq(campaignRecipients.campaignId, campaign.id));
    await tx
      .update(campaigns)
      .set({ status: "sending", startedAt: now, recipientsCount: count })
      .where(eq(campaigns.id, campaign.id));
    started += 1;
  }
  return started;
}

/** Réserve un lot d'adresses à envoyer (jamais deux fois la même, même avec deux tâches). */
async function claimRecipients(tx: Transaction, campaignId: string, limit: number, now: Date) {
  const ids = await tx
    .select({ id: campaignRecipients.id })
    .from(campaignRecipients)
    .where(and(eq(campaignRecipients.campaignId, campaignId), eq(campaignRecipients.status, "pending")))
    .orderBy(asc(campaignRecipients.id))
    .limit(limit)
    .for("update", { of: campaignRecipients, skipLocked: true });
  if (ids.length === 0) return [];
  return tx
    .update(campaignRecipients)
    .set({ status: "sending", claimedAt: now, attempts: sql`${campaignRecipients.attempts} + 1` })
    .where(
      inArray(
        campaignRecipients.id,
        ids.map((row) => row.id),
      ),
    )
    .returning();
}

type Claimed = Awaited<ReturnType<typeof claimRecipients>>[number];
type Outcome =
  | { id: string; status: "sent"; messageId: string | null }
  | { id: string; status: "skipped" | "failed"; error: string }
  | { id: string; status: "pending"; error: string };

/** Adresse des réponses : celle de l'établissement, sinon celle de la gérante. */
async function replyToOf(tx: Transaction, tenantEmail: string | null, businessId: string) {
  if (tenantEmail) return tenantEmail;
  const [owner] = await tx
    .select({ email: users.email })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .innerJoin(businesses, eq(businesses.id, memberships.businessId))
    .where(and(eq(memberships.businessId, businessId), eq(memberships.role, "owner")))
    .orderBy(asc(memberships.createdAt))
    .limit(1);
  return owner?.email ?? null;
}

/** Envoie les adresses réservées d'une même campagne. */
async function sendGroup(
  platform: PlatformRunner,
  senders: MessageSenders,
  options: RenderOptions,
  campaignId: string,
  group: Claimed[],
): Promise<Outcome[]> {
  const prepared = await platform(async (tx) => {
    const [campaign] = await tx.select().from(campaigns).where(eq(campaigns.id, campaignId));
    if (!campaign) return null;
    const email = await prepareCampaignEmail(tx, campaign.tenantId, campaign, options);
    if (!email) return null;
    const replyTo = await replyToOf(tx, email.tenant.email, campaign.businessId);
    // Accord vérifié une dernière fois : désinscrite, bloquée ou effacée depuis le départ → écartée.
    const customerIds = group.map((row) => row.customerId).filter((id): id is string => Boolean(id));
    const allowed = customerIds.length
      ? await tx
          .select({ id: customers.id, email: sql<string>`lower(trim(${customers.email}))` })
          .from(customers)
          .where(
            and(
              eq(customers.tenantId, campaign.tenantId),
              inArray(customers.id, customerIds),
              eq(customers.emailConsent, true),
              isNull(customers.marketingOptOutAt),
              isNull(customers.blockedAt),
              isNull(customers.anonymizedAt),
            ),
          )
      : [];
    return { campaign, email, replyTo, allowed: new Map(allowed.map((row) => [row.id, row.email])) };
  });
  if (!prepared) return group.map((row) => ({ id: row.id, status: "failed", error: "no_campaign" }));
  const { campaign, email, replyTo, allowed } = prepared;
  const siteUrl = email.tenant.siteUrl ?? options.appUrl;

  const sendOne = async (row: Claimed): Promise<Outcome> => {
    if (!row.customerId || allowed.get(row.customerId) !== row.email)
      return { id: row.id, status: "skipped", error: "no_consent" };
    const unsubscribe = unsubscribeUrls(siteUrl, {
      businessId: campaign.businessId,
      customerId: row.customerId,
    });
    const message = email.render({ firstName: row.firstName, unsubscribe });
    try {
      const result = await senders.email({
        to: [row.email],
        subject: message.subject,
        html: message.html,
        text: message.text,
        fromName: email.tenant.name,
        replyTo,
        unsubscribeUrl: unsubscribe.oneClick,
        tags: [`campaign:${campaign.id}`, `recipient:${row.id}`],
      });
      return { id: row.id, status: "sent", messageId: result.id };
    } catch (error) {
      const reason = error instanceof Error ? error.message.slice(0, 500) : "error";
      return row.attempts >= CAMPAIGN_SENDING.maxAttempts
        ? { id: row.id, status: "failed", error: reason }
        : { id: row.id, status: "pending", error: reason };
    }
  };

  // Quelques appels à la fois : le service d'envoi n'est pas submergé.
  const outcomes: Outcome[] = [];
  for (let index = 0; index < group.length; index += CAMPAIGN_SENDING.concurrency) {
    outcomes.push(
      ...(await Promise.all(group.slice(index, index + CAMPAIGN_SENDING.concurrency).map(sendOne))),
    );
  }
  return outcomes;
}

async function saveOutcomes(tx: Transaction, outcomes: Outcome[], now: Date) {
  for (const outcome of outcomes) {
    await tx
      .update(campaignRecipients)
      .set(
        outcome.status === "sent"
          ? { status: "sent", sentAt: now, providerMessageId: outcome.messageId, error: null }
          : { status: outcome.status, error: outcome.error },
      )
      .where(and(eq(campaignRecipients.id, outcome.id), eq(campaignRecipients.status, "sending")));
  }
}

/** Campagnes dont toutes les adresses ont été traitées : envoyées. */
async function finishCampaigns(tx: Transaction, now: Date) {
  const rows = await tx
    .update(campaigns)
    .set({ status: "sent", sentAt: now })
    .where(
      and(
        eq(campaigns.status, "sending"),
        sql`not exists (select 1 from ${campaignRecipients} where ${campaignRecipients.campaignId} = ${campaigns.id} and ${campaignRecipients.status} in ('pending', 'sending'))`,
      ),
    )
    .returning({ id: campaigns.id });
  return rows.length;
}

/**
 * Passage de la tâche planifiée : reprend les envois interrompus, démarre les campagnes à
 * l'heure, envoie jusqu'à `perTick` e-mails, puis clôt les campagnes terminées.
 */
export async function runCampaigns(
  platform: PlatformRunner,
  senders: MessageSenders,
  options: RenderOptions,
  limits: { perTick?: number; batch?: number } = {},
) {
  const now = options.now;
  const perTick = limits.perTick ?? CAMPAIGN_SENDING.perTick;
  const batch = Math.min(limits.batch ?? 100, perTick);
  const interrupted = await platform((tx) => failStaleClaims(tx, now));
  const started = await platform((tx) => startDueCampaigns(tx, now));
  const result = { interrupted, started, sent: 0, skipped: 0, failed: 0, retried: 0, finished: 0 };
  // Plafond de la plateforme pour la journée : au-delà, la suite part le lendemain.
  const daily = await platform((tx) => platformDailyAllowance(tx, now));
  let budget = Math.min(perTick, daily.remaining);
  // Campagnes en cours, les plus anciennes d'abord.
  const active = await platform((tx) =>
    tx
      .select({ id: campaigns.id, tenantId: campaigns.tenantId })
      .from(campaigns)
      .where(and(eq(campaigns.status, "sending"), notSuspended))
      .orderBy(asc(campaigns.startedAt), asc(campaigns.id)),
  );
  // Plafond du mois de chaque client : au-delà, la suite part le mois suivant.
  const remaining = new Map<string, number>();
  let transient = false;
  for (const campaign of active) {
    if (budget <= 0 || transient) break;
    if (!remaining.has(campaign.tenantId))
      remaining.set(
        campaign.tenantId,
        (await platform((tx) => tenantAllowance(tx, campaign.tenantId, now))).remainingToSend,
      );
    while (budget > 0) {
      const allowance = remaining.get(campaign.tenantId) ?? 0;
      const size = Math.min(batch, budget, allowance);
      if (size <= 0) break;
      const claimed = await platform((tx) => claimRecipients(tx, campaign.id, size, now));
      if (claimed.length === 0) break;
      budget -= claimed.length;
      const outcomes = await sendGroup(platform, senders, options, campaign.id, claimed);
      const sent = outcomes.filter((outcome) => outcome.status === "sent").length;
      await platform(async (tx) => {
        await saveOutcomes(tx, outcomes, now);
        await countCampaignEmails(tx, new Map([[campaign.tenantId, sent]]), now);
      });
      remaining.set(campaign.tenantId, allowance - sent);
      for (const outcome of outcomes) {
        if (outcome.status === "sent") result.sent += 1;
        else if (outcome.status === "skipped") result.skipped += 1;
        else if (outcome.status === "failed") result.failed += 1;
        else result.retried += 1;
      }
      // Erreur passagère : l'adresse est réessayée au passage suivant, pas dans celui-ci.
      if (result.retried > 0) {
        transient = true;
        break;
      }
    }
  }
  result.finished = await platform((tx) => finishCampaigns(tx, now));
  // Trop de plaintes ou d'adresses invalides : campagnes de l'établissement suspendues, admins alertées.
  const flagged = await platform((tx) => checkCampaignHealth(tx, now));
  // Forfait Brevo presque épuisé : alerte aux administratrices (une fois par mois).
  await platform((tx) => queueEmailQuotaAlert(tx, now));
  return { ...result, flagged: flagged.length };
}

// ─── Retours de la messagerie ─────────────────────────────────────────────────

/** Retour du service d'envoi sur un e-mail (livré, ouvert, adresse invalide, plainte…). */
export type EmailEvent = {
  event: string;
  messageId?: string | null;
  tags?: string[];
};

const BOUNCE_EVENTS = new Set(["hard_bounce", "invalid_email"]);
const UUID = /^[0-9a-f-]{36}$/i;

/**
 * Enregistre les retours qui concernent une campagne. Adresse invalide, plainte pour courrier
 * indésirable ou désinscription : l'accord de la cliente pour les offres est retiré (historique
 * gardé), elle ne recevra plus de campagne. Les autres e-mails (rendez-vous) sont ignorés ici.
 */
export async function recordEmailEvents(tx: Transaction, events: EmailEvent[], now = new Date()) {
  let recorded = 0;
  for (const event of events) {
    const tagged = event.tags?.find((tag) => tag.startsWith("recipient:"))?.slice("recipient:".length);
    const where =
      tagged && UUID.test(tagged)
        ? eq(campaignRecipients.id, tagged)
        : event.messageId
          ? eq(campaignRecipients.providerMessageId, event.messageId)
          : null;
    if (!where) continue;
    const [recipient] = await tx.select().from(campaignRecipients).where(where).limit(1);
    if (!recipient) continue;
    const type = event.event.toLowerCase();
    const withdraw = async (source: "bounce" | "complaint" | "unsubscribe") => {
      if (recipient.customerId)
        await setMarketingConsent(
          tx,
          recipient.tenantId,
          [recipient.customerId],
          { granted: false, source, recordedBy: null },
          now,
        );
    };
    const stamp = (column: "deliveredAt" | "openedAt" | "clickedAt") =>
      tx
        .update(campaignRecipients)
        .set({ [column]: sql`coalesce(${campaignRecipients[column]}, ${now.toISOString()}::timestamptz)` })
        .where(eq(campaignRecipients.id, recipient.id));
    // Une plainte reste une plainte : elle n'est jamais remplacée par un autre retour.
    const setStatus = (status: "bounced" | "complained" | "unsubscribed") =>
      tx
        .update(campaignRecipients)
        .set({ status })
        .where(
          and(eq(campaignRecipients.id, recipient.id), sql`${campaignRecipients.status} <> 'complained'`),
        );

    if (type === "delivered") await stamp("deliveredAt");
    else if (type === "opened" || type === "unique_opened" || type === "proxy_open") await stamp("openedAt");
    else if (type === "click") {
      await stamp("clickedAt");
      await stamp("openedAt");
    } else if (BOUNCE_EVENTS.has(type)) {
      await setStatus("bounced");
      await withdraw("bounce");
    } else if (type === "spam") {
      await setStatus("complained");
      await withdraw("complaint");
    } else if (type === "unsubscribed") {
      await setStatus("unsubscribed");
      await withdraw("unsubscribe");
    } else continue;
    recorded += 1;
  }
  return recorded;
}
