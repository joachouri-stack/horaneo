"use server";

import { headers } from "next/headers";
import { withTenant } from "@/db/access";
import { toActionError, type ActionResult } from "@/lib/actions/result";
import { clientIp } from "@/lib/client-ip";
import { readFormLinkToken } from "@/lib/documents/form-link";
import { createRateLimiter } from "@/lib/rate-limit";
import { documentStorage } from "@/lib/storage";
import { submitForm } from "@/modules/documents/forms";

/**
 * Formulaire rempli par la cliente depuis son lien (sans compte) : le lien
 * signé désigne le formulaire ; l'adresse IP et l'appareil sont gardés comme preuve.
 */

const limiter = createRateLimiter({ max: 20, windowMs: 10 * 60 * 1000 });

export async function submitFormAction(
  token: string,
  payload: { answers: Record<string, string | boolean>; signature: string | null; consent: boolean },
): Promise<ActionResult> {
  const link = readFormLinkToken(String(token));
  if (!link) return { ok: false, error: "not_found" };
  const requestHeaders = await headers();
  const ip = clientIp(requestHeaders);
  if (!limiter.attempt(`form:${ip ?? "?"}`)) return { ok: false, error: "rate_limited" };
  try {
    await withTenant(
      link.tenantId,
      (tx) =>
        submitForm(tx, documentStorage(), link, {
          answers: payload?.answers ?? {},
          signature: typeof payload?.signature === "string" ? payload.signature : null,
          consent: payload?.consent === true,
          ipAddress: ip,
          userAgent: requestHeaders.get("user-agent"),
        }),
      undefined,
      link.businessId,
    );
    return { ok: true };
  } catch (error) {
    return toActionError(error);
  }
}
