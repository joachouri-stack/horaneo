import { and, eq } from "drizzle-orm";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { withPlatform, withTenant } from "@/db/access";
import type { Transaction } from "@/db/client";
import { documents, formResponses, messageLog } from "@/db/schema";
import { formLinkToken, readFormLinkToken } from "@/lib/documents/form-link";
import { extractPdfText } from "@/lib/documents/text";
import { createLocalStorage } from "@/lib/storage/local";
import type { FileStorage } from "@/lib/storage/types";
import { createManualAppointment } from "@/modules/agenda/actions";
import { localToUtc } from "@/modules/booking/time";
import { saveService } from "@/modules/catalog/services";
import { readDocumentFile } from "@/modules/documents/documents";
import {
  cancelForm,
  loadFormSession,
  processFormRequests,
  requestForm,
  responsesOf,
  saveTemplate,
  submitForm,
} from "@/modules/documents/forms";
import { AppError } from "@/modules/errors";
import { dispatchMessages } from "@/modules/messages/dispatch";
import { saveStaff } from "@/modules/team/staff";
import { createTenant } from "@/modules/tenants/create";
import { createFakeSenders } from "../setup/fake-senders";
import { hasTestDatabase, openAppDb, openTestDb, type TestDb } from "../setup/db";

/** Formulaires et décharges : modèle, envoi après réservation, remplissage, PDF signé. */
describe.skipIf(!hasTestDatabase)("formulaires et décharges", () => {
  let owner: TestDb;
  let app: TestDb;
  let store: FileStorage;
  let dir: string;
  let n = 0;
  let signature: string;

  beforeAll(async () => {
    owner = await openTestDb();
    app = openAppDb();
    dir = await mkdtemp(path.join(tmpdir(), "horaneo-forms-"));
    store = createLocalStorage(dir);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><path d="M10 70 C60 10, 120 90, 290 30" stroke="#000" stroke-width="6" fill="none"/></svg>`;
    signature = (await sharp(Buffer.from(svg)).png().toBuffer()).toString("base64");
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

  const fields = [
    { id: "ok-photo", type: "checkbox" as const, label: "J'accepte d'être prise en photo", required: false },
    { id: "zone", type: "choice" as const, label: "Zone", required: true, options: ["Visage", "Corps"] },
    { id: "naissance", type: "date" as const, label: "Date de naissance", required: false },
    { id: "remarque", type: "textarea" as const, label: "Remarques", required: false },
  ];

  async function setup(planCode = "pro") {
    n += 1;
    const slug = `form-${n}-${Date.now().toString(36)}`;
    const { tenant, business } = await platform((tx) =>
      createTenant(tx, { name: `Institut ${n}`, slug, planCode, managerEmail: `${slug}@example.com` }),
    );
    const service = await platform((tx) =>
      saveService(tx, tenant.id, { name: "Épilation laser", durationMinutes: 60, price: "90" }),
    );
    const other = await platform((tx) =>
      saveService(tx, tenant.id, { name: "Manucure", durationMinutes: 30, price: "30" }),
    );
    const staff = await platform((tx) =>
      saveStaff(tx, tenant.id, { name: "Léa", serviceIds: [service.id, other.id] }),
    );
    return { tenantId: tenant.id, businessId: business.id, service, other, staff };
  }

  const book = (
    s: Awaited<ReturnType<typeof setup>>,
    serviceId: string,
    time: string,
    email: string | null = "camille@example.com",
  ) =>
    as(s.tenantId, (tx) =>
      createManualAppointment(tx, s.tenantId, {
        serviceIds: [serviceId],
        staffId: s.staff.id,
        start: localToUtc("2030-03-04", time, "Europe/Paris"),
        newCustomer: { firstName: "Camille", lastName: "Roux", ...(email ? { email } : {}) },
      }),
    );

  it("réservation d'une prestation visée : formulaire envoyé une fois ; rempli et signé : PDF rangé sur la fiche", async () => {
    const s = await setup();
    const template = await as(s.tenantId, (tx) =>
      saveTemplate(tx, s.tenantId, {
        kind: "waiver",
        title: "Décharge laser",
        intro: "Merci de lire attentivement.",
        fields,
        requireSignature: true,
        serviceIds: [s.service.id],
      }),
    );
    const laser = await book(s, s.service.id, "10:00");
    await book(s, s.other.id, "14:00", "ines@example.com");
    expect(await platform((tx) => processFormRequests(tx))).toBe(1);
    expect(await platform((tx) => processFormRequests(tx))).toBe(0);
    const [response] = await owner
      .select()
      .from(formResponses)
      .where(eq(formResponses.appointmentId, laser.appointmentId));
    expect(response).toMatchObject({ templateId: template.id, status: "pending", sentAt: expect.any(Date) });

    // E-mail avec un lien qui désigne bien ce formulaire.
    const queued = await owner
      .select()
      .from(messageLog)
      .where(and(eq(messageLog.tenantId, s.tenantId), eq(messageLog.templateKey, "customer.form_request")));
    expect(queued).toHaveLength(1);
    const fake = createFakeSenders();
    await dispatchMessages(platform, fake.senders, {
      productName: "Produit",
      appUrl: "http://localhost:3000",
      now: new Date(),
      ids: queued.map((row) => row.id),
    });
    const [mail] = fake.emails.filter((email) => email.to.includes("camille@example.com"));
    expect(mail.subject).toContain("Décharge laser");
    const token = mail.text.match(/\/formulaire\/([A-Za-z0-9_.-]+)/)?.[1];
    const link = token ? readFormLinkToken(token) : null;
    expect(link?.responseId).toBe(response.id);

    // Réponses incomplètes, sans accord ou sans signature : refusées.
    const submit = (
      answers: Record<string, string | boolean>,
      extra: Partial<{ signature: string | null; consent: boolean }> = {},
    ) =>
      as(s.tenantId, (tx) =>
        submitForm(tx, store, link!, {
          answers,
          signature,
          consent: true,
          ipAddress: "203.0.113.9",
          userAgent: "Mozilla/5.0 (iPhone)",
          ...extra,
        }),
      );
    expect(await errorCode(submit({ "ok-photo": true }))).toBe("form_incomplete");
    expect(await errorCode(submit({ zone: "Jambes" }))).toBe("invalid");
    expect(await errorCode(submit({ zone: "Visage" }, { consent: false }))).toBe("form_consent_missing");
    expect(await errorCode(submit({ zone: "Visage" }, { signature: null }))).toBe("form_signature_missing");

    const done = await submit({
      "ok-photo": true,
      zone: "Visage",
      naissance: "1990-05-12",
      remarque: "Peau sensible",
    });
    const [document] = await owner.select().from(documents).where(eq(documents.id, done.documentId));
    expect(document).toMatchObject({ lockedReason: "signed_form", customerId: response.customerId });
    const file = await as(s.tenantId, (tx) =>
      readDocumentFile(tx, store, s.tenantId, document.currentVersionId!),
    );
    const text = await extractPdfText(file!.body);
    expect(text).toContain("Décharge laser");
    expect(text).toContain("Visage");
    expect(text).toContain("12 mai 1990");
    expect(text).toContain("203.0.113.9");
    expect(text).toContain("Camille Roux");
    // Déjà rempli : plus rien à envoyer, l'état est visible.
    expect(await errorCode(submit({ zone: "Corps" }))).toBe("form_already_completed");
    expect((await as(s.tenantId, (tx) => loadFormSession(tx, link!)))?.state).toBe("completed");
    const listed = await as(s.tenantId, (tx) =>
      responsesOf(tx, s.tenantId, { appointmentId: laser.appointmentId }),
    );
    expect(listed[0]).toMatchObject({
      status: "completed",
      title: "Décharge laser",
      documentId: done.documentId,
    });
  });

  it("envoi à la main, annulation (lien fermé), renvoi ; sans e-mail : refusé ; pack sans formulaires", async () => {
    const s = await setup();
    const template = await as(s.tenantId, (tx) =>
      saveTemplate(tx, s.tenantId, {
        kind: "form",
        title: "Fiche cliente",
        fields: [{ id: "allergie-produit", type: "text", label: "Produit à éviter", required: false }],
        requireSignature: false,
      }),
    );
    const booked = await book(s, s.other.id, "11:00");
    const request = (
      send: boolean,
      appointmentId: string | null = booked.appointmentId,
      customerId = booked.customerId,
    ) =>
      as(s.tenantId, (tx) =>
        requestForm(tx, s.tenantId, {
          templateId: template.id,
          customerId,
          appointmentId,
          send,
          userId: null,
        }),
      );
    const first = await request(true);
    const firstLink = {
      tenantId: s.tenantId,
      businessId: first.businessId,
      responseId: first.id,
      version: first.linkVersion,
    };
    await as(s.tenantId, (tx) => cancelForm(tx, s.tenantId, first.id));
    expect((await as(s.tenantId, (tx) => loadFormSession(tx, firstLink)))?.state).toBe("closed");
    // Renvoi pour le même rendez-vous : même formulaire, nouveau lien (l'ancien reste fermé).
    const again = await request(true);
    expect(again.id).toBe(first.id);
    expect(again.linkVersion).toBe(first.linkVersion + 2);
    expect((await as(s.tenantId, (tx) => loadFormSession(tx, firstLink)))?.state).toBe("closed");
    const token = formLinkToken({ ...firstLink, version: again.linkVersion });
    expect((await as(s.tenantId, (tx) => loadFormSession(tx, readFormLinkToken(token)!)))?.state).toBe(
      "ready",
    );
    // Sans signature demandée : rempli sans signature.
    await as(s.tenantId, (tx) =>
      submitForm(tx, store, readFormLinkToken(token)!, {
        answers: {},
        signature: null,
        consent: true,
        ipAddress: null,
        userAgent: null,
      }),
    );

    const noEmail = await book(s, s.other.id, "15:00", null);
    expect(await errorCode(request(true, noEmail.appointmentId, noEmail.customerId))).toBe("form_no_email");
    // « Remplir sur place » : créé sans envoi.
    const onSite = await request(false, noEmail.appointmentId, noEmail.customerId);
    expect(onSite.sentAt).toBeNull();

    const starter = await setup("starter");
    expect(
      await errorCode(
        as(starter.tenantId, (tx) =>
          saveTemplate(tx, starter.tenantId, {
            kind: "form",
            title: "Fiche",
            fields,
            requireSignature: true,
          }),
        ),
      ),
    ).toBe("feature_unavailable");
  });

  it("un formulaire d'une autre entreprise est introuvable", async () => {
    const a = await setup();
    const b = await setup();
    const template = await as(a.tenantId, (tx) =>
      saveTemplate(tx, a.tenantId, { kind: "form", title: "Fiche", fields, requireSignature: true }),
    );
    const booked = await book(a, a.other.id, "16:00");
    const response = await as(a.tenantId, (tx) =>
      requestForm(tx, a.tenantId, {
        templateId: template.id,
        customerId: booked.customerId,
        appointmentId: booked.appointmentId,
        send: false,
        userId: null,
      }),
    );
    const foreign = {
      tenantId: b.tenantId,
      businessId: b.businessId,
      responseId: response.id,
      version: response.linkVersion,
    };
    expect(await as(b.tenantId, (tx) => loadFormSession(tx, foreign))).toBeNull();
    expect(
      await errorCode(
        as(b.tenantId, (tx) =>
          requestForm(tx, b.tenantId, {
            templateId: template.id,
            customerId: booked.customerId,
            appointmentId: null,
            send: false,
            userId: null,
          }),
        ),
      ),
    ).toBe("not_found");
  });
});
