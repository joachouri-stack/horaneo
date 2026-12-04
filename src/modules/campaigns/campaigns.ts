import { and, asc, desc, eq, gt, gte, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { CAMPAIGN_AUDIENCE } from "@/config/campaigns";
import { TEXT_LIMITS } from "@/config/text-limits";
import type { Transaction } from "@/db/client";
import {
  assets,
  campaigns,
  customers,
  promoCodes,
  promotions,
  type CampaignAudience,
  type CampaignContent,
} from "@/db/schema";
import { AppError } from "@/modules/errors";
import { queueMessage } from "@/modules/messages/queue";
import { getTenantPlan } from "@/modules/quotas";

/**
 * Campagnes e-mail de l'établissement : la gérante écrit un e-mail une fois et l'envoie à ses
 * clientes joignables (accord pour les offres). Ici : brouillons, contenu et offres à mettre
 * en avant. L'envoi (file, Brevo) et le choix des destinataires viennent dans leurs modules.
 */

/** Mot remplacé par le prénom de la cliente (« Bonjour {prénom} »), avec ou sans accent. */
export const FIRST_NAME_TOKEN = "{prénom}";
const FIRST_NAME_PATTERN = /\{pr[ée]nom\}/giu;

/** Remplace {prénom} par le prénom de la cliente, ou par le texte de remplacement. */
export function personalize(text: string, firstName: string | null | undefined, fallback: string) {
  const name = firstName?.trim() || fallback.trim();
  const result = text.replace(FIRST_NAME_PATTERN, name);
  // Ni prénom ni remplacement : « Bonjour , » devient « Bonjour, ».
  return name ? result : result.replace(/[ \u00a0]+([,.!?])/g, "$1");
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => value ?? "");

const link = z
  .string()
  .trim()
  .max(500)
  .optional()
  .transform((value) => value || "")
  .refine((value) => value === "" || /^https?:\/\/[^\s]+$/i.test(value), { message: "url" });

export const campaignInput = z.object({
  subject: z.string().trim().min(1).max(TEXT_LIMITS.campaignSubject),
  title: optionalText(TEXT_LIMITS.campaignTitle),
  body: z.string().trim().min(1).max(TEXT_LIMITS.campaignBody),
  imageAssetId: z
    .string()
    .optional()
    .transform((value) => value || null)
    .pipe(z.uuid().nullable()),
  buttonLabel: optionalText(40),
  buttonUrl: link,
  /** « promotion:<id> », « promo_code:<id> », « gift_card » ou vide. */
  offer: z
    .string()
    .optional()
    .transform((value) => value || ""),
  firstNameFallback: optionalText(40),
  segment: z.enum(["all", "loyal", "new", "inactive", "selected"]).default("all"),
  /** Clientes cochées dans la liste (groupe « selected »). */
  customerIds: z.array(z.uuid()).max(CAMPAIGN_AUDIENCE.maxSelected).default([]),
  /** Un des choix proposés (configuration), pour que le nombre affiché soit celui envoyé. */
  inactiveMonths: z.coerce
    .number()
    .int()
    .refine((months) => CAMPAIGN_AUDIENCE.inactiveMonthsChoices.includes(months))
    .optional(),
});

/** Les campagnes e-mail sont comprises dans le pack (configuration des packs). */
export async function assertCampaignsIncluded(tx: Transaction, tenantId: string) {
  const { features } = await getTenantPlan(tx, tenantId);
  if (!features.emailCampaigns) throw new AppError("feature_unavailable", "emailCampaigns");
}

/** « promotion:<id> » → offre structurée (vérifiée plus bas, dans l'établissement). */
function parseOffer(value: string): CampaignContent["offer"] {
  if (!value) return null;
  if (value === "gift_card") return { kind: "gift_card" };
  const [kind, id] = value.split(":");
  if ((kind === "promotion" || kind === "promo_code") && z.uuid().safeParse(id).success) return { kind, id };
  throw new AppError("invalid", "offer");
}

/** L'image et l'offre choisies appartiennent bien à l'établissement. */
async function assertOwned(tx: Transaction, tenantId: string, content: CampaignContent) {
  if (content.imageAssetId) {
    const [image] = await tx
      .select({ id: assets.id })
      .from(assets)
      .where(
        and(eq(assets.tenantId, tenantId), eq(assets.id, content.imageAssetId), eq(assets.status, "active")),
      );
    if (!image) throw new AppError("invalid", "imageAssetId");
  }
  const offer = content.offer;
  if (offer?.kind === "promotion") {
    const [row] = await tx
      .select({ id: promotions.id })
      .from(promotions)
      .where(and(eq(promotions.tenantId, tenantId), eq(promotions.id, offer.id)));
    if (!row) throw new AppError("invalid", "offer");
  }
  if (offer?.kind === "promo_code") {
    const [row] = await tx
      .select({ id: promoCodes.id })
      .from(promoCodes)
      .where(
        and(eq(promoCodes.tenantId, tenantId), eq(promoCodes.id, offer.id), isNull(promoCodes.customerId)),
      );
    if (!row) throw new AppError("invalid", "offer");
  }
}

/**
 * Crée ou modifie un brouillon. Une campagne programmée, en cours ou envoyée ne se modifie
 * plus (on la duplique pour repartir de son contenu).
 */
export async function saveCampaignDraft(
  tx: Transaction,
  tenantId: string,
  raw: z.input<typeof campaignInput>,
  campaignId?: string | null,
  userId?: string | null,
) {
  await assertCampaignsIncluded(tx, tenantId);
  const input = campaignInput.parse(raw);
  // Un bouton a besoin d'un lien (libre ou celui de l'offre).
  const offer = parseOffer(input.offer);
  if (input.buttonLabel && !input.buttonUrl && !offer) throw new AppError("invalid", "buttonUrl");
  const content: CampaignContent = {
    title: input.title,
    body: input.body,
    imageAssetId: input.imageAssetId,
    buttonLabel: input.buttonLabel,
    buttonUrl: input.buttonUrl,
    offer,
    firstNameFallback: input.firstNameFallback,
  };
  await assertOwned(tx, tenantId, content);
  const audience: CampaignAudience =
    input.segment === "inactive"
      ? {
          segment: "inactive",
          inactiveMonths: input.inactiveMonths ?? CAMPAIGN_AUDIENCE.defaultInactiveMonths,
        }
      : input.segment === "selected"
        ? { segment: "selected", customerIds: await ownCustomerIds(tx, tenantId, input.customerIds) }
        : { segment: input.segment };
  const values = { subject: input.subject, content, audience };
  if (campaignId) {
    const [updated] = await tx
      .update(campaigns)
      .set(values)
      .where(
        and(eq(campaigns.tenantId, tenantId), eq(campaigns.id, campaignId), eq(campaigns.status, "draft")),
      )
      .returning();
    if (!updated) throw new AppError("not_found");
    return updated;
  }
  const [created] = await tx
    .insert(campaigns)
    .values({ tenantId, ...values, createdBy: userId ?? null })
    .returning();
  return created;
}

/** Garde les fiches de l'entreprise parmi les identifiants reçus (sans doublon, dans l'ordre). */
async function ownCustomerIds(tx: Transaction, tenantId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const rows = await tx
    .select({ id: customers.id })
    .from(customers)
    .where(and(eq(customers.tenantId, tenantId), inArray(customers.id, unique)));
  const owned = new Set(rows.map((row) => row.id));
  return unique.filter((id) => owned.has(id));
}

export const selectedCustomersInput = z.object({
  customerIds: z.array(z.uuid()).min(1).max(CAMPAIGN_AUDIENCE.maxSelected),
});

/**
 * Liste Clientes → « Écrire un e-mail » : un brouillon vide adressé aux clientes cochées
 * (l'objet et le texte s'écrivent ensuite dans l'éditeur).
 */
export async function startCampaignForCustomers(
  tx: Transaction,
  tenantId: string,
  raw: z.input<typeof selectedCustomersInput>,
  userId?: string | null,
) {
  await assertCampaignsIncluded(tx, tenantId);
  const input = selectedCustomersInput.parse(raw);
  const customerIds = await ownCustomerIds(tx, tenantId, input.customerIds);
  if (customerIds.length === 0) throw new AppError("invalid", "customerIds");
  const [created] = await tx
    .insert(campaigns)
    .values({ tenantId, audience: { segment: "selected", customerIds }, createdBy: userId ?? null })
    .returning();
  return created;
}

export async function getCampaign(tx: Transaction, tenantId: string, campaignId: string) {
  if (!z.uuid().safeParse(campaignId).success) return null;
  const [row] = await tx
    .select()
    .from(campaigns)
    .where(and(eq(campaigns.tenantId, tenantId), eq(campaigns.id, campaignId)));
  return row ?? null;
}

/** Campagnes de l'établissement, les plus récentes d'abord. */
export async function listCampaigns(tx: Transaction, tenantId: string) {
  return tx
    .select()
    .from(campaigns)
    .where(eq(campaigns.tenantId, tenantId))
    .orderBy(desc(campaigns.createdAt), desc(campaigns.id));
}

/** Supprime un brouillon (jamais une campagne partie). */
export async function deleteCampaignDraft(tx: Transaction, tenantId: string, campaignId: string) {
  const deleted = await tx
    .delete(campaigns)
    .where(and(eq(campaigns.tenantId, tenantId), eq(campaigns.id, campaignId), eq(campaigns.status, "draft")))
    .returning({ id: campaigns.id });
  if (deleted.length === 0) throw new AppError("not_found");
}

/**
 * Ce que la gérante peut mettre en avant : ses promotions en cours ou à venir, ses codes promo
 * actifs (pas les codes personnels), et ses photos pour l'image.
 */
export async function campaignChoices(tx: Transaction, tenantId: string, today: string, now = new Date()) {
  const [promotionRows, codeRows, photoRows] = await Promise.all([
    tx
      .select()
      .from(promotions)
      .where(and(eq(promotions.tenantId, tenantId), gte(promotions.endsOn, today)))
      .orderBy(asc(promotions.startsOn)),
    tx
      .select()
      .from(promoCodes)
      .where(
        and(
          eq(promoCodes.tenantId, tenantId),
          isNull(promoCodes.customerId),
          eq(promoCodes.isActive, true),
          or(isNull(promoCodes.validUntil), gt(promoCodes.validUntil, now)),
        ),
      )
      .orderBy(asc(promoCodes.code)),
    tx
      .select({ id: assets.id, storageKey: assets.storageKey, alt: assets.alt })
      .from(assets)
      .where(
        and(
          eq(assets.tenantId, tenantId),
          eq(assets.status, "active"),
          sql`${assets.kind} not in ('logo', 'staff', 'product')`,
        ),
      )
      .orderBy(asc(assets.sortOrder), asc(assets.createdAt)),
  ]);
  return { promotions: promotionRows, promoCodes: codeRows, photos: photoRows };
}

/**
 * « M'envoyer un test » : l'e-mail tel que les clientes le recevront, à l'adresse de la personne
 * connectée, préparé au moment de l'envoi (file des messages, comme les autres e-mails).
 */
export async function queueCampaignTest(
  tx: Transaction,
  tenantId: string,
  campaignId: string,
  to: { email: string; firstName: string | null },
) {
  await assertCampaignsIncluded(tx, tenantId);
  if (!to.email) throw new AppError("invalid", "email");
  const campaign = await getCampaign(tx, tenantId, campaignId);
  if (!campaign) throw new AppError("not_found");
  await queueMessage(tx, {
    tenantId,
    businessId: campaign.businessId,
    template: "campaign.test",
    data: { campaignId, to: to.email, firstName: to.firstName },
    dedupeKey: null,
  });
}
