import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { DOCUMENT_AI_SORT_MAX_CHARS } from "@/config/documents";
import type { Transaction } from "@/db/client";
import { documentCategories, documents } from "@/db/schema";
import { getTenantPlan } from "@/modules/quotas";
import { logDocumentEvent } from "./documents";

/**
 * Drive rangé par l'IA (pack qui comprend documentAiSort) : un document
 * importé ou scanné sans dossier est lu par l'IA, qui choisit le dossier le
 * plus adapté parmi ceux de l'entreprise (ou aucun). La gérante peut toujours
 * le changer ; le classement est noté au journal du document.
 *
 * L'appel à l'IA se fait hors transaction : `aiSortCandidate` lit ce qu'il
 * faut, le trieur choisit, puis `applyAiSort` range le document s'il n'a
 * toujours pas de dossier.
 */

export type AiSortFolder = { id: string; name: string };
export type AiSortInput = { title: string; text: string; folders: AiSortFolder[] };

/** Choisit un dossier (son identifiant) ou null ; implémentation réelle : src/lib/ai/document-sorter.ts. */
export interface DocumentSorter {
  pick(input: AiSortInput): Promise<string | null>;
}

/** Ce que l'IA doit lire, ou null si le document n'est pas à ranger (pack, dossier déjà choisi…). */
export async function aiSortCandidate(
  tx: Transaction,
  tenantId: string,
  documentId: string,
): Promise<AiSortInput | null> {
  const { features } = await getTenantPlan(tx, tenantId);
  if (!features.documentAiSort) return null;
  const [document] = await tx
    .select({ title: documents.title, text: documents.ocrText, businessId: documents.businessId })
    .from(documents)
    .where(
      and(
        eq(documents.id, documentId),
        eq(documents.tenantId, tenantId),
        isNull(documents.categoryId),
        isNull(documents.deletedAt),
      ),
    );
  if (!document) return null;
  const folders = await tx
    .select({ id: documentCategories.id, name: documentCategories.name })
    .from(documentCategories)
    .where(
      and(eq(documentCategories.tenantId, tenantId), eq(documentCategories.businessId, document.businessId)),
    )
    .orderBy(asc(documentCategories.name));
  const text = (document.text ?? "").slice(0, DOCUMENT_AI_SORT_MAX_CHARS).trim();
  if (folders.length === 0 || (!text && !document.title.trim())) return null;
  return { title: document.title, text, folders };
}

const applyInput = z.object({ documentId: z.uuid(), categoryId: z.uuid(), userId: z.string().nullable() });

/**
 * Range le document dans le dossier choisi, s'il n'en a toujours pas (la gérante a pu le classer
 * entre-temps). Renvoie le nom du dossier, ou null si rien n'a changé.
 */
export async function applyAiSort(
  tx: Transaction,
  tenantId: string,
  raw: z.input<typeof applyInput>,
): Promise<string | null> {
  const input = applyInput.parse(raw);
  const [document] = await tx
    .select({ title: documents.title, businessId: documents.businessId })
    .from(documents)
    .where(
      and(eq(documents.id, input.documentId), eq(documents.tenantId, tenantId), isNull(documents.categoryId)),
    );
  if (!document) return null;
  const [folder] = await tx
    .select({ name: documentCategories.name })
    .from(documentCategories)
    .where(
      and(
        eq(documentCategories.id, input.categoryId),
        eq(documentCategories.tenantId, tenantId),
        eq(documentCategories.businessId, document.businessId),
      ),
    );
  if (!folder) return null;
  await tx
    .update(documents)
    .set({ categoryId: input.categoryId, updatedAt: new Date() })
    .where(and(eq(documents.id, input.documentId), eq(documents.tenantId, tenantId)));
  await logDocumentEvent(tx, tenantId, {
    documentId: input.documentId,
    title: document.title,
    action: "auto_sorted",
    userId: input.userId,
    details: { category: folder.name },
  });
  return folder.name;
}
