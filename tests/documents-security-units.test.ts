import { describe, expect, it } from "vitest";
import { GET as fileGet, POST as filePost } from "@/app/api/documents/[token]/route";
import { GET as shareGet } from "@/app/api/partage/[token]/route";
import { DOCUMENT_DEFAULT_CATEGORIES, DOCUMENT_HEALTH_DATA_ENABLED } from "@/config/documents";
import { readFormLinkToken, formLinkToken } from "@/lib/documents/form-link";
import { documentLinkToken } from "@/lib/documents/link";
import { readShareLinkToken, shareLinkToken } from "@/lib/documents/share-link";
import { readSignerLinkToken, signerLinkToken } from "@/lib/documents/signer-link";
import { canAccess, permissionsInput, type SpaceAccess } from "@/modules/team/access";

/**
 * Sécurité de la rubrique Documents, sans base : liens falsifiés refusés avant
 * toute lecture, droits des collaborateurs, données de santé désactivées.
 */

const A = "01a1a85b-0d03-74a1-bb3f-7f973dbc59cb";
const B = "01a1a85b-0d03-74a1-bb3f-7f973dbc59cc";
const C = "01a1a85b-0d03-74a1-bb3f-7f973dbc59cd";
const USER = "01a1a85b-0d03-74a1-bb3f-7f973dbc59ce";

/** Même contenu, signature recalculée impossible : seule la partie lisible est changée. */
function forge(token: string, change: (payload: string) => string) {
  const [encoded, signature] = token.split(".");
  const payload = Buffer.from(encoded, "base64url").toString();
  return `${Buffer.from(change(payload)).toString("base64url")}.${signature}`;
}

const context = (token: string) => ({ params: Promise.resolve({ token }) }) as never;

describe("documents : liens signés", () => {
  it("chaque lien refuse une autre entreprise, un autre document ou une version changée", () => {
    const signer = signerLinkToken({ tenantId: A, businessId: B, signerId: C, version: 1 });
    expect(readSignerLinkToken(forge(signer, (p) => p.replace(A, B)))).toBeNull();
    expect(readSignerLinkToken(forge(signer, (p) => p.replace(/\.1$/, ".2")))).toBeNull();
    const share = shareLinkToken({ tenantId: A, businessId: B, shareId: C });
    expect(readShareLinkToken(forge(share, (p) => p.replace(C, A)))).toBeNull();
    const form = formLinkToken({ tenantId: A, businessId: B, responseId: C, version: 3 });
    expect(readFormLinkToken(form)).toEqual({ tenantId: A, businessId: B, responseId: C, version: 3 });
    expect(readFormLinkToken(forge(form, (p) => p.replace(B, A)))).toBeNull();
    // Les clés sont propres à chaque usage : un lien de partage n'ouvre pas un formulaire.
    expect(readFormLinkToken(shareLinkToken({ tenantId: A, businessId: B, shareId: C }))).toBeNull();
  });

  it("adresses des fichiers : lien falsifié, expiré ou sans personne de l'équipe → introuvable", async () => {
    const valid = documentLinkToken({
      tenantId: A,
      businessId: B,
      versionId: C,
      disposition: "inline",
      userId: USER,
    });
    const tampered = forge(valid, (p) => p.replace(C, A));
    expect((await fileGet(new Request("http://x"), context(tampered))).status).toBe(404);
    const expired = documentLinkToken(
      { tenantId: A, businessId: B, versionId: C, disposition: "inline", userId: USER },
      Date.now() - 60 * 60 * 1000,
    );
    expect((await fileGet(new Request("http://x"), context(expired))).status).toBe(404);
    // Copies converties (mot de passe, PDF/A) : seulement avec un lien créé pour l'équipe.
    const signerFile = documentLinkToken({
      tenantId: A,
      businessId: B,
      versionId: C,
      disposition: "attachment",
      userId: null,
    });
    const post = await filePost(
      new Request("http://x", { method: "POST", body: JSON.stringify({ format: "pdfa" }) }),
      context(signerFile),
    );
    expect(post.status).toBe(404);
    const forgedShare = forge(shareLinkToken({ tenantId: A, businessId: B, shareId: C }), (p) =>
      p.replace(C, A),
    );
    expect((await shareGet(new Request("http://x"), context(forgedShare))).status).toBe(404);
  });
});

describe("documents : droits des collaborateurs", () => {
  const collaborator = (documents: boolean): SpaceAccess => ({
    role: "collaborator",
    staffMemberId: C,
    permissions: permissionsInput.parse({ documents }),
  });

  it("rubrique fermée par défaut, ouverte seulement si la gérante coche « Documents »", () => {
    expect(permissionsInput.parse({}).documents).toBe(false);
    expect(canAccess(collaborator(false), "documents")).toBe(false);
    expect(canAccess(collaborator(true), "documents")).toBe(true);
  });

  it("tampons et réglages de facturation : réservés à la gérante, même avec « Documents »", () => {
    expect(canAccess(collaborator(true), "owner")).toBe(false);
    expect(
      canAccess({ role: "owner", staffMemberId: null, permissions: permissionsInput.parse({}) }, "owner"),
    ).toBe(true);
  });
});

describe("documents : données de santé", () => {
  it("désactivées : aucune catégorie de santé proposée", () => {
    expect(DOCUMENT_HEALTH_DATA_ENABLED).toBe(false);
    expect(DOCUMENT_DEFAULT_CATEGORIES.some((key) => /health|sante|medical|prescription/i.test(key))).toBe(
      false,
    );
  });
});
