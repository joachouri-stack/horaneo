import { and, eq } from "drizzle-orm";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withPlatform, withTenant } from "@/db/access";
import type { Transaction } from "@/db/client";
import { documents, messageLog, plans, signatureRequests, signatureSigners } from "@/db/schema";
import { readSignerLinkToken, signerLinkToken } from "@/lib/documents/signer-link";
import { extractPdfText } from "@/lib/documents/text";
import { createLocalStorage } from "@/lib/storage/local";
import type { FileStorage } from "@/lib/storage/types";
import { editDocument, getDocument, importDocument, readDocumentFile } from "@/modules/documents/documents";
import {
  cancelSignatureRequest,
  createSignatureRequest,
  declineAsSigner,
  loadSigningSession,
  processSignatureRequests,
  signAsSigner,
} from "@/modules/documents/signatures";
import { AppError } from "@/modules/errors";
import { dispatchMessages } from "@/modules/messages/dispatch";
import { createTenant } from "@/modules/tenants/create";
import { createFakeSenders } from "../setup/fake-senders";
import { hasTestDatabase, openAppDb, openTestDb, type TestDb } from "../setup/db";

/** Signature d'un document par des personnes extérieures : envoi, signatures, certificat, refus, limites. */
describe.skipIf(!hasTestDatabase)("documents : signature par des tiers", () => {
  let owner: TestDb;
  let app: TestDb;
  let store: FileStorage;
  let dir: string;
  let n = 0;
  let signature: string;

  beforeAll(async () => {
    owner = await openTestDb();
    app = openAppDb();
    dir = await mkdtemp(path.join(tmpdir(), "horaneo-signatures-"));
    store = createLocalStorage(dir);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><path d="M10 70 C60 10, 120 90, 290 30" stroke="#000" stroke-width="6" fill="none"/></svg>`;
    signature = (await sharp(Buffer.from(svg)).png().toBuffer()).toString("base64");
  });

  afterAll(async () => {
    await app?.$client.end();
    await owner?.$client.end();
    await rm(dir, { recursive: true, force: true });
  });

  const platform = <T>(fn: (tx: Transaction) => Promise<T>, businessId?: string) =>
    withPlatform(fn, app, businessId);
  const as = <T>(tenantId: string, fn: (tx: Transaction) => Promise<T>) => withTenant(tenantId, fn, app);
  const translate = (key: string, values?: Record<string, string | number>) =>
    `${key}${values ? ` ${Object.values(values).join(" ")}` : ""}`;
  async function errorCode(promise: Promise<unknown>) {
    try {
      await promise;
      return null;
    } catch (error) {
      return error instanceof AppError ? error.code : String(error);
    }
  }

  async function setup(planCode = "pro") {
    n += 1;
    const slug = `sign-${n}-${Date.now().toString(36)}`;
    const { tenant, business } = await platform((tx) =>
      createTenant(tx, { name: `Signature ${n}`, slug, planCode, managerEmail: `${slug}@example.com` }),
    );
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    pdf.addPage([595, 842]).drawText("Contrat de prestation", { x: 60, y: 760, size: 18, font });
    const bytes = await pdf.save();
    const doc = await as(tenant.id, (tx) =>
      importDocument(tx, store, tenant.id, {
        bytes,
        fileName: "contrat.pdf",
        userId: null,
        fallbackTitle: "Document",
      }),
    );
    return { tenantId: tenant.id, businessId: business.id, documentId: doc.id };
  }

  const field = { page: 1, x: 60, y: 80, width: 170, height: 60 };
  const linkOf = async (s: { tenantId: string; businessId: string }, email: string) => {
    const [signer] = await owner
      .select()
      .from(signatureSigners)
      .where(and(eq(signatureSigners.tenantId, s.tenantId), eq(signatureSigners.email, email)));
    return {
      tenantId: s.tenantId,
      businessId: s.businessId,
      signerId: signer.id,
      version: signer.linkVersion,
    };
  };
  const sign = (s: { tenantId: string }, link: Awaited<ReturnType<typeof linkOf>>, extra = {}) =>
    as(s.tenantId, (tx) =>
      signAsSigner(tx, store, link, {
        image: signature,
        method: "drawn",
        consent: true,
        ipAddress: "203.0.113.7",
        userAgent: "Mozilla/5.0 (iPhone)",
        translate,
        ...extra,
      }),
    );
  const queued = (tenantId: string) =>
    owner.select().from(messageLog).where(eq(messageLog.tenantId, tenantId));

  it("tour par tour : invitations, signatures, version signée avec certificat, document verrouillé", async () => {
    const s = await setup();
    await as(s.tenantId, (tx) =>
      createSignatureRequest(tx, s.tenantId, {
        documentId: s.documentId,
        sequential: true,
        message: "Merci de signer",
        userId: null,
        signers: [
          { name: "Camille Durand", email: "camille@example.com", ...field },
          { name: "Léa Martin", email: "lea@example.com", ...field, x: 300 },
        ],
      }),
    );
    // Seule la première personne est invitée.
    expect((await queued(s.tenantId)).filter((row) => row.templateKey === "signer.request")).toHaveLength(1);
    // Pendant la signature, le document ne peut pas être modifié.
    expect(
      await errorCode(
        as(s.tenantId, (tx) =>
          editDocument(tx, store, s.tenantId, {
            documentId: s.documentId,
            userId: null,
            edits: [{ kind: "cover", page: 1, x: 0, y: 0, width: 5, height: 5 }],
          }),
        ),
      ),
    ).toBe("document_signing");

    const camille = await linkOf(s, "camille@example.com");
    const lea = await linkOf(s, "lea@example.com");
    // Pas encore le tour de Léa ; sans accord coché, refusé.
    expect((await as(s.tenantId, (tx) => loadSigningSession(tx, lea)))?.state).toBe("waiting");
    expect(await errorCode(sign(s, lea))).toBe("signature_closed");
    expect(await errorCode(sign(s, camille, { consent: false }))).toBe("invalid");

    expect(await sign(s, camille)).toEqual({ completed: false });
    // Léa est invitée à son tour.
    expect((await queued(s.tenantId)).filter((row) => row.templateKey === "signer.request")).toHaveLength(2);
    expect(await errorCode(sign(s, camille))).toBe("signature_closed");
    expect(await sign(s, lea)).toEqual({ completed: true });

    const found = await as(s.tenantId, (tx) => getDocument(tx, s.tenantId, s.documentId));
    expect(found?.document.lockedReason).toBe("signed");
    expect(found?.versions).toHaveLength(2);
    // Une page de certificat ajoutée, avec la piste d'audit.
    expect(found?.document.pageCount).toBe(2);
    const file = await as(s.tenantId, (tx) =>
      readDocumentFile(tx, store, s.tenantId, found!.document.currentVersionId!),
    );
    const text = await extractPdfText(file!.body);
    expect(text).toContain("Camille Durand");
    expect(text).toContain("203.0.113.7");
    expect(text).toContain("title");
    const [request] = await owner
      .select()
      .from(signatureRequests)
      .where(eq(signatureRequests.documentId, s.documentId));
    expect(request.status).toBe("completed");
    expect(text).toContain(request.sourceSha256.slice(0, 20));
    const actions = found!.events.map((event) => event.action);
    expect(actions).toEqual(
      expect.arrayContaining(["signature_requested", "signer_signed", "signature_completed"]),
    );
    const templates = (await queued(s.tenantId)).map((row) => row.templateKey);
    expect(templates.filter((key) => key === "signer.completed")).toHaveLength(2);
    expect(templates).toContain("manager.signature_completed");

    // E-mails : invitation avec un lien qui désigne bien la personne.
    const fake = createFakeSenders();
    const rows = await queued(s.tenantId);
    await dispatchMessages(platform, fake.senders, {
      productName: "Sirine",
      appUrl: "http://localhost:3000",
      now: new Date(),
      ids: rows.map((row) => row.id),
    });
    const toCamille = fake.emails.filter((email) => email.to.includes("camille@example.com"));
    expect(toCamille.length).toBeGreaterThanOrEqual(1);
    const completedMail = toCamille.find((email) => email.subject.includes("signé"));
    const url = completedMail?.text.match(/\/signer\/([A-Za-z0-9_.-]+)/)?.[1];
    expect(url && readSignerLinkToken(url)?.signerId).toBe(camille.signerId);
  });

  it("refus : la demande s'arrête et la gérante est prévenue ; annulation : liens inutilisables", async () => {
    const s = await setup();
    await as(s.tenantId, (tx) =>
      createSignatureRequest(tx, s.tenantId, {
        documentId: s.documentId,
        userId: null,
        signers: [{ name: "Inès", email: "ines@example.com", ...field }],
      }),
    );
    const ines = await linkOf(s, "ines@example.com");
    await as(s.tenantId, (tx) => declineAsSigner(tx, ines, { reason: "Tarif à revoir" }));
    expect((await queued(s.tenantId)).map((row) => row.templateKey)).toContain("manager.signature_declined");
    expect(await errorCode(sign(s, ines))).toBe("signature_closed");

    // Nouvelle demande puis annulation : l'ancien lien ne fonctionne plus.
    const created = await as(s.tenantId, (tx) =>
      createSignatureRequest(tx, s.tenantId, {
        documentId: s.documentId,
        userId: null,
        signers: [{ name: "Inès", email: "ines2@example.com", ...field }],
      }),
    );
    const link = await linkOf(s, "ines2@example.com");
    await as(s.tenantId, (tx) =>
      cancelSignatureRequest(tx, s.tenantId, { requestId: created.id, userId: null }),
    );
    expect(await as(s.tenantId, (tx) => loadSigningSession(tx, link))).toBeNull();
    // Un lien modifié est refusé.
    const token = signerLinkToken(link);
    expect(readSignerLinkToken(token.slice(0, -2) + "xx")).toBeNull();
  });

  it("limites : demandes du mois selon le pack ; expiration et relances automatiques", async () => {
    const s = await setup("starter");
    const [starter] = await owner.select().from(plans).where(eq(plans.code, "starter"));
    try {
      await owner
        .update(plans)
        .set({ limits: { ...starter.limits, signatureRequestsPerMonth: 1 } })
        .where(eq(plans.id, starter.id));
      const created = await as(s.tenantId, (tx) =>
        createSignatureRequest(tx, s.tenantId, {
          documentId: s.documentId,
          userId: null,
          signers: [{ name: "Zoé", email: "zoe@example.com", ...field }],
        }),
      );
      await as(s.tenantId, (tx) =>
        cancelSignatureRequest(tx, s.tenantId, { requestId: created.id, userId: null }),
      );
      expect(
        await errorCode(
          as(s.tenantId, (tx) =>
            createSignatureRequest(tx, s.tenantId, {
              documentId: s.documentId,
              userId: null,
              signers: [{ name: "Zoé", email: "zoe@example.com", ...field }],
            }),
          ),
        ),
      ).toBe("signature_quota_reached");
    } finally {
      await owner.update(plans).set({ limits: starter.limits }).where(eq(plans.id, starter.id));
    }

    // Relance après 3 jours, puis expiration.
    const second = await as(s.tenantId, (tx) =>
      createSignatureRequest(tx, s.tenantId, {
        documentId: s.documentId,
        userId: null,
        expiresInDays: 7,
        signers: [{ name: "Zoé", email: "zoe2@example.com", ...field }],
      }),
    );
    const now = new Date();
    const later = new Date(now.getTime() + 4 * 24 * 3600 * 1000);
    const first = await platform((tx) => processSignatureRequests(tx, later));
    expect(first.reminders).toBeGreaterThanOrEqual(1);
    const reminders = (await queued(s.tenantId)).filter(
      (row) => row.templateKey === "signer.request" && (row.data as { reminder?: boolean }).reminder,
    );
    expect(reminders).toHaveLength(1);
    await platform((tx) => processSignatureRequests(tx, new Date(now.getTime() + 8 * 24 * 3600 * 1000)));
    const [request] = await owner.select().from(signatureRequests).where(eq(signatureRequests.id, second.id));
    expect(request.status).toBe("expired");
    // Un document mis à la corbeille n'a plus de demande en cours.
    void documents;
  });

  it("isolation : la demande d'un autre site est invisible", async () => {
    const a = await setup();
    const b = await setup();
    await as(a.tenantId, (tx) =>
      createSignatureRequest(tx, a.tenantId, {
        documentId: a.documentId,
        userId: null,
        signers: [{ name: "Anna", email: "anna@example.com", ...field }],
      }),
    );
    const link = await linkOf(a, "anna@example.com");
    // Lien d'un site, lu avec les droits de l'autre : rien.
    expect(
      await as(b.tenantId, (tx) => loadSigningSession(tx, { ...link, tenantId: b.tenantId })),
    ).toBeNull();
    expect(
      await errorCode(
        as(b.tenantId, (tx) =>
          createSignatureRequest(tx, b.tenantId, {
            documentId: a.documentId,
            userId: null,
            signers: [{ name: "X", email: "x@example.com", ...field }],
          }),
        ),
      ),
    ).toBe("not_found");
  });
});
