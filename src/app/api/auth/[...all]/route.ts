import { toNextJsHandler } from "better-auth/next-js";
import { getAuth, RESOLVED_IP_HEADER } from "@/lib/auth/auth";
import { clientIp } from "@/lib/client-ip";

/**
 * Adresse du visiteur calculée par clientIp (Cloudflare reconnu, en-têtes écrits par le visiteur
 * ignorés), transmise à Better Auth pour sa limitation des tentatives. Toute valeur de cet
 * en-tête envoyée par le visiteur est remplacée.
 */
function withResolvedIp(request: Request): Request {
  const headers = new Headers(request.headers);
  const ip = clientIp(request.headers);
  if (ip) headers.set(RESOLVED_IP_HEADER, ip);
  else headers.delete(RESOLVED_IP_HEADER);
  return new Request(request, { headers });
}

/** Points d'entrée de la connexion (Google, Apple, lien magique, déconnexion). */
export async function GET(request: Request) {
  return toNextJsHandler(getAuth()).GET(withResolvedIp(request));
}

export async function POST(request: Request) {
  return toNextJsHandler(getAuth()).POST(withResolvedIp(request));
}
