import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { authSecret } from "@/config/env";

/**
 * Lien envoyé à une cliente pour remplir un formulaire : il porte
 * l'établissement, l'entreprise, le formulaire et un numéro de version, signés.
 * Changer le numéro (formulaire annulé, renvoyé) rend l'ancien lien inutilisable.
 */

const UUID = /^[0-9a-f-]{36}$/i;

export type FormLink = { tenantId: string; businessId: string; responseId: string; version: number };

function sign(payload: string) {
  const key = Buffer.from(hkdfSync("sha256", authSecret(), "form-link", "v1", 32));
  return createHmac("sha256", key).update(payload).digest("base64url");
}

export function formLinkToken(input: FormLink): string {
  const payload = [input.tenantId, input.businessId, input.responseId, input.version].join(".");
  return `${Buffer.from(payload).toString("base64url")}.${sign(payload)}`;
}

export function readFormLinkToken(token: string): FormLink | null {
  const [encoded, signature] = token.split(".");
  if (!encoded || !signature) return null;
  const payload = Buffer.from(encoded, "base64url").toString();
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const [tenantId, businessId, responseId, rawVersion] = payload.split(".");
  const version = Number(rawVersion);
  if (![tenantId, businessId, responseId].every((value) => UUID.test(value ?? ""))) return null;
  if (!Number.isInteger(version) || version < 1) return null;
  return { tenantId, businessId, responseId, version };
}
