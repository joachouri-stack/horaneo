import "server-only";
import { cookies, headers } from "next/headers";
import { authSecret } from "@/config/env";
import { clientIp } from "@/lib/client-ip";
import { createRateLimiter } from "@/lib/rate-limit";
import { classifyHost } from "@/lib/tenancy/hosts";
import { PREVIEW_COOKIE, verifyPreviewToken } from "@/lib/tenancy/preview";
import { routeTenantHost } from "@/lib/tenancy/resolve";
import { buildHostConfig, lookup } from "@/lib/tenancy/runtime";
import { AppError } from "@/modules/errors";

/**
 * Tenant du site en cours, pour les actions du site public (réservation…).
 * Recalculé ici à partir du domaine et du cookie d'aperçu : aucun en-tête
 * fourni par le visiteur n'est cru sur parole.
 */
export async function currentSiteTenant(): Promise<{ tenantId: string; preview: boolean; ip: string }> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("host");
  const classification = classifyHost(host, new URL("http://site.invalid/"), buildHostConfig());
  if (classification.kind !== "tenant") throw new AppError("not_found");
  const route = await routeTenantHost(classification.hostname, new URL("http://site.invalid/"), lookup);
  if (route.kind !== "site") throw new AppError("not_found");
  const preview = verifyPreviewToken(
    (await cookies()).get(PREVIEW_COOKIE)?.value,
    route.tenantId,
    authSecret(),
  );
  if (route.previewOnly && !preview) throw new AppError("not_found");
  const ip = clientIp(requestHeaders) ?? "inconnue";
  return { tenantId: route.tenantId, preview, ip };
}

/** Limites anti-abus des actions publiques (par adresse IP). */
export const publicLimits = {
  availability: createRateLimiter({ max: 120, windowMs: 60 * 1000 }),
  booking: createRateLimiter({ max: 10, windowMs: 10 * 60 * 1000 }),
  manage: createRateLimiter({ max: 30, windowMs: 10 * 60 * 1000 }),
  /** Essais de codes promo : limités pour empêcher de les deviner. */
  promo: createRateLimiter({ max: 10, windowMs: 10 * 60 * 1000 }),
  /** Espace des clientes : demandes de lien ou de code (par appareil, puis par adresse). */
  customerLogin: createRateLimiter({ max: 20, windowMs: 60 * 60 * 1000 }),
  customerIdentifier: createRateLimiter({ max: 5, windowMs: 60 * 60 * 1000 }),
  /** Saisie des codes SMS. */
  customerCode: createRateLimiter({ max: 15, windowMs: 10 * 60 * 1000 }),
  /** Questions au chatbot (par adresse IP). */
  chat: createRateLimiter({ max: 30, windowMs: 10 * 60 * 1000 }),
  /** Questions d'une même conversation (jeton) : au plus la longueur d'une conversation. */
  chatConversation: createRateLimiter({ max: 12, windowMs: 60 * 60 * 1000 }),
  /**
   * Nouvelles conversations du chatbot par site, toutes adresses IP confondues : un robot qui
   * change d'adresse ne peut pas vider en une journée le quota du mois de l'établissement.
   */
  chatNewPerSite: createRateLimiter({ max: 40, windowMs: 60 * 60 * 1000 }),
  /**
   * Réservations et commandes par contact (e-mail, téléphone) et par site : un robot qui change
   * d'adresse IP ne peut ni remplir l'agenda au nom d'une même personne, ni faire envoyer des
   * SMS en série au même numéro.
   */
  contact: createRateLimiter({ max: 5, windowMs: 60 * 60 * 1000 }),
};

/**
 * Compte une réservation ou une commande pour chacun des contacts donnés (e-mail, téléphone) :
 * false dès que l'un d'eux a atteint la limite. Contacts normalisés (casse, espaces, ponctuation).
 */
export function attemptForContacts(tenantId: string, contacts: (string | null | undefined)[]): boolean {
  const keys = contacts
    .map((value) => (value ?? "").trim().toLowerCase())
    .map((value) => (value.includes("@") ? value : value.replace(/\D/g, "").slice(-9)))
    .filter((value) => value.length >= 6)
    .map((value) => `${tenantId}:${value}`);
  // Toutes les clés sont comptées (pas d'arrêt au premier refus) : un même numéro réutilisé
  // avec des e-mails différents reste bloqué.
  return keys.map((key) => publicLimits.contact.attempt(key)).every(Boolean);
}
