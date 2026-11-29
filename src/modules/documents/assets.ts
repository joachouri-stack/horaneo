import { randomUUID } from "node:crypto";
import { and, asc, count, eq } from "drizzle-orm";
import { z } from "zod";
import { DOCUMENT_MAX_SIGNATURES, DOCUMENT_MAX_STAMPS } from "@/config/documents";
import type { Transaction } from "@/db/client";
import { documentAssets } from "@/db/schema";
import { AssetImageError, prepareAssetImage } from "@/lib/documents/assets";
import { decryptDocument, encryptDocument } from "@/lib/documents/crypto";
import type { FileStorage } from "@/lib/storage/types";
import { AppError, type AppErrorCode } from "@/modules/errors";
import { assertFeature, getTenantPlan } from "@/modules/quotas";

/**
 * Tampons (bibliothèque de l'entreprise, pack qui inclut le « tampon
 * électronique ») et signatures enregistrées (une personne n'utilise que les
 * siennes). Images PNG chiffrées dans le stockage privé.
 */

export type AssetKind = "stamp" | "signature";

const ASSET_ERRORS: Record<AssetImageError["code"], AppErrorCode> = {
  empty: "document_empty",
  too_large: "document_too_large",
  unsupported: "document_unsupported",
};

export function assetImageError(error: unknown): never {
  if (error instanceof AssetImageError) throw new AppError(ASSET_ERRORS[error.code], "file");
  throw error;
}

export const assetInput = z.object({
  kind: z.enum(["stamp", "signature"]),
  name: z.string().trim().min(1).max(60),
  /** Photo d'un papier : le fond clair devient transparent (dessin et texte tapé : déjà transparents). */
  removeBackground: z.boolean().default(false),
});

/** Tampons de l'entreprise et signatures de la personne (sans les images). */
export async function listAssets(tx: Transaction, tenantId: string, input: { userId: string }) {
  const rows = await tx
    .select()
    .from(documentAssets)
    .where(eq(documentAssets.tenantId, tenantId))
    .orderBy(asc(documentAssets.createdAt));
  return {
    stamps: rows.filter((row) => row.kind === "stamp"),
    signatures: rows.filter((row) => row.kind === "signature" && row.userId === input.userId),
  };
}

export async function createAsset(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  raw: z.input<typeof assetInput> & { bytes: Uint8Array; userId: string },
) {
  const input = assetInput.parse(raw);
  await assertFeature(tx, tenantId, "documents");
  if (input.kind === "stamp") await assertFeature(tx, tenantId, "documentStamps");
  const [existing] = await tx
    .select({ value: count() })
    .from(documentAssets)
    .where(
      and(
        eq(documentAssets.tenantId, tenantId),
        eq(documentAssets.kind, input.kind),
        ...(input.kind === "signature" ? [eq(documentAssets.userId, raw.userId)] : []),
      ),
    );
  const max = input.kind === "stamp" ? DOCUMENT_MAX_STAMPS : DOCUMENT_MAX_SIGNATURES;
  if (existing.value >= max) throw new AppError("document_assets_full");
  const image = await prepareAssetImage(raw.bytes, { removeBackground: input.removeBackground }).catch(
    assetImageError,
  );
  const id = randomUUID();
  const sealed = encryptDocument(image.body);
  const storageKey = `documents/${tenantId}/assets/${id}.bin`;
  await store.put(storageKey, sealed.body, "application/octet-stream");
  try {
    await tx.insert(documentAssets).values({
      id,
      tenantId,
      kind: input.kind,
      userId: input.kind === "signature" ? raw.userId : null,
      name: input.name,
      storageKey,
      keyId: sealed.keyId,
      width: image.width,
      height: image.height,
      bytes: image.body.length,
      createdByUserId: raw.userId,
    });
  } catch (error) {
    await store.delete(storageKey).catch(() => undefined);
    throw error;
  }
  return { id };
}

/** Une signature : seulement la sienne ; un tampon : ceux de l'entreprise. */
async function usableAsset(tx: Transaction, tenantId: string, assetId: string, userId: string) {
  const [row] = await tx
    .select()
    .from(documentAssets)
    .where(and(eq(documentAssets.id, assetId), eq(documentAssets.tenantId, tenantId)));
  if (!row) throw new AppError("not_found");
  if (row.kind === "signature" && row.userId !== userId) throw new AppError("not_found");
  return row;
}

export async function deleteAsset(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  input: { assetId: string; userId: string },
) {
  const row = await usableAsset(tx, tenantId, input.assetId, input.userId);
  await tx.delete(documentAssets).where(eq(documentAssets.id, row.id));
  await store.delete(row.storageKey).catch(() => undefined);
}

/** Image (PNG) d'un tampon ou d'une signature, pour la poser dans un document. */
export async function readAssetImage(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  input: { assetId: string; userId: string; kind: AssetKind },
) {
  const row = await usableAsset(tx, tenantId, input.assetId, input.userId);
  if (row.kind !== input.kind) throw new AppError("not_found");
  if (row.kind === "stamp") {
    const { features } = await getTenantPlan(tx, tenantId);
    if (!features.documentStamps) throw new AppError("feature_unavailable");
  }
  const stored = await store.get(row.storageKey);
  if (!stored) throw new AppError("not_found");
  return { row, body: decryptDocument(stored.body, row.keyId) };
}

/** Aperçus pour l'éditeur (images en data URL, petites). */
export async function assetPreviews(tx: Transaction, store: FileStorage, tenantId: string, userId: string) {
  const { stamps, signatures } = await listAssets(tx, tenantId, { userId });
  const { features } = await getTenantPlan(tx, tenantId);
  const usable = [...(features.documentStamps ? stamps : []), ...signatures];
  const previews = [];
  for (const row of usable) {
    const stored = await store.get(row.storageKey);
    if (!stored) continue;
    const body = decryptDocument(stored.body, row.keyId);
    previews.push({
      id: row.id,
      kind: row.kind as AssetKind,
      name: row.name,
      width: row.width,
      height: row.height,
      src: `data:image/png;base64,${Buffer.from(body).toString("base64")}`,
    });
  }
  return previews;
}
