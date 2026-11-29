import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { z } from "zod";
import { FORM_MAX_FIELDS, FORM_MAX_OPTIONS, FORM_MIN_LEAD_MINUTES } from "@/config/documents";
import { declareBusiness } from "@/db/access";
import type { Transaction } from "@/db/client";
import {
  appointmentItems,
  appointments,
  businesses,
  customers,
  formResponses,
  formTemplates,
  services,
  tenants,
  type FormField,
  type FormSnapshot,
} from "@/db/schema";
import { getTranslator, resolveLocale } from "@/i18n/translator";
import { buildFormPdf } from "@/lib/documents/form-pdf";
import type { FormLink } from "@/lib/documents/form-link";
import type { FileStorage } from "@/lib/storage/types";
import { AppError } from "@/modules/errors";
import { queueMessage } from "@/modules/messages/queue";
import { assertFeature, getTenantPlan } from "@/modules/quotas";
import { defaultCategoryId } from "./categories";
import { logDocumentEvent, storeGeneratedDocument } from "./documents";

/**
 * Formulaires et décharges : la gérante crée des modèles (questions, signature,
 * prestations concernées) ; la cliente reçoit un lien quand elle réserve une
 * de ces prestations (ou quand la gérante l'envoie), le remplit et signe sur
 * son téléphone ; le PDF signé est rangé dans Documents, sur sa fiche.
 */

const UUID = z.uuid();

// ─── Modèles ──────────────────────────────────────────────────────────────────

const fieldInput = z
  .object({
    id: z.string().regex(/^[a-z0-9-]{1,40}$/i),
    type: z.enum(["text", "textarea", "checkbox", "date", "choice"]),
    label: z.string().trim().min(1).max(300),
    required: z.boolean().default(false),
    options: z.array(z.string().trim().min(1).max(100)).max(FORM_MAX_OPTIONS).default([]),
  })
  .refine((field) => field.type !== "choice" || field.options.length >= 2, { path: ["options"] });

export const templateInput = z.object({
  id: UUID.nullable().default(null),
  kind: z.enum(["form", "waiver"]),
  title: z.string().trim().min(1).max(120),
  intro: z.string().trim().max(5000).default(""),
  fields: z.array(fieldInput).max(FORM_MAX_FIELDS),
  requireSignature: z.boolean().default(true),
  serviceIds: z.array(UUID).max(200).default([]),
  isActive: z.boolean().default(true),
});

/** Crée ou modifie un modèle. Les formulaires déjà envoyés gardent leur contenu. */
export async function saveTemplate(tx: Transaction, tenantId: string, raw: z.input<typeof templateInput>) {
  const input = templateInput.parse(raw);
  await assertFeature(tx, tenantId, "documentForms");
  if (input.fields.length === 0 && !input.requireSignature) throw new AppError("form_empty", "fields");
  if (new Set(input.fields.map((field) => field.id)).size !== input.fields.length)
    throw new AppError("invalid", "fields");
  const serviceIds = [...new Set(input.serviceIds)];
  if (serviceIds.length > 0) {
    const found = await tx
      .select({ id: services.id })
      .from(services)
      .where(and(eq(services.tenantId, tenantId), inArray(services.id, serviceIds)));
    if (found.length !== serviceIds.length) throw new AppError("invalid", "serviceIds");
  }
  const fields: FormField[] = input.fields.map((field) => ({
    id: field.id,
    type: field.type,
    label: field.label,
    required: field.required,
    ...(field.type === "choice" ? { options: field.options } : {}),
  }));
  const values = {
    kind: input.kind,
    title: input.title,
    intro: input.intro,
    fields,
    requireSignature: input.requireSignature,
    serviceIds,
    isActive: input.isActive,
  };
  if (!input.id) {
    const [created] = await tx
      .insert(formTemplates)
      .values({ tenantId, ...values })
      .returning({ id: formTemplates.id });
    return created;
  }
  const [current] = await tx
    .select({ isActive: formTemplates.isActive })
    .from(formTemplates)
    .where(and(eq(formTemplates.id, input.id), eq(formTemplates.tenantId, tenantId)));
  if (!current) throw new AppError("not_found");
  await tx
    .update(formTemplates)
    // Réactivé : seules les réservations suivantes reçoivent le formulaire.
    .set({ ...values, ...(input.isActive && !current.isActive ? { activeSince: new Date() } : {}) })
    .where(and(eq(formTemplates.id, input.id), eq(formTemplates.tenantId, tenantId)));
  return { id: input.id };
}

export async function deleteTemplate(tx: Transaction, tenantId: string, templateId: string) {
  const [deleted] = await tx
    .delete(formTemplates)
    .where(and(eq(formTemplates.id, templateId), eq(formTemplates.tenantId, tenantId)))
    .returning({ id: formTemplates.id });
  if (!deleted) throw new AppError("not_found");
}

export async function listTemplates(tx: Transaction, tenantId: string) {
  return tx
    .select({
      id: formTemplates.id,
      kind: formTemplates.kind,
      title: formTemplates.title,
      isActive: formTemplates.isActive,
      serviceIds: formTemplates.serviceIds,
      fieldCount: sql<number>`jsonb_array_length(${formTemplates.fields})::int`,
      completed: sql<number>`(SELECT count(*)::int FROM form_responses r WHERE r.template_id = "form_templates"."id" AND r.status = 'completed')`,
      pending: sql<number>`(SELECT count(*)::int FROM form_responses r WHERE r.template_id = "form_templates"."id" AND r.status = 'pending')`,
    })
    .from(formTemplates)
    .where(eq(formTemplates.tenantId, tenantId))
    .orderBy(asc(formTemplates.title));
}

export async function getTemplate(tx: Transaction, tenantId: string, templateId: string) {
  if (!UUID.safeParse(templateId).success) return null;
  const [row] = await tx
    .select()
    .from(formTemplates)
    .where(and(eq(formTemplates.id, templateId), eq(formTemplates.tenantId, tenantId)));
  return row ?? null;
}

// ─── Envoi ────────────────────────────────────────────────────────────────────

function snapshotOf(template: typeof formTemplates.$inferSelect): FormSnapshot {
  return {
    title: template.title,
    intro: template.intro,
    fields: template.fields,
    requireSignature: template.requireSignature,
    kind: template.kind === "waiver" ? "waiver" : "form",
  };
}

/**
 * Formulaire à remplir par une cliente (pour un rendez-vous ou non) ; envoyé
 * par e-mail si demandé et si son adresse est connue. « Remplir sur place » :
 * créé sans envoi, ouvert sur la tablette du salon.
 */
export async function requestForm(
  tx: Transaction,
  tenantId: string,
  input: {
    templateId: string;
    customerId: string;
    appointmentId: string | null;
    send: boolean;
    userId: string | null;
  },
  now = new Date(),
) {
  await assertFeature(tx, tenantId, "documentForms");
  const template = await getTemplate(tx, tenantId, input.templateId);
  if (!template) throw new AppError("not_found", "templateId");
  const [customer] = await tx
    .select({ id: customers.id, email: customers.email })
    .from(customers)
    .where(and(eq(customers.id, input.customerId), eq(customers.tenantId, tenantId)));
  if (!customer) throw new AppError("not_found", "customerId");
  if (input.send && !customer.email) throw new AppError("form_no_email");
  if (input.appointmentId) {
    const [appointment] = await tx
      .select({ customerId: appointments.customerId })
      .from(appointments)
      .where(and(eq(appointments.id, input.appointmentId), eq(appointments.tenantId, tenantId)));
    if (!appointment || appointment.customerId !== customer.id)
      throw new AppError("not_found", "appointmentId");
    // Déjà envoyé pour ce rendez-vous : on renvoie le même (nouveau lien), sans doublon.
    const [existing] = await tx
      .select()
      .from(formResponses)
      .where(
        and(eq(formResponses.templateId, template.id), eq(formResponses.appointmentId, input.appointmentId)),
      );
    if (existing) {
      if (existing.status === "completed") throw new AppError("form_already_completed");
      const [renewed] = await tx
        .update(formResponses)
        .set({ status: "pending", linkVersion: existing.linkVersion + 1, snapshot: snapshotOf(template) })
        .where(eq(formResponses.id, existing.id))
        .returning();
      if (input.send) await sendRequest(tx, tenantId, renewed, now);
      return renewed;
    }
  }
  const [created] = await tx
    .insert(formResponses)
    .values({
      tenantId,
      businessId: template.businessId,
      templateId: template.id,
      customerId: customer.id,
      appointmentId: input.appointmentId,
      snapshot: snapshotOf(template),
      createdByUserId: input.userId,
    })
    .returning();
  if (input.send) await sendRequest(tx, tenantId, created, now);
  return created;
}

async function sendRequest(
  tx: Transaction,
  tenantId: string,
  response: typeof formResponses.$inferSelect,
  now: Date,
) {
  const [tenant] = await tx
    .select({ locale: tenants.defaultLocale })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  await queueMessage(tx, {
    tenantId,
    businessId: response.businessId,
    template: "customer.form_request",
    locale: tenant?.locale ?? "fr",
    data: { responseId: response.id, version: response.linkVersion },
    dedupeKey: `customer.form_request:${response.id}:${response.linkVersion}`,
  });
  await tx.update(formResponses).set({ sentAt: now }).where(eq(formResponses.id, response.id));
}

/** Formulaire annulé : son lien ne marche plus. */
export async function cancelForm(tx: Transaction, tenantId: string, responseId: string) {
  const [row] = await tx
    .update(formResponses)
    .set({ status: "cancelled", linkVersion: sql`${formResponses.linkVersion} + 1` })
    .where(
      and(
        eq(formResponses.id, responseId),
        eq(formResponses.tenantId, tenantId),
        eq(formResponses.status, "pending"),
      ),
    )
    .returning({ id: formResponses.id });
  if (!row) throw new AppError("not_found");
}

/**
 * Envoi automatique (tâche planifiée) : pour chaque rendez-vous confirmé, à
 * venir, réservé depuis l'activation d'un modèle qui vise une de ses
 * prestations, le formulaire part une fois, si la cliente a un e-mail.
 */
export async function processFormRequests(tx: Transaction, now = new Date(), limit = 200) {
  const earliest = new Date(now.getTime() + FORM_MIN_LEAD_MINUTES * 60 * 1000);
  const due = await tx
    .selectDistinct({
      tenantId: appointments.tenantId,
      businessId: appointments.businessId,
      appointmentId: appointments.id,
      customerId: appointments.customerId,
      templateId: formTemplates.id,
    })
    .from(appointments)
    .innerJoin(appointmentItems, eq(appointmentItems.appointmentId, appointments.id))
    .innerJoin(
      formTemplates,
      and(
        eq(formTemplates.businessId, appointments.businessId),
        eq(formTemplates.isActive, true),
        sql`${appointmentItems.serviceId} = ANY(${formTemplates.serviceIds})`,
      ),
    )
    .innerJoin(customers, eq(customers.id, appointments.customerId))
    .where(
      and(
        eq(appointments.status, "confirmed"),
        gt(appointments.startsAt, earliest),
        sql`${appointments.createdAt} >= ${formTemplates.activeSince}`,
        sql`${customers.email} IS NOT NULL`,
        sql`NOT EXISTS (SELECT 1 FROM form_responses r WHERE r.template_id = ${formTemplates.id} AND r.appointment_id = ${appointments.id})`,
      ),
    )
    .limit(limit);
  const plans = new Map<string, boolean>();
  let sent = 0;
  for (const job of due) {
    if (!plans.has(job.tenantId))
      plans.set(job.tenantId, Boolean((await getTenantPlan(tx, job.tenantId)).features.documentForms));
    if (!plans.get(job.tenantId)) continue;
    try {
      await tx.transaction(async (inner) => {
        await declareBusiness(inner, job.businessId);
        await requestForm(
          inner,
          job.tenantId,
          {
            templateId: job.templateId,
            customerId: job.customerId,
            appointmentId: job.appointmentId,
            send: true,
            userId: null,
          },
          now,
        );
      });
      sent += 1;
    } catch (error) {
      console.error("[formulaires] envoi automatique", job.appointmentId, error);
    }
  }
  await declareBusiness(tx, null);
  return sent;
}

/** Formulaires d'un rendez-vous ou d'une fiche cliente (suivi dans l'espace gérante). */
export async function responsesOf(
  tx: Transaction,
  tenantId: string,
  target: { appointmentId?: string; customerId?: string; templateId?: string },
) {
  const filters = [eq(formResponses.tenantId, tenantId)];
  if (target.appointmentId) filters.push(eq(formResponses.appointmentId, target.appointmentId));
  if (target.customerId) filters.push(eq(formResponses.customerId, target.customerId));
  if (target.templateId) filters.push(eq(formResponses.templateId, target.templateId));
  return tx
    .select({
      id: formResponses.id,
      businessId: formResponses.businessId,
      templateId: formResponses.templateId,
      title: sql<string>`${formResponses.snapshot}->>'title'`,
      status: formResponses.status,
      linkVersion: formResponses.linkVersion,
      sentAt: formResponses.sentAt,
      completedAt: formResponses.completedAt,
      documentId: formResponses.documentId,
      createdAt: formResponses.createdAt,
      customerFirstName: customers.firstName,
      customerLastName: customers.lastName,
      appointmentId: formResponses.appointmentId,
    })
    .from(formResponses)
    .innerJoin(customers, eq(customers.id, formResponses.customerId))
    .where(and(...filters))
    .orderBy(desc(formResponses.createdAt))
    .limit(100);
}

/** Modèles qui peuvent être envoyés (actifs), pour le choix sur un rendez-vous. */
export async function activeTemplates(tx: Transaction, tenantId: string) {
  return tx
    .select({ id: formTemplates.id, title: formTemplates.title, serviceIds: formTemplates.serviceIds })
    .from(formTemplates)
    .where(and(eq(formTemplates.tenantId, tenantId), eq(formTemplates.isActive, true)))
    .orderBy(asc(formTemplates.title));
}

// ─── Côté cliente ─────────────────────────────────────────────────────────────

/** Formulaire ouvert par son lien : à remplir, déjà rempli, ou plus disponible. */
export async function loadFormSession(tx: Transaction, link: FormLink) {
  const [row] = await tx
    .select({
      response: formResponses,
      business: businesses.name,
      firstName: customers.firstName,
      lastName: customers.lastName,
      startsAt: appointments.startsAt,
      timezone: tenants.timezone,
    })
    .from(formResponses)
    .innerJoin(businesses, eq(businesses.id, formResponses.businessId))
    .innerJoin(customers, eq(customers.id, formResponses.customerId))
    .innerJoin(tenants, eq(tenants.id, formResponses.tenantId))
    .leftJoin(appointments, eq(appointments.id, formResponses.appointmentId))
    .where(
      and(
        eq(formResponses.id, link.responseId),
        eq(formResponses.tenantId, link.tenantId),
        eq(formResponses.businessId, link.businessId),
      ),
    );
  if (!row) return null;
  const { response } = row;
  const state: "ready" | "completed" | "closed" =
    response.status === "completed"
      ? "completed"
      : response.status !== "pending" || response.linkVersion !== link.version
        ? "closed"
        : "ready";
  return {
    ...row,
    customerName: [row.firstName, row.lastName].filter(Boolean).join(" "),
    state,
  };
}

export const answersInput = z.record(z.string(), z.union([z.string().max(5000), z.boolean()]));

/** Réponses vérifiées : champs obligatoires remplis, choix parmi ceux proposés, dates valides. */
function checkedAnswers(fields: FormField[], raw: unknown) {
  const answers = answersInput.parse(raw ?? {});
  const clean: Record<string, string | boolean> = {};
  for (const field of fields) {
    const value = answers[field.id];
    if (field.type === "checkbox") {
      const checked = value === true;
      if (field.required && !checked) throw new AppError("form_incomplete", field.id);
      clean[field.id] = checked;
      continue;
    }
    const text = typeof value === "string" ? value.trim() : "";
    if (!text) {
      if (field.required) throw new AppError("form_incomplete", field.id);
      clean[field.id] = "";
      continue;
    }
    if (field.type === "choice" && !(field.options ?? []).includes(text))
      throw new AppError("invalid", field.id);
    if (field.type === "date" && (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(text))))
      throw new AppError("invalid", field.id);
    if (field.type === "text" && text.length > 300) throw new AppError("invalid", field.id);
    clean[field.id] = text;
  }
  return clean;
}

/**
 * Formulaire rempli et signé par la cliente : PDF (réponses, signature, piste
 * d'audit) rangé dans Documents sur sa fiche, verrouillé.
 */
export async function submitForm(
  tx: Transaction,
  store: FileStorage,
  link: FormLink,
  input: {
    answers: unknown;
    /** Signature (PNG en base64), si le modèle la demande. */
    signature: string | null;
    consent: boolean;
    ipAddress: string | null;
    userAgent: string | null;
  },
  now = new Date(),
) {
  const session = await loadFormSession(tx, link);
  if (!session || session.state === "closed") throw new AppError("form_closed");
  if (session.state === "completed") throw new AppError("form_already_completed");
  const { response } = session;
  const snapshot = response.snapshot;
  // Deux envois simultanés : un seul document.
  const [locked] = await tx
    .select({ status: formResponses.status })
    .from(formResponses)
    .where(eq(formResponses.id, response.id))
    .for("update");
  if (locked?.status !== "pending") throw new AppError("form_already_completed");
  const answers = checkedAnswers(snapshot.fields, input.answers);
  if (!input.consent) throw new AppError("form_consent_missing", "consent");
  let signature: Uint8Array | null = null;
  if (snapshot.requireSignature) {
    const bytes = Buffer.from(String(input.signature ?? ""), "base64");
    // PNG attendu, de taille raisonnable.
    if (bytes.length < 100 || bytes.length > 1_000_000 || bytes.subarray(1, 4).toString() !== "PNG")
      throw new AppError("form_signature_missing", "signature");
    signature = new Uint8Array(bytes);
  }
  const [tenant] = await tx
    .select({ locale: tenants.defaultLocale, timezone: tenants.timezone })
    .from(tenants)
    .where(eq(tenants.id, link.tenantId));
  const locale = resolveLocale(tenant?.locale);
  const t = await getTranslator(locale);
  const when = (value: Date) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: "long",
      timeStyle: "short",
      timeZone: tenant?.timezone,
    }).format(value);
  const dateOnly = (value: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
      new Date(`${value}T00:00:00Z`),
    );
  const body = await buildFormPdf({
    business: session.business,
    title: snapshot.title,
    meta: [
      t("forms.pdf.customer", { name: session.customerName }),
      ...(session.startsAt ? [t("forms.pdf.appointment", { date: when(session.startsAt) })] : []),
      t("forms.pdf.completed", { date: when(now) }),
    ],
    intro: snapshot.intro,
    answers: snapshot.fields.map((field) => {
      const value = answers[field.id];
      return {
        label: field.label,
        value:
          field.type === "checkbox"
            ? t(value ? "forms.pdf.yes" : "forms.pdf.no")
            : value
              ? field.type === "date"
                ? dateOnly(String(value))
                : String(value)
              : t("forms.pdf.empty"),
      };
    }),
    signature: signature
      ? {
          heading: t("forms.pdf.signature"),
          image: signature,
          caption: t("forms.pdf.signedBy", { name: session.customerName, date: when(now) }),
        }
      : null,
    audit: {
      heading: t("forms.pdf.audit"),
      lines: [
        t("forms.pdf.consent"),
        t("forms.pdf.ip", { value: input.ipAddress ?? "—" }),
        t("forms.pdf.device", { value: (input.userAgent ?? "—").slice(0, 200) }),
        t("forms.pdf.reference", { value: response.id }),
      ],
    },
  });
  const document = await storeGeneratedDocument(tx, store, link.tenantId, {
    body,
    pageCount: (await PDFDocument.load(body)).getPageCount(),
    title: t("forms.documentTitle", { title: snapshot.title, name: session.customerName }),
    categoryId: await defaultCategoryId(
      tx,
      link.tenantId,
      locale,
      snapshot.kind === "waiver" ? "waivers" : "customerForms",
    ),
    customerId: response.customerId,
    userId: null,
    lockReason: "signed_form",
    details: { form: snapshot.title },
  });
  await tx
    .update(formResponses)
    .set({
      status: "completed",
      answers,
      completedAt: now,
      ipAddress: input.ipAddress?.slice(0, 64) ?? null,
      userAgent: input.userAgent?.slice(0, 300) ?? null,
      documentId: document.id,
    })
    .where(eq(formResponses.id, response.id));
  await logDocumentEvent(tx, link.tenantId, {
    documentId: document.id,
    title: snapshot.title,
    action: "form_completed",
    userId: null,
  });
  return { documentId: document.id };
}
