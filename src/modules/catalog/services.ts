import { and, asc, count, eq, gt, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Transaction } from "@/db/client";
import {
  assets,
  serviceCategories,
  servicePackageItems,
  services,
  staffServices,
  tenants,
} from "@/db/schema";
import { setLocalized } from "@/modules/content/localized";
import { pickLocalized, type Locale } from "@/i18n/locales";
import { slugify } from "@/modules/tenants/slug";
import { CATEGORY_ICONS } from "./icons";
import { reorderedPositions } from "@/modules/ordering";
import { AppError } from "@/modules/errors";
import { assertQuota } from "@/modules/quotas";
import { TEXT_LIMITS } from "@/config/text-limits";

/** Catégories et prestations d'un établissement. */

async function tenantInfo(tx: Transaction, tenantId: string) {
  const [tenant] = await tx
    .select({ locale: tenants.defaultLocale, currency: tenants.currency })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  if (!tenant) throw new AppError("not_found");
  return tenant;
}

// ─── Catégories ───────────────────────────────────────────────────────────────

export const categoryInput = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(TEXT_LIMITS.serviceDescription).optional(),
  /** Absent : inchangé. */
  details: z.string().trim().max(TEXT_LIMITS.categoryDetails).optional(),
  /** Absent : inchangé. */
  icon: z.enum(CATEGORY_ICONS).nullable().optional(),
  isFeatured: z.boolean().optional(),
  inMenu: z.boolean().optional(),
  /** Page « formation » dédiée. Absent : inchangé. */
  isTraining: z.boolean().optional(),
  /** Logos de sa page (photos du site). Absent : inchangé. */
  logoAssetIds: z.array(z.uuid()).max(6).optional(),
});

/** Les logos doivent être des photos de ce site. */
async function assertOwnAssets(tx: Transaction, tenantId: string, ids: string[]) {
  if (ids.length === 0) return;
  const found = await tx
    .select({ id: assets.id })
    .from(assets)
    .where(and(eq(assets.tenantId, tenantId), inArray(assets.id, ids)));
  if (found.length !== new Set(ids).size) throw new AppError("invalid", "logoAssetIds");
}

export async function listCategories(tx: Transaction, tenantId: string) {
  return tx
    .select()
    .from(serviceCategories)
    .where(eq(serviceCategories.tenantId, tenantId))
    .orderBy(asc(serviceCategories.sortOrder), asc(serviceCategories.createdAt));
}

export async function saveCategory(
  tx: Transaction,
  tenantId: string,
  raw: z.input<typeof categoryInput>,
  categoryId?: string,
) {
  const input = categoryInput.parse(raw);
  const { locale } = await tenantInfo(tx, tenantId);
  if (input.logoAssetIds) await assertOwnAssets(tx, tenantId, input.logoAssetIds);
  if (categoryId) {
    const [existing] = await tx
      .select()
      .from(serviceCategories)
      .where(and(eq(serviceCategories.id, categoryId), eq(serviceCategories.tenantId, tenantId)));
    if (!existing) throw new AppError("not_found");
    const [updated] = await tx
      .update(serviceCategories)
      .set({
        name: setLocalized(existing.name, locale, input.name),
        slug: setLocalized(existing.slug, locale, slugify(input.name)),
        description: setLocalized(existing.description, locale, input.description),
        ...(input.details !== undefined
          ? { details: setLocalized(existing.details, locale, input.details) }
          : {}),
        ...(input.icon !== undefined ? { icon: input.icon } : {}),
        ...(input.isFeatured !== undefined ? { isFeatured: input.isFeatured } : {}),
        ...(input.inMenu !== undefined ? { inMenu: input.inMenu } : {}),
        ...(input.isTraining !== undefined ? { isTraining: input.isTraining } : {}),
        ...(input.logoAssetIds !== undefined ? { logoAssetIds: [...new Set(input.logoAssetIds)] } : {}),
      })
      .where(eq(serviceCategories.id, existing.id))
      .returning();
    return updated;
  }
  const [{ value: position }] = await tx
    .select({ value: count() })
    .from(serviceCategories)
    .where(eq(serviceCategories.tenantId, tenantId));
  const [created] = await tx
    .insert(serviceCategories)
    .values({
      tenantId,
      name: setLocalized({}, locale, input.name),
      slug: setLocalized({}, locale, slugify(input.name)),
      description: setLocalized({}, locale, input.description),
      details: setLocalized({}, locale, input.details),
      icon: input.icon ?? null,
      isFeatured: input.isFeatured ?? false,
      inMenu: input.inMenu ?? false,
      isTraining: input.isTraining ?? false,
      logoAssetIds: [...new Set(input.logoAssetIds ?? [])],
      sortOrder: position,
    })
    .returning();
  return created;
}

/** Ajoute un logo (photo du site) à la page formation d'une catégorie, sans retirer les autres. */
export async function addCategoryLogo(
  tx: Transaction,
  tenantId: string,
  categoryId: string,
  assetId: string,
) {
  await assertOwnAssets(tx, tenantId, [assetId]);
  const [existing] = await tx
    .select()
    .from(serviceCategories)
    .where(and(eq(serviceCategories.id, categoryId), eq(serviceCategories.tenantId, tenantId)));
  if (!existing) throw new AppError("not_found");
  const logoAssetIds = [...new Set([...existing.logoAssetIds, assetId])];
  if (logoAssetIds.length > 6) throw new AppError("invalid", "logoAssetIds");
  const [updated] = await tx
    .update(serviceCategories)
    .set({ logoAssetIds })
    .where(eq(serviceCategories.id, existing.id))
    .returning();
  return updated;
}

export async function deleteCategory(tx: Transaction, tenantId: string, categoryId: string) {
  const [{ value }] = await tx
    .select({ value: count() })
    .from(services)
    .where(and(eq(services.tenantId, tenantId), eq(services.categoryId, categoryId)));
  if (value > 0) throw new AppError("category_not_empty");
  const [deleted] = await tx
    .delete(serviceCategories)
    .where(and(eq(serviceCategories.id, categoryId), eq(serviceCategories.tenantId, tenantId)))
    .returning();
  if (!deleted) throw new AppError("not_found");
  return deleted;
}

// ─── Prestations ──────────────────────────────────────────────────────────────

/** Prix saisi en euros (« 45 », « 45,50 ») → centimes. */
export const priceInput = z
  .string()
  .trim()
  .regex(/^\d{1,6}([.,]\d{1,2})?$/)
  .transform((value) => Math.round(Number(value.replace(",", ".")) * 100));

/**
 * Coût de revient facultatif, saisi comme un prix (sert seulement aux statistiques de marge,
 * jamais affiché à la clientèle) : vide → null (non renseigné) ; absent → undefined (inchangé).
 */
export const costInput = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value === undefined ? undefined : value || null))
  .pipe(priceInput.nullable().optional());

export const serviceInput = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(TEXT_LIMITS.serviceDescription).optional(),
  categoryId: z.uuid().nullable().optional(),
  durationMinutes: z.coerce.number().int().min(5).max(1440),
  bufferMinutes: z.coerce.number().int().min(0).max(240).default(0),
  price: priceInput,
  cost: costInput,
  priceFrom: z.boolean().default(false),
  isOnlineBookable: z.boolean().default(true),
  isActive: z.boolean().default(true),
  /**
   * Temps de pose en minutes (0 : aucun) et moment où il commence, en minutes après le début.
   * Absents : inchangés.
   */
  processingMinutes: z.coerce.number().int().min(0).max(480).optional(),
  processingStartMinutes: z.coerce.number().int().min(0).max(1440).nullable().optional(),
});

/**
 * Temps de pose retenu : au moins 5 minutes, qui commence au moins 5 minutes après le début et
 * se termine avant la fin de la prestation (la cliente revient pour la finition).
 */
function checkedPose(durationMinutes: number, minutes: number, start: number | null) {
  if (minutes === 0) return { processingMinutes: 0, processingStartMinutes: null };
  if (minutes < 5) throw new AppError("invalid", "processingMinutes");
  if (start === null || start < 5 || start + minutes >= durationMinutes)
    throw new AppError("invalid", "processingStartMinutes");
  return { processingMinutes: minutes, processingStartMinutes: start };
}

export async function listServices(tx: Transaction, tenantId: string) {
  return tx
    .select()
    .from(services)
    .where(eq(services.tenantId, tenantId))
    .orderBy(asc(services.sortOrder), asc(services.createdAt));
}

export async function saveService(
  tx: Transaction,
  tenantId: string,
  raw: z.input<typeof serviceInput>,
  serviceId?: string,
) {
  const input = serviceInput.parse(raw);
  const { locale, currency } = await tenantInfo(tx, tenantId);
  const poseFor = (previous?: { processingMinutes: number; processingStartMinutes: number | null }) =>
    checkedPose(
      input.durationMinutes,
      input.processingMinutes ?? previous?.processingMinutes ?? 0,
      input.processingStartMinutes !== undefined
        ? input.processingStartMinutes
        : (previous?.processingStartMinutes ?? null),
    );
  const values = {
    categoryId: input.categoryId ?? null,
    durationMinutes: input.durationMinutes,
    bufferMinutes: input.bufferMinutes,
    priceCents: input.price,
    ...(input.cost !== undefined && { costCents: input.cost }),
    currency,
    priceFrom: input.priceFrom,
    isOnlineBookable: input.isOnlineBookable,
    isActive: input.isActive,
  };
  if (serviceId) {
    const [existing] = await tx
      .select()
      .from(services)
      .where(and(eq(services.id, serviceId), eq(services.tenantId, tenantId)));
    if (!existing) throw new AppError("not_found");
    // Un forfait se modifie avec son propre formulaire (durée calculée, contenu).
    if (existing.isPackage) throw new AppError("invalid");
    // Seules les prestations actives comptent dans le pack : une réactivation est contrôlée.
    if (!existing.isActive && input.isActive) await assertQuota(tx, tenantId, "services");
    const [updated] = await tx
      .update(services)
      .set({
        ...values,
        ...poseFor(existing),
        name: setLocalized(existing.name, locale, input.name),
        description: setLocalized(existing.description, locale, input.description),
      })
      .where(eq(services.id, existing.id))
      .returning();
    return updated;
  }
  if (input.isActive) await assertQuota(tx, tenantId, "services");
  const [{ value: position }] = await tx
    .select({ value: count() })
    .from(services)
    .where(eq(services.tenantId, tenantId));
  const [created] = await tx
    .insert(services)
    .values({
      tenantId,
      ...values,
      ...poseFor(),
      name: setLocalized({}, locale, input.name),
      description: setLocalized({}, locale, input.description),
      sortOrder: position,
    })
    .returning();
  return created;
}

/**
 * Supprime une prestation. Si elle figure déjà dans des rendez-vous, elle est
 * seulement désactivée pour garder l'historique.
 */
export async function deleteService(tx: Transaction, tenantId: string, serviceId: string) {
  const [existing] = await tx
    .select()
    .from(services)
    .where(and(eq(services.id, serviceId), eq(services.tenantId, tenantId)));
  if (!existing) throw new AppError("not_found");
  try {
    // Membres retirés seulement si la suppression aboutit : une prestation désactivée garde son
    // équipe (si elle est réactivée, elle reste réservable).
    await tx.transaction(async (savepoint) => {
      await savepoint
        .delete(staffServices)
        .where(and(eq(staffServices.tenantId, tenantId), eq(staffServices.serviceId, serviceId)));
      await savepoint.delete(services).where(eq(services.id, serviceId));
    });
    return { deleted: true };
  } catch (error) {
    // Seulement si des rendez-vous y sont rattachés (clé étrangère) : désactivée à la place.
    const err = error as { code?: string; cause?: { code?: string } };
    if ((err.code ?? err.cause?.code) !== "23503") throw error;
    await tx.update(services).set({ isActive: false }).where(eq(services.id, serviceId));
    return { deleted: false };
  }
}

/** Change la place d'une catégorie dans la liste (« monter » ou « descendre »). */
export async function moveCategory(
  tx: Transaction,
  tenantId: string,
  categoryId: string,
  direction: "up" | "down",
) {
  const updates = reorderedPositions(await listCategories(tx, tenantId), categoryId, direction);
  if (!updates) throw new AppError("not_found");
  for (const update of updates)
    await tx
      .update(serviceCategories)
      .set({ sortOrder: update.sortOrder })
      .where(and(eq(serviceCategories.tenantId, tenantId), eq(serviceCategories.id, update.id)));
}

/** Change la place d'une prestation parmi celles de sa catégorie (« monter » ou « descendre »). */
export async function moveService(
  tx: Transaction,
  tenantId: string,
  serviceId: string,
  direction: "up" | "down",
) {
  const all = await listServices(tx, tenantId);
  const current = all.find((item) => item.id === serviceId);
  if (!current) throw new AppError("not_found");
  const sameCategory = all.filter((item) => item.categoryId === current.categoryId);
  const updates = reorderedPositions(sameCategory, serviceId, direction) ?? [];
  for (const update of updates)
    await tx
      .update(services)
      .set({ sortOrder: update.sortOrder })
      .where(and(eq(services.tenantId, tenantId), eq(services.id, update.id)));
}

/** Copie le contenu d'un forfait sur un autre (duplication). */
async function copyPackageItems(tx: Transaction, tenantId: string, fromId: string, toId: string) {
  const items = await tx
    .select()
    .from(servicePackageItems)
    .where(and(eq(servicePackageItems.tenantId, tenantId), eq(servicePackageItems.packageId, fromId)));
  if (items.length > 0)
    await tx.insert(servicePackageItems).values(items.map((item) => ({ ...item, packageId: toId })));
}

/**
 * Copie d'une prestation (mêmes réglages et même équipe), rangée juste après l'originale.
 * `nameSuffix` (ex. « (copie) ») est ajouté au nom dans la langue du site.
 */
export async function duplicateService(
  tx: Transaction,
  tenantId: string,
  serviceId: string,
  { nameSuffix }: { nameSuffix: string },
) {
  const { locale } = await tenantInfo(tx, tenantId);
  const [existing] = await tx
    .select()
    .from(services)
    .where(and(eq(services.id, serviceId), eq(services.tenantId, tenantId)));
  if (!existing) throw new AppError("not_found");
  if (existing.isActive) await assertQuota(tx, tenantId, "services");
  const name = `${pickLocalized(existing.name, locale as Locale)} ${nameSuffix}`.trim().slice(0, 100);
  await tx
    .update(services)
    .set({ sortOrder: sql`${services.sortOrder} + 1` })
    .where(and(eq(services.tenantId, tenantId), gt(services.sortOrder, existing.sortOrder)));
  const [created] = await tx
    .insert(services)
    .values({
      tenantId,
      businessId: existing.businessId,
      categoryId: existing.categoryId,
      name: setLocalized(existing.name, locale, name),
      description: existing.description,
      durationMinutes: existing.durationMinutes,
      bufferMinutes: existing.bufferMinutes,
      processingMinutes: existing.processingMinutes,
      processingStartMinutes: existing.processingStartMinutes,
      priceCents: existing.priceCents,
      costCents: existing.costCents,
      currency: existing.currency,
      priceFrom: existing.priceFrom,
      isOnlineBookable: existing.isOnlineBookable,
      isActive: existing.isActive,
      isPackage: existing.isPackage,
      sortOrder: existing.sortOrder + 1,
    })
    .returning();
  if (existing.isPackage) await copyPackageItems(tx, tenantId, existing.id, created.id);
  const team = await tx
    .select({ staffId: staffServices.staffId, businessId: staffServices.businessId })
    .from(staffServices)
    .where(and(eq(staffServices.tenantId, tenantId), eq(staffServices.serviceId, serviceId)));
  if (team.length > 0)
    await tx
      .insert(staffServices)
      .values(team.map((member) => ({ tenantId, ...member, serviceId: created.id })));
  return created;
}

export const bulkPriceInput = z.object({
  /** Absent : toutes les prestations ; null : celles sans catégorie. */
  categoryId: z.uuid().nullable().optional(),
  mode: z.enum(["amount", "percent"]),
  direction: z.enum(["up", "down"]),
  /** Euros (« 5 », « 2,50 ») ou pourcentage (« 10 »). */
  value: z
    .string()
    .trim()
    .regex(/^\d{1,4}([.,]\d{1,2})?$/)
    .transform((value) => Number(value.replace(",", ".")))
    .refine((value) => value > 0),
});

/**
 * Change le prix de plusieurs prestations d'un coup : + ou − un montant, ou un pourcentage
 * (arrondi à l'euro près). Un prix ne descend jamais sous zéro. Renvoie le nombre de prix changés.
 */
export async function bulkAdjustPrices(
  tx: Transaction,
  tenantId: string,
  raw: z.input<typeof bulkPriceInput>,
) {
  const input = bulkPriceInput.parse(raw);
  const targets = (await listServices(tx, tenantId)).filter(
    (service) => input.categoryId === undefined || service.categoryId === input.categoryId,
  );
  const sign = input.direction === "up" ? 1 : -1;
  let changed = 0;
  for (const service of targets) {
    const next =
      input.mode === "amount"
        ? service.priceCents + sign * Math.round(input.value * 100)
        : Math.round((service.priceCents * (1 + (sign * input.value) / 100)) / 100) * 100;
    const priceCents = Math.max(0, next);
    if (priceCents === service.priceCents) continue;
    await tx
      .update(services)
      .set({ priceCents })
      .where(and(eq(services.tenantId, tenantId), eq(services.id, service.id)));
    changed++;
  }
  return { changed };
}
