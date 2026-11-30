import { and, eq } from "drizzle-orm";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { declareBusiness, withPlatform, withTenant } from "@/db/access";
import type { Transaction } from "@/db/client";
import { businesses, documents, invoiceCounters, invoices, messageLog } from "@/db/schema";
import { localToUtc } from "@/modules/booking/time";
import { invoiceTotals } from "@/lib/documents/invoice-pdf";
import { extractPdfText } from "@/lib/documents/text";
import { readShareLinkToken } from "@/lib/documents/share-link";
import { shareFile } from "@/modules/documents/sharing";
import { dispatchMessages } from "@/modules/messages/dispatch";
import { createFakeSenders } from "../setup/fake-senders";
import { createLocalStorage } from "@/lib/storage/local";
import type { FileStorage } from "@/lib/storage/types";
import { createManualAppointment, setAttendance } from "@/modules/agenda/actions";
import { saveService } from "@/modules/catalog/services";
import { readDocumentFile, trashDocument } from "@/modules/documents/documents";
import {
  appointmentInvoiceDraft,
  correctInvoice,
  creditInvoice,
  getInvoice,
  issueInvoice,
  listInvoices,
  processAutoInvoices,
  sendInvoice,
  updateInvoicingSettings,
} from "@/modules/documents/invoices";
import { AppError } from "@/modules/errors";
import { saveStaff } from "@/modules/team/staff";
import { createTenant } from "@/modules/tenants/create";
import { hasTestDatabase, openAppDb, openTestDb, pgErrorCode, type TestDb } from "../setup/db";

describe("factures : totaux", () => {
  it("prix TTC : HT et TVA par taux, remise comprise", () => {
    const totals = invoiceTotals([
      { label: "Soin", quantity: 1, unitCents: 6000, vatRate: 2000 },
      { label: "Crème", quantity: 2, unitCents: 1100, vatRate: 2000 },
      { label: "Livre", quantity: 1, unitCents: 1055, vatRate: 550 },
      { label: "Remise", quantity: 1, unitCents: -1200, vatRate: 2000 },
    ]);
    expect(totals.total).toBe(6000 + 2200 + 1055 - 1200);
    expect(totals.rates).toEqual([
      { rate: 2000, ttc: 7000, ht: 5833, vat: 1167 },
      { rate: 550, ttc: 1055, ht: 1000, vat: 55 },
    ]);
    expect(totals.ht + totals.vat).toBe(totals.total);
  });
});

describe.skipIf(!hasTestDatabase)("factures et avoirs", () => {
  let owner: TestDb;
  let app: TestDb;
  let store: FileStorage;
  let dir: string;
  let n = 0;

  beforeAll(async () => {
    owner = await openTestDb();
    app = openAppDb();
    dir = await mkdtemp(path.join(tmpdir(), "horaneo-invoices-"));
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
    footer: "Paiement à réception.",
  };

  async function setup(planCode = "pro", options: { configure?: boolean } = {}) {
    n += 1;
    const slug = `fact-${n}-${Date.now().toString(36)}`;
    const { tenant, business } = await platform((tx) =>
      createTenant(tx, { name: `Institut ${n}`, slug, planCode, managerEmail: `${slug}@example.com` }),
    );
    await owner
      .update(businesses)
      .set({
        legalName: "Camille Martin EI",
        siret: "12345678900011",
        addressLine1: "3 rue des Lilas",
        postalCode: "69003",
        city: "Lyon",
      })
      .where(eq(businesses.id, business.id));
    if (options.configure !== false)
      await as(tenant.id, (tx) => updateInvoicingSettings(tx, tenant.id, settings));
    return { tenantId: tenant.id, businessId: business.id };
  }

  const line = (label: string, unitCents: number, quantity = 1, vatRate = 0) => ({
    label,
    unitCents,
    quantity,
    vatRate,
  });

  it("numéros qui se suivent, contenu figé, PDF rangé et verrouillé ; avoir qui annule", async () => {
    const s = await setup();
    const first = await as(s.tenantId, (tx) =>
      issueInvoice(tx, store, s.tenantId, {
        customerName: "Léa Dupont",
        customerEmail: "lea@example.com",
        customerAddress: "8 avenue Foch, 69006 Lyon",
        lines: [line("Soin du visage", 6500), line("Crème", 1990, 2)],
        userId: null,
      }),
    );
    const second = await as(s.tenantId, (tx) =>
      issueInvoice(tx, store, s.tenantId, {
        customerName: "Inès",
        lines: [line("Massage", 7000)],
        userId: null,
      }),
    );
    const year = first.year;
    expect(first.number).toBe(`F${year}-0001`);
    expect(second.number).toBe(`F${year}-0002`);
    expect(first.totalCents).toBe(6500 + 3980);
    expect(first.vatCents).toBe(0);

    // PDF : numéro, montants, mention de la franchise de TVA, SIRET.
    const [document] = await owner.select().from(documents).where(eq(documents.id, first.documentId!));
    expect(document).toMatchObject({ lockedReason: "issued_invoice", source: "generated" });
    const pdf = await as(s.tenantId, (tx) =>
      readDocumentFile(tx, store, s.tenantId, document.currentVersionId!),
    );
    const text = await extractPdfText(pdf!.body);
    expect(text).toContain(`F${year}-0001`);
    expect(text).toContain("293 B");
    expect(text).toContain("12345678900011");
    expect(text).toContain("Léa Dupont");

    // Une facture émise ne se modifie ni ne se supprime ; son PDF ne part pas à la corbeille.
    expect(
      await pgErrorCode(owner.update(invoices).set({ totalCents: 1 }).where(eq(invoices.id, first.id))),
    ).toBe("P0001");
    expect(await pgErrorCode(owner.delete(invoices).where(eq(invoices.id, first.id)))).toBe("P0001");
    expect(
      await errorCode(
        as(s.tenantId, (tx) => trashDocument(tx, s.tenantId, { documentId: document.id, userId: null })),
      ),
    ).toBe("document_locked");

    // Avoir : numérotation à part, montants opposés, une seule fois.
    const credit = await as(s.tenantId, (tx) =>
      creditInvoice(tx, store, s.tenantId, { invoiceId: first.id, reason: "Erreur de prix", userId: null }),
    );
    expect(credit.number).toBe(`A${year}-0001`);
    expect(credit.totalCents).toBe(-first.totalCents);
    expect(credit.creditOfId).toBe(first.id);
    expect(
      await errorCode(
        as(s.tenantId, (tx) =>
          creditInvoice(tx, store, s.tenantId, { invoiceId: first.id, reason: "Encore", userId: null }),
        ),
      ),
    ).toBe("invoice_already_credited");
    const detail = await as(s.tenantId, (tx) => getInvoice(tx, s.tenantId, first.id));
    expect(detail?.related?.number).toBe(credit.number);
    const list = await as(s.tenantId, (tx) => listInvoices(tx, s.tenantId, {}));
    expect(list.items.map((item) => item.number)).toEqual([credit.number, second.number, first.number]);
    expect(list.items.find((item) => item.id === first.id)?.creditedBy).toBe(credit.number);
  });

  it("modification : l'ancienne facture est annulée par un avoir et remplacée, en une seule fois", async () => {
    const s = await setup();
    const original = await as(s.tenantId, (tx) =>
      issueInvoice(tx, store, s.tenantId, {
        customerName: "Léa Dupont",
        lines: [line("Soin du visage", 6500)],
        userId: null,
      }),
    );
    const { invoice, credit } = await as(s.tenantId, (tx) =>
      correctInvoice(tx, store, s.tenantId, {
        invoiceId: original.id,
        customerName: "Léa Dupont-Martin",
        lines: [line("Soin du visage", 6000), line("Crème", 1990)],
        userId: null,
      }),
    );
    const year = original.year;
    expect(credit).toMatchObject({ kind: "credit_note", creditOfId: original.id, totalCents: -6500 });
    expect(credit.reason).toContain("remplacée");
    expect(invoice).toMatchObject({
      number: `F${year}-0002`,
      customerName: "Léa Dupont-Martin",
      totalCents: 7990,
    });
    // Déjà modifiée (annulée) : on ne peut plus la modifier une seconde fois.
    expect(
      await errorCode(
        as(s.tenantId, (tx) =>
          correctInvoice(tx, store, s.tenantId, {
            invoiceId: original.id,
            customerName: "Léa",
            lines: [line("Soin", 5000)],
            userId: null,
          }),
        ),
      ),
    ).toBe("invoice_already_credited");
    // Nouvelle facture invalide : rien n'est émis, pas même l'avoir.
    const other = await as(s.tenantId, (tx) =>
      issueInvoice(tx, store, s.tenantId, {
        customerName: "Inès",
        lines: [line("Massage", 7000)],
        userId: null,
      }),
    );
    expect(
      await errorCode(
        as(s.tenantId, (tx) =>
          correctInvoice(tx, store, s.tenantId, {
            invoiceId: other.id,
            customerName: "Inès",
            lines: [line("Remise", -500)],
            userId: null,
          }),
        ),
      ),
    ).toBe("invoice_total_invalid");
    const detail = await as(s.tenantId, (tx) => getInvoice(tx, s.tenantId, other.id));
    expect(detail?.related).toBeNull();
  });

  it("réglages incomplets, pack sans factures, lignes invalides : refusés", async () => {
    const notReady = await setup("pro", { configure: false });
    const issue = (tenantId: string, lines = [line("Soin", 5000)]) =>
      as(tenantId, (tx) => issueInvoice(tx, store, tenantId, { customerName: "Zoé", lines, userId: null }));
    expect(await errorCode(issue(notReady.tenantId))).toBe("invoice_settings_missing");

    const starter = await setup("starter", { configure: false });
    expect(await errorCode(issue(starter.tenantId))).toBe("feature_unavailable");

    const s = await setup();
    expect(await errorCode(issue(s.tenantId, [line("Remise", -500)]))).toBe("invoice_total_invalid");
    expect(await errorCode(issue(s.tenantId, []))).toBe("invalid");
    // TVA facturée : numéro de TVA demandé, taux proposés seulement.
    await as(s.tenantId, (tx) =>
      updateInvoicingSettings(tx, s.tenantId, { ...settings, vatRegime: "standard" }),
    );
    expect(await errorCode(issue(s.tenantId))).toBe("invoice_settings_missing");
    await owner.update(businesses).set({ vatNumber: "FR12345678901" }).where(eq(businesses.id, s.businessId));
    expect(await errorCode(issue(s.tenantId, [line("Soin", 5000, 1, 1900)]))).toBe("invalid");
    const vat = await issue(s.tenantId, [line("Soin", 6000, 1, 2000)]);
    expect(vat).toMatchObject({ vatRegime: "standard", totalCents: 6000, vatCents: 1000 });
    expect(
      await errorCode(
        as(s.tenantId, (tx) =>
          updateInvoicingSettings(tx, s.tenantId, { ...settings, creditNotePrefix: "f" }),
        ),
      ),
    ).toBe("invoice_prefix_same");
  });

  it("envoi : lien de téléchargement par e-mail ; sans adresse, refusé", async () => {
    const s = await setup();
    const invoice = await as(s.tenantId, (tx) =>
      issueInvoice(tx, store, s.tenantId, {
        customerName: "Léa",
        customerEmail: "lea@example.com",
        lines: [line("Soin", 5000)],
        send: true,
        userId: null,
      }),
    );
    const queued = await owner
      .select()
      .from(messageLog)
      .where(and(eq(messageLog.tenantId, s.tenantId), eq(messageLog.templateKey, "customer.invoice")));
    expect(queued).toHaveLength(1);
    expect(queued[0].data).toMatchObject({ invoiceId: invoice.id });
    const [sent] = await owner.select().from(invoices).where(eq(invoices.id, invoice.id));
    expect(sent.sentAt).not.toBeNull();
    // E-mail : sujet avec le numéro, lien de partage qui donne le PDF de la facture.
    const fake = createFakeSenders();
    await dispatchMessages(platform, fake.senders, {
      productName: "Produit",
      appUrl: "http://localhost:3000",
      now: new Date(),
      ids: queued.map((row) => row.id),
    });
    const [mail] = fake.emails.filter((email) => email.to.includes("lea@example.com"));
    expect(mail.subject).toContain(invoice.number);
    const token = mail.text.match(/\/partage\/([A-Za-z0-9_.-]+)/)?.[1];
    const link = token ? readShareLinkToken(token) : null;
    expect(link).not.toBeNull();
    const shared = await as(s.tenantId, (tx) =>
      shareFile(tx, store, link!, { password: "", disposition: "attachment" }),
    );
    expect(await extractPdfText(shared.body)).toContain(invoice.number);

    const noEmail = await as(s.tenantId, (tx) =>
      issueInvoice(tx, store, s.tenantId, {
        customerName: "Inès",
        lines: [line("Soin", 5000)],
        userId: null,
      }),
    );
    expect(
      await errorCode(
        as(s.tenantId, (tx) => sendInvoice(tx, s.tenantId, { invoiceId: noEmail.id, userId: null })),
      ),
    ).toBe("invoice_no_email");
  });

  it("rendez-vous : brouillon repris des prestations ; facture automatique après « venue », une seule fois", async () => {
    const s = await setup();
    const service = await platform((tx) =>
      saveService(tx, s.tenantId, { name: "Massage", durationMinutes: 60, price: "70" }),
    );
    const staff = await platform((tx) =>
      saveStaff(tx, s.tenantId, { name: "Léa", serviceIds: [service.id] }),
    );
    const start = localToUtc("2026-10-06", "10:00", "Europe/Paris");
    const booked = await as(s.tenantId, (tx) =>
      createManualAppointment(tx, s.tenantId, {
        serviceIds: [service.id],
        staffId: staff.id,
        start,
        newCustomer: { firstName: "Camille", lastName: "Roux", email: "camille@example.com" },
      }),
    );
    const draft = await as(s.tenantId, (tx) => appointmentInvoiceDraft(tx, s.tenantId, booked.appointmentId));
    expect(draft).toMatchObject({
      customerName: "Camille Roux",
      customerEmail: "camille@example.com",
      lines: [{ label: "Massage", quantity: 1, unitCents: 7000, vatRate: 0 }],
    });

    // Option activée : seuls les rendez-vous terminés depuis l'activation sont facturés.
    await owner.execute(
      `UPDATE business_settings SET invoice_auto_attended = true, invoice_auto_send = true,
         invoice_auto_attended_since = '2026-10-01' WHERE business_id = '${s.businessId}'` as never,
    );
    const later = localToUtc("2026-10-06", "12:00", "Europe/Paris");
    await as(s.tenantId, (tx) => setAttendance(tx, s.tenantId, booked.appointmentId, "attended", later));
    expect(await platform((tx) => processAutoInvoices(tx, store, later))).toBeGreaterThanOrEqual(1);
    const auto = await owner.select().from(invoices).where(eq(invoices.appointmentId, booked.appointmentId));
    expect(auto).toHaveLength(1);
    expect(auto[0]).toMatchObject({
      customerName: "Camille Roux",
      totalCents: 7000,
      sentAt: expect.any(Date),
    });
    // Deuxième passage : rien de plus ; facture à la main refusée (déjà facturé).
    await platform((tx) => processAutoInvoices(tx, store, later));
    expect(
      await owner.select().from(invoices).where(eq(invoices.appointmentId, booked.appointmentId)),
    ).toHaveLength(1);
    expect(
      await errorCode(
        as(s.tenantId, (tx) =>
          issueInvoice(tx, store, s.tenantId, {
            ...draft,
            appointmentId: booked.appointmentId,
            userId: null,
          }),
        ),
      ),
    ).toBe("invoice_exists");
    // Annulée par un avoir : une nouvelle facture peut être faite à la main (pas automatiquement).
    await as(s.tenantId, (tx) =>
      creditInvoice(tx, store, s.tenantId, { invoiceId: auto[0].id, reason: "Prix", userId: null }),
    );
    await platform((tx) => processAutoInvoices(tx, store, later));
    expect(
      (await owner.select().from(invoices).where(eq(invoices.appointmentId, booked.appointmentId))).filter(
        (row) => row.kind === "invoice",
      ),
    ).toHaveLength(1);
    const redo = await as(s.tenantId, (tx) =>
      issueInvoice(tx, store, s.tenantId, { ...draft, appointmentId: booked.appointmentId, userId: null }),
    );
    expect(redo.sequence).toBe(2);
  });

  it("une entreprise ne voit pas les factures d'une autre ; numérotation propre à chacune", async () => {
    const a = await setup();
    const b = await setup();
    const fromA = await as(a.tenantId, (tx) =>
      issueInvoice(tx, store, a.tenantId, { customerName: "Léa", lines: [line("Soin", 5000)], userId: null }),
    );
    const fromB = await as(b.tenantId, (tx) =>
      issueInvoice(tx, store, b.tenantId, {
        customerName: "Inès",
        lines: [line("Soin", 5000)],
        userId: null,
      }),
    );
    expect(fromA.sequence).toBe(1);
    expect(fromB.sequence).toBe(1);
    expect(await as(b.tenantId, (tx) => getInvoice(tx, b.tenantId, fromA.id))).toBeNull();
    const counters = await withPlatform(async (tx) => {
      await declareBusiness(tx, b.businessId);
      return tx.select().from(invoiceCounters);
    }, app);
    expect(counters.every((row) => row.businessId === b.businessId)).toBe(true);
  });
});
