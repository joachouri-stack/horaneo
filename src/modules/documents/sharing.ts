import { and, desc, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { z } from "zod";
import {
  DOCUMENT_MAX_ACTIVE_SHARES,
  DOCUMENT_QUICK_SHARE_DAYS,
  DOCUMENT_SHARE_DAYS,
} from "@/config/documents";
import type { Transaction } from "@/db/client";
import { businesses, documents, documentShares, documentVersions } from "@/db/schema";
import {
  convertToPdfA,
  PdfToolError,
  protectPdf,
  unlockPdf,
  validPdfPassword,
} from "@/lib/documents/pdf-tools";
import { hashSharePassword, verifySharePassword, type ShareLink } from "@/lib/documents/share-link";
import { extractPdfText } from "@/lib/documents/text";
import type { FileStorage } from "@/lib/storage/types";
import { AppError, type AppErrorCode } from "@/modules/errors";
import { assertFeature } from "@/modules/quotas";
import {
  activeDocument,
  addDocumentVersion,
  editableDocument,
  listDocuments,
  listInput,
  logDocumentEvent,
  readDocumentFile,
} from "./documents";

/**
 * Protection et diffusion des documents : retrait du mot de passe d'un PDF
 * importé, copies converties (PDF/A, PDF protégé par un mot de passe) et liens
 * de partage valables quelques jours.
 */

const TOOL_ERRORS: Record<PdfToolError["code"], AppErrorCode> = {
  unavailable: "document_tool_unavailable",
  password: "document_wrong_password",
  protected: "document_protected",
  damaged: "document_damaged",
  invalid_password: "document_password_invalid",
};

function toolError(error: unknown): never {
  if (error instanceof PdfToolError) {
    if (error.detail) console.error(`[documents] ${error.message}: ${error.detail.slice(0, 500)}`);
    throw new AppError(TOOL_ERRORS[error.code], "password");
  }
  throw error;
}

/**
 * Enlève la protection d'un PDF importé (avec son mot de passe, ou sans pour
 * un PDF qui s'ouvre mais interdit la modification) : nouvelle version libre.
 */
export async function unlockDocument(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  input: { documentId: string; password: string; userId: string | null },
) {
  const current = await editableDocument(tx, tenantId, input.documentId);
  if (!current.encrypted) throw new AppError("document_not_protected");
  const file = await readDocumentFile(tx, store, tenantId, current.currentVersionId!);
  if (!file) throw new AppError("not_found");
  const body = await unlockPdf(file.body, input.password).catch(toolError);
  const pdf = await PDFDocument.load(body, { updateMetadata: false }).catch(() => {
    throw new AppError("document_damaged");
  });
  const text = await extractPdfText(body);
  const created = await addDocumentVersion(tx, store, tenantId, current, {
    body,
    pageCount: pdf.getPageCount(),
    ocrText: current.source === "scan" ? current.ocrText : text || null,
    userId: input.userId,
  });
  await logDocumentEvent(tx, tenantId, {
    documentId: current.id,
    title: current.title,
    action: "unlocked",
    userId: input.userId,
    details: { version: created.number },
  });
  return created;
}

export type ExportFormat = "pdfa" | "protected";

export const exportInput = z.discriminatedUnion("format", [
  z.object({ format: z.literal("pdfa") }),
  z.object({ format: z.literal("protected"), password: z.string(), restrict: z.boolean().default(false) }),
]);

/**
 * Copie convertie d'une version, à télécharger : PDF/A (archivage) ou PDF
 * protégé par un mot de passe (pack avec la protection). Rien n'est stocké.
 */
export async function exportDocumentFile(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  raw: z.input<typeof exportInput> & { versionId: string; userId: string | null },
) {
  const input = exportInput.parse(raw);
  await assertFeature(tx, tenantId, "documents");
  if (input.format === "protected") {
    await assertFeature(tx, tenantId, "documentProtection");
    if (!validPdfPassword(input.password)) throw new AppError("document_password_invalid", "password");
  }
  const file = await readDocumentFile(tx, store, tenantId, raw.versionId);
  if (!file) throw new AppError("not_found");
  const body =
    input.format === "pdfa"
      ? await convertToPdfA(file.body).catch(toolError)
      : await protectPdf(file.body, { password: input.password, restrict: input.restrict }).catch(toolError);
  await logDocumentEvent(tx, tenantId, {
    documentId: file.documentId,
    title: file.title,
    action: "exported",
    userId: raw.userId,
    details: { format: input.format },
  });
  return { title: file.title, body };
}

export const shareInput = z.object({
  documentId: z.uuid(),
  days: z.coerce
    .number()
    .int()
    .refine((value) => (DOCUMENT_SHARE_DAYS as readonly number[]).includes(value)),
  password: z.string().default(""),
  restrict: z.boolean().default(false),
});

/** Lien de partage de la version actuelle, valable quelques jours, avec ou sans mot de passe. */
export async function createShare(
  tx: Transaction,
  tenantId: string,
  raw: z.input<typeof shareInput> & { userId: string | null },
  now = new Date(),
) {
  const input = shareInput.parse(raw);
  await assertFeature(tx, tenantId, "documents");
  const document = await activeDocument(tx, tenantId, input.documentId);
  if (document.deletedAt || !document.currentVersionId) throw new AppError("not_found");
  if (input.password) {
    await assertFeature(tx, tenantId, "documentProtection");
    if (!validPdfPassword(input.password)) throw new AppError("document_password_invalid", "password");
    // Le PDF donné est protégé par ce mot de passe : impossible sur un PDF déjà protégé.
    if (document.encrypted) throw new AppError("document_protected", "password");
  }
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`document-shares:${document.id}`}))`);
  const [active] = await tx
    .select({ value: sql<number>`count(*)::int` })
    .from(documentShares)
    .where(
      and(
        eq(documentShares.documentId, document.id),
        isNull(documentShares.revokedAt),
        gt(documentShares.expiresAt, now),
      ),
    );
  if ((active?.value ?? 0) >= DOCUMENT_MAX_ACTIVE_SHARES) throw new AppError("document_shares_full");
  const [share] = await tx
    .insert(documentShares)
    .values({
      tenantId,
      documentId: document.id,
      versionId: document.currentVersionId,
      expiresAt: new Date(now.getTime() + input.days * 24 * 60 * 60 * 1000),
      passwordHash: input.password ? await hashSharePassword(input.password) : null,
      restrict: Boolean(input.password) && input.restrict,
      createdByUserId: raw.userId,
    })
    .returning({ id: documentShares.id, businessId: documentShares.businessId });
  await logDocumentEvent(tx, tenantId, {
    documentId: document.id,
    title: document.title,
    action: "shared",
    userId: raw.userId,
    details: { days: input.days, password: input.password ? 1 : 0 },
  });
  return share;
}

/**
 * Partage rapide depuis le menu d'un document du Drive : un lien sans mot de passe, sur la
 * version actuelle. Un lien encore valable au moins un jour est réutilisé plutôt que d'en créer
 * un nouveau à chaque partage.
 */
export async function quickShare(
  tx: Transaction,
  tenantId: string,
  raw: { documentId: string; userId: string | null },
  now = new Date(),
) {
  const documentId = z.uuid().parse(raw.documentId);
  await assertFeature(tx, tenantId, "documents");
  const document = await activeDocument(tx, tenantId, documentId);
  if (document.deletedAt || !document.currentVersionId) throw new AppError("not_found");
  const [existing] = await tx
    .select({ id: documentShares.id, businessId: documentShares.businessId })
    .from(documentShares)
    .where(
      and(
        eq(documentShares.documentId, document.id),
        eq(documentShares.versionId, document.currentVersionId),
        isNull(documentShares.revokedAt),
        isNull(documentShares.passwordHash),
        gt(documentShares.expiresAt, new Date(now.getTime() + 24 * 60 * 60 * 1000)),
      ),
    )
    .orderBy(desc(documentShares.expiresAt))
    .limit(1);
  const share =
    existing ??
    (await createShare(
      tx,
      tenantId,
      { documentId: document.id, days: DOCUMENT_QUICK_SHARE_DAYS, userId: raw.userId },
      now,
    ));
  return { share, title: document.title };
}

/** Liens de partage d'un document, les plus récents d'abord. */
export async function sharesOf(tx: Transaction, tenantId: string, documentId: string) {
  return tx
    .select({
      id: documentShares.id,
      businessId: documentShares.businessId,
      expiresAt: documentShares.expiresAt,
      revokedAt: documentShares.revokedAt,
      protected: sql<boolean>`${documentShares.passwordHash} is not null`,
      restrict: documentShares.restrict,
      views: documentShares.views,
      downloads: documentShares.downloads,
      lastAccessAt: documentShares.lastAccessAt,
      createdAt: documentShares.createdAt,
    })
    .from(documentShares)
    .where(and(eq(documentShares.tenantId, tenantId), eq(documentShares.documentId, documentId)))
    .orderBy(desc(documentShares.createdAt))
    .limit(30);
}

/** Désactive un lien de partage : l'adresse ne donne plus rien. */
export async function revokeShare(
  tx: Transaction,
  tenantId: string,
  input: { shareId: string; userId: string | null },
) {
  const [share] = await tx
    .update(documentShares)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(documentShares.id, input.shareId),
        eq(documentShares.tenantId, tenantId),
        isNull(documentShares.revokedAt),
      ),
    )
    .returning({ documentId: documentShares.documentId });
  if (!share) throw new AppError("not_found");
  const document = await activeDocument(tx, tenantId, share.documentId);
  await logDocumentEvent(tx, tenantId, {
    documentId: document.id,
    title: document.title,
    action: "share_revoked",
    userId: input.userId,
  });
}

/**
 * Lien de partage ouvert par la personne qui l'a reçu : le document, ou
 * l'état du lien (expiré, désactivé, document supprimé).
 */
export async function loadShare(tx: Transaction, link: ShareLink, now = new Date()) {
  const [row] = await tx
    .select({
      id: documentShares.id,
      versionId: documentShares.versionId,
      expiresAt: documentShares.expiresAt,
      revokedAt: documentShares.revokedAt,
      passwordHash: documentShares.passwordHash,
      restrict: documentShares.restrict,
      title: documents.title,
      deletedAt: documents.deletedAt,
      pageCount: documents.pageCount,
      bytes: documentVersions.bytes,
      businessName: businesses.name,
    })
    .from(documentShares)
    .innerJoin(documents, eq(documents.id, documentShares.documentId))
    .innerJoin(documentVersions, eq(documentVersions.id, documentShares.versionId))
    .innerJoin(businesses, eq(businesses.id, documentShares.businessId))
    .where(
      and(
        eq(documentShares.id, link.shareId),
        eq(documentShares.tenantId, link.tenantId),
        eq(documentShares.businessId, link.businessId),
      ),
    );
  if (!row) return null;
  const state: "open" | "expired" | "revoked" =
    row.revokedAt || row.deletedAt ? "revoked" : row.expiresAt <= now ? "expired" : "open";
  return { ...row, state };
}

/**
 * Fichier d'un lien de partage ouvert : la version partagée, protégée par le
 * mot de passe du lien s'il en a un (vérifié ici). Consultations comptées.
 */
export async function shareFile(
  tx: Transaction,
  store: FileStorage,
  link: ShareLink,
  input: { password: string; disposition: "inline" | "attachment" },
  now = new Date(),
) {
  const share = await loadShare(tx, link, now);
  if (!share || share.state !== "open") throw new AppError("not_found");
  if (share.passwordHash && !(await verifySharePassword(share.passwordHash, input.password)))
    throw new AppError("document_wrong_password", "password");
  const file = await readDocumentFile(tx, store, link.tenantId, share.versionId);
  if (!file) throw new AppError("not_found");
  const body = share.passwordHash
    ? await protectPdf(file.body, { password: input.password, restrict: share.restrict }).catch(toolError)
    : file.body;
  await tx
    .update(documentShares)
    .set(
      input.disposition === "attachment"
        ? { downloads: sql`${documentShares.downloads} + 1`, lastAccessAt: now }
        : { views: sql`${documentShares.views} + 1`, lastAccessAt: now },
    )
    .where(eq(documentShares.id, share.id));
  return { title: file.title, body };
}

/**
 * Téléchargement groupé (ZIP) : les documents d'une page de la liste, avec
 * les mêmes filtres. Le navigateur télécharge chaque fichier par son lien
 * signé, puis les réunit.
 */
export async function zipCandidates(tx: Transaction, tenantId: string, raw: z.input<typeof listInput>) {
  await assertFeature(tx, tenantId, "documents");
  const list = await listDocuments(tx, tenantId, { ...raw, trashed: false });
  const ids = list.items.map((item) => item.id);
  if (ids.length === 0) return [];
  const rows = await tx
    .select({
      id: documents.id,
      title: documents.title,
      businessId: documents.businessId,
      versionId: documents.currentVersionId,
    })
    .from(documents)
    .where(and(inArray(documents.id, ids), isNotNull(documents.currentVersionId)));
  const order = new Map(ids.map((id, index) => [id, index]));
  return rows
    .sort((a, b) => order.get(a.id)! - order.get(b.id)!)
    .map((row) => ({ ...row, versionId: row.versionId! }));
}
