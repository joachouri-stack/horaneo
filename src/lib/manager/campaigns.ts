import "server-only";
import { env, publicAppUrl } from "@/config/env";
import type { Transaction } from "@/db/client";
import type { campaigns } from "@/db/schema";
import { pickLocalized, type Locale } from "@/i18n/locales";
import { getTranslator } from "@/i18n/translator";
import { storage } from "@/lib/storage";
import { utcToLocal } from "@/modules/booking/time";
import { CAMPAIGN_AUDIENCE } from "@/config/campaigns";
import { campaignChoices } from "@/modules/campaigns/campaigns";
import { audienceCounts, countRecipients, listRecipients } from "@/modules/campaigns/recipients";
import { buildCampaignEmail } from "@/modules/messages/render";
import type { CampaignChoices, CampaignDraft } from "@/components/manager/campaigns/CampaignEditor";

/** Choix proposés dans l'éditeur : offres déjà créées et photos du site (vignettes). */
export async function editorChoices(
  tx: Transaction,
  tenantId: string,
  businessId: string,
  locale: Locale,
  timezone: string,
  giftCards: boolean,
): Promise<CampaignChoices> {
  const t = await getTranslator(locale);
  const now = new Date();
  const today = utcToLocal(now, timezone).date;
  // L'une après l'autre : elles partagent la connexion de la transaction.
  const found = await campaignChoices(tx, tenantId, today, now);
  const audience = await audienceCounts(tx, tenantId, businessId, now);
  const store = storage();
  return {
    offers: [
      ...found.promotions.map((promotion) => ({
        value: `promotion:${promotion.id}`,
        label: t("manager.campaigns.editor.offerPromotion", { name: pickLocalized(promotion.title, locale) }),
      })),
      ...found.promoCodes.map((code) => ({
        value: `promo_code:${code.id}`,
        label: t("manager.campaigns.editor.offerCode", { code: code.code }),
      })),
      ...(giftCards ? [{ value: "gift_card", label: t("manager.campaigns.editor.offerGiftCard") }] : []),
    ],
    photos: found.photos.map((photo) => ({
      id: photo.id,
      url: store.publicUrl(photo.storageKey),
      alt: pickLocalized(photo.alt, locale),
    })),
    audience,
    monthsChoices: CAMPAIGN_AUDIENCE.inactiveMonthsChoices,
    defaultMonths: CAMPAIGN_AUDIENCE.defaultInactiveMonths,
  };
}

/** Destinataires d'un brouillon : le nombre exact et les premiers noms (« Voir les destinataires »). */
export async function recipientsPreview(tx: Transaction, campaign: typeof campaigns.$inferSelect) {
  const now = new Date();
  const count = await countRecipients(tx, campaign.tenantId, campaign.businessId, campaign.audience, now);
  const rows = await listRecipients(
    tx,
    campaign.tenantId,
    campaign.businessId,
    campaign.audience,
    now,
    CAMPAIGN_AUDIENCE.previewLimit,
  );
  return { count, rows };
}

/** Brouillon enregistré → valeurs de l'éditeur. */
export function draftOf(campaign: typeof campaigns.$inferSelect): CampaignDraft {
  const offer = campaign.content.offer;
  return {
    id: campaign.id,
    subject: campaign.subject,
    title: campaign.content.title ?? "",
    body: campaign.content.body ?? "",
    imageAssetId: campaign.content.imageAssetId ?? null,
    buttonLabel: campaign.content.buttonLabel ?? "",
    buttonUrl: campaign.content.buttonUrl ?? "",
    offer: !offer ? "" : offer.kind === "gift_card" ? "gift_card" : `${offer.kind}:${offer.id}`,
    firstNameFallback: campaign.content.firstNameFallback ?? "",
    segment: campaign.audience.segment,
    inactiveMonths: campaign.audience.inactiveMonths ?? 3,
    customerIds: campaign.audience.customerIds ?? [],
    selectedCount: 0,
  };
}

/** Aperçu de l'espace : l'e-mail réel, avec un prénom d'exemple. */
export async function previewCampaign(
  tx: Transaction,
  tenantId: string,
  campaign: typeof campaigns.$inferSelect,
  firstName: string,
) {
  return buildCampaignEmail(
    tx,
    tenantId,
    campaign,
    { firstName, unsubscribe: null },
    {
      productName: env().PRODUCT_NAME,
      appUrl: publicAppUrl(),
      now: new Date(),
      mediaUrl: (key: string) => storage().publicUrl(key),
    },
  );
}
