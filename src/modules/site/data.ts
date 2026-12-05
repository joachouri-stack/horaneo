import { tenantFeatures } from "@/modules/billing/entitlements";
import { isDemoTenant } from "./demo";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { POPULAR_SERVICES } from "@/config/site";
import { planAllowsBooking } from "@/modules/billing/features";
import type { Transaction } from "@/db/client";
import {
  appointmentItems,
  appointments,
  assets,
  businesses,
  businessSettings,
  googleReviews,
  openingHours,
  plans,
  products,
  serviceCategories,
  servicePackageItems,
  services,
  sitePages,
  staffMembers,
  staffServices,
  tenantDomains,
  tenants,
  testimonials,
  type PlanFeatures,
} from "@/db/schema";
import { pickLocalized, type Locale, type LocalizedText } from "@/i18n/locales";
import type { PageContent, SitePageKey } from "@/modules/content/pages";
import { activePromotionPrices, type ActivePromotion } from "@/modules/promotions/promotions";
import { isDisplayable, placeReviewsUrl } from "@/modules/reviews/google";

/**
 * Toutes les données publiques d'un site client, lues en une fois avec le
 * rôle du tenant (la base ne laisse voir que ses propres données). Les textes
 * sont déjà résolus dans la langue du site.
 */

export type SiteImage = { key: string; width: number | null; height: number | null; alt: string };

export type SiteService = {
  id: string;
  /** Entreprise qui réalise la prestation (site à plusieurs entreprises). */
  businessId: string;
  categoryId: string | null;
  name: string;
  description: string;
  durationMinutes: number;
  priceCents: number;
  currency: string;
  priceFrom: boolean;
  isOnlineBookable: boolean;
  bookOnline: boolean;
  /** Promotion en cours : prix réduit et prix barré (le plus bas des 30 jours précédents). */
  promo: { priceCents: number; referenceCents: number; title: string; endsOn: string } | null;
  /** Forfait : noms des prestations comprises (sinon vide). */
  includes: string[];
  /** Forfait : total des prestations prises séparément, s'il est plus cher que le forfait. */
  separateCents: number | null;
};

export type SiteCategory = {
  id: string;
  businessId: string;
  name: string;
  slug: string;
  description: string;
  /** Présentation détaillée (ouverture de la catégorie). */
  details: string;
  icon: string | null;
  isFeatured: boolean;
  /** Lien direct dans le menu du site. */
  inMenu: boolean;
  /** Présentée comme une formation : page dédiée, sans liste de tarifs. */
  isTraining: boolean;
  /** Logos de sa page formation (ex. organismes de financement). */
  logos: SiteImage[];
  /** Prix le plus bas de la catégorie (« dès 45 € »). */
  minPriceCents: number;
  services: SiteService[];
};

export type ShopMode = "pickup" | "delivery" | "both";

export type SiteData = Awaited<ReturnType<typeof loadSiteData>>;

export async function loadSiteData(tx: Transaction, tenantId: string, locale?: Locale) {
  const [row] = await tx
    .select({ tenant: tenants, features: tenantFeatures })
    .from(tenants)
    .innerJoin(plans, eq(plans.id, tenants.planId))
    .where(eq(tenants.id, tenantId));
  if (!row) return null;
  const { tenant } = row;
  const lang = (locale ?? tenant.defaultLocale) as Locale;
  const text = (value: LocalizedText | null | undefined) => pickLocalized(value, lang);
  // Entreprises retirées du site (professionnelle partie) : ni elles, ni leurs prestations,
  // équipe, catégories, boutique ou réglages n'apparaissent.
  const activeBusinessIds = tx
    .select({ id: businesses.id })
    .from(businesses)
    .where(and(eq(businesses.tenantId, tenantId), eq(businesses.isActive, true)));

  const [
    businessRows,
    pageRows,
    categoryRows,
    serviceRows,
    staffRows,
    links,
    testimonialRows,
    hourRows,
    assetRows,
    domainRows,
    reviewRows,
    settingsRows,
    popularRows,
    shopRows,
    packageRows,
  ] = await Promise.all([
    tx
      .select()
      .from(businesses)
      .where(and(eq(businesses.tenantId, tenantId), eq(businesses.isActive, true)))
      .orderBy(desc(businesses.isPrimary), asc(businesses.sortOrder), asc(businesses.createdAt)),
    tx.select().from(sitePages).where(eq(sitePages.tenantId, tenantId)),
    tx
      .select()
      .from(serviceCategories)
      .where(
        and(
          eq(serviceCategories.tenantId, tenantId),
          inArray(serviceCategories.businessId, activeBusinessIds),
        ),
      )
      .orderBy(asc(serviceCategories.sortOrder)),
    tx
      .select()
      .from(services)
      .where(
        and(
          eq(services.tenantId, tenantId),
          eq(services.isActive, true),
          inArray(services.businessId, activeBusinessIds),
        ),
      )
      .orderBy(asc(services.sortOrder), asc(services.createdAt)),
    tx
      .select()
      .from(staffMembers)
      .where(
        and(
          eq(staffMembers.tenantId, tenantId),
          eq(staffMembers.isActive, true),
          inArray(staffMembers.businessId, activeBusinessIds),
        ),
      )
      .orderBy(asc(staffMembers.sortOrder)),
    tx.select().from(staffServices).where(eq(staffServices.tenantId, tenantId)),
    tx
      .select()
      .from(testimonials)
      .where(and(eq(testimonials.tenantId, tenantId), eq(testimonials.isPublished, true)))
      .orderBy(asc(testimonials.sortOrder), asc(testimonials.createdAt)),
    tx
      .select()
      .from(openingHours)
      .where(eq(openingHours.tenantId, tenantId))
      .orderBy(asc(openingHours.weekday), asc(openingHours.opensAt)),
    tx
      .select()
      .from(assets)
      .where(and(eq(assets.tenantId, tenantId), eq(assets.status, "active")))
      .orderBy(asc(assets.sortOrder), asc(assets.createdAt)),
    tx
      .select()
      .from(tenantDomains)
      .where(and(eq(tenantDomains.tenantId, tenantId), eq(tenantDomains.isPrimary, true))),
    tx.select().from(googleReviews).where(eq(googleReviews.tenantId, tenantId)),
    tx
      .select({
        businessId: businessSettings.businessId,
        giftCardsEnabled: businessSettings.giftCardsEnabled,
        onlineBookingEnabled: businessSettings.onlineBookingEnabled,
        shopPickup: businessSettings.shopPickupEnabled,
        shopDelivery: businessSettings.shopDeliveryEnabled,
      })
      .from(businessSettings)
      .where(
        and(eq(businessSettings.tenantId, tenantId), inArray(businessSettings.businessId, activeBusinessIds)),
      ),
    // Prestations les plus réservées ces derniers temps (étiquette « Populaire »).
    tx
      .select({ serviceId: appointmentItems.serviceId, count: sql<number>`count(*)`.mapWith(Number) })
      .from(appointmentItems)
      .innerJoin(appointments, eq(appointments.id, appointmentItems.appointmentId))
      .where(
        and(
          eq(appointmentItems.tenantId, tenantId),
          inArray(appointments.status, ["confirmed", "attended"]),
          gte(appointments.startsAt, new Date(Date.now() - POPULAR_SERVICES.days * 86_400_000)),
        ),
      )
      .groupBy(appointmentItems.serviceId)
      .orderBy(desc(sql`count(*)`))
      .limit(POPULAR_SERVICES.max),
    // Entreprises qui ont au moins un produit en vente (boutique).
    tx
      .selectDistinct({ businessId: products.businessId })
      .from(products)
      .where(
        and(
          eq(products.tenantId, tenantId),
          eq(products.isActive, true),
          inArray(products.businessId, activeBusinessIds),
        ),
      ),
    // Contenu des forfaits (prestations comprises, même masquées).
    tx
      .select({
        packageId: servicePackageItems.packageId,
        name: services.name,
        priceCents: services.priceCents,
      })
      .from(servicePackageItems)
      .innerJoin(services, eq(services.id, servicePackageItems.serviceId))
      .where(eq(servicePackageItems.tenantId, tenantId))
      .orderBy(asc(servicePackageItems.position)),
  ]);
  const planFeatures = row.features as PlanFeatures;
  // Réservation en ligne : il faut que le pack l'inclue, puis que l'entreprise l'ait laissée ouverte.
  const bookingAllowed = planAllowsBooking(planFeatures);
  const bookingOpen = (businessId: string) =>
    bookingAllowed &&
    (settingsRows.find((item) => item.businessId === businessId)?.onlineBookingEnabled ?? true);
  const promoted = planFeatures.promotions
    ? await activePromotionPrices(tx, tenantId, { timezone: tenant.timezone, locale: lang })
    : new Map<string, ActivePromotion>();

  // Photo sans description : le nom de l'établissement et sa ville, lus par Google et les
  // lecteurs d'écran (une description écrite par la gérante passe avant).
  const defaultAlt = [tenant.name, tenant.city].filter(Boolean).join(" · ");
  const altOf = (value: LocalizedText | null | undefined) => text(value) || defaultAlt;
  const image = (assetId: string | null | undefined): SiteImage | null => {
    const asset = assetId ? assetRows.find((item) => item.id === assetId) : undefined;
    return asset
      ? { key: asset.storageKey, width: asset.width, height: asset.height, alt: altOf(asset.alt) }
      : null;
  };

  const pages = Object.fromEntries(
    pageRows.map((page) => {
      const content = (page.content ?? {}) as PageContent;
      const texts: Record<string, string> = {};
      for (const [field, value] of Object.entries(content)) {
        if (value && typeof value === "object") texts[field] = text(value as LocalizedText);
      }
      return [
        page.pageKey,
        {
          isPublished: page.isPublished,
          texts,
          photo: image((content.coverAssetId ?? content.photoAssetId) as string | undefined),
          // Accueil : petite photo en médaillon, à côté de la grande.
          secondPhoto: image(content.secondPhotoAssetId as string | undefined),
          seoTitle: text(page.seoTitle),
          seoDescription: text(page.seoDescription),
        },
      ];
    }),
  ) as Partial<
    Record<
      SitePageKey,
      {
        isPublished: boolean;
        texts: Record<string, string>;
        photo: SiteImage | null;
        secondPhoto: SiteImage | null;
        seoTitle: string;
        seoDescription: string;
      }
    >
  >;

  const siteServices: SiteService[] = serviceRows.map((service) => ({
    id: service.id,
    businessId: service.businessId,
    categoryId: service.categoryId,
    name: text(service.name),
    description: text(service.description),
    durationMinutes: service.durationMinutes,
    priceCents: service.priceCents,
    currency: service.currency,
    priceFrom: service.priceFrom,
    isOnlineBookable: service.isOnlineBookable,
    // Bouton « Réserver » : seulement si l'entreprise prend aussi des rendez-vous en ligne.
    bookOnline: service.isOnlineBookable && bookingOpen(service.businessId),
    ...(() => {
      const items = service.isPackage ? packageRows.filter((item) => item.packageId === service.id) : [];
      const separate = items.reduce((sum, item) => sum + item.priceCents, 0);
      return {
        includes: items.map((item) => text(item.name)),
        separateCents: separate > service.priceCents ? separate : null,
      };
    })(),
    promo: (() => {
      const promotion = promoted.get(service.id);
      return promotion
        ? {
            priceCents: promotion.priceCents,
            referenceCents: promotion.referenceCents,
            title: promotion.title,
            endsOn: promotion.endsOn,
          }
        : null;
    })(),
  }));

  const categories: SiteCategory[] = categoryRows
    .map((category) => ({
      id: category.id,
      businessId: category.businessId,
      name: text(category.name),
      slug: text(category.slug),
      description: text(category.description),
      details: text(category.details),
      icon: category.icon,
      isFeatured: category.isFeatured,
      inMenu: category.inMenu,
      isTraining: category.isTraining,
      logos: (category.logoAssetIds ?? []).map((assetId) => image(assetId)).filter((logo) => logo !== null),
      minPriceCents: Math.min(
        ...siteServices
          .filter((service) => service.categoryId === category.id)
          .map((s) => s.promo?.priceCents ?? s.priceCents),
      ),
      services: siteServices.filter((service) => service.categoryId === category.id),
    }))
    .filter((category) => category.services.length > 0 && category.slug);
  const uncategorized = siteServices.filter(
    (service) => !categories.some((category) => category.id === service.categoryId),
  );

  // Site de démonstration : ni carte cadeau ni boutique payables, et un bandeau le signale.
  const demo = await isDemoTenant(tx, tenantId);
  const features = demo ? { ...planFeatures, onlinePayment: false } : planFeatures;
  // Bandeau « offre du moment » : une ligne par promotion en cours.
  const offers = [...promoted.values()]
    .filter(
      (offer, index, list) => list.findIndex((item) => item.promotionId === offer.promotionId) === index,
    )
    .map((offer) => ({
      id: offer.promotionId,
      title: offer.title,
      endsOn: offer.endsOn,
      businessId: serviceRows.find((service) => promoted.get(service.id)?.promotionId === offer.promotionId)
        ?.businessId,
    }));
  const now = new Date();
  return {
    tenant: {
      id: tenant.id,
      name: tenant.name,
      status: tenant.status,
      phone: tenant.phone,
      email: tenant.email,
      address: [tenant.addressLine1, tenant.addressLine2].filter(Boolean).join(", "),
      postalCode: tenant.postalCode,
      city: tenant.city,
      country: tenant.country,
      latitude: tenant.latitude,
      longitude: tenant.longitude,
      timezone: tenant.timezone,
      currency: tenant.currency,
      businessCategory: tenant.businessCategory,
      theme: tenant.theme,
      templateKey: tenant.templateKey,
      colors: tenant.brand.colors,
      social: tenant.brand.social ?? {},
      contactBar: tenant.brand.contactBar ?? null,
      /** Menu principal réglé par la gérante (ordre, liens masqués, noms). */
      menu: tenant.brand.menu ?? {},
    },
    locale: lang,
    demo,
    features: {
      fullSite: Boolean(features.fullSite),
      testimonials: Boolean(features.testimonials),
      brandingFooter: Boolean(features.brandingFooter),
      promotions: Boolean(features.promotions),
      googleReviews: Boolean(features.googleReviews),
      giftCards: Boolean(features.giftCards),
      customerSpace: Boolean(features.customerSpace),
      commerce: Boolean(features.commerce),
      /** Chatbot du site (bulle « Une question ? »). */
      aiChatbot: Boolean(features.aiChatbot),
    },
    offers,
    /** Avis Google par entreprise (copie de moins de 30 jours ; sinon seulement le lien). */
    reviews: features.googleReviews
      ? businessRows
          .filter((business) => business.googlePlaceId)
          .map((business) => {
            const cache = reviewRows.find((item) => item.businessId === business.id);
            const fresh =
              cache && cache.placeId === business.googlePlaceId && isDisplayable(cache.fetchedAt, now);
            return {
              businessId: business.id,
              rating: fresh ? cache.rating : null,
              total: fresh ? cache.total : 0,
              reviews: fresh ? cache.reviews.filter((review) => review.text) : [],
              url: (fresh && cache.url) || placeReviewsUrl(business.googlePlaceId!),
            };
          })
      : [],
    /**
     * Entreprises qui vendent des cartes cadeaux en ligne (compte Stripe actif) : les
     * mêmes conditions que la page d'achat, pour ne jamais mener à une impasse.
     * Le site retire ensuite la liste si le paiement en ligne n'est pas configuré.
     */
    giftCardBusinessIds:
      features.giftCards && features.onlinePayment
        ? businessRows
            .filter(
              (business) =>
                business.stripeAccountId &&
                business.stripeChargesEnabled &&
                settingsRows.find((item) => item.businessId === business.id)?.giftCardsEnabled,
            )
            .map((business) => business.id)
        : [],
    /**
     * Entreprises dont la boutique est ouverte : pack avec la boutique, compte Stripe actif
     * et au moins un produit en vente (jamais un lien vers une boutique vide ou sans paiement).
     * Le site retire ensuite la liste si le paiement en ligne n'est pas configuré.
     */
    shopBusinessIds:
      features.commerce && features.onlinePayment
        ? businessRows
            .filter(
              (business) =>
                business.stripeAccountId &&
                business.stripeChargesEnabled &&
                shopRows.some((item) => item.businessId === business.id),
            )
            .map((business) => business.id)
        : [],
    /** Remise des commandes de chaque boutique : « pickup », « delivery » ou « both ». */
    shopModes: Object.fromEntries(
      settingsRows.map((item) => [
        item.businessId,
        item.shopPickup && item.shopDelivery ? "both" : item.shopDelivery ? "delivery" : "pickup",
      ]),
    ) as Record<string, ShopMode>,
    /** Au moins une entreprise du site prend des rendez-vous en ligne. */
    bookingEnabled:
      bookingAllowed &&
      (businessRows.length === 0 ||
        settingsRows.some(
          (item) => businessRows.some((b) => b.id === item.businessId) && item.onlineBookingEnabled,
        )),
    primaryHostname: domainRows[0]?.hostname ?? null,
    logo: image(tenant.brand.logoAssetId),
    pages,
    categories,
    uncategorized,
    services: siteServices,
    /** Prestations les plus réservées (étiquette « Populaire »). */
    popularServiceIds: popularRows
      .filter((row) => row.serviceId && row.count >= POPULAR_SERVICES.minBookings)
      .map((row) => row.serviceId!),
    /** Entreprises du site : nom affiché, identité légale (mentions légales). */
    businesses: businessRows.map((business) => ({
      id: business.id,
      name: business.name,
      legalName: business.legalName,
      siret: business.siret,
      vatNumber: business.vatNumber,
      phone: business.phone,
      email: business.email,
      address: [business.addressLine1, [business.postalCode, business.city].filter(Boolean).join(" ")]
        .filter(Boolean)
        .join(", "),
      isPrimary: business.isPrimary,
      /** Sa page sur le site (modèle Atelier) : /avec/<slug>. */
      slug: business.slug,
      title: text(business.profile.title),
      role: text(business.profile.role),
      bio: text(business.profile.bio),
      quote: text(business.profile.quote),
      availability: text(business.profile.availability),
      photo: image(business.profile.photoAssetId),
      shopName: business.profile.shopName ?? null,
      logo: image(business.profile.logoAssetId),
      social: business.profile.social ?? {},
      /** Réservation en ligne ouverte pour cette entreprise (sinon : appeler, écrire). */
      bookingEnabled: bookingOpen(business.id),
    })),
    staff: staffRows.map((member) => ({
      id: member.id,
      businessId: member.businessId,
      name: member.name,
      role: text(member.role),
      bio: text(member.bio),
      photo: image(member.photoAssetId),
      serviceIds: links.filter((link) => link.staffId === member.id).map((link) => link.serviceId),
    })),
    testimonials: features.testimonials
      ? testimonialRows.map((item) => ({
          id: item.id,
          authorName: item.authorName,
          text: text(item.text),
          rating: item.rating,
        }))
      : [],
    /** Horaires du lieu : ceux de toutes ses entreprises, sans doublon. */
    openingHours: mergeHours(
      hourRows.map((range) => ({
        weekday: range.weekday,
        opensAt: range.opensAt.slice(0, 5),
        closesAt: range.closesAt.slice(0, 5),
      })),
    ),
    gallery: assetRows
      .filter((asset) => asset.kind === "gallery")
      .map((asset) => ({
        key: asset.storageKey,
        width: asset.width,
        height: asset.height,
        alt: altOf(asset.alt),
      })),
  };
}

type HourRange = { weekday: number; opensAt: string; closesAt: string };

/** Réunit les plages de plusieurs entreprises : une plage par période d'ouverture du lieu. */
export function mergeHours(ranges: HourRange[]): HourRange[] {
  const merged: HourRange[] = [];
  const sorted = [...ranges].sort((a, b) => a.weekday - b.weekday || a.opensAt.localeCompare(b.opensAt));
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last && last.weekday === range.weekday && range.opensAt <= last.closesAt) {
      if (range.closesAt > last.closesAt) last.closesAt = range.closesAt;
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

/** Pages du menu d'un site complet : seules celles qui ont du contenu (et ne sont pas masquées). */
export function visibleSections(site: NonNullable<SiteData>) {
  if (!site.features.fullSite)
    return {
      services: false,
      story: false,
      about: false,
      gallery: false,
      testimonials: false,
      practical: false,
    };
  const published = (key: SitePageKey) => site.pages[key]?.isPublished !== false;
  return {
    services: site.services.length > 0,
    // « À propos » : dès que la gérante a écrit son texte.
    story: published("story") && Boolean(site.pages.story?.texts.body),
    about: published("about") && (Boolean(site.pages.about?.texts.body) || site.staff.length > 0),
    gallery: published("gallery") && site.gallery.length > 0,
    // Page des avis : témoignages saisis, ou avis Google de l'établissement.
    testimonials:
      published("testimonials") &&
      (site.testimonials.length > 0 || site.reviews.some((item) => item.reviews.length > 0)),
    practical: true,
  };
}

/** Site au modèle Atelier (une page par professionnelle) : réservé au site complet. */
export function isAtelier(site: NonNullable<SiteData>) {
  return site.tenant.templateKey === "atelier" && site.features.fullSite;
}

/** Petite photo du haut de l'accueil Atelier : celle de la page L'établissement, sinon la première de la galerie. */
export function heroSecondPhoto(site: NonNullable<SiteData>) {
  return site.pages.home?.secondPhoto ?? site.pages.about?.photo ?? site.gallery[0] ?? null;
}

/**
 * Photos de « L'institut » (accueil et page L'établissement) : les deux dernières de la galerie
 * qui ne sont pas déjà en haut de l'accueil ni sur les cartes des professionnelles.
 * À défaut, la photo de la page L'établissement.
 */
export function institutePhotos(site: NonNullable<SiteData>): SiteImage[] {
  const shown = new Set(
    [site.pages.home?.photo, heroSecondPhoto(site), ...site.businesses.map((business) => business.photo)].map(
      (photo) => photo?.key,
    ),
  );
  const fresh = [...site.gallery].reverse().filter((photo) => !shown.has(photo.key));
  return (fresh.length > 0 ? fresh : [site.pages.about?.photo]).filter((photo) => photo != null).slice(0, 2);
}

/** Avis Google affichés pour tout le site : ceux de l'entreprise principale, sinon de la première fiche. */
export function siteReviews(site: NonNullable<SiteData>) {
  const primary = site.businesses.find((business) => business.isPrimary);
  return (
    site.reviews.find((item) => item.businessId === primary?.id) ??
    site.reviews.find((item) => item.rating !== null) ??
    site.reviews[0] ??
    null
  );
}
