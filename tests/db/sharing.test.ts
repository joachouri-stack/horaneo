import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { withPlatform, withTenant } from "@/db/access";
import type { Transaction } from "@/db/client";
import { isPdfEncrypted, PdfToolError, protectPdf, unlockPdf } from "@/lib/documents/pdf-tools";
import {
  hashSharePassword,
  readShareLinkToken,
  shareLinkToken,
  verifySharePassword,
} from "@/lib/documents/share-link";
import { createLocalStorage } from "@/lib/storage/local";
import type { FileStorage } from "@/lib/storage/types";
import { editDocument, getDocument, importDocument, trashDocument } from "@/modules/documents/documents";
import {
  createShare,
  quickShare,
  exportDocumentFile,
  loadShare,
  revokeShare,
  shareFile,
  sharesOf,
  unlockDocument,
  zipCandidates,
} from "@/modules/documents/sharing";
import { AppError } from "@/modules/errors";
import { createTenant } from "@/modules/tenants/create";
import { hasTestDatabase, openAppDb, openTestDb, type TestDb } from "../setup/db";

/** qpdf et Ghostscript installés (serveur, intégration continue). */
const hasPdfTools = (() => {
  try {
    execFileSync("qpdf", ["--version"], { stdio: "ignore" });
    execFileSync("gs", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe("liens de partage : jeton signé et mot de passe", () => {
  const ids = {
    tenantId: "01a1a85b-0d03-74a1-bb3f-7f973dbc59cb",
    businessId: "01a1a85b-0d03-74a1-bb3f-7f973dbc59cc",
    shareId: "01a1a85b-0d03-74a1-bb3f-7f973dbc59cd",
  };

  it("relit le jeton, refuse un jeton modifié", () => {
    const token = shareLinkToken(ids);
    expect(readShareLinkToken(token)).toEqual(ids);
    const [encoded, signature] = token.split(".");
    const other = Buffer.from(
      [ids.tenantId, ids.businessId, "01a1a85b-0d03-74a1-bb3f-7f973dbc59ce"].join("."),
    ).toString("base64url");
    expect(readShareLinkToken(`${other}.${signature}`)).toBeNull();
    expect(readShareLinkToken(`${encoded}.x${signature.slice(1)}`)).toBeNull();
    expect(readShareLinkToken("n'importe quoi")).toBeNull();
  });

  it("garde seulement une empreinte du mot de passe", async () => {
    const stored = await hashSharePassword("secret é");
    expect(stored).not.toContain("secret");
    expect(await verifySharePassword(stored, "secret é")).toBe(true);
    expect(await verifySharePassword(stored, "secret e")).toBe(false);
    expect(await verifySharePassword("autre", "secret é")).toBe(false);
  });
});

describe.skipIf(!hasTestDatabase || !hasPdfTools)("documents : mot de passe, PDF/A et partage", () => {
  let owner: TestDb;
  let app: TestDb;
  let store: FileStorage;
  let dir: string;
  let n = 0;
  let source: Uint8Array;

  beforeAll(async () => {
    owner = await openTestDb();
    app = openAppDb();
    dir = await mkdtemp(path.join(tmpdir(), "horaneo-sharing-"));
    store = createLocalStorage(dir);
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    pdf.addPage([595, 842]).drawText("Facture 42", { x: 60, y: 760, size: 18, font });
    source = await pdf.save();
  });

  afterAll(async () => {
    await app?.$client.end();
    await owner?.$client.end();
    await rm(dir, { recursive: true, force: true });
  });

  const platform = <T>(fn: (tx: Transaction) => Promise<T>) => withPlatform(fn, app);
  const as = <T>(tenantId: string, fn: (tx: Transaction) => Promise<T>) => withTenant(tenantId, fn, app);
  async function errorCode(promise: Promise<unknown>) {
    try {
      await promise;
      return null;
    } catch (error) {
      if (error instanceof AppError) return error.code;
      if (error instanceof PdfToolError) return error.message;
      if (error instanceof ZodError) return "invalid";
      return String(error);
    }
  }

  async function setup(planCode = "pro", bytes = source) {
    n += 1;
    const slug = `share-${n}-${Date.now().toString(36)}`;
    const { tenant, business } = await platform((tx) =>
      createTenant(tx, { name: `Partage ${n}`, slug, planCode, managerEmail: `${slug}@example.com` }),
    );
    const doc = await as(tenant.id, (tx) =>
      importDocument(tx, store, tenant.id, {
        bytes,
        fileName: "facture.pdf",
        userId: null,
        fallbackTitle: "Document",
      }),
    );
    const found = await as(tenant.id, (tx) => getDocument(tx, tenant.id, doc.id));
    return {
      tenantId: tenant.id,
      businessId: business.id,
      documentId: doc.id,
      versionId: found!.document.currentVersionId!,
    };
  }

  it("copie protégée par mot de passe (Pro) et PDF/A ; la protection est refusée au Starter", async () => {
    const s = await setup("pro");
    const protectedFile = await as(s.tenantId, (tx) =>
      exportDocumentFile(tx, store, s.tenantId, {
        format: "protected",
        password: "motdepasse",
        restrict: true,
        versionId: s.versionId,
        userId: null,
      }),
    );
    expect(await isPdfEncrypted(protectedFile.body)).toBe(true);
    expect(await errorCode(unlockPdf(protectedFile.body, "mauvais"))).toBe("pdf_tool_password");
    expect(await isPdfEncrypted(await unlockPdf(protectedFile.body, "motdepasse"))).toBe(false);
    // Mot de passe qui commence par un tiret, avec un accent : lu tel quel.
    const dashed = await protectPdf(source, { password: "-mot de passé", restrict: false });
    expect(await errorCode(unlockPdf(dashed, "mot de passé"))).toBe("pdf_tool_password");
    expect(await isPdfEncrypted(await unlockPdf(dashed, "-mot de passé"))).toBe(false);
    expect(
      await errorCode(
        as(s.tenantId, (tx) =>
          exportDocumentFile(tx, store, s.tenantId, {
            format: "protected",
            password: "court",
            versionId: s.versionId,
            userId: null,
          }),
        ),
      ),
    ).toBe("document_password_invalid");

    const archived = await as(s.tenantId, (tx) =>
      exportDocumentFile(tx, store, s.tenantId, { format: "pdfa", versionId: s.versionId, userId: null }),
    );
    const text = Buffer.from(archived.body).toString("latin1");
    expect(text).toContain("pdfaid:part");
    expect(text).toContain("OutputIntent");

    const starter = await setup("starter");
    expect(
      await errorCode(
        as(starter.tenantId, (tx) =>
          exportDocumentFile(tx, store, starter.tenantId, {
            format: "protected",
            password: "motdepasse",
            versionId: starter.versionId,
            userId: null,
          }),
        ),
      ),
    ).toBe("feature_unavailable");
  });

  it("PDF importé protégé : non modifiable, puis protection enlevée avec le bon mot de passe", async () => {
    const locked = await protectPdf(source, { password: "ouvre-moi", restrict: false });
    const s = await setup("starter", locked);
    const found = await as(s.tenantId, (tx) => getDocument(tx, s.tenantId, s.documentId));
    expect(found!.document.encrypted).toBe(true);
    const edit = () =>
      as(s.tenantId, (tx) =>
        editDocument(tx, store, s.tenantId, {
          documentId: s.documentId,
          userId: null,
          edits: [{ kind: "cover", page: 1, x: 0, y: 0, width: 5, height: 5 }],
        }),
      );
    expect(await errorCode(edit())).toBe("document_protected");
    expect(
      await errorCode(
        as(s.tenantId, (tx) =>
          unlockDocument(tx, store, s.tenantId, { documentId: s.documentId, password: "faux", userId: null }),
        ),
      ),
    ).toBe("document_wrong_password");
    await as(s.tenantId, (tx) =>
      unlockDocument(tx, store, s.tenantId, {
        documentId: s.documentId,
        password: "ouvre-moi",
        userId: null,
      }),
    );
    const after = await as(s.tenantId, (tx) => getDocument(tx, s.tenantId, s.documentId));
    expect(after!.document.encrypted).toBe(false);
    expect(after!.versions).toHaveLength(2);
    expect(after!.events.some((event) => event.action === "unlocked")).toBe(true);
    expect(await errorCode(edit())).toBeNull();
    // Déjà libre : rien à enlever.
    expect(
      await errorCode(
        as(s.tenantId, (tx) =>
          unlockDocument(tx, store, s.tenantId, { documentId: s.documentId, password: "", userId: null }),
        ),
      ),
    ).toBe("document_not_protected");
  });

  it("partage rapide du Drive : un lien sans mot de passe, réutilisé tant qu'il est valable", async () => {
    const s = await setup("starter");
    const first = await as(s.tenantId, (tx) =>
      quickShare(tx, s.tenantId, { documentId: s.documentId, userId: null }),
    );
    const again = await as(s.tenantId, (tx) =>
      quickShare(tx, s.tenantId, { documentId: s.documentId, userId: null }),
    );
    expect(again.share.id).toBe(first.share.id);
    expect(first.title).toBe("facture");
    const link = { tenantId: s.tenantId, businessId: first.share.businessId, shareId: first.share.id };
    expect((await as(s.tenantId, (tx) => loadShare(tx, link)))?.state).toBe("open");
  });

  it("lien de partage : ouvert, compté, puis désactivé ; expiré après la durée choisie", async () => {
    const s = await setup("starter");
    const share = await as(s.tenantId, (tx) =>
      createShare(tx, s.tenantId, { documentId: s.documentId, days: 7, userId: null }),
    );
    const link = { tenantId: s.tenantId, businessId: share.businessId, shareId: share.id };
    const opened = await as(s.tenantId, (tx) => loadShare(tx, link));
    expect(opened?.state).toBe("open");
    expect(opened?.title).toBe("facture");
    const file = await as(s.tenantId, (tx) =>
      shareFile(tx, store, link, { password: "", disposition: "attachment" }),
    );
    expect(Buffer.from(file.body).equals(Buffer.from(source))).toBe(true);
    await as(s.tenantId, (tx) => shareFile(tx, store, link, { password: "", disposition: "inline" }));
    const [listed] = await as(s.tenantId, (tx) => sharesOf(tx, s.tenantId, s.documentId));
    expect(listed).toMatchObject({ views: 1, downloads: 1, protected: false });

    // Huit jours plus tard : expiré.
    const later = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);
    expect((await as(s.tenantId, (tx) => loadShare(tx, link, later)))?.state).toBe("expired");

    // Mot de passe : compris dans le Pro et le Business seulement ; durée hors liste refusée.
    expect(
      await errorCode(
        as(s.tenantId, (tx) =>
          createShare(tx, s.tenantId, {
            documentId: s.documentId,
            days: 7,
            password: "motdepasse",
            userId: null,
          }),
        ),
      ),
    ).toBe("feature_unavailable");
    expect(
      await errorCode(
        as(s.tenantId, (tx) =>
          createShare(tx, s.tenantId, { documentId: s.documentId, days: 3, userId: null }),
        ),
      ),
    ).toBe("invalid");

    await as(s.tenantId, (tx) => revokeShare(tx, s.tenantId, { shareId: share.id, userId: null }));
    expect((await as(s.tenantId, (tx) => loadShare(tx, link)))?.state).toBe("revoked");
    expect(
      await errorCode(
        as(s.tenantId, (tx) => shareFile(tx, store, link, { password: "", disposition: "attachment" })),
      ),
    ).toBe("not_found");
  });

  it("lien avec mot de passe (Pro) : vérifié, PDF donné protégé ; document à la corbeille : lien fermé", async () => {
    const s = await setup("pro");
    const share = await as(s.tenantId, (tx) =>
      createShare(tx, s.tenantId, {
        documentId: s.documentId,
        days: 1,
        password: "secret-partage",
        userId: null,
      }),
    );
    const link = { tenantId: s.tenantId, businessId: share.businessId, shareId: share.id };
    expect(
      await errorCode(
        as(s.tenantId, (tx) => shareFile(tx, store, link, { password: "faux", disposition: "attachment" })),
      ),
    ).toBe("document_wrong_password");
    const file = await as(s.tenantId, (tx) =>
      shareFile(tx, store, link, { password: "secret-partage", disposition: "attachment" }),
    );
    expect(await isPdfEncrypted(file.body)).toBe(true);
    expect(await isPdfEncrypted(await unlockPdf(file.body, "secret-partage"))).toBe(false);

    await as(s.tenantId, (tx) => trashDocument(tx, s.tenantId, { documentId: s.documentId, userId: null }));
    expect((await as(s.tenantId, (tx) => loadShare(tx, link)))?.state).toBe("revoked");
  });

  it("un lien d'une autre entreprise ne donne rien ; ZIP : documents de la page affichée", async () => {
    const a = await setup("starter");
    const b = await setup("starter");
    const share = await as(a.tenantId, (tx) =>
      createShare(tx, a.tenantId, { documentId: a.documentId, days: 1, userId: null }),
    );
    // Jeton valide mais présenté avec l'établissement B : la ligne n'est pas visible.
    const foreign = { tenantId: b.tenantId, businessId: b.businessId, shareId: share.id };
    expect(await as(b.tenantId, (tx) => loadShare(tx, foreign))).toBeNull();

    const zip = await as(a.tenantId, (tx) => zipCandidates(tx, a.tenantId, {}));
    expect(zip.map((row) => row.id)).toEqual([a.documentId]);
    expect(zip[0].versionId).toBe(a.versionId);
  });
});
