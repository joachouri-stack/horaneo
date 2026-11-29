import { createHmac, hkdfSync, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { authSecret } from "@/config/env";

/**
 * Lien de partage d'un document : il porte l'établissement, l'entreprise et
 * le lien, signés. Rien de secret n'est stocké ; le lien peut être désactivé
 * (et il expire) : la base est toujours relue avant de donner le fichier.
 */

const UUID = /^[0-9a-f-]{36}$/i;

export type ShareLink = { tenantId: string; businessId: string; shareId: string };

function sign(payload: string) {
  const key = Buffer.from(hkdfSync("sha256", authSecret(), "document-share", "v1", 32));
  return createHmac("sha256", key).update(payload).digest("base64url");
}

export function shareLinkToken(input: ShareLink): string {
  const payload = [input.tenantId, input.businessId, input.shareId].join(".");
  return `${Buffer.from(payload).toString("base64url")}.${sign(payload)}`;
}

export function readShareLinkToken(token: string): ShareLink | null {
  const [encoded, signature] = token.split(".");
  if (!encoded || !signature) return null;
  const payload = Buffer.from(encoded, "base64url").toString();
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const [tenantId, businessId, shareId] = payload.split(".");
  if (![tenantId, businessId, shareId].every((value) => UUID.test(value ?? ""))) return null;
  return { tenantId, businessId, shareId };
}

const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;

/** Empreinte d'un mot de passe de partage (« scrypt$sel$empreinte »). */
export async function hashSharePassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await derive(password.normalize("NFC"), salt, 32);
  return ["scrypt", salt.toString("base64url"), hash.toString("base64url")].join("$");
}

export async function verifySharePassword(stored: string, password: string): Promise<boolean> {
  const [scheme, rawSalt, rawHash] = stored.split("$");
  if (scheme !== "scrypt" || !rawSalt || !rawHash) return false;
  const expected = Buffer.from(rawHash, "base64url");
  const hash = await derive(password.normalize("NFC"), Buffer.from(rawSalt, "base64url"), expected.length);
  return timingSafeEqual(hash, expected);
}
