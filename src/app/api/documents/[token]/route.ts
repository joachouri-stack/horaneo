import { withTenant } from "@/db/access";
import { readDocumentLinkToken } from "@/lib/documents/link";
import { documentStorage } from "@/lib/storage";
import { downloadName, logDocumentEvent, readDocumentFile } from "@/modules/documents/documents";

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
  const name = downloadName(file.title);
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "");
  return new Response(new Uint8Array(file.body), {
    headers: {
      "content-type": file.mimeType,
      "content-length": String(file.body.length),
      "content-disposition": `${link.disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex",
    },
  });
}
