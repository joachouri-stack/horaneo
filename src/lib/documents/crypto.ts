import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { authSecret, env } from "@/config/env";

/**
 * Chiffrement des fichiers des documents (AES-256-GCM) avant leur envoi au
 * stockage : même si le stockage était lu par quelqu'un d'autre, les fichiers
 * resteraient illisibles.
 *
 * Clés :
 * - « dk1 » : DOCUMENTS_ENCRYPTION_KEY, si elle est définie (clé dédiée) ;
 * - « auth1 » : dérivée de la clé secrète des sessions (BETTER_AUTH_SECRET).
 * Chaque version enregistre la clé utilisée : ajouter une clé dédiée plus tard
 * ne rend pas illisibles les fichiers déjà chiffrés.
 */

export type DocumentKeyId = "dk1" | "auth1";

const IV_BYTES = 12;
const TAG_BYTES = 16;

function keyFor(keyId: string): Buffer {
  if (keyId === "dk1") {
    const secret = env().DOCUMENTS_ENCRYPTION_KEY;
    if (!secret) throw new Error("DOCUMENTS_ENCRYPTION_KEY manquante : fichier illisible.");
    return Buffer.from(hkdfSync("sha256", secret, "documents", "dk1", 32));
  }
  if (keyId === "auth1") return Buffer.from(hkdfSync("sha256", authSecret(), "documents", "auth1", 32));
  throw new Error(`Clé de document inconnue : ${keyId}`);
}

/** Clé utilisée pour les nouveaux fichiers. */
export function currentKeyId(): DocumentKeyId {
  return env().DOCUMENTS_ENCRYPTION_KEY ? "dk1" : "auth1";
}

/** Fichier chiffré : [vecteur d'initialisation 12 o][contenu][étiquette 16 o]. */
export function encryptDocument(plain: Uint8Array, keyId: string = currentKeyId()) {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", keyFor(keyId), iv);
  const body = Buffer.concat([iv, cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  return { body: new Uint8Array(body), keyId };
}

export function decryptDocument(sealed: Uint8Array, keyId: string): Uint8Array {
  const data = Buffer.from(sealed);
  if (data.length < IV_BYTES + TAG_BYTES) throw new Error("Fichier de document abîmé.");
  const decipher = createDecipheriv("aes-256-gcm", keyFor(keyId), data.subarray(0, IV_BYTES));
  decipher.setAuthTag(data.subarray(data.length - TAG_BYTES));
  return new Uint8Array(
    Buffer.concat([decipher.update(data.subarray(IV_BYTES, data.length - TAG_BYTES)), decipher.final()]),
  );
}

/** Empreinte SHA-256 (hexadécimal) du fichier en clair. */
export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
