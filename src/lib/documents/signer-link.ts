import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { authSecret } from "@/config/env";

/**
 * Lien envoyé à une personne invitée à signer : il porte l'établissement,
 * l'entreprise, la personne et un numéro de version, signés. Rien de secret
 * n'est stocké ; changer le numéro (lien renvoyé, demande annulée) rend
 * l'ancien lien inutilisable.
 */

const UUID = /^[0-9a-f-]{36}$/i;

export type SignerLink = { tenantId: string; businessId: string; signerId: string; version: number };

function sign(payload: string) {
  const key = Buffer.from(hkdfSync("sha256", authSecret(), "signer-link", "v1", 32));
  return createHmac("sha256", key).update(payload).digest("base64url");
}

export function signerLinkToken(input: SignerLink): string {
  const payload = [input.tenantId, input.businessId, input.signerId, input.version].join(".");
  return `${Buffer.from(payload).toString("base64url")}.${sign(payload)}`;
}

export function readSignerLinkToken(token: string): SignerLink | null {
  const [encoded, signature] = token.split(".");
  if (!encoded || !signature) return null;
  const payload = Buffer.from(encoded, "base64url").toString();
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const [tenantId, businessId, signerId, rawVersion] = payload.split(".");
  const version = Number(rawVersion);
  if (![tenantId, businessId, signerId].every((value) => UUID.test(value ?? ""))) return null;
  if (!Number.isInteger(version) || version < 1) return null;
  return { tenantId, businessId, signerId, version };
}
