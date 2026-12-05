import { and, asc, desc, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { SOCIAL_PROFILE_URLS } from "@/config/defaults";
import type { Transaction } from "@/db/client";
import {
  launchOffers,
  planOptions,
  plans,
  smsPacks,
  tenantOptions,
  subscriptions,
  tenants,
  usageCounters,
  type PlanFeatures,
  type PlanLimits,
} from "@/db/schema";
import { AppError } from "@/modules/errors";
import { demoTenantWarning } from "@/modules/site/demo";
import { normalizePhone } from "@/modules/phone";
import { getPlatformSetting, setPlatformSetting } from "@/modules/settings";
import type { BillingGateway } from "./gateway";
import type { GridCategory } from "./grid";
import { EVERYTHING_IN, HIGHLIGHT_KEYS, MAX_HIGHLIGHTS, twinRuleViolations } from "./showcase";
import { ensurePlanPrice, freePlan, isLive } from "./subscriptions";
import { monthlyEquivalentCents, yearlyPriceCents } from "./yearly";

/** Réglages des packs et des abonnements, depuis l'espace admin (rôle plateforme). */

const optionalLimit = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : Number(value)))
  .pipe(z.number().int().min(0).max(1_000_000).nullable());

export const FEATURE_KEYS = [
  "onlineBooking",
  "fullSite",
  "sitePages",
  "customDomain",
  "localSeo",
  "contactButtons",
  "mobileReady",
  "contactForm",
  "onlinePayment",
  "paymentLinks",
  "promoCodes",
  "promotions",
  "testimonials",
  "giftCards",
  "googleReviews",
  "customerSpace",
  "loyalty",
  "kickoffCall",
  "copywriting",
  "photoRetouch",
  "businessSections",
  "seoPages",
  "searchConsole",
  "googleBusiness",
  "visibilityReport",
  "multilingual",
  "qrPoster",
  "stats",
  "monthlySummary",
  "monthlyUpdate",
  "onDemandUpdates",
  "emailSupport",
  "whatsappSupport",
  "brandingFooter",
  "aiMessaging",
  "gallery",
  "selfEditing",
  "advancedBranding",
  "premiumBranding",
  "advancedStats",
  "performanceInsights",
  "advancedSeo",
  "richContent",
  "advancedPresentation",
  "prioritySupport",
  "dedicatedSupport",
  "helpCenter",
  "ticketSupport",
  "priorityHumanSupport",
  "setupAssistance",
  "freeDomain",
  "maintenance",
  "securityProtection",
  "logoCreation",
  "technicalSupport247",
  "staffPlanning",
  "customerFile",
  "dataExport",
  "advancedCrm",
  "marketingAutomation",
  "emailCampaigns",
  "aiChatbot",
  "whatsappAssistant",
  "aiTexts",
  "aiImages",
  "socialBooking",
  "customerFollowUp",
  "stockManagement",
  "accountingExport",
  "cashRegisterNf525",
  "commerce",
  "formation",
  "documents",
  "documentStamps",
  "documentAiSort",
  "documentProtection",
  "documentInvoicing",
  "documentQuotes",
  "documentForms",
] as const;

/**
 * Thème de chaque fonction, pour ranger le formulaire d'un pack (mêmes thèmes que le
 * comparatif du site commercial). Toute nouvelle fonction doit y être classée.
 */
export const FEATURE_CATEGORY = {
  fullSite: "site",
  sitePages: "site",
  contactButtons: "site",
  contactForm: "site",
  gallery: "site",
  testimonials: "site",
  businessSections: "site",
  selfEditing: "site",
  richContent: "site",
  advancedPresentation: "site",
  advancedBranding: "site",
  premiumBranding: "site",
  brandingFooter: "site",
  multilingual: "site",
  qrPoster: "site",
  logoCreation: "site",
  kickoffCall: "site",
  copywriting: "site",
  photoRetouch: "site",
  setupAssistance: "site",
  localSeo: "site",
  seoPages: "site",
  advancedSeo: "site",
  searchConsole: "site",
  googleBusiness: "site",
  onlineBooking: "booking",
  socialBooking: "booking",
  staffPlanning: "booking",
  customerSpace: "booking",
  commerce: "commerce",
  stockManagement: "commerce",
  cashRegisterNf525: "commerce",
  formation: "formation",
  customerFile: "crm",
  customerFollowUp: "crm",
  advancedCrm: "crm",
  dataExport: "crm",
  documents: "documents",
  documentAiSort: "documents",
  documentInvoicing: "documents",
  documentQuotes: "documents",
  documentForms: "documents",
  documentProtection: "documents",
  documentStamps: "documents",
  promoCodes: "marketing",
  promotions: "marketing",
  googleReviews: "marketing",
  loyalty: "marketing",
  giftCards: "marketing",
  marketingAutomation: "marketing",
  emailCampaigns: "marketing",
  onlinePayment: "payments",
  paymentLinks: "payments",
  accountingExport: "payments",
  aiChatbot: "ai",
  aiTexts: "ai",
  aiImages: "ai",
  aiMessaging: "ai",
  whatsappAssistant: "messaging",
  stats: "stats",
  advancedStats: "stats",
  monthlySummary: "stats",
  performanceInsights: "stats",
  visibilityReport: "stats",
  mobileReady: "hosting",
  customDomain: "hosting",
  freeDomain: "hosting",
  maintenance: "hosting",
  securityProtection: "hosting",
  monthlyUpdate: "hosting",
  onDemandUpdates: "hosting",
  emailSupport: "support",
  whatsappSupport: "support",
  ticketSupport: "support",
  helpCenter: "support",
  prioritySupport: "support",
  priorityHumanSupport: "support",
  dedicatedSupport: "support",
  technicalSupport247: "support",
} as const satisfies Record<(typeof FEATURE_KEYS)[number], GridCategory>;

export const planInput = z.object({
  name: z.string().trim().min(1).max(40),
  /** Accroche affichée sous le nom du pack sur le site commercial. */
  description: z.string().trim().max(80).default(""),
  /** Prix mensuel en euros (« 39,99 »). */
  price: z
    .string()
    .trim()
    .regex(/^\d{1,5}([.,]\d{1,2})?$/),
  onlineBookingsPerMonth: optionalLimit,
  members: optionalLimit,
  photos: optionalLimit,
  services: optionalLimit,
  /** Jamais de SMS illimités : un nombre est obligatoire (0 = aucun SMS). */
  smsPerMonth: z.coerce.number().int().min(0).max(100_000),
  /** Nombre de pages annoncé (vide : sans limite). */
  pages: z.string().default("").pipe(optionalLimit),
  /** Fiches clients (vide : illimité). */
  customers: z.string().default("").pipe(optionalLimit),
  /** Quotas mensuels des outils intelligents (0 : non inclus ; vide : illimité). */
  aiChatConversations: z.string().default("0").pipe(optionalLimit),
  whatsappConversations: z.string().default("0").pipe(optionalLimit),
  aiTexts: z.string().default("0").pipe(optionalLimit),
  aiImages: z.string().default("0").pipe(optionalLimit),
  chatbotQuestions: z.string().default("0").pipe(optionalLimit),
  extraLanguages: z.string().default("0").pipe(optionalLimit),
  /** Documents et stockage (Mo) de la rubrique Documents (vide : illimité). */
  documents: z.string().default("").pipe(optionalLimit),
  documentStorageMb: z.string().default("").pipe(optionalLimit),
  signatureRequestsPerMonth: z.string().default("").pipe(optionalLimit),
  /** Frais de création de la formule sans engagement, en euros (vide : aucun). */
  noCommitmentFee: z
    .string()
    .trim()
    .regex(/^(\d{1,5}([.,]\d{1,2})?)?$/)
    .default(""),
  /** Lignes visibles sur la carte, dans l'ordre (6 au plus). */
  highlights: z
    .array(z.string().regex(/^(everythingIn:[a-z0-9-]+|[A-Za-z]+)$/))
    .max(MAX_HIGHLIGHTS)
    .default([]),
  /** Pack « site seul » : code du pack avec réservation qui le reprend. */
  bookingTwinCode: z.string().trim().max(40).default(""),
  features: z.array(z.enum(FEATURE_KEYS)),
  isPublic: z.boolean(),
});

/**
 * Modifie un pack. Un changement de prix crée un nouveau prix Stripe pour les
 * prochaines souscriptions ; les abonnements en cours gardent leur ancien prix.
 */
/**
 * Ce qui retient encore un pack : pack gratuit de repli (où passent les clients dont
 * l'abonnement payant se termine), clients qui l'ont (avec le pack qu'ils prendront à la
 * prochaine échéance s'ils en ont changé), abonnements qui doivent y passer, offres de
 * lancement actives. Les clients supprimés (effacement en cours) ne comptent pas.
 */
export async function planUsage(tx: Transaction, planId: string) {
  const nextPlan = alias(plans, "next_plan");
  const clients = await tx
    .select({
      id: tenants.id,
      name: tenants.name,
      nextPlanName: nextPlan.name,
      switchAt: subscriptions.currentPeriodEnd,
    })
    .from(tenants)
    .leftJoin(subscriptions, eq(subscriptions.tenantId, tenants.id))
    .leftJoin(nextPlan, eq(nextPlan.id, subscriptions.scheduledPlanId))
    .where(and(eq(tenants.planId, planId), ne(tenants.status, "deleted")))
    .orderBy(asc(tenants.name));
  const incoming = await tx
    .select({ id: tenants.id, name: tenants.name })
    .from(subscriptions)
    .innerJoin(tenants, eq(tenants.id, subscriptions.tenantId))
    .where(eq(subscriptions.scheduledPlanId, planId))
    .orderBy(asc(tenants.name));
  const offers = await tx
    .select({ id: launchOffers.id, title: launchOffers.title })
    .from(launchOffers)
    .where(and(eq(launchOffers.planId, planId), eq(launchOffers.isActive, true)));
  const fallback = (await freePlan(tx)).id === planId;
  return {
    fallback,
    clients,
    incoming,
    offers,
    deletable: !fallback && clients.length === 0 && incoming.length === 0 && offers.length === 0,
  };
}

/**
 * Supprime un ancien pack (plus en vente) qui n'est plus utilisé : il disparaît de l'admin
 * mais reste en base, car d'anciennes commandes et abonnements y renvoient. Refusé s'il est
 * en vente, si c'est le pack gratuit de repli, ou s'il est encore utilisé (planUsage).
 */
export async function archivePlan(tx: Transaction, planId: string, now = new Date()) {
  const [plan] = await tx.select().from(plans).where(eq(plans.id, planId));
  if (!plan || plan.archivedAt) throw new AppError("not_found");
  if (plan.isPublic) throw new AppError("plan_on_sale");
  const usage = await planUsage(tx, plan.id);
  if (usage.fallback) throw new AppError("plan_is_fallback");
  if (!usage.deletable) throw new AppError("plan_in_use");
  await tx.update(plans).set({ archivedAt: now }).where(eq(plans.id, plan.id));
  return { code: plan.code };
}

export async function savePlan(
  tx: Transaction,
  planId: string,
  raw: z.input<typeof planInput>,
  gateway: BillingGateway | null,
) {
  const input = planInput.parse(raw);
  const [plan] = await tx.select().from(plans).where(eq(plans.id, planId));
  if (!plan) throw new AppError("not_found");
  const priceCents = Math.round(Number(input.price.replace(",", ".")) * 100);
  const limits: PlanLimits = {
    onlineBookingsPerMonth: input.onlineBookingsPerMonth,
    members: input.members,
    photos: input.photos,
    services: input.services,
    smsPerMonth: input.smsPerMonth,
    pages: input.pages,
    customers: input.customers,
    aiChatConversations: input.aiChatConversations,
    whatsappConversations: input.whatsappConversations,
    aiTexts: input.aiTexts,
    aiImages: input.aiImages,
    chatbotQuestions: input.chatbotQuestions,
    extraLanguages: input.extraLanguages,
    documents: input.documents,
    documentStorageMb: input.documentStorageMb,
    signatureRequestsPerMonth: input.signatureRequestsPerMonth,
  };
  const features: PlanFeatures = Object.fromEntries(
    FEATURE_KEYS.map((key) => [key, input.features.includes(key)]),
  );
  const priceChanged = priceCents !== plan.priceCents;
  // Il faut toujours un pack gratuit : c'est là que vont les sites dont l'abonnement se termine.
  if (plan.priceCents <= 0 && priceCents > 0) {
    const [other] = await tx
      .select({ id: plans.id })
      .from(plans)
      .where(and(eq(plans.priceCents, 0), ne(plans.id, plan.id)))
      .limit(1);
    if (!other) throw new AppError("last_free_plan", "price");
  }
  await tx
    .update(plans)
    .set({
      name: { ...plan.name, fr: input.name },
      description: { ...plan.description, fr: input.description },
      priceCents,
      limits,
      features,
      isPublic: input.isPublic,
      noCommitmentFeeCents: input.noCommitmentFee
        ? Math.round(Number(input.noCommitmentFee.replace(",", ".")) * 100)
        : null,
      highlights: input.highlights.filter(
        (key) => key.startsWith(EVERYTHING_IN) || HIGHLIGHT_KEYS.includes(key),
      ),
      bookingTwinCode: input.bookingTwinCode || null,
      ...(priceChanged ? { stripePriceId: null } : {}),
    })
    .where(eq(plans.id, plan.id));
  // Règle des jumeaux : un pack « site seul » ne peut pas comprendre plus que son jumeau avec réservation.
  const problems = twinRuleViolations(await tx.select().from(plans));
  if (problems.length > 0) throw new AppError("twin_rule", problems[0]);
  if (priceChanged && priceCents > 0 && gateway) await ensurePlanPrice(tx, plan.id, gateway);
  return { priceChanged, before: plan.priceCents, after: priceCents };
}

/**
 * Page d'un réseau social : adresse complète, adresse sans « https:// », ou simple
 * nom de compte (« @moncompte »), transformé en adresse de la page.
 */
function socialLink(network: keyof typeof SOCIAL_PROFILE_URLS) {
  return z
    .string()
    .trim()
    .max(300)
    .default("")
    .transform((value) => {
      if (!value) return "";
      if (/^@?[\w.-]+$/.test(value) && !/\.(com|fr|net|org)$/i.test(value))
        return `${SOCIAL_PROFILE_URLS[network]}${value.replace(/^@/, "")}`;
      return /^https?:\/\//i.test(value) ? value : `https://${value}`;
    })
    .pipe(z.union([z.literal(""), z.url()]));
}

/** Nombre d'un réglage : une case vide est refusée (jamais lue comme 0). */
const settingNumber = (schema: z.ZodNumber) =>
  z.preprocess(
    (value) => (value === "" || value === null ? undefined : value),
    z.coerce.number().pipe(schema),
  );

export const settingsInput = z.object({
  prices_display: z.enum(["TTC", "HT"]),
  vat_rate_percent: settingNumber(z.number().min(0).max(50)),
  commitment_months: settingNumber(z.number().int().min(0).max(36)),
  sms_pack_size: settingNumber(z.number().int().min(1).max(10000)),
  /** Prix du pack de SMS, en euros. */
  sms_pack_price: z
    .string()
    .trim()
    .regex(/^\d{1,5}([.,]\d{1,2})?$/),
  sms_warning_percent: settingNumber(z.number().int().min(1).max(99)),
  campaign_monthly_cap: settingNumber(z.number().int().min(0).max(10_000_000)),
  campaign_daily_cap: settingNumber(z.number().int().min(1).max(10_000_000)),
  brevo_monthly_emails: settingNumber(z.number().int().min(0).max(100_000_000)),
  brevo_warning_percent: settingNumber(z.number().int().min(1).max(99)),
  campaign_max_per_day: settingNumber(z.number().int().min(1).max(20)),
  price_change_notice_days: settingNumber(z.number().int().min(0).max(180)),
  /** Rachat du site à la sortie : activé ou non, et son prix en euros. */
  site_buyout_enabled: z.boolean(),
  site_buyout_price: z
    .string()
    .trim()
    .regex(/^\d{1,6}([.,]\d{1,2})?$/),
  /** Fonctions annoncées « Bientôt » (pas encore livrées). */
  features_soon: z.array(z.enum(FEATURE_KEYS)),
  /** Formule sans engagement proposée à la commande (avec les frais de création du pack). */
  offer_no_commitment: z.boolean().default(false),
  /** Paiement à l'année proposé, et sa réduction en mois offerts. */
  yearly_billing_enabled: z.boolean().default(true),
  yearly_free_months: settingNumber(z.number().int().min(0).max(6)),
  /** Solutions ouvertes à la souscription (les autres : « Disponible bientôt »). */
  solutions_available: z.array(z.enum(["booking", "commerce", "formation"])).default(["booking"]),
  /** Solutions en pause : absentes du site commercial (ni onglet, ni « Bientôt »). */
  solutions_hidden: z.array(z.enum(["booking", "commerce", "formation"])).default([]),
  /** Adresse de la démonstration (vide : bouton masqué). */
  demo_url: z.union([z.literal(""), z.url({ protocol: /^https?$/ }).max(300)]).default(""),
  /** Site de démonstration (vide : aucun). */
  demo_tenant_id: z.union([z.literal(""), z.uuid()]).default(""),
  /** WhatsApp du site commercial : numéro (mis au format international) et message de départ. */
  whatsapp_number: z
    .string()
    .trim()
    .max(30)
    .default("")
    .transform((value) => normalizePhone(value, "FR", "whatsapp_number") ?? ""),
  whatsapp_message: z.string().trim().max(200).default(""),
  /** Pages de la marque sur les réseaux sociaux (vide : non affiché). */
  social_youtube: socialLink("youtube"),
  social_tiktok: socialLink("tiktok"),
  social_instagram: socialLink("instagram"),
  social_facebook: socialLink("facebook"),
  /** Page Trustpilot (avis indépendants) : adresse https, ou vide. */
  trustpilot_url: z
    .string()
    .trim()
    .max(300)
    .default("")
    .transform((value) => (!value || /^https?:\/\//i.test(value) ? value : `https://${value}`))
    .pipe(z.union([z.literal(""), z.url({ protocol: /^https?$/ })])),
  go_live_delay_days: settingNumber(z.number().int().min(0).max(60)),
  trial_days: settingNumber(z.number().int().min(0).max(60)),
  referral_reward_months: settingNumber(z.number().int().min(0).max(12)),
  /** Modèle d'IA du chatbot des sites. */
  chatbot_model: z.enum(["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"]),
  deposit_commission_percent: settingNumber(z.number().min(0).max(20)),
  retention_days_after_cancel: settingNumber(z.number().int().min(0).max(365)),
  replaced_asset_retention_days: settingNumber(z.number().int().min(1).max(90)),
  sms_reminder_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  email_reminder_hours_before: settingNumber(z.number().int().min(2).max(72)),
  daily_summary_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  monthly_summary_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  attendance_reminder_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  weekly_summary_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  /** Heure locale de l'e-mail d'anniversaire (offre des entreprises qui l'ont activée). */
  birthday_message_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  /** Heure locale de l'e-mail de relance des clients qui ne sont pas revenus. */
  winback_message_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  legal_infrastructure: z.string().trim().min(5).max(300),
});

/**
 * Valeur actuelle d'un réglage sous la forme attendue par le formulaire : un champ
 * absent du formulaire garde sa valeur (au lieu d'être vidé ou mis à 0).
 */
async function currentSettingValue(tx: Transaction, key: keyof typeof settingsInput.shape) {
  const euros = (cents: unknown) => (Number(cents) / 100).toFixed(2);
  if (key === "sms_pack_price") return euros(await getPlatformSetting(tx, "sms_pack_price_cents"));
  if (key === "site_buyout_price") return euros(await getPlatformSetting(tx, "site_buyout_price_cents"));
  if (key === "solutions_available")
    return (await getPlatformSetting(tx, "solutions"))
      .filter((item) => item.status === "available")
      .map((item) => item.code);
  if (key === "solutions_hidden")
    return (await getPlatformSetting(tx, "solutions"))
      .filter((item) => item.status === "hidden")
      .map((item) => item.code);
  return getPlatformSetting(tx, key);
}

export async function updatePlatformSettings(
  tx: Transaction,
  raw: Partial<Record<keyof typeof settingsInput.shape, unknown>>,
) {
  const complete: Record<string, unknown> = { ...raw };
  for (const key of Object.keys(settingsInput.shape) as (keyof typeof settingsInput.shape)[]) {
    if (complete[key] === undefined) complete[key] = await currentSettingValue(tx, key);
  }
  const input = settingsInput.parse(complete);
  // Site de démonstration : jamais celui d'un vrai salon (ses réservations y seraient effacées).
  if (
    input.demo_tenant_id &&
    input.demo_tenant_id !== String(await currentSettingValue(tx, "demo_tenant_id")) &&
    (await demoTenantWarning(tx, input.demo_tenant_id))
  )
    throw new AppError("demo_tenant_real", "demo_tenant_id");
  const { sms_pack_price, site_buyout_price, solutions_available, solutions_hidden, ...rest } = input;
  await setPlatformSetting(
    tx,
    "solutions",
    (["booking", "commerce", "formation"] as const).map((code) => ({
      code,
      status: solutions_available.includes(code)
        ? ("available" as const)
        : solutions_hidden.includes(code)
          ? ("hidden" as const)
          : ("soon" as const),
    })),
  );
  for (const [key, value] of Object.entries(rest)) {
    await setPlatformSetting(tx, key as keyof typeof rest, value as never);
  }
  const toCents = (euros: string) => Math.round(Number(euros.replace(",", ".")) * 100);
  await setPlatformSetting(tx, "sms_pack_price_cents", toCents(sms_pack_price));
  await setPlatformSetting(tx, "site_buyout_price_cents", toCents(site_buyout_price));
  return input;
}

/** Abonnements des clients : échecs de prélèvement d'abord. */
export async function listSubscriptions(tx: Transaction) {
  const scheduledPlan = alias(plans, "scheduled_plan");
  const rows = await tx
    .select({
      subscription: subscriptions,
      tenantName: tenants.name,
      planName: plans.name,
      priceCents: plans.priceCents,
      scheduledPlanName: scheduledPlan.name,
    })
    .from(subscriptions)
    .innerJoin(tenants, eq(tenants.id, subscriptions.tenantId))
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .leftJoin(scheduledPlan, eq(scheduledPlan.id, subscriptions.scheduledPlanId))
    .orderBy(
      sql`${subscriptions.paymentFailedAt} is null`,
      desc(subscriptions.paymentFailedAt),
      asc(tenants.name),
    );
  return rows.map((row) => ({ ...row, live: isLive(row.subscription.status) }));
}

/**
 * Revenu mensuel réel : abonnements Stripe en cours (packs et options facturées).
 * Les abonnements en essai gratuit n'ont encore rien payé : comptés à part.
 */
export async function liveRevenue(tx: Transaction) {
  const rows = await listSubscriptions(tx);
  const live = rows.filter((row) => row.live && row.subscription.stripeSubscriptionId);
  const freeMonths = Number(await getPlatformSetting(tx, "yearly_free_months"));
  async function monthlyCents(group: typeof live) {
    const tenantIds = group.map((row) => row.subscription.tenantId);
    const [options] = tenantIds.length
      ? await tx
          .select({ cents: sql<number>`coalesce(sum(${planOptions.priceCents}), 0)::int` })
          .from(tenantOptions)
          .innerJoin(planOptions, eq(planOptions.id, tenantOptions.optionId))
          .where(
            and(
              inArray(tenantOptions.tenantId, tenantIds),
              isNotNull(tenantOptions.stripeSubscriptionItemId),
            ),
          )
      : [{ cents: 0 }];
    return (
      group.reduce(
        (sum, row) =>
          sum +
          // Abonnements à l'année : comptés pour leur équivalent mensuel.
          (row.subscription.billingInterval === "year"
            ? monthlyEquivalentCents(yearlyPriceCents(row.priceCents, freeMonths))
            : row.priceCents),
        0,
      ) + options.cents
    );
  }
  const paying = live.filter((row) => row.subscription.status !== "trialing");
  const trialing = live.filter((row) => row.subscription.status === "trialing");
  return {
    monthlyRevenueCents: await monthlyCents(paying),
    paying: paying.length,
    /** En essai : revenu attendu à la fin de l'essai. */
    trialing: trialing.length,
    trialRevenueCents: await monthlyCents(trialing),
    pastDue: rows.filter((row) => row.subscription.paymentFailedAt && row.live).length,
  };
}

/**
 * SMS envoyés par tous les clients, mois par mois (pour suivre le coût chez le
 * fournisseur), avec les packs de SMS vendus le même mois.
 */
export async function smsMonthlyTotals(tx: Transaction, months = 12) {
  const sent = await tx
    .select({
      period: usageCounters.period,
      fromQuota: sql<number>`sum(${usageCounters.smsSent})::int`,
      fromPacks: sql<number>`sum(${usageCounters.smsFromPacks})::int`,
    })
    .from(usageCounters)
    .groupBy(usageCounters.period)
    .orderBy(desc(usageCounters.period))
    .limit(months);
  const sold = await tx
    .select({
      period: sql<string>`to_char(${smsPacks.paidAt} AT TIME ZONE 'Europe/Paris', 'YYYY-MM')`,
      packs: sql<number>`count(*)::int`,
      revenueCents: sql<number>`sum(${smsPacks.priceCents})::int`,
    })
    .from(smsPacks)
    .where(sql`${smsPacks.paidAt} is not null`)
    .groupBy(sql`1`);
  const soldOf = new Map(sold.map((row) => [row.period, row]));
  return sent.map((row) => ({
    ...row,
    total: row.fromQuota + row.fromPacks,
    packsSold: soldOf.get(row.period)?.packs ?? 0,
    packsRevenueCents: soldOf.get(row.period)?.revenueCents ?? 0,
  }));
}
