import { randomUUID } from "node:crypto";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";
import {
  DOCUMENT_IMAGE_MAX_BYTES,
  DOCUMENT_PAGE_SIZE,
  DOCUMENT_TRASH_DAYS,
  SCAN_MAX_PAGES,
} from "@/config/documents";
import type { Transaction } from "@/db/client";
import {
  customers,
  documentCategories,
  documentEvents,
  documents,
  documentVersions,
  signatureRequests,
  users,
  type DocumentSource,
} from "@/db/schema";
import { decryptDocument, encryptDocument, sha256 } from "@/lib/documents/crypto";
import { applyDocumentEdits, DocumentEditError, type ImageEdit } from "@/lib/documents/edit";
import { prepareAssetImage } from "@/lib/documents/assets";
import { assetImageError, readAssetImage } from "./assets";
import {
  buildPdfFromLayout,
  layoutDocumentIds,
  PageLayoutError,
  pageLayoutInput,
} from "@/lib/documents/pages";
import { extractPdfText } from "@/lib/documents/text";
import { isPdfEncrypted } from "@/lib/documents/pdf-tools";
import {
  DocumentFileError,
  prepareDocumentFile,
  scanPagesToPdf,
  type PreparedDocument,
} from "@/lib/documents/convert";
import type { FileStorage } from "@/lib/storage/types";
import { AppError, type AppErrorCode } from "@/modules/errors";
import { assertFeature, getTenantPlan } from "@/modules/quotas";
import { assertCategory } from "./categories";

/**
 * Documents d'une entreprise : import (photo convertie en PDF), classement,
 * rattachement à une fiche cliente, corbeille, journal. Les fichiers sont
 * chiffrés avant d'être stockés et ne sont jamais servis par une adresse
 * publique (voir src/lib/documents/link.ts).
 *
 * Fonctions utilisables par la gérante (withTenant, entreprise déclarée) comme
 * par l'administratrice (withPlatform) ; les droits sont vérifiés avant.
 */

/** Actions notées dans le journal (texte : manager.documents.events.<action>). */
export type DocumentAction =
  | "imported"
  | "scanned"
  | "viewed"
  | "downloaded"
  | "renamed"
  | "categorized"
  | "auto_sorted"
  | "linked"
  | "unlinked"
  | "trashed"
  | "restored"
  | "deleted"
  | "edited"
  | "version_restored"
  | "pages_organized"
  | "pages_extracted"
  | "extracted_from"
  | "signed"
  | "signature_requested"
  | "signature_cancelled"
  | "signer_signed"
  | "signer_declined"
  | "signature_completed"
  | "unlocked"
  | "exported"
  | "shared"
  | "share_revoked"
  | "generated"
  | "sent"
  | "form_completed";

const UUID = z.uuid();

export async function logDocumentEvent(
  tx: Transaction,
  tenantId: string,
  entry: {
    documentId: string | null;
    title: string;
    action: DocumentAction;
    userId: string | null;
    details?: Record<string, string | number | null>;
  },
) {
  await tx.insert(documentEvents).values({
    tenantId,
    documentId: entry.documentId,
    documentTitle: entry.title,
    action: entry.action,
    actorUserId: entry.userId,
    details: entry.details ?? {},
  });
}

/** Utilisation du pack pour tout le site : documents (corbeille comprise) et stockage. */
export async function documentUsage(tx: Transaction, tenantId: string) {
  const rows = await tx.execute<{ documents: number; bytes: string | number }>(
    sql`SELECT documents, bytes FROM app_document_usage(${tenantId}::uuid)`,
  );
  const { limits } = await getTenantPlan(tx, tenantId);
  const mb = limits.documentStorageMb;
  return {
    documents: Number(rows[0]?.documents ?? 0),
    bytes: Number(rows[0]?.bytes ?? 0),
    maxDocuments: limits.documents ?? null,
    maxBytes: mb === null || mb === undefined ? null : mb * 1024 * 1024,
  };
}

/** La fiche cliente appartient bien à l'entreprise. */
async function assertCustomer(tx: Transaction, tenantId: string, customerId: string) {
  const [row] = await tx
    .select({ id: customers.id })
    .from(customers)
    .where(and(eq(customers.id, customerId), eq(customers.tenantId, tenantId)));
  if (!row) throw new AppError("not_found", "customerId");
}

/** Titre proposé d'après le nom du fichier (« facture_mars.pdf » → « facture mars »). */
export function titleFromFileName(fileName: string): string {
  const base = fileName
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return base.slice(0, 200);
}

/** Nom de fichier sûr pour l'en-tête de téléchargement. */
export function downloadName(title: string): string {
  const clean =
    title
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
      .replace(/\s+/g, " ")
      .trim() || "document";
  return `${clean.slice(0, 120)}.pdf`;
}

export const importInput = z.object({
  fileName: z.string().max(255).default(""),
  title: z.string().trim().max(200).default(""),
  categoryId: UUID.nullable().default(null),
  customerId: UUID.nullable().default(null),
  source: z.enum(["upload", "scan", "generated"]).default("upload"),
});

const FILE_ERRORS: Record<DocumentFileError["code"], AppErrorCode> = {
  empty: "document_empty",
  too_large: "document_too_large",
  unsupported: "document_unsupported",
  damaged: "document_damaged",
};

/**
 * Importe un fichier : contrôle, conversion en PDF si c'est une photo,
 * chiffrement, stockage, puis fiche du document et première version.
 */
export async function importDocument(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  raw: z.input<typeof importInput> & {
    bytes: Uint8Array;
    userId: string | null;
    /** Titre si ni titre ni nom de fichier (texte traduit). */
    fallbackTitle: string;
  },
) {
  const input = importInput.parse(raw);
  await assertFeature(tx, tenantId, "documents");
  if (input.categoryId) await assertCategory(tx, tenantId, input.categoryId);
  if (input.customerId) await assertCustomer(tx, tenantId, input.customerId);
  const prepared = await prepareDocumentFile(raw.bytes).catch(fileError);
  // PDF importé : son texte est lu pour la recherche (une photo convertie n'en a pas).
  const text = prepared.converted ? "" : await extractPdfText(prepared.body);
  return storeNewDocument(tx, store, tenantId, prepared, {
    ...input,
    title: input.title || titleFromFileName(input.fileName) || raw.fallbackTitle,
    ocrText: text || null,
    userId: raw.userId,
  });
}

function fileError(error: unknown): never {
  if (error instanceof DocumentFileError) throw new AppError(FILE_ERRORS[error.code], "file");
  throw error;
}

export const scanInput = z.object({
  title: z.string().trim().max(200).default(""),
  categoryId: UUID.nullable().default(null),
  customerId: UUID.nullable().default(null),
  /** Texte lu sur les pages dans le navigateur (vide si la lecture a été passée). */
  ocrText: z.string().max(200_000).default(""),
});

/** Document scanné : les pages recadrées par le scanner, réunies dans un seul PDF. */
export async function importScannedDocument(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  raw: z.input<typeof scanInput> & { pages: Uint8Array[]; userId: string | null; fallbackTitle: string },
) {
  const input = scanInput.parse(raw);
  await assertFeature(tx, tenantId, "documents");
  if (input.categoryId) await assertCategory(tx, tenantId, input.categoryId);
  if (input.customerId) await assertCustomer(tx, tenantId, input.customerId);
  const prepared = await scanPagesToPdf(raw.pages, SCAN_MAX_PAGES).catch(fileError);
  return storeNewDocument(tx, store, tenantId, prepared, {
    title: input.title || raw.fallbackTitle,
    categoryId: input.categoryId,
    customerId: input.customerId,
    source: "scan",
    fileName: "",
    ocrText: input.ocrText.replace(/\u0000/g, "").trim() || null,
    userId: raw.userId,
  });
}

/** Contrôle des limites du pack, chiffrement, stockage, fiche, première version et journal. */
async function storeNewDocument(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  prepared: PreparedDocument,
  input: {
    title: string;
    categoryId: string | null;
    customerId: string | null;
    source: DocumentSource;
    fileName: string;
    ocrText: string | null;
    userId: string | null;
    /** Ligne du journal (par défaut : importé ou scanné). */
    event?: { action: DocumentAction; details: Record<string, string | number | null> };
    /** Pièce obligatoire (facture émise) : rangée même si les limites du pack sont atteintes. */
    skipLimits?: boolean;
  },
) {
  // Deux imports simultanés ne dépassent pas les limites du pack (compte puis ajout).
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`documents:${tenantId}`}))`);
  if (!input.skipLimits) {
    const usage = await documentUsage(tx, tenantId);
    if (usage.maxDocuments !== null && usage.documents + 1 > usage.maxDocuments)
      throw new AppError("document_quota_reached", "file");
    if (usage.maxBytes !== null && usage.bytes + prepared.body.length > usage.maxBytes)
      throw new AppError("document_storage_full", "file");
  }

  const documentId = randomUUID();
  const versionId = randomUUID();
  const title = input.title.slice(0, 200);
  const sealed = encryptDocument(prepared.body);
  const storageKey = `documents/${tenantId}/${documentId}/${versionId}.bin`;
  await store.put(storageKey, sealed.body, "application/octet-stream");
  try {
    await tx.insert(documents).values({
      id: documentId,
      tenantId,
      title,
      categoryId: input.categoryId,
      customerId: input.customerId,
      source: input.source,
      ocrText: input.ocrText,
      mimeType: prepared.mimeType,
      bytes: prepared.body.length,
      pageCount: prepared.pageCount,
      encrypted: prepared.encrypted ?? false,
      originalName: input.fileName.slice(0, 255) || null,
      createdByUserId: input.userId,
    });
    await tx.insert(documentVersions).values({
      id: versionId,
      tenantId,
      documentId,
      number: 1,
      storageKey,
      mimeType: prepared.mimeType,
      bytes: prepared.body.length,
      sha256: sha256(prepared.body),
      keyId: sealed.keyId,
      createdByUserId: input.userId,
    });
    await tx.update(documents).set({ currentVersionId: versionId }).where(eq(documents.id, documentId));
    await logDocumentEvent(tx, tenantId, {
      documentId,
      title,
      action: input.event?.action ?? (input.source === "scan" ? "scanned" : "imported"),
      userId: input.userId,
      details: input.event?.details ?? { converted: prepared.converted ? 1 : 0, pages: prepared.pageCount },
    });
  } catch (error) {
    // Fiche non créée : le fichier stocké ne servirait à rien.
    await store.delete(storageKey).catch(() => undefined);
    throw error;
  }
  return { id: documentId, title, converted: prepared.converted };
}

/**
 * Document produit par Sirine (facture, avoir…) : rangé dans Documents,
 * verrouillé, sans compter dans les limites du pack.
 */
export async function storeGeneratedDocument(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  input: {
    body: Uint8Array;
    pageCount: number;
    title: string;
    categoryId: string | null;
    customerId: string | null;
    userId: string | null;
    lockReason: string;
    details: Record<string, string | number | null>;
  },
) {
  const created = await storeNewDocument(
    tx,
    store,
    tenantId,
    { body: input.body, mimeType: "application/pdf", pageCount: input.pageCount, converted: false },
    {
      title: input.title,
      categoryId: input.categoryId,
      customerId: input.customerId,
      source: "generated",
      fileName: "",
      ocrText: null,
      userId: input.userId,
      event: { action: "generated", details: input.details },
      skipLimits: true,
    },
  );
  await lockDocument(tx, tenantId, { documentId: created.id, reason: input.lockReason });
  return created;
}

/** Lettres accentuées et apostrophes typographiques ramenées à leur forme simple, pour la recherche. */
const FOLD_FROM = "àáâãäåçèéêëìíîïñòóôõöùúûüýÿ’‘`´";
const FOLD_TO = "aaaaaaceeeeiiiinooooouuuuyy''''";

/** Texte de recherche sans majuscules, accents ni apostrophes courbes (« L’Écrin » → « l'ecrin »). */
export function foldSearch(text: string) {
  return Array.from(text.toLowerCase().trim().replace(/\s+/g, " "))
    .map((char) => {
      const index = Array.from(FOLD_FROM).indexOf(char);
      return index === -1 ? char : FOLD_TO[index];
    })
    .join("");
}

/** Même transformation côté base, sans extension Postgres. */
function foldSql(value: SQL | AnyColumn) {
  return sql`translate(lower(coalesce(${value}, '')), ${FOLD_FROM}, ${FOLD_TO})`;
}

/** Motif « contient » pour LIKE, caractères spéciaux neutralisés. */
function containsPattern(text: string) {
  return `%${foldSearch(text).replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

export const listInput = z.object({
  q: z.string().trim().max(100).default(""),
  /** Une catégorie, « none » (sans catégorie), « starred » (favoris) ou vide (toutes). */
  category: z.union([UUID, z.literal("none"), z.literal("starred"), z.literal("")]).default(""),
  customerId: UUID.optional(),
  trashed: z.boolean().default(false),
  sort: z.enum(["recent", "oldest", "title"]).default("recent"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

/** Liste filtrée, la plus récente d'abord, avec la catégorie et la fiche cliente. */
export async function listDocuments(tx: Transaction, tenantId: string, raw: z.input<typeof listInput>) {
  const input = listInput.parse(raw);
  const filters: SQL[] = [eq(documents.tenantId, tenantId)];
  filters.push(input.trashed ? isNotNull(documents.deletedAt) : isNull(documents.deletedAt));
  if (input.category === "none") filters.push(isNull(documents.categoryId));
  else if (input.category === "starred") filters.push(isNotNull(documents.starredAt));
  else if (input.category) filters.push(eq(documents.categoryId, input.category));
  if (input.customerId) filters.push(eq(documents.customerId, input.customerId));
  if (input.q) {
    const pattern = containsPattern(input.q);
    const customerName = sql`coalesce(${customers.firstName}, '') || ' ' || coalesce(${customers.lastName}, '')`;
    filters.push(
      or(
        sql`${foldSql(documents.title)} like ${pattern}`,
        sql`${foldSql(documents.originalName)} like ${pattern}`,
        sql`${foldSql(documents.ocrText)} like ${pattern}`,
        sql`${foldSql(customerName)} like ${pattern}`,
      )!,
    );
  }
  const where = and(...filters);
  // Recherche : les documents dont le nom correspond passent avant ceux trouvés dans le texte.
  const titleFirst = input.q
    ? [asc(sql`case when ${foldSql(documents.title)} like ${containsPattern(input.q)} then 0 else 1 end`)]
    : [];
  const order =
    input.sort === "title"
      ? [asc(sql`lower(${documents.title})`)]
      : input.sort === "oldest"
        ? [asc(documents.createdAt)]
        : [desc(input.trashed ? documents.deletedAt : documents.createdAt)];
  const rows = await tx
    .select({
      id: documents.id,
      title: documents.title,
      mimeType: documents.mimeType,
      bytes: documents.bytes,
      pageCount: documents.pageCount,
      createdAt: documents.createdAt,
      deletedAt: documents.deletedAt,
      categoryId: documents.categoryId,
      categoryName: documentCategories.name,
      categoryColor: documentCategories.color,
      customerId: documents.customerId,
      customerFirstName: customers.firstName,
      customerLastName: customers.lastName,
      starredAt: documents.starredAt,
      lockedReason: documents.lockedReason,
      businessId: documents.businessId,
      currentVersionId: documents.currentVersionId,
    })
    .from(documents)
    .leftJoin(documentCategories, eq(documentCategories.id, documents.categoryId))
    .leftJoin(customers, eq(customers.id, documents.customerId))
    .where(where)
    .orderBy(...titleFirst, ...order, desc(documents.id))
    .limit(DOCUMENT_PAGE_SIZE + 1)
    .offset((input.page - 1) * DOCUMENT_PAGE_SIZE);
  const [total] = await tx
    .select({ value: count() })
    .from(documents)
    .leftJoin(customers, eq(customers.id, documents.customerId))
    .where(where);
  return {
    items: rows.slice(0, DOCUMENT_PAGE_SIZE),
    hasMore: rows.length > DOCUMENT_PAGE_SIZE,
    total: total.value,
    page: input.page,
  };
}

/** Fiche d'un document : versions et journal compris. */
export async function getDocument(tx: Transaction, tenantId: string, documentId: string) {
  if (!UUID.safeParse(documentId).success) return null;
  const [row] = await tx
    .select({
      document: documents,
      categoryName: documentCategories.name,
      customerFirstName: customers.firstName,
      customerLastName: customers.lastName,
    })
    .from(documents)
    .leftJoin(documentCategories, eq(documentCategories.id, documents.categoryId))
    .leftJoin(customers, eq(customers.id, documents.customerId))
    .where(and(eq(documents.id, documentId), eq(documents.tenantId, tenantId)));
  if (!row) return null;
  const versions = await tx
    .select({
      id: documentVersions.id,
      number: documentVersions.number,
      bytes: documentVersions.bytes,
      sha256: documentVersions.sha256,
      createdAt: documentVersions.createdAt,
    })
    .from(documentVersions)
    .where(and(eq(documentVersions.documentId, documentId), eq(documentVersions.tenantId, tenantId)))
    .orderBy(desc(documentVersions.number));
  const events = await tx
    .select({
      id: documentEvents.id,
      action: documentEvents.action,
      details: documentEvents.details,
      createdAt: documentEvents.createdAt,
      actorUserId: documentEvents.actorUserId,
    })
    .from(documentEvents)
    .where(and(eq(documentEvents.documentId, documentId), eq(documentEvents.tenantId, tenantId)))
    .orderBy(desc(documentEvents.createdAt))
    .limit(50);
  return { ...row, versions, events };
}

export const updateInput = z.object({
  documentId: UUID,
  title: z.string().trim().min(1).max(200),
  categoryId: UUID.nullable(),
  customerId: UUID.nullable(),
});

export async function activeDocument(tx: Transaction, tenantId: string, documentId: string) {
  const [row] = await tx
    .select()
    .from(documents)
    .where(and(eq(documents.id, documentId), eq(documents.tenantId, tenantId)));
  if (!row) throw new AppError("not_found");
  return row;
}

/** Titre, catégorie et fiche cliente ; chaque changement est noté au journal. */
export async function updateDocument(
  tx: Transaction,
  tenantId: string,
  raw: z.input<typeof updateInput> & { userId: string | null },
) {
  const input = updateInput.parse(raw);
  const current = await activeDocument(tx, tenantId, input.documentId);
  if (current.deletedAt) throw new AppError("not_found");
  if (input.categoryId) await assertCategory(tx, tenantId, input.categoryId);
  if (input.customerId) await assertCustomer(tx, tenantId, input.customerId);
  await tx
    .update(documents)
    .set({ title: input.title, categoryId: input.categoryId, customerId: input.customerId })
    .where(eq(documents.id, current.id));
  const log = (action: DocumentAction, details?: Record<string, string | null>) =>
    logDocumentEvent(tx, tenantId, {
      documentId: current.id,
      title: input.title,
      action,
      userId: raw.userId,
      details,
    });
  if (input.title !== current.title) await log("renamed", { from: current.title });
  if (input.categoryId !== current.categoryId) await log("categorized");
  if (input.customerId !== current.customerId) await log(input.customerId ? "linked" : "unlinked");
}

export const moveInput = z.object({ documentId: UUID, categoryId: UUID.nullable() });

/**
 * Ranger un document dans un dossier (glisser-déposer du Drive) : seul le dossier change,
 * le nom et le client restent tels quels. Retourne le nom du dossier.
 */
export async function moveDocument(
  tx: Transaction,
  tenantId: string,
  raw: z.input<typeof moveInput> & { userId: string | null },
) {
  const input = moveInput.parse(raw);
  const current = await activeDocument(tx, tenantId, input.documentId);
  if (current.deletedAt) throw new AppError("not_found");
  if (input.categoryId) await assertCategory(tx, tenantId, input.categoryId);
  if (input.categoryId === current.categoryId) return;
  await tx.update(documents).set({ categoryId: input.categoryId }).where(eq(documents.id, current.id));
  await logDocumentEvent(tx, tenantId, {
    documentId: current.id,
    title: current.title,
    action: "categorized",
    userId: raw.userId,
  });
}

export const starInput = z.object({ documentId: UUID, starred: z.boolean() });

/** Favoris du Drive : un document mis en favori apparaît aussi dans « Favoris ». */
export async function starDocument(tx: Transaction, tenantId: string, raw: z.input<typeof starInput>) {
  const input = starInput.parse(raw);
  const current = await activeDocument(tx, tenantId, input.documentId);
  if (current.deletedAt) throw new AppError("not_found");
  await tx
    .update(documents)
    .set({ starredAt: input.starred ? (current.starredAt ?? new Date()) : null })
    .where(eq(documents.id, current.id));
}

/** Nombre de documents en favori (hors corbeille). */
export async function starredCount(tx: Transaction, tenantId: string) {
  const [row] = await tx
    .select({ value: count() })
    .from(documents)
    .where(
      and(eq(documents.tenantId, tenantId), isNotNull(documents.starredAt), isNull(documents.deletedAt)),
    );
  return row?.value ?? 0;
}

/** Corbeille : le document disparaît des listes et sera supprimé après le délai prévu. */
export async function trashDocument(
  tx: Transaction,
  tenantId: string,
  input: { documentId: string; userId: string | null },
) {
  const current = await activeDocument(tx, tenantId, input.documentId);
  if (current.deletedAt) return;
  // Facture ou avoir émis : pièce comptable, gardée.
  if (current.lockedReason === "issued_invoice") throw new AppError("document_locked");
  await tx.update(documents).set({ deletedAt: new Date() }).where(eq(documents.id, current.id));
  // Demande de signature en cours : annulée (le document n'est plus proposé).
  await tx
    .update(signatureRequests)
    .set({ status: "cancelled" })
    .where(and(eq(signatureRequests.documentId, current.id), eq(signatureRequests.status, "pending")));
  await logDocumentEvent(tx, tenantId, {
    documentId: current.id,
    title: current.title,
    action: "trashed",
    userId: input.userId,
  });
}

export async function restoreDocument(
  tx: Transaction,
  tenantId: string,
  input: { documentId: string; userId: string | null },
) {
  const current = await activeDocument(tx, tenantId, input.documentId);
  if (!current.deletedAt) return;
  await tx.update(documents).set({ deletedAt: null }).where(eq(documents.id, current.id));
  await logDocumentEvent(tx, tenantId, {
    documentId: current.id,
    title: current.title,
    action: "restored",
    userId: input.userId,
  });
}

/** Suppression définitive (depuis la corbeille) : fiche, versions et fichiers. */
export async function deleteDocumentForever(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  input: { documentId: string; userId: string | null },
) {
  const current = await activeDocument(tx, tenantId, input.documentId);
  if (!current.deletedAt) throw new AppError("not_found");
  const files = await tx
    .select({ key: documentVersions.storageKey })
    .from(documentVersions)
    .where(eq(documentVersions.documentId, current.id));
  await tx.delete(documents).where(eq(documents.id, current.id));
  await logDocumentEvent(tx, tenantId, {
    documentId: current.id,
    title: current.title,
    action: "deleted",
    userId: input.userId,
  });
  // Fichiers retirés après la fiche : en cas d'échec, un fichier chiffré orphelin, jamais une fiche sans fichier.
  for (const file of files) await store.delete(file.key).catch(() => undefined);
}

/**
 * Tâche planifiée (rôle plateforme) : supprime définitivement les documents
 * restés plus de DOCUMENT_TRASH_DAYS jours dans la corbeille.
 */
export async function purgeExpiredTrash(tx: Transaction, store: FileStorage, now = new Date()) {
  const limit = new Date(now.getTime() - DOCUMENT_TRASH_DAYS * 24 * 60 * 60 * 1000);
  const expired = await tx
    .select({
      id: documents.id,
      tenantId: documents.tenantId,
      businessId: documents.businessId,
      title: documents.title,
    })
    .from(documents)
    .where(and(isNotNull(documents.deletedAt), lt(documents.deletedAt, limit)))
    .limit(200);
  for (const row of expired) {
    const files = await tx
      .select({ key: documentVersions.storageKey })
      .from(documentVersions)
      .where(eq(documentVersions.documentId, row.id));
    await tx.delete(documents).where(eq(documents.id, row.id));
    await tx.insert(documentEvents).values({
      tenantId: row.tenantId,
      businessId: row.businessId,
      documentId: row.id,
      documentTitle: row.title,
      action: "deleted",
      actorUserId: null,
      details: { automatic: 1 },
    });
    for (const file of files) await store.delete(file.key).catch(() => undefined);
  }
  return expired.length;
}

/** Fichier en clair d'une version (pour le lien signé), ou null. */
export async function readDocumentFile(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  versionId: string,
) {
  const [row] = await tx
    .select({
      storageKey: documentVersions.storageKey,
      keyId: documentVersions.keyId,
      mimeType: documentVersions.mimeType,
      documentId: documents.id,
      title: documents.title,
    })
    .from(documentVersions)
    .innerJoin(documents, eq(documents.id, documentVersions.documentId))
    .where(and(eq(documentVersions.id, versionId), eq(documentVersions.tenantId, tenantId)));
  if (!row) return null;
  const stored = await store.get(row.storageKey);
  if (!stored) return null;
  return { ...row, body: decryptDocument(stored.body, row.keyId) };
}

/** Documents rattachés à une fiche cliente (onglet de la fiche). */
export async function customerDocuments(tx: Transaction, tenantId: string, customerId: string) {
  return tx
    .select({
      id: documents.id,
      title: documents.title,
      createdAt: documents.createdAt,
      categoryName: documentCategories.name,
    })
    .from(documents)
    .leftJoin(documentCategories, eq(documentCategories.id, documents.categoryId))
    .where(
      and(
        eq(documents.tenantId, tenantId),
        eq(documents.customerId, customerId),
        isNull(documents.deletedAt),
      ),
    )
    .orderBy(desc(documents.createdAt))
    .limit(100);
}

/**
 * Consultation notée au journal, une fois par personne et par quart d'heure
 * (une page rechargée après une modification ne crée pas une nouvelle ligne).
 */
export async function recordDocumentView(
  tx: Transaction,
  tenantId: string,
  input: { documentId: string; title: string; userId: string },
  now = new Date(),
) {
  const since = new Date(now.getTime() - 15 * 60 * 1000);
  const [recent] = await tx
    .select({ id: documentEvents.id })
    .from(documentEvents)
    .where(
      and(
        eq(documentEvents.tenantId, tenantId),
        eq(documentEvents.documentId, input.documentId),
        eq(documentEvents.actorUserId, input.userId),
        eq(documentEvents.action, "viewed"),
        gt(documentEvents.createdAt, since),
      ),
    )
    .limit(1);
  if (recent) return false;
  await logDocumentEvent(tx, tenantId, { ...input, action: "viewed" });
  return true;
}

/**
 * Noms des personnes du journal (gérante, collaborateurs). Les comptes ne se
 * lisent qu'avec le rôle plateforme : à appeler avec withPlatform, pour les
 * identifiants d'un journal déjà lu avec les droits de l'entreprise.
 */
export async function documentActorNames(tx: Transaction, userIds: string[]) {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return new Map<string, string>();
  const rows = await tx
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(inArray(users.id, ids));
  return new Map(rows.map((row) => [row.id, row.name || row.email]));
}

/** Nouvelle version d'un document (fichier chiffré, fiche mise à jour), limites du pack vérifiées. */
export async function addDocumentVersion(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  document: typeof documents.$inferSelect,
  input: { body: Uint8Array; pageCount: number | null; ocrText: string | null; userId: string | null },
) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`documents:${tenantId}`}))`);
  const usage = await documentUsage(tx, tenantId);
  if (usage.maxBytes !== null && usage.bytes + input.body.length > usage.maxBytes)
    throw new AppError("document_storage_full");
  const [last] = await tx
    .select({ value: sql<number>`coalesce(max(${documentVersions.number}), 0)::int` })
    .from(documentVersions)
    .where(eq(documentVersions.documentId, document.id));
  const versionId = randomUUID();
  const sealed = encryptDocument(input.body);
  const storageKey = `documents/${tenantId}/${document.id}/${versionId}.bin`;
  await store.put(storageKey, sealed.body, "application/octet-stream");
  try {
    await tx.insert(documentVersions).values({
      id: versionId,
      tenantId,
      documentId: document.id,
      number: (last?.value ?? 0) + 1,
      storageKey,
      mimeType: "application/pdf",
      bytes: input.body.length,
      sha256: sha256(input.body),
      keyId: sealed.keyId,
      createdByUserId: input.userId,
    });
    await tx
      .update(documents)
      .set({
        currentVersionId: versionId,
        bytes: input.body.length,
        pageCount: input.pageCount,
        ocrText: input.ocrText,
        encrypted: await isPdfEncrypted(input.body),
      })
      .where(eq(documents.id, document.id));
  } catch (error) {
    await store.delete(storageKey).catch(() => undefined);
    throw error;
  }
  return { versionId, number: (last?.value ?? 0) + 1 };
}

/** Document modifiable : de l'entreprise, hors corbeille, non verrouillé (ex. facture émise). */
export async function editableDocument(tx: Transaction, tenantId: string, documentId: string) {
  await assertFeature(tx, tenantId, "documents");
  const current = await activeDocument(tx, tenantId, documentId);
  if (current.deletedAt) throw new AppError("not_found");
  if (current.lockedAt) throw new AppError("document_locked");
  if (!current.currentVersionId) throw new AppError("not_found");
  // Signature en cours : le document envoyé ne doit pas changer.
  const [signing] = await tx
    .select({ id: signatureRequests.id })
    .from(signatureRequests)
    .where(and(eq(signatureRequests.documentId, current.id), eq(signatureRequests.status, "pending")));
  if (signing) throw new AppError("document_signing");
  return current;
}

const EDIT_ERRORS: Record<DocumentEditError["code"], AppErrorCode> = {
  protected: "document_protected",
  damaged: "document_damaged",
  page: "invalid",
};

/**
 * « Modifier » : les changements (textes remplacés ou ajoutés, zones cachées)
 * sont appliqués au PDF actuel et enregistrés comme une nouvelle version ;
 * les anciennes restent consultables.
 */
export async function editDocument(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  input: { documentId: string; edits: unknown; userId: string | null },
) {
  const current = await editableDocument(tx, tenantId, input.documentId);
  const file = await readDocumentFile(tx, store, tenantId, current.currentVersionId!);
  if (!file) throw new AppError("not_found");
  // Images posées : tampons (pack), signatures (seulement les siennes), images envoyées.
  const signatures: string[] = [];
  const resolveImage = async (edit: ImageEdit) => {
    if (edit.ref === "upload") {
      const bytes = Buffer.from(edit.data ?? "", "base64");
      if (bytes.length > DOCUMENT_IMAGE_MAX_BYTES) throw new AppError("document_too_large");
      const image = await prepareAssetImage(new Uint8Array(bytes), {
        removeBackground: false,
        maxSide: 2000,
      }).catch(assetImageError);
      return image.body;
    }
    const [kind, assetId] = edit.ref.split(":") as ["stamp" | "signature", string];
    if (!input.userId) throw new AppError("not_found");
    const asset = await readAssetImage(tx, store, tenantId, { assetId, userId: input.userId, kind });
    if (kind === "signature") signatures.push(asset.row.name);
    return asset.body;
  };
  const body = await applyDocumentEdits(file.body, input.edits, resolveImage).catch((error: unknown) => {
    if (error instanceof DocumentEditError) throw new AppError(EDIT_ERRORS[error.code]);
    if (error instanceof z.ZodError) throw new AppError("invalid");
    throw error;
  });
  // Texte pour la recherche : celui du PDF modifié ; pour un scan, le texte lu reste en plus.
  const extracted = await extractPdfText(body);
  const ocrText =
    current.source === "scan"
      ? [current.ocrText, extracted].filter(Boolean).join("\n\n").slice(0, 200_000) || null
      : extracted || null;
  const version = await addDocumentVersion(tx, store, tenantId, current, {
    body,
    pageCount: current.pageCount,
    ocrText,
    userId: input.userId,
  });
  await logDocumentEvent(tx, tenantId, {
    documentId: current.id,
    title: current.title,
    action: "edited",
    userId: input.userId,
    details: { version: version.number, changes: Array.isArray(input.edits) ? input.edits.length : 0 },
  });
  // Signature posée par la personne connectée : notée à part dans le journal.
  for (const name of signatures)
    await logDocumentEvent(tx, tenantId, {
      documentId: current.id,
      title: current.title,
      action: "signed",
      userId: input.userId,
      details: { signature: name, version: version.number },
    });
  return version;
}

/** Revenir à une ancienne version : elle est recopiée comme nouvelle version (rien n'est effacé). */
export async function restoreDocumentVersion(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  input: { documentId: string; versionId: string; userId: string | null },
) {
  const current = await editableDocument(tx, tenantId, input.documentId);
  const [version] = await tx
    .select({ id: documentVersions.id, number: documentVersions.number })
    .from(documentVersions)
    .where(and(eq(documentVersions.id, input.versionId), eq(documentVersions.documentId, current.id)));
  if (!version || version.id === current.currentVersionId) throw new AppError("not_found");
  const file = await readDocumentFile(tx, store, tenantId, version.id);
  if (!file) throw new AppError("not_found");
  const extracted = await extractPdfText(file.body);
  const created = await addDocumentVersion(tx, store, tenantId, current, {
    body: file.body,
    pageCount: current.pageCount,
    ocrText: current.source === "scan" ? current.ocrText : extracted || null,
    userId: input.userId,
  });
  await logDocumentEvent(tx, tenantId, {
    documentId: current.id,
    title: current.title,
    action: "version_restored",
    userId: input.userId,
    details: { from: version.number, version: created.number },
  });
  return created;
}

/** Verrouille un document (ex. facture émise) : plus de modification du contenu. */
export async function lockDocument(
  tx: Transaction,
  tenantId: string,
  input: { documentId: string; reason: string },
) {
  await tx
    .update(documents)
    .set({ lockedAt: new Date(), lockedReason: input.reason })
    .where(and(eq(documents.id, input.documentId), eq(documents.tenantId, tenantId)));
}

const LAYOUT_ERRORS: Record<PageLayoutError["code"], AppErrorCode> = {
  protected: "document_protected",
  damaged: "document_damaged",
  page: "invalid",
};

/**
 * Fichiers des documents de la liste de pages (celui qu'on organise et ceux
 * qu'on y ajoute) : tous de l'entreprise et hors corbeille ; PDF construit.
 */
async function buildFromLayout(tx: Transaction, store: FileStorage, tenantId: string, rawLayout: unknown) {
  const parsed = pageLayoutInput.safeParse(rawLayout);
  if (!parsed.success) throw new AppError("invalid");
  const layout = parsed.data;
  const sources = new Map<string, Uint8Array>();
  const texts: string[] = [];
  for (const id of layoutDocumentIds(layout)) {
    const [row] = await tx
      .select({
        versionId: documents.currentVersionId,
        deletedAt: documents.deletedAt,
        source: documents.source,
        ocrText: documents.ocrText,
      })
      .from(documents)
      .where(and(eq(documents.id, id), eq(documents.tenantId, tenantId)));
    if (!row || row.deletedAt || !row.versionId) throw new AppError("not_found");
    const file = await readDocumentFile(tx, store, tenantId, row.versionId);
    if (!file) throw new AppError("not_found");
    sources.set(id, file.body);
    if (row.source === "scan" && row.ocrText) texts.push(row.ocrText);
  }
  const built = await buildPdfFromLayout(sources, layout).catch((error: unknown) => {
    if (error instanceof PageLayoutError) throw new AppError(LAYOUT_ERRORS[error.code]);
    throw error;
  });
  // Texte pour la recherche : celui du PDF obtenu, sinon celui lu sur les scans utilisés.
  const extracted = await extractPdfText(built.body);
  const ocrText = (extracted || texts.join("\n\n")).slice(0, 200_000) || null;
  return { ...built, ocrText, layout };
}

/**
 * Pages réorganisées (ordre, rotation, copies, retraits, pages d'autres
 * documents ajoutées) : nouvelle version du document ; les documents dont
 * des pages ont été ajoutées restent inchangés.
 */
export async function organizeDocumentPages(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  input: { documentId: string; layout: unknown; userId: string | null },
) {
  const current = await editableDocument(tx, tenantId, input.documentId);
  const built = await buildFromLayout(tx, store, tenantId, input.layout);
  const version = await addDocumentVersion(tx, store, tenantId, current, {
    body: built.body,
    pageCount: built.pageCount,
    ocrText: built.ocrText,
    userId: input.userId,
  });
  const merged = layoutDocumentIds(built.layout).filter((id) => id !== current.id).length;
  await logDocumentEvent(tx, tenantId, {
    documentId: current.id,
    title: current.title,
    action: "pages_organized",
    userId: input.userId,
    details: { version: version.number, pages: built.pageCount, merged },
  });
  return version;
}

/** Pages choisies copiées dans un nouveau document (même catégorie et même fiche cliente). */
export async function extractDocumentPages(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  input: { documentId: string; layout: unknown; title: string; userId: string | null },
) {
  await assertFeature(tx, tenantId, "documents");
  const current = await activeDocument(tx, tenantId, input.documentId);
  if (current.deletedAt) throw new AppError("not_found");
  const title = z.string().trim().min(1).max(200).safeParse(input.title);
  if (!title.success) throw new AppError("invalid", "title");
  const built = await buildFromLayout(tx, store, tenantId, input.layout);
  const created = await storeNewDocument(
    tx,
    store,
    tenantId,
    { body: built.body, mimeType: "application/pdf", pageCount: built.pageCount, converted: false },
    {
      title: title.data,
      categoryId: current.categoryId,
      customerId: current.customerId,
      source: current.source,
      fileName: "",
      ocrText: built.ocrText,
      userId: input.userId,
      event: { action: "extracted_from", details: { from: current.title, pages: built.pageCount } },
    },
  );
  await logDocumentEvent(tx, tenantId, {
    documentId: current.id,
    title: current.title,
    action: "pages_extracted",
    userId: input.userId,
    details: { to: created.title, pages: built.pageCount },
  });
  return created;
}

/** Autres documents de l'entreprise (à ajouter à la fin d'un document : fusion). */
export async function mergeCandidates(tx: Transaction, tenantId: string, exceptId: string) {
  return tx
    .select({
      id: documents.id,
      title: documents.title,
      pageCount: documents.pageCount,
      createdAt: documents.createdAt,
    })
    .from(documents)
    .where(
      and(
        eq(documents.tenantId, tenantId),
        isNull(documents.deletedAt),
        sql`${documents.id} <> ${exceptId}`,
        isNotNull(documents.currentVersionId),
      ),
    )
    .orderBy(desc(documents.createdAt))
    .limit(200);
}
