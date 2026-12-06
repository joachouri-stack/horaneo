"use server";

import { savePackage } from "@/modules/catalog/packages";
import { requestSiteReview, startSiteSetup } from "@/modules/setup/site-setup";
import { queueStripeInvite } from "@/modules/payments/connect";

import { categoryFields } from "@/modules/catalog/icons";
import { billingGateway } from "@/lib/payments/stripe-billing";
import { changePlanManually } from "@/modules/billing/subscriptions";
import { giftMonths } from "@/modules/billing/gift-months";
import { giftSmsPack } from "@/modules/billing/sms-packs";
import { cancelTenantDeletion, scheduleTenantDeletion } from "@/modules/tenants/deletion";
import { completeOrdersOfTenant, linkOrderToTenant } from "@/modules/orders/orders";
import { getLocale, getTranslations } from "next-intl/server";
import { z } from "zod";
import { redirect } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/translator";
import { adminMutation, form, type ActionResult } from "@/lib/admin/mutation";
import { menuFields, saveSiteMenu, type MenuPageKey } from "@/modules/site/menu";
import { storage } from "@/lib/storage";
import {
  addCategoryLogo,
  deleteCategory,
  deleteService,
  moveCategory,
  moveService,
  saveCategory,
  saveService,
} from "@/modules/catalog/services";
import {
  MANAGER_PAGE_KEYS,
  PAGE_TEXT_FIELDS,
  replaceHomeCover,
  restoreHomeCover,
  SITE_PAGE_KEYS,
  updatePage,
  updatePageTexts,
  ensureSitePage,
  replacePagePhoto,
  restorePreviousVersion,
} from "@/modules/content/pages";
import { deleteTestimonial, saveTestimonial } from "@/modules/content/testimonials";
import { moveAsset, restoreAsset, retireAsset, uploadAsset, uploadLogo } from "@/modules/media/assets";
import { replaceOpeningHours } from "@/modules/schedule/opening-hours";
import { deleteStaff, saveStaff } from "@/modules/team/staff";
import {
  addBusinessManager,
  replaceBusinessManager,
  createBusiness,
  setBusinessLogo,
} from "@/modules/businesses/businesses";
import { createTenant } from "@/modules/tenants/create";
import {
  addCustomDomain,
  markDomainActive,
  removeCustomDomain,
  setPrimaryDomain,
} from "@/modules/tenants/domains";
import {
  changeStatus,
  setBrandPalette,
  updateAppearance,
  updateContactBar,
  updateIdentity,
  updateSocial,
} from "@/modules/tenants/update";
import type { LogoPalette } from "@/lib/images/palette";

/**
 * Actions de l'espace admin sur les clients. Chacune passe par adminMutation :
 * droits revérifiés, transaction, journal.
 */

type Previous = ActionResult<unknown> | null;

const uuid = z.uuid();
const tenantIdOf = (data: FormData) => uuid.parse(form.text(data, "tenantId"));
const businessIdOf = (data: FormData) => uuid.parse(form.text(data, "businessId"));
const idOf = (data: FormData, key = "id") => {
  const value = form.optional(data, key);
  return value ? uuid.parse(value) : undefined;
};

// ─── Création ─────────────────────────────────────────────────────────────────

export async function createTenantAction(
  _previous: Previous,
  data: FormData,
): Promise<ActionResult<unknown>> {
  const result = await adminMutation(
    (created: Awaited<ReturnType<typeof createTenant>>) => ({
      action: "tenant.created",
      tenantId: created.tenant.id,
      details: { slug: created.tenant.slug, planCode: form.text(data, "planCode") },
    }),
    async (tx) => {
      const created = await createTenant(tx, {
        name: form.text(data, "name"),
        slug: form.text(data, "slug"),
        planCode: form.text(data, "planCode"),
        managerEmail: form.text(data, "managerEmail"),
        managerName: form.optional(data, "managerName"),
        phone: form.optional(data, "phone"),
        email: form.optional(data, "email"),
      });
      // Site créé à partir d'une commande : l'abonnement déjà payé lui est rattaché.
      const orderId = form.optional(data, "orderId");
      if (orderId) await linkOrderToTenant(tx, z.uuid().parse(orderId), created.tenant.id, billingGateway());
      return created;
    },
  );
  if (!result.ok) return result;
  redirect({
    href: { pathname: `/admin/clients/${result.data!.tenant.id}/modele`, query: { assistant: "1" } },
    locale: resolveLocale(await getLocale()),
  });
  return { ok: true };
}

// ─── Fiche : statut, pack, domaines ──────────────────────────────────────────

export async function changeStatusAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const action = z.enum(["activate", "suspend", "reactivate"]).parse(form.text(data, "statusAction"));
  return adminMutation(
    (change: Awaited<ReturnType<typeof changeStatus>>) => ({
      action: `tenant.${action}`,
      tenantId,
      details: change,
    }),
    async (tx) => {
      const change = await changeStatus(tx, tenantId, action);
      // Mise en ligne : la commande éventuelle est terminée et le professionnel prévenu.
      if (action === "activate") await completeOrdersOfTenant(tx, tenantId);
      return change;
    },
  );
}

export async function changePlanAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const planCode = form.text(data, "planCode");
  return adminMutation(
    (change: Awaited<ReturnType<typeof changePlanManually>>) => ({
      action: "tenant.plan_changed",
      tenantId,
      details: change,
    }),
    (tx) => changePlanManually(tx, tenantId, planCode),
  );
}

export async function addDomainAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const hostname = form.text(data, "hostname");
  return adminMutation(
    (domain: { hostname: string }) => ({
      action: "domain.added",
      tenantId,
      details: { hostname: domain.hostname },
    }),
    (tx) => addCustomDomain(tx, tenantId, hostname),
  );
}

export async function domainAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const domainId = idOf(data, "domainId")!;
  const operation = z.enum(["activate", "primary", "remove"]).parse(form.text(data, "operation"));
  const run = { activate: markDomainActive, primary: setPrimaryDomain, remove: removeCustomDomain }[
    operation
  ];
  return adminMutation(
    (domain: { hostname: string }) => ({
      action: `domain.${operation}`,
      tenantId,
      details: { hostname: domain.hostname },
    }),
    (tx) => run(tx, tenantId, domainId),
  );
}

// ─── Coordonnées, modèle, logo ───────────────────────────────────────────────

export async function updateIdentityAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const keys = [
    "name",
    "slug",
    "phone",
    "email",
    "addressLine1",
    "addressLine2",
    "postalCode",
    "city",
    "country",
    "timezone",
    "latitude",
    "longitude",
  ] as const;
  const input = Object.fromEntries(keys.map((key) => [key, form.text(data, key)])) as Record<
    (typeof keys)[number],
    string
  >;
  return adminMutation({ action: "tenant.identity_updated", tenantId }, (tx) =>
    updateIdentity(tx, tenantId, input),
  );
}

// ─── Entreprises ──────────────────────────────────────────────────────────────

const businessFields = (data: FormData) => ({
  name: form.text(data, "name"),
  legalName: form.optional(data, "legalName"),
  siret: form.optional(data, "siret"),
  vatNumber: form.optional(data, "vatNumber"),
  email: form.optional(data, "email"),
  phone: form.optional(data, "phone"),
  addressLine1: form.optional(data, "addressLine1"),
  postalCode: form.optional(data, "postalCode"),
  city: form.optional(data, "city"),
  ...(data.has("googlePlaceId") ? { googlePlaceId: form.text(data, "googlePlaceId") } : {}),
});

/** Logo propre à une entreprise : image gardée entière (type « Autre »). */
export async function uploadBusinessLogoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const businessId = businessIdOf(data);
  const bytes = (await form.file(data, "file")) ?? new Uint8Array();
  return adminMutation(
    { action: "business.logo_updated", tenantId, targetType: "business", targetId: businessId, businessId },
    async (tx, context) => {
      const asset = await uploadAsset(tx, storage(), tenantId, {
        bytes,
        kind: "other",
        uploadedByUserId: context.userId,
      });
      return setBusinessLogo(tx, tenantId, businessId, asset.id);
    },
  );
}

export async function removeBusinessLogoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const businessId = businessIdOf(data);
  return adminMutation(
    { action: "business.logo_removed", tenantId, targetType: "business", targetId: businessId, businessId },
    (tx) => setBusinessLogo(tx, tenantId, businessId, null),
  );
}

export async function updateSocialAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return adminMutation({ action: "tenant.social_updated", tenantId }, (tx) =>
    updateSocial(tx, tenantId, {
      instagram: form.optional(data, "instagram"),
      facebook: form.optional(data, "facebook"),
    }),
  );
}

export async function updateContactBarAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return adminMutation({ action: "tenant.contact_bar_updated", tenantId }, (tx) =>
    updateContactBar(tx, tenantId, {
      mode: form.text(data, "mode") as "call",
      phone: form.optional(data, "contactPhone") ?? undefined,
    }),
  );
}

export async function createBusinessAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const result = await adminMutation(
    ({ business }: Awaited<ReturnType<typeof createBusiness>>) => ({
      action: "business.created",
      tenantId,
      targetType: "business",
      targetId: business.id,
    }),
    (tx) =>
      createBusiness(tx, tenantId, {
        ...businessFields(data),
        managerEmail: form.text(data, "managerEmail"),
        managerName: form.optional(data, "managerName") ?? null,
      }),
  );
  if (result.ok) {
    const t = await getTranslations("admin.tenant.businesses");
    return { ...result, message: t("added") };
  }
  return result;
}

export async function addBusinessManagerAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const result = await adminMutation(
    ({ business, managerId }: Awaited<ReturnType<typeof addBusinessManager>>) => ({
      action: "business.manager_added",
      tenantId,
      targetType: "business",
      targetId: business.id,
      details: { managerId },
    }),
    (tx) =>
      addBusinessManager(tx, tenantId, {
        businessId: businessIdOf(data),
        email: form.text(data, "managerEmail"),
        name: form.optional(data, "managerName") ?? null,
      }),
  );
  if (result.ok) {
    const t = await getTranslations("admin.tenant.businesses");
    return { ...result, message: t("managerAdded") };
  }
  return result;
}

export async function replaceBusinessManagerAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const result = await adminMutation(
    ({ business, managerId, removedIds }: Awaited<ReturnType<typeof replaceBusinessManager>>) => ({
      action: "business.manager_replaced",
      tenantId,
      targetType: "business",
      targetId: business.id,
      details: { managerId, removedIds },
    }),
    (tx) =>
      replaceBusinessManager(tx, tenantId, {
        businessId: businessIdOf(data),
        email: form.text(data, "managerEmail"),
        name: form.optional(data, "managerName") ?? null,
      }),
  );
  if (result.ok) {
    const t = await getTranslations("admin.tenant.businesses");
    return { ...result, message: t("managerReplaced") };
  }
  return result;
}

export async function sendStripeInviteAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const businessId = businessIdOf(data);
  const result = await adminMutation(
    { action: "business.stripe_invite", tenantId, targetType: "business", targetId: businessId, businessId },
    (tx) => queueStripeInvite(tx, tenantId, { businessId }),
  );
  if (result.ok) {
    const t = await getTranslations("admin.tenant.overview");
    return { ...result, message: t("stripeInviteSent") };
  }
  return result;
}

export async function updateAppearanceAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return adminMutation({ action: "tenant.appearance_updated", tenantId }, (tx) =>
    updateAppearance(tx, tenantId, {
      businessCategory: form.optional(data, "businessCategory"),
      templateKey: form.text(data, "templateKey") as "wellness",
      theme: form.text(data, "theme") as "light",
      primary: form.text(data, "primary"),
      secondary: form.text(data, "secondary"),
    }),
  );
}

export async function uploadLogoAction(
  _previous: Previous,
  data: FormData,
): Promise<ActionResult<LogoPalette>> {
  const tenantId = tenantIdOf(data);
  const bytes = (await form.file(data, "file")) ?? new Uint8Array();
  const result = await adminMutation(
    (logo: { assetId: string }) => ({
      action: "asset.logo_uploaded",
      tenantId,
      targetType: "asset",
      targetId: logo.assetId,
    }),
    (tx, context) => uploadLogo(tx, storage(), tenantId, bytes, context.userId),
  );
  return result.ok ? { ok: true, data: result.data!.palette } : result;
}

// ─── Prestations ──────────────────────────────────────────────────────────────

export async function saveCategoryAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const id = idOf(data);
  return adminMutation(
    { action: id ? "category.updated" : "category.created", tenantId, businessId: businessIdOf(data) },
    (tx) => saveCategory(tx, tenantId, categoryFields(data), id),
  );
}

/** Logo envoyé depuis la catégorie : image gardée entière (type « Autre »), aussitôt cochée. */
export async function addCategoryLogoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const id = idOf(data)!;
  const bytes = (await form.file(data, "file")) ?? new Uint8Array();
  return adminMutation(
    { action: "category.logo_added", tenantId, targetId: id, businessId: businessIdOf(data) },
    async (tx, context) => {
      const asset = await uploadAsset(tx, storage(), tenantId, {
        bytes,
        kind: "other",
        uploadedByUserId: context.userId,
        alt: form.optional(data, "alt"),
      });
      return addCategoryLogo(tx, tenantId, id, asset.id);
    },
  );
}

export async function deleteCategoryAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const id = idOf(data)!;
  return adminMutation(
    { action: "category.deleted", tenantId, targetId: id, businessId: businessIdOf(data) },
    (tx) => deleteCategory(tx, tenantId, id),
  );
}

/** Place d'une catégorie ou d'une prestation : « monter » ou « descendre » d'un cran. */
export async function moveCatalogAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const id = idOf(data)!;
  const direction = form.text(data, "direction") === "up" ? "up" : "down";
  const kind = form.text(data, "kind") === "category" ? "category" : "service";
  return adminMutation(
    { action: `${kind}.moved`, tenantId, targetId: id, businessId: businessIdOf(data) },
    (tx) =>
      kind === "category"
        ? moveCategory(tx, tenantId, id, direction)
        : moveService(tx, tenantId, id, direction),
  );
}

export async function saveServiceAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const id = idOf(data);
  return adminMutation(
    {
      action: id ? "service.updated" : "service.created",
      tenantId,
      targetId: id,
      businessId: businessIdOf(data),
    },
    (tx) =>
      saveService(
        tx,
        tenantId,
        {
          name: form.text(data, "name"),
          description: form.optional(data, "description"),
          categoryId: form.optional(data, "categoryId") ?? null,
          durationMinutes: form.text(data, "durationMinutes") as unknown as number,
          bufferMinutes: (form.optional(data, "bufferMinutes") ?? "0") as unknown as number,
          price: form.text(data, "price"),
          cost: form.text(data, "cost"),
          priceFrom: form.bool(data, "priceFrom"),
          isOnlineBookable: form.bool(data, "isOnlineBookable"),
          isActive: form.bool(data, "isActive"),
          // Temps de pose : champs absents (formulaire sans pose) → inchangé.
          processingMinutes: data.has("processingMinutes")
            ? ((form.optional(data, "processingMinutes") ?? "0") as unknown as number)
            : undefined,
          processingStartMinutes: data.has("processingStartMinutes")
            ? ((form.optional(data, "processingStartMinutes") ?? null) as unknown as number | null)
            : undefined,
        },
        id,
      ),
  );
}

/** Forfait : plusieurs prestations vendues ensemble à un prix spécial. */
export async function savePackageAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const id = idOf(data);
  return adminMutation(
    {
      action: id ? "package.updated" : "package.created",
      tenantId,
      targetId: id,
      businessId: businessIdOf(data),
    },
    (tx) =>
      savePackage(
        tx,
        tenantId,
        {
          name: form.text(data, "name"),
          description: form.optional(data, "description"),
          categoryId: form.optional(data, "categoryId") ?? null,
          serviceIds: form.all(data, "serviceIds"),
          price: form.text(data, "price"),
          isOnlineBookable: form.bool(data, "isOnlineBookable"),
          isActive: form.bool(data, "isActive"),
        },
        id,
      ),
  );
}

export async function deleteServiceAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const id = idOf(data)!;
  const result = await adminMutation(
    { action: "service.deleted", tenantId, targetId: id, businessId: businessIdOf(data) },
    (tx) => deleteService(tx, tenantId, id),
  );
  if (result.ok && result.data?.deleted === false) {
    const t = await getTranslations("admin.tenant.services");
    return { ...result, message: t("deactivatedInstead") };
  }
  return result;
}

// ─── Équipe ───────────────────────────────────────────────────────────────────

export async function saveStaffAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const id = idOf(data);
  return adminMutation(
    {
      action: id ? "staff.updated" : "staff.created",
      tenantId,
      targetId: id,
      businessId: businessIdOf(data),
    },
    (tx) =>
      saveStaff(
        tx,
        tenantId,
        {
          name: form.text(data, "name"),
          role: form.optional(data, "role"),
          bio: form.optional(data, "bio"),
          color: form.optional(data, "color"),
          isActive: form.bool(data, "isActive"),
          serviceIds: form.all(data, "serviceIds"),
          photoAssetId: form.optional(data, "photoAssetId") ?? null,
        },
        id,
      ),
  );
}

export async function deleteStaffAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const id = idOf(data)!;
  const result = await adminMutation(
    { action: "staff.deleted", tenantId, targetId: id, businessId: businessIdOf(data) },
    (tx) => deleteStaff(tx, tenantId, id),
  );
  if (result.ok && result.data?.deleted === false) {
    const t = await getTranslations("admin.tenant.team");
    return { ...result, message: t("deactivatedInstead", { upcoming: result.data.upcoming }) };
  }
  return result;
}

// ─── Horaires ─────────────────────────────────────────────────────────────────

export async function saveHoursAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const ranges = form
    .all(data, "range")
    .map((value) => {
      const [weekday, opensAt, closesAt] = value.split("|");
      return { weekday: Number(weekday), opensAt, closesAt };
    })
    .filter((range) => range.opensAt && range.closesAt);
  return adminMutation({ action: "hours.updated", tenantId, businessId: businessIdOf(data) }, (tx) =>
    replaceOpeningHours(tx, tenantId, ranges),
  );
}

// ─── Textes des pages ─────────────────────────────────────────────────────────

export async function savePageAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const pageKey = z.enum(SITE_PAGE_KEYS).parse(form.text(data, "pageKey"));
  const texts = Object.fromEntries(
    PAGE_TEXT_FIELDS[pageKey].map((field) => [field, form.text(data, `text.${field}`)]),
  );
  const photo = data.has("photoAssetId") ? (form.optional(data, "photoAssetId") ?? null) : undefined;
  return adminMutation({ action: "page.updated", tenantId, details: { pageKey } }, async (tx) => {
    // Page ajoutée après la création du site (« À propos ») : créée au premier enregistrement.
    await ensureSitePage(tx, tenantId, pageKey);
    return updatePage(tx, tenantId, {
      pageKey,
      texts,
      seoTitle: form.text(data, "seoTitle"),
      seoDescription: form.text(data, "seoDescription"),
      photoAssetId: photo,
      isPublished: form.bool(data, "isPublished"),
    });
  });
}

// ─── Photos ───────────────────────────────────────────────────────────────────

export async function uploadPhotoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const kind = z.enum(["gallery", "cover", "staff", "service", "other"]).parse(form.text(data, "kind"));
  const bytes = (await form.file(data, "file")) ?? new Uint8Array();
  return adminMutation(
    (asset: { id: string }) => ({
      action: "asset.uploaded",
      tenantId,
      targetType: "asset",
      targetId: asset.id,
      details: { kind },
    }),
    (tx, context) =>
      uploadAsset(tx, storage(), tenantId, {
        bytes,
        kind,
        uploadedByUserId: context.userId,
        alt: form.optional(data, "alt"),
      }),
  );
}

export async function photoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const id = idOf(data)!;
  const operation = z.enum(["retire", "restore", "up", "down"]).parse(form.text(data, "operation"));
  return adminMutation(
    {
      action: operation === "up" || operation === "down" ? "asset.moved" : `asset.${operation}d`,
      tenantId,
      targetType: "asset",
      targetId: id,
    },
    async (tx) => {
      // Monter ou descendre : place de la photo parmi celles du même emplacement.
      if (operation === "up" || operation === "down") await moveAsset(tx, tenantId, id, operation);
      else if (operation === "retire") await retireAsset(tx, tenantId, id);
      else await restoreAsset(tx, tenantId, id);
    },
  );
}

// ─── Éditeur du site (même écran que « Mon site » de la gérante) ─────────────

/** Palette de couleurs choisie d'un clic. */
export async function savePaletteAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return adminMutation({ action: "brand.palette_updated", tenantId }, (tx) =>
    setBrandPalette(tx, tenantId, { palette: form.text(data, "palette") }),
  );
}

/** Grande photo de l'accueil : envoyée, puis mise à la place de l'ancienne. */
export async function uploadHomeCoverAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const bytes = (await form.file(data, "file")) ?? new Uint8Array();
  return adminMutation({ action: "page.cover_updated", tenantId }, async (tx, context) => {
    const asset = await uploadAsset(tx, storage(), tenantId, {
      bytes,
      kind: "cover",
      uploadedByUserId: context.userId,
      alt: form.optional(data, "alt"),
    });
    await replaceHomeCover(tx, tenantId, asset.id);
    return { assetId: asset.id };
  });
}

/** Textes d'une page modifiés dans l'éditeur : seuls les champs affichés (ni référencement, ni publication). */
export async function savePageTextsAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const pageKey = z.enum(MANAGER_PAGE_KEYS).parse(form.text(data, "pageKey"));
  const texts = Object.fromEntries(
    PAGE_TEXT_FIELDS[pageKey]
      .filter((field) => data.has(`text.${field}`))
      .map((field) => [field, form.text(data, `text.${field}`)]),
  );
  return adminMutation({ action: "page.texts_updated", tenantId, details: { pageKey } }, async (tx) => {
    await ensureSitePage(tx, tenantId, pageKey);
    return updatePageTexts(tx, tenantId, { pageKey, texts });
  });
}

// ─── Témoignages ──────────────────────────────────────────────────────────────

export async function saveTestimonialAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const id = idOf(data);
  return adminMutation(
    { action: id ? "testimonial.updated" : "testimonial.created", tenantId, targetId: id },
    (tx) =>
      saveTestimonial(
        tx,
        tenantId,
        {
          authorName: form.text(data, "authorName"),
          text: form.text(data, "text"),
          rating: form.optional(data, "rating") ? Number(form.text(data, "rating")) : null,
          isPublished: form.bool(data, "isPublished"),
        },
        id,
      ),
  );
}

export async function deleteTestimonialAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const id = idOf(data)!;
  return adminMutation({ action: "testimonial.deleted", tenantId, targetId: id }, (tx) =>
    deleteTestimonial(tx, tenantId, id),
  );
}

// ─── Mise en route du site ───────────────────────────────────────────────────

/** Ouvre le suivi de mise en route (site créé avant ce suivi, ou pack changé). */
export async function startSiteSetupAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return adminMutation({ action: "setup.started", tenantId }, (tx) => startSiteSetup(tx, tenantId));
}

/** Site prêt : le client est invité à le valider depuis son espace. */
export async function requestSiteReviewAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return adminMutation({ action: "setup.review_requested", tenantId }, (tx) =>
    requestSiteReview(tx, tenantId),
  );
}

/** Éditeur du site (admin) → Menu du site : nom de la page, catégories et pages du menu. */
export async function saveSiteMenuAdminAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const businessId = businessIdOf(data);
  return adminMutation({ action: "site.menu", tenantId, businessId }, (tx) =>
    saveSiteMenu(tx, tenantId, businessId, {
      businessTitle: data.has("businessTitle") ? form.text(data, "businessTitle") : undefined,
      categoryIds: form.all(data, "categoryIds"),
      inMenu: form.all(data, "inMenu"),
      pageKeys: form.all(data, "pageKeys") as MenuPageKey[],
      published: form.all(data, "published") as MenuPageKey[],
      ...menuFields(data),
    }),
  );
}

/** Éditeur du site (admin) : photo de la page « À propos ». */
export async function uploadStoryPhotoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const bytes = (await form.file(data, "file")) ?? new Uint8Array();
  return adminMutation({ action: "page.story_photo_updated", tenantId }, async (tx, context) => {
    await ensureSitePage(tx, tenantId, "story");
    const { id: assetId } = await uploadAsset(tx, storage(), tenantId, {
      bytes,
      kind: "cover",
      uploadedByUserId: context.userId,
      alt: form.optional(data, "alt"),
    });
    await replacePagePhoto(tx, tenantId, "story", assetId);
    return { assetId };
  });
}

/** Éditeur du site (admin) : photo de la page « À propos » retirée. */
export async function removeStoryPhotoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return adminMutation({ action: "page.story_photo_removed", tenantId }, async (tx) => {
    await ensureSitePage(tx, tenantId, "story");
    await replacePagePhoto(tx, tenantId, "story", null);
  });
}

/** Éditeur du site (admin) : « Revenir à la version précédente » d'une page. */
export async function restorePageVersionAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const pageKey = z.enum(SITE_PAGE_KEYS).parse(form.text(data, "pageKey"));
  return adminMutation({ action: "page.version_restored", tenantId, details: { pageKey } }, (tx) =>
    restorePreviousVersion(tx, tenantId, pageKey),
  );
}

/** Éditeur du site (admin) : petite photo en médaillon de l'accueil. */
export async function uploadHomeSecondPhotoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const bytes = (await form.file(data, "file")) ?? new Uint8Array();
  return adminMutation({ action: "page.second_photo_updated", tenantId }, async (tx, context) => {
    const { id: assetId } = await uploadAsset(tx, storage(), tenantId, {
      bytes,
      kind: "cover",
      uploadedByUserId: context.userId,
      alt: form.optional(data, "alt"),
    });
    await replacePagePhoto(tx, tenantId, "home", assetId, "secondPhotoAssetId");
    return { assetId };
  });
}

/** Éditeur du site (admin) : petite photo de l'accueil retirée. */
/** Accueil : une grande photo retirée récemment, remise en place. */
export async function restoreHomeCoverAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const assetId = z.uuid().parse(form.text(data, "id"));
  return adminMutation({ action: "page.cover_restored", tenantId }, (tx) =>
    restoreHomeCover(tx, tenantId, assetId),
  );
}

export async function removeHomeSecondPhotoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return adminMutation({ action: "page.second_photo_removed", tenantId }, (tx) =>
    replacePagePhoto(tx, tenantId, "home", null, "secondPhotoAssetId"),
  );
}

/** Suppression définitive d'un client : programmée (annulable pendant le délai), nom retapé pour confirmer. */
export async function scheduleDeletionAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return adminMutation(
    (result: Awaited<ReturnType<typeof scheduleTenantDeletion>>) => ({
      action: "tenant.deletion_scheduled",
      tenantId,
      details: result,
    }),
    (tx) => scheduleTenantDeletion(tx, tenantId, { confirmName: form.text(data, "confirmName") }),
  );
}

export async function cancelDeletionAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return adminMutation({ action: "tenant.deletion_cancelled", tenantId }, (tx) =>
    cancelTenantDeletion(tx, tenantId),
  );
}

/** Mois offerts à un client abonné (crédit sur son compte Stripe, déduit de ses prochaines factures). */
/** Geste commercial : SMS offerts au client (recharge gratuite). */
export async function giftSmsAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return adminMutation(
    (result: Awaited<ReturnType<typeof giftSmsPack>>) => ({
      action: "tenant.sms_gifted",
      tenantId,
      targetType: "sms_pack",
      targetId: result.smsPackId,
      details: { count: result.count },
    }),
    (tx) => giftSmsPack(tx, tenantId, { count: form.text(data, "count") }),
  );
}

export async function giftMonthsAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return adminMutation(
    (result: Awaited<ReturnType<typeof giftMonths>>) => ({
      action: "tenant.months_gifted",
      tenantId,
      details: result,
    }),
    (tx) => giftMonths(tx, tenantId, { months: form.text(data, "months") }, billingGateway()),
  );
}
