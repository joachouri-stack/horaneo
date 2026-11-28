import { describe, expect, it } from "vitest";
import { decryptDocument, encryptDocument, sha256 } from "@/lib/documents/crypto";
import { sniffDocumentKind } from "@/lib/documents/convert";
import { formatBytes } from "@/lib/documents/format";
import { documentLinkToken, readDocumentLinkToken } from "@/lib/documents/link";
import { downloadName, titleFromFileName } from "@/modules/documents/documents";

const TENANT = "01a223c5-e25b-72f7-b7bd-63838b505a07";
const BUSINESS = "01a223c5-e25b-72f7-b7bd-63838b505a08";
const VERSION = "019b0757-638c-49a5-9e38-f2043138cda9";
const USER = "019b0757-638c-49a5-9e38-f2043138cdaa";

describe("documents : chiffrement", () => {
  it("chiffre et relit à l'identique ; un fichier modifié est refusé", () => {
    const plain = new TextEncoder().encode("%PDF-1.7 1 250,00 € — массаж");
    const sealed = encryptDocument(plain, "auth1");
    expect(Buffer.from(sealed.body).includes(Buffer.from(plain))).toBe(false);
    expect(new TextDecoder().decode(decryptDocument(sealed.body, "auth1"))).toBe(
      "%PDF-1.7 1 250,00 € — массаж",
    );
    const tampered = new Uint8Array(sealed.body);
    tampered[20] ^= 1;
    expect(() => decryptDocument(tampered, "auth1")).toThrow();
    expect(sha256(plain)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("documents : liens signés", () => {
  const input = {
    tenantId: TENANT,
    businessId: BUSINESS,
    versionId: VERSION,
    disposition: "attachment" as const,
    userId: USER,
  };

  it("relit un lien valide, refuse un lien expiré ou modifié", () => {
    const now = Date.UTC(2026, 10, 28, 12);
    const token = documentLinkToken(input, now, 600);
    expect(readDocumentLinkToken(token, now + 1000)).toMatchObject({ ...input });
    expect(readDocumentLinkToken(token, now + 601_000)).toBeNull();
    const [payload, signature] = token.split(".");
    const forged = Buffer.from(
      Buffer.from(payload, "base64url").toString().replace(TENANT, VERSION),
    ).toString("base64url");
    expect(readDocumentLinkToken(`${forged}.${signature}`, now)).toBeNull();
    expect(readDocumentLinkToken("abc", now)).toBeNull();
  });
});

describe("documents : fichiers et noms", () => {
  it("reconnaît le vrai format d'après le contenu", () => {
    expect(sniffDocumentKind(new TextEncoder().encode("%PDF-1.4"))).toBe("pdf");
    expect(sniffDocumentKind(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpeg");
    expect(sniffDocumentKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe("png");
    const heic = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);
    expect(sniffDocumentKind(heic)).toBe("heic");
    expect(sniffDocumentKind(new TextEncoder().encode("<html>"))).toBeNull();
  });

  it("titre tiré du nom de fichier, nom de téléchargement sûr, poids lisible", () => {
    expect(titleFromFileName("facture_mars_2026.pdf")).toBe("facture mars 2026");
    expect(downloadName('Contrat: "Léa"/2026')).toBe("Contrat Léa 2026.pdf");
    expect(formatBytes(1.4 * 1024 * 1024, "fr").replace(/\s/g, " ")).toBe("1,4 Mo");
  });
});
