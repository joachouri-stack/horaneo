import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { authSecret } from "@/config/env";
import { DOCUMENT_LINK_SECONDS } from "@/config/documents";

/**
 * Liens signés vers le fichier d'un document : créés seulement pour une personne
 * qui a le droit de le voir, ils expirent après quelques minutes. Rien n'est
 * stocké : la signature garantit que le lien n'a pas été modifié.
 */

const UUID = /^[0-9a-f-]{36}$/i;

export type DocumentLink = {
  tenantId: string;
  /** Entreprise du document (sa vue des données). */
  businessId: string;
  versionId: string;
  /** « inline » : ouvert dans le navigateur ; « attachment » : téléchargé. */
  disposition: "inline" | "attachment";
  /** Personne pour qui le lien a été créé (journal des téléchargements). */
  userId: string | null;
  /** Expiration (secondes depuis 1970). */
  expires: number;
};

function sign(payload: string) {
  const key = Buffer.from(hkdfSync("sha256", authSecret(), "document-link", "v1", 32));
  return createHmac("sha256", key).update(payload).digest("base64url");
}

export function documentLinkToken(
  input: Omit<DocumentLink, "expires">,
  now = Date.now(),
  seconds = DOCUMENT_LINK_SECONDS,
): string {
  const expires = Math.floor(now / 1000) + seconds;
  const payload = [
    input.tenantId,
    input.businessId,
    input.versionId,
    input.disposition === "inline" ? "i" : "a",
    input.userId ?? "-",
    expires,
  ].join(".");
  return `${Buffer.from(payload).toString("base64url")}.${sign(payload)}`;
}

export function readDocumentLinkToken(token: string, now = Date.now()): DocumentLink | null {
  const [encoded, signature] = token.split(".");
  if (!encoded || !signature) return null;
  const payload = Buffer.from(encoded, "base64url").toString();
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const [tenantId, businessId, versionId, mode, rawUser, rawExpires] = payload.split(".");
  const expires = Number(rawExpires);
  if (![tenantId, businessId, versionId].every((value) => UUID.test(value ?? ""))) return null;
  if (!Number.isInteger(expires)) return null;
  const userId = rawUser && rawUser !== "-" && UUID.test(rawUser) ? rawUser : null;
  if (mode !== "i" && mode !== "a") return null;
  if (expires * 1000 < now) return null;
  return {
    tenantId,
    businessId,
    versionId,
    disposition: mode === "i" ? "inline" : "attachment",
    userId,
    expires,
  };
}

/** Adresse du fichier (même domaine que l'espace gérante). */
export function documentFileUrl(input: Omit<DocumentLink, "expires">): string {
  return `/api/documents/${documentLinkToken(input)}`;
}
