import { and, desc, eq, like, sql } from "drizzle-orm";
import type { Transaction } from "@/db/client";
import { appointments, businessSettings, messageLog } from "@/db/schema";
import { smsAvailable } from "./sms-usage";

/**
 * Ajout d'un message à la file d'envoi. Appelé dans la même transaction que
 * l'action qui le déclenche : si l'action est annulée, le message aussi.
 * Le contenu n'est préparé qu'au moment de l'envoi, avec les données à jour.
 */

export const MESSAGE_TEMPLATES = [
  // À la cliente
  "customer.confirmation",
  "customer.confirmation_sms",
  "customer.reminder_email",
  "customer.reminder_sms",
  "customer.cancelled",
  "customer.rescheduled",
  "customer.moved",
  "customer.moved_sms",
  "customer.payment_refunded",
  "customer.gift_card",
  "customer.gift_card_receipt",
  "customer.shop_order",
  "customer.shop_order_ready",
  "customer.shop_order_cancelled",
  "customer.login_link",
  "customer.login_code",
  "customer.review_request",
  "customer.birthday",
  "customer.winback",
  // À la gérante
  "manager.new_booking",
  "manager.cancelled",
  "manager.rescheduled",
  "manager.daily_summary",
  "manager.monthly_summary",
  "manager.basic_quota",
  "manager.sms_quota",
  "manager.usage_quota",
  "manager.payment_failed",
  "manager.subscription_ended",
  "manager.price_change",
  "manager.gift_card_sold",
  "manager.shop_order",
  "manager.data_request",
  "manager.push_test",
  "manager.attendance_reminder",
  "manager.note_reminder",
  "manager.weekly_summary",
  "manager.stripe_invite",
  "manager.refund_failed",
  "manager.site_review",
  // Demande de modification du site : prise en charge, faite ou refusée par l'administratrice.
  "manager.request_status",
  "manager.signature_completed",
  "manager.signature_declined",
  // Facture ou avoir envoyé à la cliente
  "customer.invoice",
  // Devis envoyé à la cliente
  "customer.quote",
  // Campagne e-mail : essai envoyé à la gérante (« M'envoyer un test »).
  "campaign.test",
  // Formulaire ou décharge à remplir avant le rendez-vous
  "customer.form_request",
  // À une personne invitée à signer un document
  "signer.request",
  "signer.completed",
  // À un collaborateur invité par la gérante
  "collaborator.invite",
  // Au professionnel avant que son site existe, et à l'administratrice
  "account.order_received",
  "account.order_rejected",
  "account.site_live",
  "admin.new_order",
  "admin.callback_request",
  "admin.setup_submitted",
  "admin.disk_alert",
  "admin.email_quota",
  "admin.campaign_suspended",
  // Notifications sur les appareils de l'administratrice (sans e-mail)
  "admin.update_request",
  "admin.push_test",
] as const;

export type MessageTemplate = (typeof MESSAGE_TEMPLATES)[number];

export function channelOf(template: MessageTemplate) {
  if (
    template === "manager.push_test" ||
    template === "manager.attendance_reminder" ||
    template === "manager.note_reminder" ||
    template === "manager.weekly_summary" ||
    template === "admin.update_request" ||
    template === "admin.push_test"
  )
    return "push" as const;
  return template === "customer.reminder_sms" ||
    template === "customer.confirmation_sms" ||
    template === "customer.moved_sms" ||
    template === "customer.login_code"
    ? ("sms" as const)
    : ("email" as const);
}

/**
 * Alertes aux gérantes doublées d'une notification sur leurs téléphones
 * (si elles l'ont activée) : mêmes événements que la page Notifications.
 */
export const PUSH_TEMPLATES: readonly MessageTemplate[] = [
  "manager.new_booking",
  "manager.cancelled",
  "manager.rescheduled",
  "manager.gift_card_sold",
  "manager.shop_order",
  "manager.data_request",
  "manager.refund_failed",
  "manager.signature_completed",
  "manager.signature_declined",
  "manager.request_status",
];

/** Demandes à traiter par l'administratrice : l'e-mail est doublé d'une notification sur ses appareils. */
export const ADMIN_PUSH_TEMPLATES: readonly MessageTemplate[] = [
  "admin.new_order",
  "admin.callback_request",
  "admin.setup_submitted",
  "admin.disk_alert",
  "admin.email_quota",
  "admin.campaign_suspended",
];

export async function queueMessage(
  tx: Transaction,
  input: {
    tenantId: string | null;
    /** Entreprise concernée ; par défaut celle du rendez-vous, ou celle déclarée. */
    businessId?: string | null;
    template: MessageTemplate;
    appointmentId?: string | null;
    locale?: string;
    data?: Record<string, unknown>;
    /** Par défaut : un seul message de ce type par rendez-vous. */
    dedupeKey?: string | null;
    /** Envoi programmé (ex. carte cadeau à offrir à une date choisie). */
    sendAt?: Date;
  },
) {
  const dedupeKey =
    input.dedupeKey !== undefined
      ? input.dedupeKey
      : input.appointmentId
        ? `${input.template}:${input.appointmentId}`
        : null;
  const insert = (channel: ReturnType<typeof channelOf>, key: string | null) =>
    tx
      .insert(messageLog)
      .values({
        tenantId: input.tenantId,
        ...(input.businessId !== undefined
          ? { businessId: input.businessId }
          : input.appointmentId
            ? {
                businessId: sql`(SELECT ${appointments.businessId} FROM ${appointments} WHERE ${appointments.id} = ${input.appointmentId})`,
              }
            : {}),
        appointmentId: input.appointmentId ?? null,
        channel,
        templateKey: input.template,
        locale: input.locale ?? "fr",
        data: input.data ?? {},
        dedupeKey: key,
        nextAttemptAt: input.sendAt ?? null,
      })
      .onConflictDoNothing({ target: messageLog.dedupeKey });
  await insert(channelOf(input.template), dedupeKey);
  if (PUSH_TEMPLATES.includes(input.template) || ADMIN_PUSH_TEMPLATES.includes(input.template)) {
    await insert("push", dedupeKey === null ? null : `push:${dedupeKey}`);
  }
}

/**
 * Messages d'une nouvelle réservation confirmée : confirmation à la cliente (par e-mail, et
 * par SMS si l'établissement a des SMS : pack, option ou recharges), alerte à la gérante.
 */
export async function queueBookingConfirmed(
  tx: Transaction,
  tenantId: string,
  appointment: { id: string; locale: string; source: "online" | "manual" },
) {
  await queueMessage(tx, {
    tenantId,
    template: "customer.confirmation",
    appointmentId: appointment.id,
    locale: appointment.locale,
  });
  if (await customerSmsOn(tx, tenantId, appointment.id)) {
    await queueMessage(tx, {
      tenantId,
      template: "customer.confirmation_sms",
      appointmentId: appointment.id,
      locale: appointment.locale,
    });
  }
  // Un rendez-vous ajouté par la gérante elle-même ne lui est pas signalé.
  if (appointment.source === "online") {
    await queueMessage(tx, { tenantId, template: "manager.new_booking", appointmentId: appointment.id });
  }
}

/**
 * SMS à la cliente pour ce rendez-vous (confirmation, changement d'horaire) : réglage gardé par
 * l'entreprise du rendez-vous, et SMS disponibles (pack, option ou recharges).
 */
export async function customerSmsOn(tx: Transaction, tenantId: string, appointmentId: string) {
  return (await smsConfirmationOn(tx, tenantId, appointmentId)) && (await smsAvailable(tx, tenantId));
}

/** La gérante a-t-elle gardé la confirmation par SMS (réglage de l'entreprise du rendez-vous) ? */
async function smsConfirmationOn(tx: Transaction, tenantId: string, appointmentId: string) {
  const [row] = await tx
    .select({ enabled: businessSettings.smsConfirmationEnabled })
    .from(appointments)
    .innerJoin(businessSettings, eq(businessSettings.businessId, appointments.businessId))
    .where(and(eq(appointments.tenantId, tenantId), eq(appointments.id, appointmentId)));
  return row?.enabled ?? false;
}

/** Messages envoyés (ou prévus) à la cliente pour un rendez-vous, du plus récent au plus ancien. */
export async function customerMessagesOf(tx: Transaction, tenantId: string, appointmentId: string) {
  return tx
    .select({
      id: messageLog.id,
      template: messageLog.templateKey,
      status: messageLog.status,
      // Raison d'un message non envoyé (« no_phone », « demo »…), montrée à la gérante.
      reason: messageLog.error,
      sentAt: messageLog.sentAt,
      createdAt: messageLog.createdAt,
    })
    .from(messageLog)
    .where(
      and(
        eq(messageLog.tenantId, tenantId),
        eq(messageLog.appointmentId, appointmentId),
        like(messageLog.templateKey, "customer.%"),
      ),
    )
    .orderBy(desc(messageLog.createdAt));
}
