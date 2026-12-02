import { and, asc, count, eq } from "drizzle-orm";
import { z } from "zod";
import type { Transaction } from "@/db/client";
import { assets, products, productVariants, tenants } from "@/db/schema";
import { costInput, priceInput } from "@/modules/catalog/services";
import { setLocalized } from "@/modules/content/localized";
import { AppError } from "@/modules/errors";
import { retireAsset } from "@/modules/media/assets";
import { assertFeature } from "@/modules/quotas";

/**
 * Boutique (solution Commerce) : catalogue de produits d'une entreprise.
 * Réservé aux packs qui comprennent la boutique (fonction « commerce »).
 * Fonctions (tx, tenantId, input) : utilisables par la gérante (withTenant) et l'admin (withPlatform).
 */

export const productInput = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(2000).optional(),
  /** Catégorie libre ; vide : sans catégorie. */
  category: z
    .string()
    .trim()
    .max(60)
    .optional()
    .transform((value) => value || null),
  price: priceInput,
  /** Prix avant promotion (prix barré sur le site) ; vide : pas de promotion. */
  compareAtPrice: z
    .string()
    .trim()
    .optional()
    .transform((value) => value || undefined)
    .pipe(priceInput.optional()),
  /** Coût de revient (statistiques de marge seulement) : vide = non renseigné. */
  cost: costInput,
  /** Stock : vide = non suivi (toujours disponible), sinon un nombre entier. */
  stock: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? Number(value) : null))
    .pipe(z.number().int().min(0).max(1_000_000).nullable()),
  /**
   * Stock affiché quand le formulaire a été ouvert (vide : non suivi). Inchangé par la gérante :
   * le stock en base est gardé, car une commande a pu en prendre depuis.
   */
  stockShown: z.string().trim().optional(),
  isActive: z.boolean().default(true),
});

/** Stock à enregistrer : celui saisi, sauf si la gérante ne l'a pas modifié (rien n'est écrit). */
function stockChange(input: { stock: number | null; stockShown?: string }) {
  if (input.stockShown === undefined) return { stockQuantity: input.stock };
  const shown = input.stockShown === "" ? null : Number(input.stockShown);
  return shown === input.stock ? {} : { stockQuantity: input.stock };
}

export type ProductRow = typeof products.$inferSelect;

async function tenantInfo(tx: Transaction, tenantId: string) {
  const [row] = await tx
    .select({ locale: tenants.defaultLocale, currency: tenants.currency })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  if (!row) throw new AppError("not_found");
  return row;
}

async function findProduct(tx: Transaction, tenantId: string, productId: string) {
  const [row] = await tx
    .select()
    .from(products)
    .where(and(eq(products.id, productId), eq(products.tenantId, tenantId)));
  if (!row) throw new AppError("not_found");
  return row;
}

/** Produits de l'entreprise déclarée (tous, actifs ou non), dans l'ordre choisi, avec leur photo et leurs variantes. */
export async function listProducts(tx: Transaction, tenantId: string) {
  const rows = await tx
    .select({ product: products, photoKey: assets.storageKey })
    .from(products)
    .leftJoin(assets, and(eq(assets.tenantId, products.tenantId), eq(assets.id, products.photoAssetId)))
    .where(eq(products.tenantId, tenantId))
    .orderBy(asc(products.sortOrder), asc(products.createdAt));
  const variants = await tx
    .select()
    .from(productVariants)
    .where(eq(productVariants.tenantId, tenantId))
    .orderBy(asc(productVariants.sortOrder), asc(productVariants.createdAt));
  return rows.map((row) => ({
    ...row.product,
    photoKey: row.photoKey,
    variants: variants.filter((variant) => variant.productId === row.product.id),
  }));
}

export async function saveProduct(
  tx: Transaction,
  tenantId: string,
  raw: z.input<typeof productInput>,
  productId?: string,
) {
  await assertFeature(tx, tenantId, "commerce");
  const input = productInput.parse(raw);
  // Le prix barré est toujours plus élevé que le prix de vente.
  if (input.compareAtPrice !== undefined && input.compareAtPrice <= input.price)
    throw new AppError("invalid", "compareAtPrice");
  const { locale, currency } = await tenantInfo(tx, tenantId);
  const values = {
    category: input.category,
    priceCents: input.price,
    compareAtPriceCents: input.compareAtPrice ?? null,
    ...(input.cost !== undefined && { costCents: input.cost }),
    currency,
    ...stockChange(input),
    isActive: input.isActive,
  };
  if (productId) {
    const existing = await findProduct(tx, tenantId, productId);
    const [updated] = await tx
      .update(products)
      .set({
        ...values,
        name: setLocalized(existing.name, locale, input.name),
        description: setLocalized(existing.description, locale, input.description),
      })
      .where(eq(products.id, existing.id))
      .returning();
    return updated;
  }
  const [{ value: position }] = await tx
    .select({ value: count() })
    .from(products)
    .where(eq(products.tenantId, tenantId));
  const [created] = await tx
    .insert(products)
    .values({
      tenantId,
      ...values,
      name: setLocalized({}, locale, input.name),
      description: setLocalized({}, locale, input.description),
      sortOrder: position,
    })
    .returning();
  return created;
}

/** Supprime un produit ; sa photo est mise de côté (récupérable quelques jours). */
export async function deleteProduct(tx: Transaction, tenantId: string, productId: string) {
  await assertFeature(tx, tenantId, "commerce");
  const existing = await findProduct(tx, tenantId, productId);
  await tx.delete(products).where(eq(products.id, existing.id));
  if (existing.photoAssetId) await retireAsset(tx, tenantId, existing.photoAssetId);
  return { deleted: true };
}

/** Photo d'un produit (une photo « produit » de l'entreprise), ou null pour la retirer. */
export async function setProductPhoto(
  tx: Transaction,
  tenantId: string,
  productId: string,
  assetId: string | null,
) {
  await assertFeature(tx, tenantId, "commerce");
  const existing = await findProduct(tx, tenantId, productId);
  if (assetId) {
    const [asset] = await tx
      .select({ id: assets.id })
      .from(assets)
      .where(and(eq(assets.id, assetId), eq(assets.tenantId, tenantId), eq(assets.kind, "product")));
    if (!asset) throw new AppError("not_found");
  }
  const [updated] = await tx
    .update(products)
    .set({ photoAssetId: assetId })
    .where(eq(products.id, existing.id))
    .returning();
  // Ancienne photo mise de côté.
  if (existing.photoAssetId && existing.photoAssetId !== assetId)
    await retireAsset(tx, tenantId, existing.photoAssetId, assetId);
  return updated;
}

/** Change la place d'un produit dans la liste (« monter » ou « descendre »). */
export async function moveProduct(
  tx: Transaction,
  tenantId: string,
  productId: string,
  direction: "up" | "down",
) {
  await assertFeature(tx, tenantId, "commerce");
  const list = await listProducts(tx, tenantId);
  const index = list.findIndex((item) => item.id === productId);
  if (index < 0) throw new AppError("not_found");
  const target = direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= list.length) return;
  const order = [...list];
  [order[index], order[target]] = [order[target], order[index]];
  for (const [position, item] of order.entries()) {
    if (item.sortOrder !== position)
      await tx.update(products).set({ sortOrder: position }).where(eq(products.id, item.id));
  }
}

// ─── Variantes ────────────────────────────────────────────────────────────────

export const variantInput = z.object({
  name: z.string().trim().min(1).max(60),
  /** Prix de la variante ; vide : celui du produit. */
  price: z
    .string()
    .trim()
    .optional()
    .transform((value) => value || undefined)
    .pipe(priceInput.optional()),
  stock: productInput.shape.stock,
  stockShown: productInput.shape.stockShown,
  isActive: z.boolean().default(true),
});

/** Crée ou modifie une variante d'un produit de l'entreprise déclarée. */
export async function saveVariant(
  tx: Transaction,
  tenantId: string,
  productId: string,
  raw: z.input<typeof variantInput>,
  variantId?: string,
) {
  await assertFeature(tx, tenantId, "commerce");
  const product = await findProduct(tx, tenantId, productId);
  const input = variantInput.parse(raw);
  const { locale } = await tenantInfo(tx, tenantId);
  const values = {
    priceCents: input.price ?? null,
    ...stockChange(input),
    isActive: input.isActive,
  };
  if (variantId) {
    const [existing] = await tx
      .select()
      .from(productVariants)
      .where(and(eq(productVariants.id, variantId), eq(productVariants.productId, product.id)));
    if (!existing) throw new AppError("not_found");
    const [updated] = await tx
      .update(productVariants)
      .set({ ...values, name: setLocalized(existing.name, locale, input.name) })
      .where(eq(productVariants.id, existing.id))
      .returning();
    return updated;
  }
  const [{ value: position }] = await tx
    .select({ value: count() })
    .from(productVariants)
    .where(eq(productVariants.productId, product.id));
  const [created] = await tx
    .insert(productVariants)
    .values({
      tenantId,
      productId: product.id,
      ...values,
      name: setLocalized({}, locale, input.name),
      sortOrder: position,
    })
    .returning();
  return created;
}

export async function deleteVariant(tx: Transaction, tenantId: string, productId: string, variantId: string) {
  await assertFeature(tx, tenantId, "commerce");
  const product = await findProduct(tx, tenantId, productId);
  const deleted = await tx
    .delete(productVariants)
    .where(and(eq(productVariants.id, variantId), eq(productVariants.productId, product.id)))
    .returning({ id: productVariants.id });
  if (deleted.length === 0) throw new AppError("not_found");
  return { deleted: true };
}
