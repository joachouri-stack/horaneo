import { and, eq } from "drizzle-orm";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { withPlatform, withTenant } from "@/db/access";
import type { Transaction } from "@/db/client";
import { businesses, documents, invoices, messageLog, quotes } from "@/db/schema";
import { extractPdfText } from "@/lib/documents/text";
import { readShareLinkToken } from "@/lib/documents/share-link";
import { createLocalStorage } from "@/lib/storage/local";
import type { FileStorage } from "@/lib/storage/types";
import { saveService } from "@/modules/catalog/services";
import { readDocumentFile, trashDocument } from "@/modules/documents/documents";
import { updateInvoicingSettings } from "@/modules/documents/invoices";
import {
  getQuote,
  invoiceQuote,
  issueQuote,
  listQuotes,
  quoteCatalog,
  quoteExpired,
  sendQuote,
  setQuoteStatus,
} from "@/modules/documents/quotes";
import { shareFile } from "@/modules/documents/sharing";
import { AppError } from "@/modules/errors";
import { dispatchMessages } from "@/modules/messages/dispatch";
import { createTenant } from "@/modules/tenants/create";
import { createFakeSenders } from "../setup/fake-senders";
import { hasTestDatabase, openAppDb, openTestDb, pgErrorCode, type TestDb } from "../setup/db";

describe("devis : expiration", () => {
  it("expiré seulement en attente et après le dernier jour de validité (fuseau du site)", () => {
    const now = new Date("2026-11-30T23:30:00Z"); // 1er décembre à Paris
    expect(quoteExpired({ status: "pending", validUntil: "2026-11-30" }, "Europe/Paris", now)).toBe(true);
    expect(quoteExpired({ status: "pending", validUntil: "2026-12-01" }, "Europe/Paris", now)).toBe(false);
    expect(quoteExpired({ status: "accepted", validUntil: "2026-11-01" }, "Europe/Paris", now)).toBe(false);
  });
});

describe.skipIf(!hasTestDatabase)("devis", () => {
  let owner: TestDb;
  let app: TestDb;
  let store: FileStorage;
  let dir: string;
  let n = 0;

  beforeAll(async () => {
    owner = await openTestDb();
    app = openAppDb();
    dir = await mkdtemp(path.join(tmpdir(), "horaneo-quotes-"));
    store = createLocalStorage(dir);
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
      if (error instanceof ZodError) return "invalid";
      return String(error);
    }
  }

  const settings = {
    vatRegime: "franchise" as const,
    vatRate: 2000,
    invoicePrefix: "F",
    creditNotePrefix: "A",
    quotePrefix: "D",
    quoteValidityDays: 30,
  };

  async function setup(planCode = "business-v2", options: { configure?: boolean } = {}) {
    n += 1;
    const slug = `devis-${n}-${Date.now().toString(36)}`;
    const { tenant, business } = await platform((tx) =>
      createTenant(tx, { name: `Atelier ${n}`, slug, planCode, managerEmail: `${slug}@example.com` }),
    );
    await owner
      .update(businesses)
      .set({ siret: "12345678900011", addressLine1: "3 rue des Lilas", postalCode: "69003", city: "Lyon" })
      .where(eq(businesses.id, business.id));
    if (options.configure !== false)
      await as(tenant.id, (tx) => updateInvoicingSettings(tx, tenant.id, settings));
    return { tenantId: tenant.id, businessId: business.id };
  }

  const line = (label: string, unitCents: number, quantity = 1) => ({
    label,
    unitCents,
    quantity,
    vatRate: 0,
  });
  const NOW = new Date("2026-11-29T10:00:00Z");

  it("numérotés, valables jusqu'à une date, PDF « Bon pour accord » rangé dans Documents ; contenu figé", async () => {
    const s = await setup();
    const first = await as(s.tenantId, (tx) =>
      issueQuote(
        tx,
        store,
        s.tenantId,
        {
          customerName: "Léa Dupont",
          customerEmail: "lea@example.com",
          lines: [line("Rénovation salle de bain", 120000), line("Déplacement", 3000, 2)],
          validityDays: 30,
          userId: null,
        },
        NOW,
      ),
    );
    const second = await as(s.tenantId, (tx) =>
      issueQuote(
        tx,
        store,
        s.tenantId,
        { customerName: "Inès", lines: [line("Pose", 50000)], validityDays: 15, userId: null },
        NOW,
      ),
    );
    expect(first).toMatchObject({ number: "D2026-0001", status: "pending", validUntil: "2026-12-29" });
    expect(second).toMatchObject({ number: "D2026-0002", validUntil: "2026-12-14" });
    expect(first.totalCents).toBe(126000);

    const [document] = await owner.select().from(documents).where(eq(documents.id, first.documentId!));
    expect(document).toMatchObject({ lockedReason: "issued_quote", source: "generated" });
    const pdf = await as(s.tenantId, (tx) =>
      readDocumentFile(tx, store, s.tenantId, document.currentVersionId!),
    );
    const text = await extractPdfText(pdf!.body);
    expect(text).toContain("DEVIS");
    expect(text).toContain("D2026-0001");
    expect(text).toContain("Bon pour accord");
    expect(text).toContain("293 B");

    // Contenu figé ; seul l'état change. Un devis n'est pas une pièce comptable : il peut aller à la corbeille.
    expect(
      await pgErrorCode(owner.update(quotes).set({ totalCents: 1 }).where(eq(quotes.id, first.id))),
    ).toBe("P0001");
    expect(await pgErrorCode(owner.delete(quotes).where(eq(quotes.id, first.id)))).toBe("P0001");
    expect(
      await errorCode(
        as(s.tenantId, (tx) => trashDocument(tx, s.tenantId, { documentId: document.id, userId: null })),
      ),
    ).toBeNull();

    const list = await as(s.tenantId, (tx) => listQuotes(tx, s.tenantId, { q: "léa" }));
    expect(list.items.map((item) => item.number)).toEqual(["D2026-0001"]);
  });

  it("acceptation, refus, retour en attente ; facture établie avec les mêmes lignes, une seule fois", async () => {
    const s = await setup();
    const quote = await as(s.tenantId, (tx) =>
      issueQuote(
        tx,
        store,
        s.tenantId,
        {
          customerName: "Camille",
          lines: [line("Coupe", 4500), line("Soin", 2500)],
          validityDays: 30,
          userId: null,
        },
        NOW,
      ),
    );
    await as(s.tenantId, (tx) => setQuoteStatus(tx, s.tenantId, { quoteId: quote.id, status: "declined" }));
    expect(
      await errorCode(
        as(s.tenantId, (tx) =>
          invoiceQuote(tx, store, s.tenantId, { quoteId: quote.id, send: false, userId: null }),
        ),
      ),
    ).toBe("quote_declined");
    await as(s.tenantId, (tx) => setQuoteStatus(tx, s.tenantId, { quoteId: quote.id, status: "pending" }));
    const accepted = await as(s.tenantId, (tx) =>
      setQuoteStatus(tx, s.tenantId, { quoteId: quote.id, status: "accepted" }),
    );
    expect(accepted.decidedAt).not.toBeNull();

    const invoice = await as(s.tenantId, (tx) =>
      invoiceQuote(tx, store, s.tenantId, { quoteId: quote.id, send: false, userId: null }),
    );
    expect(invoice.number).toMatch(/^F\d{4}-0001$/);
    expect(invoice.lines).toEqual(quote.lines);
    expect(invoice.totalCents).toBe(7000);
    const detail = await as(s.tenantId, (tx) => getQuote(tx, s.tenantId, quote.id));
    expect(detail?.quote).toMatchObject({ status: "invoiced", invoiceId: invoice.id });
    expect(
      await errorCode(
        as(s.tenantId, (tx) =>
          invoiceQuote(tx, store, s.tenantId, { quoteId: quote.id, send: false, userId: null }),
        ),
      ),
    ).toBe("quote_invoiced");
    expect(
      await errorCode(
        as(s.tenantId, (tx) => setQuoteStatus(tx, s.tenantId, { quoteId: quote.id, status: "pending" })),
      ),
    ).toBe("quote_invoiced");
    expect(await owner.select().from(invoices).where(eq(invoices.tenantId, s.tenantId))).toHaveLength(1);
  });

  it("envoi : lien de téléchargement par e-mail ; catalogue proposé en un clic", async () => {
    const s = await setup();
    const quote = await as(s.tenantId, (tx) =>
      issueQuote(
        tx,
        store,
        s.tenantId,
        {
          customerName: "Léa",
          customerEmail: "lea@example.com",
          lines: [line("Soin", 5000)],
          validityDays: 30,
          send: true,
          userId: null,
        },
        NOW,
      ),
    );
    const queued = await owner
      .select()
      .from(messageLog)
      .where(and(eq(messageLog.tenantId, s.tenantId), eq(messageLog.templateKey, "customer.quote")));
    expect(queued).toHaveLength(1);
    const fake = createFakeSenders();
    await dispatchMessages(platform, fake.senders, {
      productName: "Produit",
      appUrl: "http://localhost:3000",
      now: new Date(),
      ids: queued.map((row) => row.id),
    });
    const [mail] = fake.emails.filter((email) => email.to.includes("lea@example.com"));
    expect(mail.subject).toContain(quote.number);
    const token = mail.text.match(/\/partage\/([A-Za-z0-9_.-]+)/)?.[1];
    const link = token ? readShareLinkToken(token) : null;
    expect(link).not.toBeNull();
    const shared = await as(s.tenantId, (tx) =>
      shareFile(tx, store, link!, { password: "", disposition: "attachment" }),
    );
    expect(await extractPdfText(shared.body)).toContain(quote.number);

    const noEmail = await as(s.tenantId, (tx) =>
      issueQuote(tx, store, s.tenantId, {
        customerName: "Inès",
        lines: [line("Soin", 5000)],
        validityDays: 30,
        userId: null,
      }),
    );
    expect(
      await errorCode(
        as(s.tenantId, (tx) => sendQuote(tx, s.tenantId, { quoteId: noEmail.id, userId: null })),
      ),
    ).toBe("invoice_no_email");

    await platform((tx) =>
      saveService(tx, s.tenantId, { name: "Massage", durationMinutes: 60, price: "70" }),
    );
    const catalog = await as(s.tenantId, (tx) => quoteCatalog(tx, s.tenantId, "fr"));
    expect(catalog).toEqual([expect.objectContaining({ label: "Massage", unitCents: 7000 })]);
  });

  it("pack sans devis, réglages incomplets : refusés ; une entreprise ne voit pas les devis d'une autre", async () => {
    const pro = await setup("pro-v2", { configure: false });
    const issue = (tenantId: string) =>
      as(tenantId, (tx) =>
        issueQuote(tx, store, tenantId, {
          customerName: "Zoé",
          lines: [line("Soin", 5000)],
          validityDays: 30,
          userId: null,
        }),
      );
    expect(await errorCode(issue(pro.tenantId))).toBe("feature_unavailable");
    const notReady = await setup("business-v2", { configure: false });
    expect(await errorCode(issue(notReady.tenantId))).toBe("invoice_settings_missing");

    const a = await setup();
    const b = await setup();
    const quote = await issue(a.tenantId);
    expect(await as(b.tenantId, (tx) => getQuote(tx, b.tenantId, quote.id))).toBeNull();
    expect((await as(b.tenantId, (tx) => listQuotes(tx, b.tenantId, {}))).items).toHaveLength(0);
    expect((await issue(b.tenantId)).number).toMatch(/^D\d{4}-0001$/);
    // La gérante ne peut pas réécrire le contenu d'un devis (droits limités en base).
    expect(
      await pgErrorCode(
        as(a.tenantId, (tx) => tx.update(quotes).set({ totalCents: 1 }).where(eq(quotes.id, quote.id))),
      ),
    ).toBe("42501");
  });
});
