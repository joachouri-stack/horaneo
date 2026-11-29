import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withPlatform, withTenant } from "@/db/access";
import type { Transaction } from "@/db/client";
import { createLocalStorage } from "@/lib/storage/local";
import type { FileStorage } from "@/lib/storage/types";
import { aiSortCandidate, applyAiSort, type DocumentSorter } from "@/modules/documents/ai-sort";
import { createCategory, listCategories } from "@/modules/documents/categories";
import { getDocument, importDocument } from "@/modules/documents/documents";
import { createTenant } from "@/modules/tenants/create";
import { hasTestDatabase, openAppDb, openTestDb, type TestDb } from "../setup/db";

/** Drive rangé par l'IA : seulement avec le pack qui le comprend, jamais par-dessus un choix de la gérante. */
describe.skipIf(!hasTestDatabase)("documents : drive rangé par l'IA", () => {
  let owner: TestDb;
  let app: TestDb;
  let store: FileStorage;
  let dir: string;
  let n = 0;
  let invoicePdf: Uint8Array;

  beforeAll(async () => {
    owner = await openTestDb();
    app = openAppDb();
    dir = await mkdtemp(path.join(tmpdir(), "horaneo-ai-sort-"));
    store = createLocalStorage(dir);
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage().drawText("FACTURE n° 42 - Total TTC 85,00 EUR", { x: 50, y: 700, size: 14, font });
    invoicePdf = await doc.save();
  });

  afterAll(async () => {
    await app?.$client.end();
    await owner?.$client.end();
    await rm(dir, { recursive: true, force: true });
  });

  const asManager = <T>(tenantId: string, fn: (tx: Transaction) => Promise<T>) =>
    withTenant(tenantId, fn, app);

  async function newTenant(planCode: string) {
    n += 1;
    const slug = `aisort-${n}-${Date.now().toString(36)}`;
    const { tenant } = await withPlatform(
      (tx) => createTenant(tx, { name: `Tri ${n}`, slug, planCode, managerEmail: `${slug}@example.com` }),
      app,
    );
    return tenant;
  }

  /** Fausse IA : range dans le dossier dont le nom apparaît dans le texte, sinon nulle part. */
  const sorter: DocumentSorter = {
    async pick({ text, folders }) {
      return (
        folders.find((folder) => text.toLowerCase().includes(folder.name.toLowerCase().slice(0, -1)))?.id ??
        null
      );
    },
  };

  async function importAndSort(tenantId: string, categoryId: string | null = null) {
    const created = await asManager(tenantId, (tx) =>
      importDocument(tx, store, tenantId, {
        bytes: invoicePdf,
        fileName: "scan_0042.pdf",
        categoryId,
        userId: null,
        fallbackTitle: "Document",
      }),
    );
    const candidate = await asManager(tenantId, (tx) => aiSortCandidate(tx, tenantId, created.id));
    const chosen = candidate ? await sorter.pick(candidate) : null;
    const sortedInto = chosen
      ? await asManager(tenantId, (tx) =>
          applyAiSort(tx, tenantId, { documentId: created.id, categoryId: chosen, userId: null }),
        )
      : null;
    return { id: created.id, candidate, sortedInto };
  }

  it("Business : un document importé sans dossier est rangé par l'IA, et c'est noté au journal", async () => {
    const tenant = await newTenant("business-v2");
    await asManager(tenant.id, (tx) => createCategory(tx, tenant.id, { name: "Factures" }));
    await asManager(tenant.id, (tx) => createCategory(tx, tenant.id, { name: "Contrats" }));
    const result = await importAndSort(tenant.id);
    expect(result.candidate?.text).toContain("FACTURE");
    expect(result.candidate?.folders.map((folder) => folder.name).sort()).toEqual(["Contrats", "Factures"]);
    expect(result.sortedInto).toBe("Factures");
    const found = await asManager(tenant.id, (tx) => getDocument(tx, tenant.id, result.id));
    const folders = await asManager(tenant.id, (tx) => listCategories(tx, tenant.id));
    expect(found?.document.categoryId).toBe(folders.find((folder) => folder.name === "Factures")?.id);
    expect(found?.events.map((event) => event.action)).toContain("auto_sorted");
  });

  it("Pro : pas de classement par l'IA (fonction du Business)", async () => {
    const tenant = await newTenant("pro-v2");
    await asManager(tenant.id, (tx) => createCategory(tx, tenant.id, { name: "Factures" }));
    const result = await importAndSort(tenant.id);
    expect(result.candidate).toBeNull();
    expect(result.sortedInto).toBeNull();
  });

  it("jamais par-dessus un dossier choisi, ni avec un dossier d'une autre entreprise", async () => {
    const tenant = await newTenant("business-v2");
    const contracts = await asManager(tenant.id, (tx) => createCategory(tx, tenant.id, { name: "Contrats" }));
    await asManager(tenant.id, (tx) => createCategory(tx, tenant.id, { name: "Factures" }));
    // Dossier choisi à l'import : l'IA n'y touche pas.
    const chosen = await importAndSort(tenant.id, contracts.id);
    expect(chosen.candidate).toBeNull();
    // Dossier d'une autre entreprise : refusé.
    const other = await newTenant("business-v2");
    const foreign = await asManager(other.id, (tx) => createCategory(tx, other.id, { name: "Factures" }));
    const created = await importAndSort(tenant.id);
    const second = await asManager(tenant.id, (tx) =>
      importDocument(tx, store, tenant.id, {
        bytes: invoicePdf,
        fileName: "autre.pdf",
        userId: null,
        fallbackTitle: "Document",
      }),
    );
    expect(
      await asManager(tenant.id, (tx) =>
        applyAiSort(tx, tenant.id, { documentId: second.id, categoryId: foreign.id, userId: null }),
      ),
    ).toBeNull();
    // Déjà rangé : un second classement ne change rien.
    expect(created.sortedInto).toBe("Factures");
    expect(
      await asManager(tenant.id, (tx) =>
        applyAiSort(tx, tenant.id, { documentId: created.id, categoryId: contracts.id, userId: null }),
      ),
    ).toBeNull();
  });
});
