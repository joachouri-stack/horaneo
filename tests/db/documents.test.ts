import { eq } from "drizzle-orm";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { extractPdfText } from "@/lib/documents/text";
import { createAsset, listAssets } from "@/modules/documents/assets";
import { users } from "@/db/schema";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withPlatform, withTenant } from "@/db/access";
import type { Transaction } from "@/db/client";
import { customers, documents, plans } from "@/db/schema";
import { createLocalStorage } from "@/lib/storage/local";
import type { FileStorage } from "@/lib/storage/types";
import { createBusiness } from "@/modules/businesses/businesses";
import { mergeCustomers } from "@/modules/customers/customers";
import {
  createCategory,
  deleteCategory,
  ensureDefaultCategories,
  listCategories,
  renameCategory,
  setCategoryColor,
} from "@/modules/documents/categories";
import {
  customerDocuments,
  deleteDocumentForever,
  documentUsage,
  getDocument,
  editDocument,
  extractDocumentPages,
  organizeDocumentPages,
  importDocument,
  lockDocument,
  restoreDocumentVersion,
  importScannedDocument,
  listDocuments,
  moveDocument,
  purgeExpiredTrash,
  readDocumentFile,
  recordDocumentView,
  restoreDocument,
  starDocument,
  starredCount,
  trashDocument,
  updateDocument,
} from "@/modules/documents/documents";
import { AppError } from "@/modules/errors";
import { createTenant } from "@/modules/tenants/create";
import { hasTestDatabase, openAppDb, openTestDb, type TestDb } from "../setup/db";

/** Rubrique Documents : import, classement, corbeille, journal, isolation et limites du pack. */
describe.skipIf(!hasTestDatabase)("documents", () => {
  let owner: TestDb;
  let app: TestDb;
  let store: FileStorage;
  let dir: string;
  let n = 0;
  let pdf: Uint8Array;

  beforeAll(async () => {
    owner = await openTestDb();
    app = openAppDb();
    dir = await mkdtemp(path.join(tmpdir(), "horaneo-documents-"));
    store = createLocalStorage(dir);
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.addPage();
    pdf = await doc.save();
  });

  afterAll(async () => {
    await app?.$client.end();
    await owner?.$client.end();
    await rm(dir, { recursive: true, force: true });
  });

  const platform = <T>(fn: (tx: Transaction) => Promise<T>, businessId?: string) =>
    withPlatform(fn, app, businessId);
  const asManager = <T>(tenantId: string, fn: (tx: Transaction) => Promise<T>, businessId?: string) =>
    withTenant(tenantId, fn, app, businessId);
  async function errorCode(promise: Promise<unknown>) {
    try {
      await promise;
      return null;
    } catch (error) {
      return error instanceof AppError ? error.code : String(error);
    }
  }

  async function newTenant(planCode: string) {
    n += 1;
    const slug = `docs-${n}-${Date.now().toString(36)}`;
    const { tenant, business } = await platform((tx) =>
      createTenant(tx, { name: `Documents ${n}`, slug, planCode, managerEmail: `${slug}@example.com` }),
    );
    return { ...tenant, businessId: business.id };
  }

  const importPdf = (tenantId: string, extra: Record<string, unknown> = {}, businessId?: string) =>
    asManager(
      tenantId,
      (tx) =>
        importDocument(tx, store, tenantId, {
          bytes: pdf,
          fileName: "facture_mars.pdf",
          userId: null,
          fallbackTitle: "Document",
          ...extra,
        }),
      businessId,
    );

  it("refusée sur un pack sans la rubrique Documents", async () => {
    const tenant = await newTenant("basic");
    expect(await errorCode(importPdf(tenant.id))).toBe("feature_unavailable");
  });

  it("importe un PDF : titre tiré du nom, fichier chiffré, relu à l'identique", async () => {
    const tenant = await newTenant("starter");
    const created = await importPdf(tenant.id);
    expect(created.title).toBe("facture mars");
    expect(created.converted).toBe(false);
    const found = await asManager(tenant.id, (tx) => getDocument(tx, tenant.id, created.id));
    expect(found?.document).toMatchObject({ pageCount: 2, mimeType: "application/pdf", bytes: pdf.length });
    expect(found?.versions).toHaveLength(1);
    expect(found?.events.map((event) => event.action)).toEqual(["imported"]);
    // Le fichier stocké n'est pas le PDF en clair.
    const folder = path.join(dir, "documents", tenant.id, created.id);
    const [stored] = await readdir(folder);
    const raw = await readFile(path.join(folder, stored));
    expect(Buffer.from(raw).includes(Buffer.from("%PDF"))).toBe(false);
    const file = await asManager(tenant.id, (tx) =>
      readDocumentFile(tx, store, tenant.id, found!.versions[0].id),
    );
    expect(Buffer.from(file!.body).equals(Buffer.from(pdf))).toBe(true);
  });

  it("convertit une photo en PDF d'une page ; refuse un fichier qui n'est ni PDF ni photo", async () => {
    const tenant = await newTenant("starter");
    const photo = await sharp({ create: { width: 800, height: 1200, channels: 3, background: "#ddeeff" } })
      .png()
      .toBuffer();
    const created = await importPdf(tenant.id, { bytes: new Uint8Array(photo), fileName: "ticket.png" });
    expect(created.converted).toBe(true);
    const found = await asManager(tenant.id, (tx) => getDocument(tx, tenant.id, created.id));
    expect(found?.document.pageCount).toBe(1);
    const file = await asManager(tenant.id, (tx) =>
      readDocumentFile(tx, store, tenant.id, found!.versions[0].id),
    );
    expect((await PDFDocument.load(file!.body)).getPageCount()).toBe(1);
    expect(
      await errorCode(
        importPdf(tenant.id, { bytes: new TextEncoder().encode("bonjour"), fileName: "a.txt" }),
      ),
    ).toBe("document_unsupported");
    expect(await errorCode(importPdf(tenant.id, { bytes: new Uint8Array() }))).toBe("document_empty");
  });

  it("catégories : départ, ajout, nom unique, renommage ; supprimer laisse les documents", async () => {
    const tenant = await newTenant("pro");
    const as = <T>(fn: (tx: Transaction) => Promise<T>) => asManager(tenant.id, fn);
    expect(await as((tx) => ensureDefaultCategories(tx, tenant.id, ["Factures", "Devis"]))).toBe(true);
    // Une seule fois.
    expect(await as((tx) => ensureDefaultCategories(tx, tenant.id, ["Factures", "Devis"]))).toBe(false);
    const contrats = await as((tx) => createCategory(tx, tenant.id, { name: "Contrats" }));
    expect(await errorCode(as((tx) => createCategory(tx, tenant.id, { name: "factures" })))).toBe(
      "document_category_exists",
    );
    await as((tx) => renameCategory(tx, tenant.id, { categoryId: contrats.id, name: "Contrats signés" }));
    const doc = await importPdf(tenant.id, { categoryId: contrats.id });
    const listed = await as((tx) => listCategories(tx, tenant.id));
    expect(listed.map((item) => [item.name, item.documents])).toEqual([
      ["Factures", 0],
      ["Devis", 0],
      ["Contrats signés", 1],
    ]);
    await as((tx) => deleteCategory(tx, tenant.id, { categoryId: contrats.id }));
    const found = await as((tx) => getDocument(tx, tenant.id, doc.id));
    expect(found?.document.categoryId).toBeNull();
    // Après une suppression de toutes les catégories, celles de départ ne reviennent pas.
    for (const item of await as((tx) => listCategories(tx, tenant.id)))
      await as((tx) => deleteCategory(tx, tenant.id, { categoryId: item.id }));
    expect(await as((tx) => ensureDefaultCategories(tx, tenant.id, ["Factures"]))).toBe(false);
  });

  it("recherche, filtre, fiche cliente, journal des modifications", async () => {
    const tenant = await newTenant("pro");
    const as = <T>(fn: (tx: Transaction) => Promise<T>) => asManager(tenant.id, fn);
    const [camille] = await owner
      .insert(customers)
      .values({
        tenantId: tenant.id,
        businessId: tenant.businessId,
        firstName: "Camille",
        lastName: "Durand",
      })
      .returning();
    const category = await as((tx) => createCategory(tx, tenant.id, { name: "Décharges" }));
    const one = await importPdf(tenant.id, { fileName: "decharge.pdf" });
    const two = await importPdf(tenant.id, { fileName: "devis.pdf" });
    await as((tx) =>
      updateDocument(tx, tenant.id, {
        documentId: one.id,
        title: "Décharge épilation",
        categoryId: category.id,
        customerId: camille.id,
        userId: null,
      }),
    );
    const byText = await as((tx) => listDocuments(tx, tenant.id, { q: "épilation" }));
    expect(byText.items.map((item) => item.id)).toEqual([one.id]);
    const byCustomerName = await as((tx) => listDocuments(tx, tenant.id, { q: "durand" }));
    expect(byCustomerName.items.map((item) => item.id)).toEqual([one.id]);
    // Sans tenir compte des accents, des majuscules ni des apostrophes courbes.
    const withoutAccents = await as((tx) => listDocuments(tx, tenant.id, { q: "DECHARGE EPIL" }));
    expect(withoutAccents.items.map((item) => item.id)).toEqual([one.id]);
    // Le nom passe avant le texte trouvé dans le document ; apostrophe courbe ou droite, peu importe.
    await owner
      .update(documents)
      .set({ title: "Attestation sur l’honneur", ocrText: null })
      .where(eq(documents.id, two.id));
    await owner
      .update(documents)
      .set({ ocrText: "… attestation sur l'honneur …" })
      .where(eq(documents.id, one.id));
    const apostrophe = await as((tx) => listDocuments(tx, tenant.id, { q: "attestation sur l'honneur" }));
    expect(apostrophe.items.map((item) => item.id)).toEqual([two.id, one.id]);
    const byCategory = await as((tx) => listDocuments(tx, tenant.id, { category: category.id }));
    expect(byCategory.total).toBe(1);
    const none = await as((tx) => listDocuments(tx, tenant.id, { category: "none" }));
    expect(none.total).toBe(1);
    expect((await as((tx) => customerDocuments(tx, tenant.id, camille.id))).map((d) => d.id)).toEqual([
      one.id,
    ]);
    const found = await as((tx) => getDocument(tx, tenant.id, one.id));
    expect(found?.events.map((event) => event.action).sort()).toEqual(
      ["categorized", "imported", "linked", "renamed"].sort(),
    );
    // Une fiche cliente d'un autre site est refusée.
    const other = await newTenant("pro");
    const [stranger] = await owner
      .insert(customers)
      .values({ tenantId: other.id, businessId: other.businessId, firstName: "Inès" })
      .returning();
    expect(
      await errorCode(
        as((tx) =>
          updateDocument(tx, tenant.id, {
            documentId: one.id,
            title: "x",
            categoryId: null,
            customerId: stranger.id,
            userId: null,
          }),
        ),
      ),
    ).toBe("not_found");
  });

  it("glisser-déposer du Drive : seul le dossier change ; dossier d'un autre site refusé", async () => {
    const tenant = await newTenant("pro");
    const as = <T>(fn: (tx: Transaction) => Promise<T>) => asManager(tenant.id, fn);
    const folder = await as((tx) => createCategory(tx, tenant.id, { name: "Contrats" }));
    const doc = await importPdf(tenant.id, { fileName: "contrat-camille.pdf" });
    await as((tx) =>
      moveDocument(tx, tenant.id, { documentId: doc.id, categoryId: folder.id, userId: null }),
    );
    let found = await as((tx) => getDocument(tx, tenant.id, doc.id));
    expect(found?.document.categoryId).toBe(folder.id);
    expect(found?.document.title).toBe(doc.title);
    expect(found?.events.map((event) => event.action)).toContain("categorized");
    // Retour dans « Sans dossier ».
    await as((tx) => moveDocument(tx, tenant.id, { documentId: doc.id, categoryId: null, userId: null }));
    found = await as((tx) => getDocument(tx, tenant.id, doc.id));
    expect(found?.document.categoryId).toBeNull();
    // Dossier d'un autre site : refusé.
    const other = await newTenant("pro");
    const foreign = await asManager(other.id, (tx) => createCategory(tx, other.id, { name: "Autre" }));
    expect(
      await errorCode(
        as((tx) => moveDocument(tx, tenant.id, { documentId: doc.id, categoryId: foreign.id, userId: null })),
      ),
    ).not.toBeNull();
  });

  it("Drive : favoris (liste « Favoris ») et couleur d'un dossier (couleurs proposées seulement)", async () => {
    const tenant = await newTenant("pro");
    const as = <T>(fn: (tx: Transaction) => Promise<T>) => asManager(tenant.id, fn);
    const doc = await importPdf(tenant.id, { fileName: "attestation.pdf" });
    await importPdf(tenant.id, { fileName: "autre.pdf" });
    await as((tx) => starDocument(tx, tenant.id, { documentId: doc.id, starred: true }));
    expect(await as((tx) => starredCount(tx, tenant.id))).toBe(1);
    const starred = await as((tx) => listDocuments(tx, tenant.id, { category: "starred" }));
    expect(starred.items.map((item) => item.id)).toEqual([doc.id]);
    expect(starred.items[0].starredAt).not.toBeNull();
    // En corbeille : plus compté dans les favoris.
    await as((tx) => trashDocument(tx, tenant.id, { documentId: doc.id, userId: null }));
    expect(await as((tx) => starredCount(tx, tenant.id))).toBe(0);
    await as((tx) => restoreDocument(tx, tenant.id, { documentId: doc.id, userId: null }));
    await as((tx) => starDocument(tx, tenant.id, { documentId: doc.id, starred: false }));
    expect(await as((tx) => starredCount(tx, tenant.id))).toBe(0);

    const folder = await as((tx) => createCategory(tx, tenant.id, { name: "Bleu" }));
    await as((tx) => setCategoryColor(tx, tenant.id, { categoryId: folder.id, color: "#2563eb" }));
    let listed = await as((tx) => listCategories(tx, tenant.id));
    expect(listed.find((item) => item.id === folder.id)?.color).toBe("#2563eb");
    await as((tx) => setCategoryColor(tx, tenant.id, { categoryId: folder.id, color: null }));
    listed = await as((tx) => listCategories(tx, tenant.id));
    expect(listed.find((item) => item.id === folder.id)?.color).toBeNull();
    await expect(
      as((tx) => setCategoryColor(tx, tenant.id, { categoryId: folder.id, color: "#123456" as never })),
    ).rejects.toThrow();
  });

  it("fusion de fiches : les documents suivent ; fiche supprimée : document gardé, sans fiche", async () => {
    const tenant = await newTenant("pro");
    const as = <T>(fn: (tx: Transaction) => Promise<T>) => asManager(tenant.id, fn);
    const [keep, remove] = await owner
      .insert(customers)
      .values([
        { tenantId: tenant.id, businessId: tenant.businessId, firstName: "Léa", phone: "+33611111111" },
        { tenantId: tenant.id, businessId: tenant.businessId, firstName: "Léa", phone: "+33622222222" },
      ])
      .returning();
    const doc = await importPdf(tenant.id, { customerId: remove.id });
    await platform(
      (tx) => mergeCustomers(tx, tenant.id, { keepId: keep.id, removeId: remove.id }),
      tenant.businessId,
    );
    expect((await as((tx) => customerDocuments(tx, tenant.id, keep.id))).map((d) => d.id)).toEqual([doc.id]);
    await owner.delete(customers).where(eq(customers.id, keep.id));
    const found = await as((tx) => getDocument(tx, tenant.id, doc.id));
    expect(found?.document.customerId).toBeNull();
  });

  it("corbeille : retirée des listes, restaurable, puis supprimée définitivement avec ses fichiers", async () => {
    const tenant = await newTenant("starter");
    const as = <T>(fn: (tx: Transaction) => Promise<T>) => asManager(tenant.id, fn);
    const doc = await importPdf(tenant.id);
    await as((tx) => trashDocument(tx, tenant.id, { documentId: doc.id, userId: null }));
    expect((await as((tx) => listDocuments(tx, tenant.id, {}))).total).toBe(0);
    expect((await as((tx) => listDocuments(tx, tenant.id, { trashed: true }))).total).toBe(1);
    // Suppression définitive seulement depuis la corbeille.
    await as((tx) => restoreDocument(tx, tenant.id, { documentId: doc.id, userId: null }));
    expect(
      await errorCode(
        as((tx) => deleteDocumentForever(tx, store, tenant.id, { documentId: doc.id, userId: null })),
      ),
    ).toBe("not_found");
    await as((tx) => trashDocument(tx, tenant.id, { documentId: doc.id, userId: null }));
    await as((tx) => deleteDocumentForever(tx, store, tenant.id, { documentId: doc.id, userId: null }));
    expect(await as((tx) => getDocument(tx, tenant.id, doc.id))).toBeNull();
    expect(await readdir(path.join(dir, "documents", tenant.id, doc.id))).toEqual([]);
  });

  it("tâche planifiée : efface les documents restés plus de 30 jours dans la corbeille", async () => {
    const tenant = await newTenant("starter");
    const as = <T>(fn: (tx: Transaction) => Promise<T>) => asManager(tenant.id, fn);
    const old = await importPdf(tenant.id);
    const recent = await importPdf(tenant.id);
    await as((tx) => trashDocument(tx, tenant.id, { documentId: old.id, userId: null }));
    await as((tx) => trashDocument(tx, tenant.id, { documentId: recent.id, userId: null }));
    await owner
      .update(documents)
      .set({ deletedAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) })
      .where(eq(documents.id, old.id));
    await platform((tx) => purgeExpiredTrash(tx, store));
    expect(await as((tx) => getDocument(tx, tenant.id, old.id))).toBeNull();
    expect(await as((tx) => getDocument(tx, tenant.id, recent.id))).not.toBeNull();
  });

  it("consultation notée une fois par quart d'heure et par personne", async () => {
    const tenant = await newTenant("starter");
    const doc = await importPdf(tenant.id);
    const user = await owner.execute<{ id: string }>(
      `SELECT user_id AS id FROM memberships WHERE tenant_id = '${tenant.id}' LIMIT 1`,
    );
    const userId = user[0].id;
    const view = () =>
      asManager(tenant.id, (tx) =>
        recordDocumentView(tx, tenant.id, { documentId: doc.id, title: "x", userId }),
      );
    expect(await view()).toBe(true);
    expect(await view()).toBe(false);
  });

  it("isolation : un autre site et une autre entreprise du même site ne voient rien", async () => {
    const tenant = await newTenant("business");
    const doc = await importPdf(tenant.id);
    const other = await newTenant("business");
    expect(await asManager(other.id, (tx) => getDocument(tx, tenant.id, doc.id))).toBeNull();
    expect(await asManager(other.id, (tx) => getDocument(tx, other.id, doc.id))).toBeNull();
    const found = await asManager(tenant.id, (tx) => getDocument(tx, tenant.id, doc.id));
    expect(
      await asManager(other.id, (tx) => readDocumentFile(tx, store, tenant.id, found!.versions[0].id)),
    ).toBeNull();
    const { business: second } = await platform((tx) =>
      createBusiness(tx, tenant.id, {
        name: "Second institut",
        managerEmail: `b-${tenant.slug}@example.com`,
      }),
    );
    expect(await asManager(tenant.id, (tx) => getDocument(tx, tenant.id, doc.id), second.id)).toBeNull();
    expect((await asManager(tenant.id, (tx) => listDocuments(tx, tenant.id, {}), second.id)).total).toBe(0);
    expect(
      await errorCode(
        asManager(
          tenant.id,
          (tx) => trashDocument(tx, tenant.id, { documentId: doc.id, userId: null }),
          second.id,
        ),
      ),
    ).toBe("not_found");
  });

  it("limites du pack : nombre de documents et stockage, comptés pour tout le site", async () => {
    const tenant = await newTenant("starter");
    const [starter] = await owner.select().from(plans).where(eq(plans.code, "starter"));
    try {
      await owner
        .update(plans)
        .set({ limits: { ...starter.limits, documents: 1, documentStorageMb: 1024 } })
        .where(eq(plans.id, starter.id));
      await importPdf(tenant.id);
      expect(await errorCode(importPdf(tenant.id))).toBe("document_quota_reached");
      // La corbeille compte aussi.
      const usage = await asManager(tenant.id, (tx) => documentUsage(tx, tenant.id));
      expect(usage).toMatchObject({ documents: 1, bytes: pdf.length, maxDocuments: 1 });
      await owner
        .update(plans)
        .set({ limits: { ...starter.limits, documents: null, documentStorageMb: 0 } })
        .where(eq(plans.id, starter.id));
      expect(await errorCode(importPdf(tenant.id))).toBe("document_storage_full");
    } finally {
      await owner.update(plans).set({ limits: starter.limits }).where(eq(plans.id, starter.id));
    }
  });

  it("scanner : pages réunies en un PDF, texte lu cherchable, noté « scanné »", async () => {
    const tenant = await newTenant("starter");
    const page = async (color: string) =>
      new Uint8Array(
        await sharp({ create: { width: 600, height: 840, channels: 3, background: color } })
          .jpeg()
          .toBuffer(),
      );
    const pages = [await page("#ffffff"), await page("#eeeeee")];
    const created = await asManager(tenant.id, (tx) =>
      importScannedDocument(tx, store, tenant.id, {
        pages,
        title: "",
        ocrText: "FACTURE n° 42 Total TTC",
        userId: null,
        fallbackTitle: "Document",
      }),
    );
    const found = await asManager(tenant.id, (tx) => getDocument(tx, tenant.id, created.id));
    expect(found?.document).toMatchObject({ title: "Document", source: "scan", pageCount: 2 });
    expect(found?.events.map((event) => event.action)).toEqual(["scanned"]);
    const file = await asManager(tenant.id, (tx) =>
      readDocumentFile(tx, store, tenant.id, found!.versions[0].id),
    );
    expect((await PDFDocument.load(file!.body)).getPageCount()).toBe(2);
    const search = await asManager(tenant.id, (tx) => listDocuments(tx, tenant.id, { q: "facture n° 42" }));
    expect(search.items.map((item) => item.id)).toEqual([created.id]);
    // Une page qui n'est pas une photo est refusée.
    expect(
      await errorCode(
        asManager(tenant.id, (tx) =>
          importScannedDocument(tx, store, tenant.id, {
            pages: [pdf],
            userId: null,
            fallbackTitle: "Document",
          }),
        ),
      ),
    ).toBe("document_unsupported");
    expect(
      await errorCode(
        asManager(tenant.id, (tx) =>
          importScannedDocument(tx, store, tenant.id, { pages: [], userId: null, fallbackTitle: "Document" }),
        ),
      ),
    ).toBe("document_empty");
  });

  it("« Modifier » : nouvelle version, ancienne gardée et rétablie ; texte cherchable ; document verrouillé refusé", async () => {
    const tenant = await newTenant("pro");
    const as = <T>(fn: (tx: Transaction) => Promise<T>) => asManager(tenant.id, fn);
    const source = await PDFDocument.create();
    const font = await source.embedFont(StandardFonts.Helvetica);
    source.addPage([595, 842]).drawText("Total TTC 980,00 EUR", { x: 60, y: 700, size: 14, font });
    const doc = await importPdf(tenant.id, { bytes: await source.save(), fileName: "facture.pdf" });
    // Texte d'un PDF importé : cherchable.
    expect((await as((tx) => listDocuments(tx, tenant.id, { q: "980,00" }))).total).toBe(1);
    const edited = await as((tx) =>
      editDocument(tx, store, tenant.id, {
        documentId: doc.id,
        userId: null,
        edits: [
          {
            kind: "text",
            page: 1,
            x: 60,
            y: 700,
            text: "Total TTC 1 250,00 € — массаж",
            fontSize: 14,
            cover: { x: 58, y: 696, width: 170, height: 18 },
          },
        ],
      }),
    );
    expect(edited.number).toBe(2);
    const found = await as((tx) => getDocument(tx, tenant.id, doc.id));
    expect(found?.versions.map((v) => v.number)).toEqual([2, 1]);
    expect(found?.document.currentVersionId).toBe(found?.versions[0].id);
    expect(found?.events.map((event) => event.action)).toContain("edited");
    const file = await as((tx) => readDocumentFile(tx, store, tenant.id, found!.versions[0].id));
    expect(await extractPdfText(file!.body)).toContain("1 250,00 € — массаж");
    expect((await as((tx) => listDocuments(tx, tenant.id, { q: "массаж" }))).total).toBe(1);
    // Retour à la version 1 : recopiée en version 3.
    const restored = await as((tx) =>
      restoreDocumentVersion(tx, store, tenant.id, {
        documentId: doc.id,
        versionId: found!.versions[1].id,
        userId: null,
      }),
    );
    expect(restored.number).toBe(3);
    expect((await as((tx) => listDocuments(tx, tenant.id, { q: "массаж" }))).total).toBe(0);
    // Modification invalide refusée.
    expect(
      await errorCode(
        as((tx) => editDocument(tx, store, tenant.id, { documentId: doc.id, userId: null, edits: [] })),
      ),
    ).toBe("invalid");
    // Document verrouillé (ex. facture émise) : plus de modification.
    await as((tx) => lockDocument(tx, tenant.id, { documentId: doc.id, reason: "issued_invoice" }));
    expect(
      await errorCode(
        as((tx) =>
          editDocument(tx, store, tenant.id, {
            documentId: doc.id,
            userId: null,
            edits: [{ kind: "cover", page: 1, x: 0, y: 0, width: 5, height: 5 }],
          }),
        ),
      ),
    ).toBe("document_locked");
  });

  it("pages : réorganisées en nouvelle version, fusion, extraction ; autre site refusé", async () => {
    const tenant = await newTenant("pro");
    const as = <T>(fn: (tx: Transaction) => Promise<T>) => asManager(tenant.id, fn);
    const make = async (label: string, count: number) => {
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      for (let i = 1; i <= count; i += 1)
        doc.addPage([400, 600]).drawText(`${label}${i}`, { x: 40, y: 500, size: 20, font });
      return importPdf(tenant.id, { bytes: await doc.save(), fileName: `${label}.pdf` });
    };
    const main = await make("A", 3);
    const other = await make("B", 2);
    const version = await as((tx) =>
      organizeDocumentPages(tx, store, tenant.id, {
        documentId: main.id,
        userId: null,
        layout: [
          { documentId: main.id, page: 3 },
          { documentId: other.id, page: 1, rotate: 90 },
          { documentId: main.id, page: 1 },
        ],
      }),
    );
    expect(version.number).toBe(2);
    const found = await as((tx) => getDocument(tx, tenant.id, main.id));
    expect(found?.document.pageCount).toBe(3);
    expect(found?.events.map((event) => event.action)).toContain("pages_organized");
    const file = await as((tx) => readDocumentFile(tx, store, tenant.id, found!.document.currentVersionId!));
    expect((await extractPdfText(file!.body)).match(/[AB]\d/g)).toEqual(["A3", "B1", "A1"]);
    // L'autre document est inchangé.
    expect((await as((tx) => getDocument(tx, tenant.id, other.id)))?.versions).toHaveLength(1);

    const extracted = await as((tx) =>
      extractDocumentPages(tx, store, tenant.id, {
        documentId: main.id,
        userId: null,
        title: "Extrait",
        layout: [{ documentId: main.id, page: 2 }],
      }),
    );
    const copy = await as((tx) => getDocument(tx, tenant.id, extracted.id));
    expect(copy?.document).toMatchObject({ title: "Extrait", pageCount: 1 });
    expect(copy?.events.map((event) => event.action)).toEqual(["extracted_from"]);

    // Page d'un document d'un autre site : refusée.
    const stranger = await newTenant("pro");
    const foreign = await importPdf(stranger.id);
    expect(
      await errorCode(
        as((tx) =>
          organizeDocumentPages(tx, store, tenant.id, {
            documentId: main.id,
            userId: null,
            layout: [{ documentId: foreign.id, page: 1 }],
          }),
        ),
      ),
    ).toBe("not_found");
    // Document verrouillé : réorganisation refusée, extraction possible.
    await as((tx) => lockDocument(tx, tenant.id, { documentId: main.id, reason: "issued_invoice" }));
    expect(
      await errorCode(
        as((tx) =>
          organizeDocumentPages(tx, store, tenant.id, {
            documentId: main.id,
            userId: null,
            layout: [{ documentId: main.id, page: 1 }],
          }),
        ),
      ),
    ).toBe("document_locked");
  });

  it("signatures et tampons : signature réservée à sa propriétaire, tampon au pack Business, journal « Signé »", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="120"><rect width="300" height="120" fill="#fff"/><path d="M20 80 C80 10, 140 110, 280 40" stroke="#000" stroke-width="8" fill="none"/></svg>`;
    const photo = new Uint8Array(await sharp(Buffer.from(svg)).png().toBuffer());
    const makeUser = async (label: string) => {
      const [user] = await owner
        .insert(users)
        .values({ email: `${label}-${Date.now().toString(36)}@example.com`, name: label })
        .returning();
      return user.id;
    };
    const lea = await makeUser("lea");
    const ines = await makeUser("ines");

    const pro = await newTenant("pro");
    expect(
      await errorCode(
        asManager(pro.id, (tx) =>
          createAsset(tx, store, pro.id, { kind: "stamp", name: "Tampon", bytes: photo, userId: lea }),
        ),
      ),
    ).toBe("feature_unavailable");

    const tenant = await newTenant("business");
    const as = <T>(fn: (tx: Transaction) => Promise<T>) => asManager(tenant.id, fn);
    const signature = await as((tx) =>
      createAsset(tx, store, tenant.id, {
        kind: "signature",
        name: "Léa",
        bytes: photo,
        userId: lea,
        removeBackground: true,
      }),
    );
    const stamp = await as((tx) =>
      createAsset(tx, store, tenant.id, { kind: "stamp", name: "Société", bytes: photo, userId: lea }),
    );
    // Chacune ne voit que ses signatures ; tout le monde voit les tampons.
    const forInes = await as((tx) => listAssets(tx, tenant.id, { userId: ines }));
    expect(forInes.signatures).toEqual([]);
    expect(forInes.stamps.map((item) => item.id)).toEqual([stamp.id]);

    const doc = await importPdf(tenant.id);
    const place = (ref: string, userId: string) =>
      as((tx) =>
        editDocument(tx, store, tenant.id, {
          documentId: doc.id,
          userId,
          edits: [{ kind: "image", page: 1, x: 300, y: 80, width: 150, height: 60, ref }],
        }),
      );
    // Inès ne peut pas poser la signature de Léa.
    expect(await errorCode(place(`signature:${signature.id}`, ines))).toBe("not_found");
    await place(`signature:${signature.id}`, lea);
    await place(`stamp:${stamp.id}`, ines);
    const found = await as((tx) => getDocument(tx, tenant.id, doc.id));
    expect(found?.versions).toHaveLength(3);
    expect(found?.events.filter((event) => event.action === "signed")).toHaveLength(1);
  });
});
