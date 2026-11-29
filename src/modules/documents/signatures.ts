import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { SIGNATURE_DEFAULT_DAYS, SIGNATURE_REMINDER_DAYS, SIGNATURE_MAX_REMINDERS } from "@/config/documents";
import type { Transaction } from "@/db/client";
import {
  businesses,
  documents,
  documentVersions,
  signatureRequests,
  signatureSigners,
  tenants,
} from "@/db/schema";
import { prepareAssetImage } from "@/lib/documents/assets";
import { buildSignedPdf, type Certificate } from "@/lib/documents/certificate";
import { decryptDocument, encryptDocument, sha256 } from "@/lib/documents/crypto";
import type { SignerLink } from "@/lib/documents/signer-link";
import type { FileStorage } from "@/lib/storage/types";
import { AppError } from "@/modules/errors";
import { queueMessage } from "@/modules/messages/queue";
import { assertFeature, getTenantPlan } from "@/modules/quotas";
import { assetImageError } from "./assets";
import { addDocumentVersion, lockDocument, logDocumentEvent, readDocumentFile } from "./documents";

/**
 * Signature d'un document par des personnes extérieures (clientes,
 * partenaires), sans compte : chacune reçoit un lien signé par e-mail, lit
 * le document, accepte de le signer et signe (dessin ou nom tapé). Quand
 * toutes ont signé, la version signée (signatures + certificat d'audit) est
 * enregistrée et le document est verrouillé.
 */

/** Traduction des textes du certificat (fournie par l'appelant). */
export type Translate = (key: string, values?: Record<string, string | number>) => string;

const signerInput = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.email().trim().toLowerCase().max(254),
  customerId: z.uuid().nullable().default(null),
  page: z.number().int().min(1).max(5000),
  x: z.number().finite().min(-100).max(5000),
  y: z.number().finite().min(-100).max(5000),
  width: z.number().finite().min(20).max(1000),
  height: z.number().finite().min(10).max(1000),
});

export const requestInput = z.object({
  documentId: z.uuid(),
  signers: z.array(signerInput).min(1).max(10),
  sequential: z.boolean().default(false),
  message: z.string().trim().max(1000).default(""),
  expiresInDays: z.number().int().min(1).max(90).default(SIGNATURE_DEFAULT_DAYS),
});

/** Demande en cours sur ce document (pas de modification pendant la signature). */
export async function pendingRequestOf(tx: Transaction, tenantId: string, documentId: string) {
  const [row] = await tx
    .select({ id: signatureRequests.id })
    .from(signatureRequests)
    .where(
      and(
        eq(signatureRequests.tenantId, tenantId),
        eq(signatureRequests.documentId, documentId),
        eq(signatureRequests.status, "pending"),
      ),
    );
  return row ?? null;
}

async function inviteSigner(
  tx: Transaction,
  tenantId: string,
  signer: { id: string; businessId: string; remindersSent: number },
  input: { reminder: boolean; now: Date },
) {
  await queueMessage(tx, {
    tenantId,
    businessId: signer.businessId,
    template: "signer.request",
    data: { signerId: signer.id, reminder: input.reminder },
    dedupeKey: `signer.request:${signer.id}:${input.reminder ? signer.remindersSent + 1 : 0}`,
  });
  await tx
    .update(signatureSigners)
    .set(
      input.reminder
        ? { remindersSent: signer.remindersSent + 1, lastRemindedAt: input.now }
        : { notifiedAt: input.now },
    )
    .where(eq(signatureSigners.id, signer.id));
}

/** Premier jour du mois (UTC) : les demandes du pack se comptent par mois. */
function monthStart(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export async function createSignatureRequest(
  tx: Transaction,
  tenantId: string,
  raw: z.input<typeof requestInput> & { userId: string | null; now?: Date },
) {
  const input = requestInput.parse(raw);
  const now = raw.now ?? new Date();
  await assertFeature(tx, tenantId, "documents");
  const [document] = await tx
    .select()
    .from(documents)
    .where(and(eq(documents.id, input.documentId), eq(documents.tenantId, tenantId)));
  if (!document || document.deletedAt || !document.currentVersionId) throw new AppError("not_found");
  if (document.lockedAt) throw new AppError("document_locked");
  // PDF protégé : la version signée ne pourrait pas être produite.
  if (document.encrypted) throw new AppError("document_protected");
  if (await pendingRequestOf(tx, tenantId, document.id)) throw new AppError("document_signing");
  const emails = input.signers.map((signer) => signer.email);
  if (new Set(emails).size !== emails.length) throw new AppError("signer_duplicate", "signers");

  // Limite du pack : demandes du mois, pour tout le site.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`signatures:${tenantId}`}))`);
  const { limits } = await getTenantPlan(tx, tenantId);
  const max = limits.signatureRequestsPerMonth;
  if (max !== null && max !== undefined) {
    const rows = await tx.execute<{ value: number }>(
      sql`SELECT app_signature_requests_since(${tenantId}::uuid, ${monthStart(now).toISOString()}::timestamptz) AS value`,
    );
    if (Number(rows[0]?.value ?? 0) >= max) throw new AppError("signature_quota_reached");
  }

  const [version] = await tx
    .select({ sha256: documentVersions.sha256, pageCount: documents.pageCount })
    .from(documentVersions)
    .innerJoin(documents, eq(documents.id, documentVersions.documentId))
    .where(eq(documentVersions.id, document.currentVersionId));
  if (!version) throw new AppError("not_found");
  const pages = version.pageCount ?? 1;
  const requestId = randomUUID();
  await tx.insert(signatureRequests).values({
    id: requestId,
    tenantId,
    documentId: document.id,
    sourceVersionId: document.currentVersionId,
    sourceSha256: version.sha256,
    sequential: input.sequential,
    message: input.message || null,
    expiresAt: new Date(now.getTime() + input.expiresInDays * 24 * 60 * 60 * 1000),
    createdByUserId: raw.userId,
  });
  const signers = await tx
    .insert(signatureSigners)
    .values(
      input.signers.map((signer, index) => ({
        tenantId,
        requestId,
        position: index + 1,
        name: signer.name,
        email: signer.email,
        customerId: signer.customerId,
        page: Math.min(signer.page, pages),
        x: Math.round(signer.x),
        y: Math.round(signer.y),
        width: Math.round(signer.width),
        height: Math.round(signer.height),
      })),
    )
    .returning();
  // Tour par tour : seule la première personne est invitée ; sinon toutes.
  for (const signer of input.sequential ? signers.slice(0, 1) : signers)
    await inviteSigner(tx, tenantId, signer, { reminder: false, now });
  await logDocumentEvent(tx, tenantId, {
    documentId: document.id,
    title: document.title,
    action: "signature_requested",
    userId: raw.userId,
    details: { signers: signers.length },
  });
  return { id: requestId };
}

/** Demandes d'un document (fiche du document), les plus récentes d'abord. */
export async function signatureRequestsOf(tx: Transaction, tenantId: string, documentId: string) {
  const requests = await tx
    .select()
    .from(signatureRequests)
    .where(and(eq(signatureRequests.tenantId, tenantId), eq(signatureRequests.documentId, documentId)))
    .orderBy(desc(signatureRequests.createdAt));
  if (requests.length === 0) return [];
  const signers = await tx
    .select()
    .from(signatureSigners)
    .where(
      inArray(
        signatureSigners.requestId,
        requests.map((request) => request.id),
      ),
    )
    .orderBy(asc(signatureSigners.position));
  return requests.map((request) => ({
    ...request,
    signers: signers.filter((signer) => signer.requestId === request.id),
  }));
}

/** Personnes dont c'est le tour (toutes celles en attente, ou la première en attente si tour par tour). */
function currentSigners<T extends { status: string; position: number }>(sequential: boolean, signers: T[]) {
  const waiting = signers
    .filter((signer) => signer.status === "pending")
    .sort((a, b) => a.position - b.position);
  return sequential ? waiting.slice(0, 1) : waiting;
}

async function requestWithSigners(tx: Transaction, tenantId: string, requestId: string) {
  const [request] = await tx
    .select()
    .from(signatureRequests)
    .where(and(eq(signatureRequests.id, requestId), eq(signatureRequests.tenantId, tenantId)));
  if (!request) throw new AppError("not_found");
  const signers = await tx
    .select()
    .from(signatureSigners)
    .where(eq(signatureSigners.requestId, request.id))
    .orderBy(asc(signatureSigners.position));
  return { request, signers };
}

/** Annulation : les liens envoyés ne fonctionnent plus. */
export async function cancelSignatureRequest(
  tx: Transaction,
  tenantId: string,
  input: { requestId: string; userId: string | null },
) {
  const { request, signers } = await requestWithSigners(tx, tenantId, input.requestId);
  if (request.status !== "pending") throw new AppError("not_found");
  await tx.update(signatureRequests).set({ status: "cancelled" }).where(eq(signatureRequests.id, request.id));
  for (const signer of signers)
    await tx
      .update(signatureSigners)
      .set({ linkVersion: signer.linkVersion + 1 })
      .where(eq(signatureSigners.id, signer.id));
  const [document] = await tx
    .select({ title: documents.title })
    .from(documents)
    .where(eq(documents.id, request.documentId));
  await logDocumentEvent(tx, tenantId, {
    documentId: request.documentId,
    title: document?.title ?? "",
    action: "signature_cancelled",
    userId: input.userId,
  });
}

/** Relance à la demande de la gérante : e-mail renvoyé aux personnes dont c'est le tour. */
export async function remindSigners(
  tx: Transaction,
  tenantId: string,
  input: { requestId: string; now?: Date },
) {
  const { request, signers } = await requestWithSigners(tx, tenantId, input.requestId);
  if (request.status !== "pending") throw new AppError("not_found");
  const now = input.now ?? new Date();
  const targets = currentSigners(request.sequential, signers);
  for (const signer of targets) await inviteSigner(tx, tenantId, signer, { reminder: true, now });
  return targets.length;
}

/**
 * Page de signature : la personne, la demande et le document, d'après le
 * lien. Lien périmé, demande terminée ou pas encore son tour : indiqué.
 */
export async function loadSigningSession(tx: Transaction, link: SignerLink, now = new Date()) {
  const [row] = await tx
    .select({ signer: signatureSigners, request: signatureRequests })
    .from(signatureSigners)
    .innerJoin(signatureRequests, eq(signatureRequests.id, signatureSigners.requestId))
    .where(and(eq(signatureSigners.id, link.signerId), eq(signatureSigners.tenantId, link.tenantId)));
  if (!row || row.signer.linkVersion !== link.version) return null;
  const [context] = await tx
    .select({
      title: documents.title,
      businessName: businesses.name,
      tenantName: tenants.name,
      timezone: tenants.timezone,
      locale: tenants.defaultLocale,
    })
    .from(documents)
    .innerJoin(businesses, eq(businesses.id, documents.businessId))
    .innerJoin(tenants, eq(tenants.id, documents.tenantId))
    .where(eq(documents.id, row.request.documentId));
  if (!context) return null;
  const signers = await tx
    .select()
    .from(signatureSigners)
    .where(eq(signatureSigners.requestId, row.request.id))
    .orderBy(asc(signatureSigners.position));
  const expired = row.request.status === "pending" && row.request.expiresAt < now;
  const turn = currentSigners(row.request.sequential, signers).some((signer) => signer.id === row.signer.id);
  const state =
    row.signer.status === "signed"
      ? ("signed" as const)
      : row.signer.status === "declined"
        ? ("declined" as const)
        : row.request.status !== "pending" || expired
          ? ("closed" as const)
          : turn
            ? ("ready" as const)
            : ("waiting" as const);
  return { ...row, signers, context, state };
}

export async function recordSignerView(tx: Transaction, signerId: string, now = new Date()) {
  await tx
    .update(signatureSigners)
    .set({ viewedAt: now })
    .where(and(eq(signatureSigners.id, signerId), sql`${signatureSigners.viewedAt} is null`));
}

export const signInput = z.object({
  /** Image PNG de la signature (dessinée, ou nom tapé), en base64. */
  image: z.string().min(10).max(2_000_000),
  method: z.enum(["drawn", "typed"]),
  consent: z.literal(true),
});

/** Signature par la personne du lien ; si c'était la dernière, la version signée est créée. */
export async function signAsSigner(
  tx: Transaction,
  store: FileStorage,
  link: SignerLink,
  raw: z.input<typeof signInput> & {
    ipAddress: string | null;
    userAgent: string | null;
    now?: Date;
    translate: Translate;
  },
) {
  const parsed = signInput.safeParse(raw);
  if (!parsed.success) throw new AppError("invalid");
  const input = parsed.data;
  const now = raw.now ?? new Date();
  // Une seule signature à la fois sur la demande (deux personnes qui signent ensemble).
  const session = await loadSigningSession(tx, link, now);
  if (!session) throw new AppError("not_found");
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`signature:${session.request.id}`}))`);
  const fresh = await loadSigningSession(tx, link, now);
  if (!fresh || fresh.state !== "ready") throw new AppError("signature_closed");
  const image = await prepareAssetImage(new Uint8Array(Buffer.from(input.image, "base64")), {
    removeBackground: false,
  }).catch(assetImageError);
  const sealed = encryptDocument(image.body);
  const storageKey = `documents/${link.tenantId}/signatures/${fresh.signer.id}.bin`;
  await store.put(storageKey, sealed.body, "application/octet-stream");
  await tx
    .update(signatureSigners)
    .set({
      status: "signed",
      signedAt: now,
      ipAddress: raw.ipAddress?.slice(0, 64) ?? null,
      userAgent: raw.userAgent?.slice(0, 300) ?? null,
      method: input.method,
      signatureKey: storageKey,
      signatureKeyId: sealed.keyId,
    })
    .where(eq(signatureSigners.id, fresh.signer.id));
  await logDocumentEvent(tx, link.tenantId, {
    documentId: fresh.request.documentId,
    title: fresh.context.title,
    action: "signer_signed",
    userId: null,
    details: { signer: fresh.signer.name },
  });
  const signers = fresh.signers.map((signer) =>
    signer.id === fresh.signer.id ? { ...signer, status: "signed" as const, signedAt: now } : signer,
  );
  const next = currentSigners(fresh.request.sequential, signers);
  if (next.length > 0) {
    // Tour par tour : la personne suivante est invitée.
    if (fresh.request.sequential)
      for (const signer of next) await inviteSigner(tx, link.tenantId, signer, { reminder: false, now });
    return { completed: false };
  }
  await completeRequest(tx, store, link.tenantId, fresh.request.id, { now, translate: raw.translate });
  return { completed: true };
}

export async function declineAsSigner(
  tx: Transaction,
  link: SignerLink,
  raw: { reason: string; now?: Date },
) {
  const now = raw.now ?? new Date();
  const session = await loadSigningSession(tx, link, now);
  if (!session || session.state !== "ready") throw new AppError("signature_closed");
  const reason = raw.reason.trim().slice(0, 500) || null;
  await tx
    .update(signatureSigners)
    .set({ status: "declined", declinedAt: now, declineReason: reason })
    .where(eq(signatureSigners.id, session.signer.id));
  await tx
    .update(signatureRequests)
    .set({ status: "declined" })
    .where(eq(signatureRequests.id, session.request.id));
  await logDocumentEvent(tx, link.tenantId, {
    documentId: session.request.documentId,
    title: session.context.title,
    action: "signer_declined",
    userId: null,
    details: { signer: session.signer.name },
  });
  await queueMessage(tx, {
    tenantId: link.tenantId,
    businessId: session.request.businessId,
    template: "manager.signature_declined",
    data: { requestId: session.request.id, signerId: session.signer.id },
    dedupeKey: `manager.signature_declined:${session.request.id}`,
  });
}

/**
 * Toutes ont signé : signatures posées sur la version envoyée, certificat
 * ajouté, nouvelle version, document verrouillé ; la gérante et les
 * personnes sont prévenues.
 */
async function completeRequest(
  tx: Transaction,
  store: FileStorage,
  tenantId: string,
  requestId: string,
  input: { now: Date; translate: Translate },
) {
  const { request, signers } = await requestWithSigners(tx, tenantId, requestId);
  const [document] = await tx.select().from(documents).where(eq(documents.id, request.documentId));
  const [context] = await tx
    .select({ timezone: tenants.timezone, locale: tenants.defaultLocale, businessName: businesses.name })
    .from(tenants)
    .innerJoin(businesses, eq(businesses.id, request.businessId))
    .where(eq(tenants.id, tenantId));
  if (!document || !context) throw new AppError("not_found");
  const source = await readDocumentFile(tx, store, tenantId, request.sourceVersionId);
  if (!source) throw new AppError("not_found");
  const t = input.translate;
  const when = (date: Date | null) =>
    date
      ? new Intl.DateTimeFormat(context.locale, {
          dateStyle: "long",
          timeStyle: "medium",
          timeZone: context.timezone,
        }).format(date) + ` (${date.toISOString()})`
      : "—";
  const fields = [];
  for (const signer of signers) {
    if (!signer.signatureKey || !signer.signatureKeyId) throw new AppError("not_found");
    const stored = await store.get(signer.signatureKey);
    if (!stored) throw new AppError("not_found");
    fields.push({
      page: signer.page,
      x: signer.x,
      y: signer.y,
      width: signer.width,
      height: signer.height,
      image: decryptDocument(stored.body, signer.signatureKeyId),
      caption: t("caption", { name: signer.name, date: when(signer.signedAt) }),
    });
  }
  const certificate: Certificate = {
    title: t("title"),
    intro: t("intro", { business: context.businessName }),
    details: [
      [t("document"), document.title],
      [t("requestId"), request.id],
      [t("sentAt"), when(request.createdAt)],
      [t("completedAt"), when(input.now)],
      [t("sourceHash"), request.sourceSha256],
      [t("order"), request.sequential ? t("orderSequential") : t("orderParallel")],
    ],
    signersTitle: t("signersTitle"),
    signers: signers.map((signer) => ({
      heading: `${signer.position}. ${signer.name}`,
      lines: [
        [t("email"), signer.email],
        [t("viewedAt"), when(signer.viewedAt)],
        [t("signedAt"), when(signer.signedAt)],
        [t("method"), signer.method === "typed" ? t("methodTyped") : t("methodDrawn")],
        [t("ip"), signer.ipAddress ?? "—"],
        [t("browser"), signer.userAgent ?? "—"],
        [t("consent"), t("consentText")],
      ],
    })),
    eventsTitle: t("eventsTitle"),
    events: [
      t("eventSent", { date: when(request.createdAt) }),
      ...signers.flatMap((signer) => [
        ...(signer.viewedAt ? [t("eventViewed", { name: signer.name, date: when(signer.viewedAt) })] : []),
        t("eventSigned", { name: signer.name, date: when(signer.signedAt) }),
      ]),
      t("eventCompleted", { date: when(input.now) }),
    ],
    footer: t("footer"),
  };
  const built = await buildSignedPdf(source.body, fields, certificate);
  const version = await addDocumentVersion(tx, store, tenantId, document, {
    body: built.body,
    pageCount: built.pageCount,
    ocrText: document.ocrText,
    userId: null,
  });
  await tx
    .update(signatureRequests)
    .set({ status: "completed", completedAt: input.now, signedVersionId: version.versionId })
    .where(eq(signatureRequests.id, request.id));
  await lockDocument(tx, tenantId, { documentId: document.id, reason: "signed" });
  await logDocumentEvent(tx, tenantId, {
    documentId: document.id,
    title: document.title,
    action: "signature_completed",
    userId: null,
    details: { version: version.number, sha256: sha256(built.body) },
  });
  await queueMessage(tx, {
    tenantId,
    businessId: request.businessId,
    template: "manager.signature_completed",
    data: { requestId: request.id },
    dedupeKey: `manager.signature_completed:${request.id}`,
  });
  for (const signer of signers)
    await queueMessage(tx, {
      tenantId,
      businessId: request.businessId,
      template: "signer.completed",
      data: { signerId: signer.id },
      dedupeKey: `signer.completed:${signer.id}`,
    });
}

/**
 * Tâche planifiée (rôle plateforme) : demandes expirées fermées ; relances
 * automatiques des personnes qui n'ont pas signé (tous les quelques jours, en
 * nombre limité).
 */
export async function processSignatureRequests(tx: Transaction, now = new Date()) {
  const expired = await tx
    .update(signatureRequests)
    .set({ status: "expired" })
    .where(and(eq(signatureRequests.status, "pending"), lt(signatureRequests.expiresAt, now)))
    .returning({ id: signatureRequests.id });
  const pending = await tx
    .select()
    .from(signatureRequests)
    .where(eq(signatureRequests.status, "pending"))
    .limit(500);
  let reminders = 0;
  const due = new Date(now.getTime() - SIGNATURE_REMINDER_DAYS * 24 * 60 * 60 * 1000);
  for (const request of pending) {
    const signers = await tx
      .select()
      .from(signatureSigners)
      .where(eq(signatureSigners.requestId, request.id))
      .orderBy(asc(signatureSigners.position));
    for (const signer of currentSigners(request.sequential, signers)) {
      const last = signer.lastRemindedAt ?? signer.notifiedAt;
      if (!last || last > due || signer.remindersSent >= SIGNATURE_MAX_REMINDERS) continue;
      await inviteSigner(tx, request.tenantId, signer, { reminder: true, now });
      reminders += 1;
    }
  }
  return { expired: expired.length, reminders };
}
