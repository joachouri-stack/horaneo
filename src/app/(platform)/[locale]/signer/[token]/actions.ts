"use server";

import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { withTenant } from "@/db/access";
import { toActionError, type ActionResult } from "@/lib/actions/result";
import { clientIp } from "@/lib/client-ip";
import { readSignerLinkToken } from "@/lib/documents/signer-link";
import { sendQueuedSoon } from "@/lib/jobs/tick";
import { createRateLimiter } from "@/lib/rate-limit";
import { documentStorage } from "@/lib/storage";
import { declineAsSigner, signAsSigner } from "@/modules/documents/signatures";

/**
 * Signature d'un document par une personne extérieure, depuis le lien reçu
 * par e-mail (sans compte) : le lien signé désigne la personne ; l'adresse IP
 * et le navigateur sont gardés pour le certificat.
 */

const limiter = createRateLimiter({ max: 20, windowMs: 10 * 60 * 1000 });

async function context(token: string) {
  const link = readSignerLinkToken(String(token));
  const requestHeaders = await headers();
  const ip = clientIp(requestHeaders);
  return { link, ip, userAgent: requestHeaders.get("user-agent") };
}

export async function signDocumentAction(
  token: string,
  payload: { image: string; method: "drawn" | "typed"; consent: boolean },
): Promise<ActionResult<{ completed: boolean }>> {
  const { link, ip, userAgent } = await context(token);
  if (!link) return { ok: false, error: "not_found" };
  if (!limiter.attempt(`sign:${ip ?? "?"}`)) return { ok: false, error: "rate_limited" };
  const t = await getTranslations("signer.certificate");
  const translate = (key: string, values?: Record<string, string | number>) =>
    (t as unknown as (key: string, values?: Record<string, string | number>) => string)(key, values);
  try {
    const data = await withTenant(
      link.tenantId,
      (tx) =>
        signAsSigner(tx, documentStorage(), link, {
          image: String(payload?.image ?? ""),
          method: payload?.method === "typed" ? "typed" : "drawn",
          // Refusé par la validation si la case n'est pas cochée.
          consent: (payload?.consent === true) as true,
          ipAddress: ip,
          userAgent,
          translate,
        }),
      undefined,
      link.businessId,
    );
    sendQueuedSoon();
    return { ok: true, data };
  } catch (error) {
    return toActionError(error);
  }
}

export async function declineDocumentAction(token: string, reason: string): Promise<ActionResult> {
  const { link, ip } = await context(token);
  if (!link) return { ok: false, error: "not_found" };
  if (!limiter.attempt(`decline:${ip ?? "?"}`)) return { ok: false, error: "rate_limited" };
  try {
    await withTenant(
      link.tenantId,
      (tx) => declineAsSigner(tx, link, { reason: String(reason ?? "") }),
      undefined,
      link.businessId,
    );
    sendQueuedSoon();
    return { ok: true };
  } catch (error) {
    return toActionError(error);
  }
}
