import { and, asc, count, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { DOCUMENT_DEFAULT_CATEGORIES, DOCUMENT_FOLDER_COLORS } from "@/config/documents";
import type { Transaction } from "@/db/client";
import { getTranslator, resolveLocale } from "@/i18n/translator";
import { documentCategories, documentEvents, documents } from "@/db/schema";
import { AppError } from "@/modules/errors";

/**
 * Catégories des documents d'une entreprise. La gérante les crée, les renomme
 * et les supprime ; supprimer une catégorie ne supprime aucun document (ils
 * passent dans « Sans catégorie »).
 */

export const categoryNameInput = z.string().trim().min(1).max(60);

/**
 * Catégories de départ, créées à la première ouverture de la rubrique (aucune
 * catégorie et aucun document jusque-là) : la gérante peut ensuite tout changer.
 */
export async function ensureDefaultCategories(tx: Transaction, tenantId: string, names: string[]) {
  const [existing] = await tx
    .select({ value: count() })
    .from(documentCategories)
    .where(eq(documentCategories.tenantId, tenantId));
  if (existing.value > 0) return false;
  const [history] = await tx
    .select({ value: count() })
    .from(documentEvents)
    .where(eq(documentEvents.tenantId, tenantId));
  if (history.value > 0) return false;
  if (names.length === 0) return false;
  await tx
    .insert(documentCategories)
    .values(names.map((name, index) => ({ tenantId, name, sortOrder: index })));
  return true;
}

/** Catégories avec leur nombre de documents (hors corbeille). */
export async function listCategories(tx: Transaction, tenantId: string) {
  return tx
    .select({
      id: documentCategories.id,
      name: documentCategories.name,
      color: documentCategories.color,
      documents: sql<number>`count(${documents.id})::int`,
    })
    .from(documentCategories)
    .leftJoin(documents, and(eq(documents.categoryId, documentCategories.id), isNull(documents.deletedAt)))
    .where(eq(documentCategories.tenantId, tenantId))
    .groupBy(documentCategories.id)
    .orderBy(asc(documentCategories.sortOrder), asc(documentCategories.name));
}

async function assertNameFree(tx: Transaction, tenantId: string, name: string, exceptId?: string) {
  const rows = await tx
    .select({ id: documentCategories.id })
    .from(documentCategories)
    .where(
      and(eq(documentCategories.tenantId, tenantId), sql`lower(${documentCategories.name}) = lower(${name})`),
    );
  if (rows.some((row) => row.id !== exceptId)) throw new AppError("document_category_exists", "name");
}

export async function createCategory(tx: Transaction, tenantId: string, input: { name: string }) {
  const name = categoryNameInput.parse(input.name);
  await assertNameFree(tx, tenantId, name);
  const [last] = await tx
    .select({ value: sql<number>`coalesce(max(${documentCategories.sortOrder}), -1)::int` })
    .from(documentCategories)
    .where(eq(documentCategories.tenantId, tenantId));
  const [category] = await tx
    .insert(documentCategories)
    .values({ tenantId, name, sortOrder: (last?.value ?? -1) + 1 })
    .returning({ id: documentCategories.id });
  return category;
}

export async function renameCategory(
  tx: Transaction,
  tenantId: string,
  input: { categoryId: string; name: string },
) {
  const name = categoryNameInput.parse(input.name);
  await assertNameFree(tx, tenantId, name, input.categoryId);
  const updated = await tx
    .update(documentCategories)
    .set({ name })
    .where(and(eq(documentCategories.id, input.categoryId), eq(documentCategories.tenantId, tenantId)))
    .returning({ id: documentCategories.id });
  if (updated.length === 0) throw new AppError("not_found");
}

/** Supprime la catégorie ; ses documents restent, « Sans catégorie ». */
export async function deleteCategory(tx: Transaction, tenantId: string, input: { categoryId: string }) {
  const deleted = await tx
    .delete(documentCategories)
    .where(and(eq(documentCategories.id, input.categoryId), eq(documentCategories.tenantId, tenantId)))
    .returning({ id: documentCategories.id });
  if (deleted.length === 0) throw new AppError("not_found");
}

/** La catégorie appartient bien à l'entreprise (sinon : introuvable). */
export async function assertCategory(tx: Transaction, tenantId: string, categoryId: string) {
  const [row] = await tx
    .select({ id: documentCategories.id })
    .from(documentCategories)
    .where(and(eq(documentCategories.id, categoryId), eq(documentCategories.tenantId, tenantId)));
  if (!row) throw new AppError("not_found", "categoryId");
}

/**
 * Catégorie créée avec la rubrique (« Factures », « Décharges »…), retrouvée
 * par son nom dans la langue du site ; vide si elle a été renommée ou supprimée.
 */
export async function defaultCategoryId(
  tx: Transaction,
  tenantId: string,
  locale: string,
  key: (typeof DOCUMENT_DEFAULT_CATEGORIES)[number],
) {
  const t = await getTranslator(resolveLocale(locale));
  const name = t(`manager.documents.defaultCategories.${key}`);
  const [row] = await tx
    .select({ id: documentCategories.id })
    .from(documentCategories)
    .where(and(eq(documentCategories.tenantId, tenantId), eq(documentCategories.name, name)))
    .limit(1);
  return row?.id ?? null;
}

/** Documents rangés dans aucun dossier (hors corbeille). */
export async function uncategorizedCount(tx: Transaction, tenantId: string) {
  const [row] = await tx
    .select({ value: count() })
    .from(documents)
    .where(and(eq(documents.tenantId, tenantId), isNull(documents.categoryId), isNull(documents.deletedAt)));
  return row?.value ?? 0;
}

export const colorInput = z.object({
  categoryId: z.uuid(),
  /** Une des couleurs proposées, ou vide : couleur par défaut. */
  color: z.enum(DOCUMENT_FOLDER_COLORS).nullable(),
});

/** Couleur d'un dossier du Drive. */
export async function setCategoryColor(tx: Transaction, tenantId: string, raw: z.input<typeof colorInput>) {
  const input = colorInput.parse(raw);
  await assertCategory(tx, tenantId, input.categoryId);
  await tx
    .update(documentCategories)
    .set({ color: input.color })
    .where(and(eq(documentCategories.id, input.categoryId), eq(documentCategories.tenantId, tenantId)));
}
