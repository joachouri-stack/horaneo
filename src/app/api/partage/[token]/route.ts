import { headers } from "next/headers";
import { withTenant } from "@/db/access";
import { clientIp } from "@/lib/client-ip";
import { documentErrorResponse, documentFileResponse } from "@/lib/documents/response";
import { readShareLinkToken } from "@/lib/documents/share-link";
import { createRateLimiter } from "@/lib/rate-limit";
import { documentStorage } from "@/lib/storage";
import { shareFile } from "@/modules/documents/sharing";
import { AppError } from "@/modules/errors";

/**
 * Fichier d'un lien de partage (personne sans compte). Sans mot de passe :
 * GET (?download=1 pour télécharger). Avec mot de passe : POST, le mot de
 * passe dans le corps ; les essais sont limités.
 */
export const dynamic = "force-dynamic";

const limiter = createRateLimiter({ max: 10, windowMs: 10 * 60 * 1000 });

async function serve(token: string, password: string, disposition: "inline" | "attachment") {
  const link = readShareLinkToken(token);
  if (!link) return documentErrorResponse("not_found", 404);
  try {
    const file = await withTenant(
      link.tenantId,
      (tx) => shareFile(tx, documentStorage(), link, { password, disposition }),
      undefined,
      link.businessId,
    );
    return documentFileResponse({ body: file.body, title: file.title, disposition });
  } catch (error) {
    if (error instanceof AppError)
      return documentErrorResponse(error.code, error.code === "document_wrong_password" ? 403 : 404);
    console.error("[documents] share", error);
    return documentErrorResponse("document_tool_unavailable", 500);
  }
}

export async function GET(request: Request, { params }: RouteContext<"/api/partage/[token]">) {
  const download = new URL(request.url).searchParams.get("download") === "1";
  return serve((await params).token, "", download ? "attachment" : "inline");
}

export async function POST(request: Request, { params }: RouteContext<"/api/partage/[token]">) {
  const { token } = await params;
  const ip = clientIp(await headers()) ?? "?";
  if (!limiter.attempt(`${ip}:${token.slice(-16)}`)) return documentErrorResponse("rate_limited", 429);
  const body = (await request.json().catch(() => null)) as { password?: unknown; download?: unknown } | null;
  return serve(
    token,
    String(body?.password ?? "").slice(0, 200),
    body?.download === false ? "inline" : "attachment",
  );
}
