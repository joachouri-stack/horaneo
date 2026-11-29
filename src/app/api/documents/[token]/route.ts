import { withTenant } from "@/db/access";
import { readDocumentLinkToken } from "@/lib/documents/link";
import { documentErrorResponse, documentFileResponse } from "@/lib/documents/response";
import { documentStorage } from "@/lib/storage";
import { logDocumentEvent, readDocumentFile } from "@/modules/documents/documents";
import { exportDocumentFile } from "@/modules/documents/sharing";
import { AppError } from "@/modules/errors";

/**
 * Fichier d'un document, par un lien signé valable quelques minutes (créé
 * seulement pour une personne qui a le droit de le voir). Jamais mis en cache.
 */
export const dynamic = "force-dynamic";

const notFound = () => new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });

export async function GET(_request: Request, { params }: RouteContext<"/api/documents/[token]">) {
  const link = readDocumentLinkToken((await params).token);
  if (!link) return notFound();
  const file = await withTenant(
    link.tenantId,
    async (tx) => {
      const found = await readDocumentFile(tx, documentStorage(), link.tenantId, link.versionId);
      if (found && link.disposition === "attachment") {
        await logDocumentEvent(tx, link.tenantId, {
          documentId: found.documentId,
          title: found.title,
          action: "downloaded",
          userId: link.userId,
        });
      }
      return found;
    },
    undefined,
    link.businessId,
  ).catch(() => null);
  if (!file) return notFound();
  return documentFileResponse({
    body: file.body,
    title: file.title,
    mimeType: file.mimeType,
    disposition: link.disposition,
  });
}

/**
 * Copie convertie (PDF/A, PDF protégé par un mot de passe), à télécharger.
 * Seulement avec un lien créé pour une personne de l'équipe ; le mot de passe
 * arrive dans le corps de la requête, jamais dans l'adresse.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/documents/[token]">) {
  const link = readDocumentLinkToken((await params).token);
  if (!link || !link.userId) return notFound();
  const body = (await request.json().catch(() => null)) as {
    format?: unknown;
    password?: unknown;
    restrict?: unknown;
  } | null;
  const input =
    body?.format === "protected"
      ? {
          format: "protected" as const,
          password: String(body.password ?? ""),
          restrict: body.restrict === true,
        }
      : body?.format === "pdfa"
        ? { format: "pdfa" as const }
        : null;
  if (!input) return documentErrorResponse("invalid", 400);
  try {
    const file = await withTenant(
      link.tenantId,
      (tx) =>
        exportDocumentFile(tx, documentStorage(), link.tenantId, {
          ...input,
          versionId: link.versionId,
          userId: link.userId,
        }),
      undefined,
      link.businessId,
    );
    return documentFileResponse({
      body: file.body,
      title: file.title,
      disposition: "attachment",
      suffix: input.format === "pdfa" ? "PDF-A" : undefined,
    });
  } catch (error) {
    if (error instanceof AppError) return documentErrorResponse(error.code, 400);
    console.error("[documents] export", error);
    return documentErrorResponse("document_tool_unavailable", 500);
  }
}
