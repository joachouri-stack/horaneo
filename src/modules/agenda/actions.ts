import { gapOf, poseOf } from "@/modules/booking/pose";
import { releasePromoUse } from "@/modules/booking/holds";
import { assertQuota } from "@/modules/quotas";
import { MAX_SERIES_LENGTH } from "./series";
import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Transaction } from "@/db/client";
import {
  appointmentItems,
  appointments,
  customers,
  giftCardTransactions,
  payments,
  services,
  staffMembers,
  staffServices,
  tenants,
} from "@/db/schema";
import { assignManageToken } from "@/modules/booking/create";
import { isValidBirthday } from "@/modules/customers/birthday";
import { findSamePerson } from "@/modules/customers/customers";
import { computeTotals, withBreak } from "@/modules/booking/pricing";
import { getBookingSettings } from "@/modules/booking/settings";
import { addMinutes } from "@/modules/booking/time";
import { creditBackForAppointment } from "@/modules/giftcards/giftcards";
import { isLead, sameBooking } from "@/modules/booking/groups";
import { AppError } from "@/modules/errors";
import { trackAttendance } from "@/modules/loyalty/loyalty";
import { customerSmsOn, queueBookingConfirmed, queueMessage } from "@/modules/messages/queue";
import type { PaymentGateway } from "@/modules/payments/gateway";
import { refundDeposit } from "@/modules/payments/refunds";
import { parseMoney } from "@/modules/money";
import { normalizePhone } from "@/modules/phone";
import { queueReviewRequest } from "@/modules/reviews/request";

/**
 * Actions de la gérante sur les rendez-vous. Contrairement à la réservation en
 * ligne, elle peut placer un rendez-vous hors des créneaux proposés ; seule la
 * règle « pas deux rendez-vous en même temps pour un membre » est imposée (par la base).
 */

async function loadAppointment(tx: Transaction, tenantId: string, appointmentId: string, lock = false) {
  const query = tx
    .select()
    .from(appointments)
    .where(and(eq(appointments.id, appointmentId), eq(appointments.tenantId, tenantId)));
  const [row] = lock ? await query.for("update") : await query;
  if (!row) throw new AppError("not_found");
  return row;
}

function slotTaken(error: unknown): never {
  const err = error as { code?: string; cause?: { code?: string } };
  if ((err.code ?? err.cause?.code) === "23P01") throw new AppError("slot_unavailable", "start");
  throw error;
}

/** Venue ou absente (seulement pour un rendez-vous confirmé ou déjà marqué). */
export async function setAttendance(
  tx: Transaction,
  tenantId: string,
  appointmentId: string,
  status: "attended" | "no_show" | "confirmed",
  now = new Date(),
) {
  // Verrouillé : deux changements de statut simultanés ne comptent pas deux fois le point.
  const appointment = await loadAppointment(tx, tenantId, appointmentId, true);
  if (!["confirmed", "attended", "no_show"].includes(appointment.status))
    throw new AppError("booking_not_modifiable");
  // Venue ou absente : seulement une fois le rendez-vous commencé (sinon point de fidélité et
  // demande d'avis envoyés trop tôt).
  if (status !== "confirmed" && appointment.startsAt > now) throw new AppError("booking_not_modifiable");
  // Une absente libère son créneau : s'il a été repris entre-temps, la corriger en « venue »
  // ou « confirmée » chevaucherait l'autre rendez-vous (message clair plutôt qu'une erreur).
  try {
    await tx.update(appointments).set({ status }).where(eq(appointments.id, appointment.id));
  } catch (error) {
    slotTaken(error);
  }
  // Fidélité : un point par rendez-vous honoré (retiré si la gérante corrige). Réservation à
  // plusieurs collaboratrices : une seule visite, comptée sur sa première partie.
  if (isLead(appointment)) await trackAttendance(tx, tenantId, appointment, appointment.status, status);
  // Demande d'avis Google, si l'entreprise l'a activée (une seule fois par rendez-vous).
  if (status === "attended" && appointment.status !== "attended")
    await queueReviewRequest(tx, tenantId, appointment, now);
  return { before: appointment.status, after: status };
}

/** Annulation par la gérante : elle choisit à chaque fois de rembourser l'acompte ou non (décision n° 11). */
export async function cancelByManager(
  tx: Transaction,
  tenantId: string,
  appointmentId: string,
  reason?: string,
  payment: { refund: boolean; gateway: PaymentGateway | null } = { refund: false, gateway: null },
  now = new Date(),
) {
  const part = await loadAppointment(tx, tenantId, appointmentId, true);
  if (!["confirmed", "pending_payment"].includes(part.status)) throw new AppError("booking_not_modifiable");
  // Réservation à plusieurs collaboratrices : annulée en entier ; l'acompte, le code promo et
  // les messages sont portés par sa première partie.
  const appointment =
    part.groupId && part.groupId !== part.id ? await loadAppointment(tx, tenantId, part.groupId, true) : part;
  await tx
    .update(appointments)
    .set({
      status: "cancelled",
      cancelledAt: new Date(),
      cancelledBy: "manager",
      cancellationReason: reason?.slice(0, 300) || null,
    })
    .where(
      and(
        eq(appointments.tenantId, tenantId),
        sameBooking(part),
        inArray(appointments.status, ["confirmed", "pending_payment"]),
      ),
    );
  await releasePromoUse(tx, tenantId, appointment.promoCodeId);
  const refund = payment.refund
    ? await refundDeposit(tx, tenantId, appointment.id, payment.gateway, { reason: "manager_cancelled" })
    : null;
  // Acompte réglé avec une carte cadeau : le montant est remis sur la carte.
  if (payment.refund) await creditBackForAppointment(tx, tenantId, appointment.id);
  // Rendez-vous déjà commencé (passé, pas encore pointé) : pas d'e-mail « annulé » pour une date passée.
  if (appointment.startsAt <= now)
    return { depositCents: appointment.depositCents, refundedCents: refund?.amountCents ?? 0 };
  await queueMessage(tx, {
    tenantId,
    template: "customer.cancelled",
    appointmentId: appointment.id,
    locale: appointment.locale,
    data: {
      by: "establishment",
      refundedCents: refund?.amountCents ?? 0,
      // Acompte payé et non remboursé ici : la cliente est invitée à voir avec l'établissement.
      depositKept: !payment.refund && appointment.status === "confirmed" && appointment.depositCents > 0,
    },
  });
  return { depositCents: appointment.depositCents, refundedCents: refund?.amountCents ?? 0 };
}

async function assertStaffDoesServices(
  tx: Transaction,
  tenantId: string,
  staffId: string,
  serviceIds: string[],
) {
  if (serviceIds.length === 0) return;
  const links = await tx
    .select({ serviceId: staffServices.serviceId })
    .from(staffServices)
    .where(
      and(
        eq(staffServices.tenantId, tenantId),
        eq(staffServices.staffId, staffId),
        inArray(staffServices.serviceId, serviceIds),
      ),
    );
  if (links.length !== new Set(serviceIds).size) throw new AppError("staff_lacks_service", "staffId");
}

/** Déplace un rendez-vous (autre horaire et/ou autre membre), même durée. */
export async function moveAppointment(
  tx: Transaction,
  tenantId: string,
  appointmentId: string,
  target: { start: Date; staffId: string },
) {
  const appointment = await loadAppointment(tx, tenantId, appointmentId, true);
  if (appointment.status !== "confirmed") throw new AppError("booking_not_modifiable");
  const items = await tx
    .select({ serviceId: appointmentItems.serviceId })
    .from(appointmentItems)
    .where(eq(appointmentItems.appointmentId, appointment.id));
  // Nouveau membre : il doit faire ces prestations. Même membre : seul l'horaire change (un
  // rendez-vous ajouté à la main peut avoir été confié à un membre hors de ses prestations).
  if (target.staffId !== appointment.staffId)
    await assertStaffDoesServices(
      tx,
      tenantId,
      target.staffId,
      items.map((item) => item.serviceId).filter((id): id is string => Boolean(id)),
    );
  const duration = appointment.endsAt.getTime() - appointment.startsAt.getTime();
  const buffer = appointment.blockedUntil.getTime() - appointment.endsAt.getTime();
  const shift = target.start.getTime() - appointment.startsAt.getTime();
  try {
    await tx
      .update(appointments)
      .set({
        staffId: target.staffId,
        startsAt: target.start,
        endsAt: new Date(target.start.getTime() + duration),
        blockedUntil: new Date(target.start.getTime() + duration + buffer),
        // Le temps de pose suit le rendez-vous.
        ...(appointment.gapStartsAt && appointment.gapEndsAt
          ? {
              gapStartsAt: new Date(appointment.gapStartsAt.getTime() + shift),
              gapEndsAt: new Date(appointment.gapEndsAt.getTime() + shift),
            }
          : {}),
      })
      .where(eq(appointments.id, appointment.id));
  } catch (error) {
    slotTaken(error);
  }
  // Seul un changement d'horaire est signalé à la cliente (pas un simple changement de membre).
  if (appointment.startsAt.getTime() !== target.start.getTime()) {
    await queueMessage(tx, {
      tenantId,
      template: "customer.moved",
      appointmentId: appointment.id,
      locale: appointment.locale,
      data: { previousStartsAt: appointment.startsAt.toISOString() },
      // Chaque déplacement prévient la cliente (aller-retour compris).
      dedupeKey: null,
    });
    // Aussi par SMS (même réglage que la confirmation) : une cliente sans e-mail est prévenue.
    if (await customerSmsOn(tx, tenantId, appointment.id))
      await queueMessage(tx, {
        tenantId,
        template: "customer.moved_sms",
        appointmentId: appointment.id,
        locale: appointment.locale,
        dedupeKey: null,
      });
  }
  return { from: appointment.startsAt, to: target.start };
}

/** Durées possibles quand on étire un rendez-vous dans l'agenda (minutes). */
export const RESIZE_MINUTES = { min: 5, max: 12 * 60 } as const;

/**
 * Change la durée d'un rendez-vous (même début, même membre) : la fin bouge, la pause qui suit
 * reste la même. Le client n'est pas prévenu, son heure de rendez-vous ne change pas.
 */
export async function resizeAppointment(
  tx: Transaction,
  tenantId: string,
  appointmentId: string,
  durationMinutes: number,
) {
  const minutes = z.number().int().min(RESIZE_MINUTES.min).max(RESIZE_MINUTES.max).parse(durationMinutes);
  const appointment = await loadAppointment(tx, tenantId, appointmentId, true);
  if (appointment.status !== "confirmed") throw new AppError("booking_not_modifiable");
  const buffer = appointment.blockedUntil.getTime() - appointment.endsAt.getTime();
  const endsAt = addMinutes(appointment.startsAt, minutes);
  try {
    await tx
      .update(appointments)
      .set({
        endsAt,
        blockedUntil: new Date(endsAt.getTime() + buffer),
        // Rendez-vous raccourci avant la fin de la pose : plus de pose (tout le temps est occupé).
        ...(appointment.gapEndsAt && appointment.gapEndsAt >= endsAt
          ? { gapStartsAt: null, gapEndsAt: null }
          : {}),
      })
      .where(eq(appointments.id, appointment.id));
  } catch (error) {
    slotTaken(error);
  }
  return { from: appointment.endsAt, to: endsAt };
}

export const manualAppointmentInput = z.object({
  serviceIds: z.array(z.uuid()).min(1).max(10),
  staffId: z.uuid(),
  /**
   * Membre de chaque prestation (même ordre que serviceIds), quand elles sont réparties entre
   * plusieurs membres ; absent : toutes avec staffId.
   */
  staffPlan: z.array(z.uuid()).max(10).optional(),
  start: z.coerce.date(),
  customerId: z.uuid().optional(),
  newCustomer: z
    .object({
      firstName: z.string().trim().min(1).max(80),
      lastName: z.string().trim().max(80).optional(),
      phone: z.string().trim().max(40).optional(),
      /** Anniversaire (jour et mois, sans l'année) : les deux ou aucun. */
      birthMonth: z.number().int().min(1).max(12).nullish(),
      birthDay: z.number().int().min(1).max(31).nullish(),
      email: z
        .string()
        .trim()
        .toLowerCase()
        .optional()
        .transform((value) => value || undefined)
        .pipe(z.email().optional()),
    })
    .optional(),
  internalNote: z.string().trim().max(500).optional(),
  /** Rendez-vous d'une série (répété) : identifiant commun. */
  seriesId: z.uuid().optional(),
  /** Confirmation au client (une seule pour toute une série : celle du premier). */
  notify: z.boolean().default(true),
});

/**
 * Rendez-vous ajouté à la main par la gérante (téléphone, passage) :
 * toutes les prestations sont possibles, avec le membre qu'elle choisit (même si la prestation
 * n'est pas dans sa fiche : c'est elle qui décide), il ne compte pas dans le quota Basic.
 */
export async function createManualAppointment(
  tx: Transaction,
  tenantId: string,
  raw: z.input<typeof manualAppointmentInput>,
) {
  const input = manualAppointmentInput.parse(raw);
  const [tenant] = await tx
    .select({ country: tenants.country, locale: tenants.defaultLocale })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  if (!tenant) throw new AppError("not_found");
  const chosen = await tx
    .select()
    .from(services)
    .where(and(eq(services.tenantId, tenantId), inArray(services.id, input.serviceIds)));
  if (chosen.length !== new Set(input.serviceIds).size)
    throw new AppError("service_unavailable", "serviceIds");
  const ordered = input.serviceIds.map((id) => chosen.find((service) => service.id === id)!);
  const { breakMinutes } = await getBookingSettings(tx, tenantId);
  const totals = withBreak(computeTotals(ordered), breakMinutes);
  const plan =
    input.staffPlan && input.staffPlan.length === ordered.length
      ? input.staffPlan
      : ordered.map(() => input.staffId);
  // Membres choisis : actifs et de cet établissement.
  const planStaff = await tx
    .select({ id: staffMembers.id })
    .from(staffMembers)
    .where(
      and(
        eq(staffMembers.tenantId, tenantId),
        eq(staffMembers.isActive, true),
        inArray(staffMembers.id, [...new Set(plan)]),
      ),
    );
  if (planStaff.length !== new Set(plan).size) throw new AppError("not_found", "staffId");
  // Prestations à la suite ; celles qui se suivent avec le même membre forment une seule partie.
  const segments: { staffId: string; services: typeof ordered; startsAt: Date; endsAt: Date }[] = [];
  let cursor = input.start;
  ordered.forEach((service, index) => {
    const end = addMinutes(cursor, service.durationMinutes);
    const last = segments.at(-1);
    if (last && last.staffId === plan[index]) {
      last.services.push(service);
      last.endsAt = end;
    } else segments.push({ staffId: plan[index], services: [service], startsAt: cursor, endsAt: end });
    cursor = end;
  });

  let customerId = input.customerId;
  if (customerId) {
    const [existing] = await tx
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers.id, customerId), eq(customers.tenantId, tenantId)));
    if (!existing) throw new AppError("not_found", "customerId");
  } else {
    if (!input.newCustomer) throw new AppError("invalid", "customer");
    const { birthMonth, birthDay } = input.newCustomer;
    const birthdayGiven = birthMonth != null || birthDay != null;
    if (birthdayGiven && !isValidBirthday(birthMonth ?? 0, birthDay ?? 0))
      throw new AppError("invalid", "birthDay");
    const phone = normalizePhone(input.newCustomer.phone, tenant.country, "phone");
    const [byEmail] = input.newCustomer.email
      ? await tx
          .select({ id: customers.id })
          .from(customers)
          .where(
            and(
              eq(customers.tenantId, tenantId),
              sql`lower(${customers.email}) = ${input.newCustomer.email}`,
            ),
          )
      : [];
    // Déjà dans le fichier (même e-mail, ou même téléphone et même prénom) : on reprend sa fiche.
    const existing =
      byEmail ?? (await findSamePerson(tx, tenantId, { phone, firstName: input.newCustomer.firstName }));
    // Nombre de fiches clients limité par le pack (ex. Basic).
    if (!existing) await assertQuota(tx, tenantId, "customers");
    customerId =
      existing?.id ??
      (
        await tx
          .insert(customers)
          .values({
            tenantId,
            firstName: input.newCustomer.firstName,
            lastName: input.newCustomer.lastName || null,
            phone,
            email: input.newCustomer.email ?? null,
            locale: tenant.locale,
            ...(birthdayGiven ? { birthMonth, birthDay } : {}),
          })
          .returning({ id: customers.id })
      )[0].id;
  }

  // Un rendez-vous par membre ; le premier porte le total, le lien de gestion et les messages,
  // les suivants lui sont reliés (groupId), comme une réservation en ligne à plusieurs.
  const inserted: (typeof appointments.$inferSelect)[] = [];
  try {
    for (const [index, segment] of segments.entries()) {
      const lead = index === 0;
      const buffer = segment.services.reduce((sum, service) => sum + service.bufferMinutes, 0);
      const [row] = await tx
        .insert(appointments)
        .values({
          tenantId,
          customerId,
          staffId: segment.staffId,
          startsAt: segment.startsAt,
          endsAt: segment.endsAt,
          blockedUntil: addMinutes(
            segment.endsAt,
            segments.length === 1 ? totals.bufferMinutes : Math.max(buffer, breakMinutes),
          ),
          // Temps de pose : le membre est libre pendant ce temps.
          ...gapOf(segment.startsAt, poseOf(segment.services)),
          status: "confirmed",
          source: "manual",
          totalCents: lead ? totals.totalCents : 0,
          currency: totals.currency,
          locale: tenant.locale,
          internalNote: input.internalNote || null,
          groupId: lead ? null : inserted[0].id,
          seriesId: input.seriesId ?? null,
        })
        .returning();
      inserted.push(row);
    }
  } catch (error) {
    slotTaken(error);
  }
  if (inserted.length > 1) {
    await tx.update(appointments).set({ groupId: inserted[0].id }).where(eq(appointments.id, inserted[0].id));
    inserted[0] = { ...inserted[0], groupId: inserted[0].id };
  }
  const created = inserted[0];
  await assignManageToken(tx, created.id);
  if (input.notify) await queueBookingConfirmed(tx, tenantId, created);
  let position = 0;
  await tx.insert(appointmentItems).values(
    segments.flatMap((segment, index) =>
      segment.services.map((service) => ({
        tenantId,
        appointmentId: inserted[index].id,
        serviceId: service.id,
        position: (position += 1),
        serviceName: service.name,
        durationMinutes: service.durationMinutes,
        bufferMinutes: service.bufferMinutes,
        priceCents: service.priceCents,
      })),
    ),
  );
  return { appointmentId: created.id, customerId, appointmentIds: inserted.map((row) => row.id) };
}

/**
 * Rendez-vous répété (« tous les mardis à 10 h pendant 2 mois ») : un rendez-vous par date, reliés
 * par un même identifiant de série. Une date déjà prise est passée (les autres sont créées) et
 * renvoyée dans `skipped`. Le client reçoit une seule confirmation, celle du premier rendez-vous ;
 * les rappels partent avant chacun.
 */
export async function createManualSeries(
  tx: Transaction,
  tenantId: string,
  raw: z.input<typeof manualAppointmentInput>,
  starts: Date[],
) {
  if (starts.length === 0 || starts.length > MAX_SERIES_LENGTH) throw new AppError("invalid", "repeat");
  const seriesId = crypto.randomUUID();
  const created: { start: Date; appointmentId: string }[] = [];
  const skipped: Date[] = [];
  let customerId = raw.customerId;
  for (const start of starts) {
    try {
      // Chaque date dans son propre point de reprise : une date prise n'annule pas les autres.
      const result = await tx.transaction((savepoint) =>
        createManualAppointment(savepoint, tenantId, {
          ...raw,
          start,
          seriesId,
          customerId,
          newCustomer: customerId ? undefined : raw.newCustomer,
          notify: created.length === 0,
        }),
      );
      customerId = result.customerId;
      created.push({ start, appointmentId: result.appointmentId });
    } catch (error) {
      if (error instanceof AppError && error.code === "slot_unavailable") skipped.push(start);
      else throw error;
    }
  }
  if (created.length === 0) throw new AppError("slot_unavailable", "start");
  return { seriesId, appointmentId: created[0].appointmentId, created, skipped, customerId };
}

/** Annule ce rendez-vous d'une série et tous les suivants (encore à venir) ; renvoie le nombre annulé. */
export async function cancelSeriesFrom(
  tx: Transaction,
  tenantId: string,
  appointmentId: string,
  reason?: string,
) {
  const appointment = await loadAppointment(tx, tenantId, appointmentId, true);
  if (!appointment.seriesId) throw new AppError("not_found");
  // Ouvert depuis une autre partie d'une réservation à plusieurs membres : on part de la
  // première partie (elle commence plus tôt), pour annuler aussi la date affichée.
  const from = isLead(appointment)
    ? appointment.startsAt
    : ((
        await tx
          .select({ startsAt: appointments.startsAt })
          .from(appointments)
          .where(and(eq(appointments.tenantId, tenantId), eq(appointments.id, appointment.groupId!)))
      )[0]?.startsAt ?? appointment.startsAt);
  const following = await tx
    .select({ id: appointments.id, groupId: appointments.groupId })
    .from(appointments)
    .where(
      and(
        eq(appointments.tenantId, tenantId),
        eq(appointments.seriesId, appointment.seriesId),
        gte(appointments.startsAt, from),
        inArray(appointments.status, ["confirmed", "pending_payment"]),
      ),
    )
    .orderBy(asc(appointments.startsAt));
  // Une réservation à plusieurs membres est annulée en entier par sa première partie.
  const leads = following.filter((row) => isLead(row));
  for (const row of leads) await cancelByManager(tx, tenantId, row.id, reason);
  return { cancelled: leads.length };
}

export async function updateInternalNote(
  tx: Transaction,
  tenantId: string,
  appointmentId: string,
  note: string,
) {
  const appointment = await loadAppointment(tx, tenantId, appointmentId);
  await tx
    .update(appointments)
    .set({ internalNote: note.trim().slice(0, 500) || null })
    .where(eq(appointments.id, appointment.id));
}

/** Montant le plus élevé accepté pour un rendez-vous (garde-fou contre une faute de frappe). */
const MAX_TOTAL_CENTS = 100_000_00;

/**
 * Montant réellement réglé pour un rendez-vous (geste commercial, prestation ajoutée sur place,
 * erreur de saisie) : il compte ensuite dans « Dépensé » du client, le chiffre d'affaires et
 * les statistiques. Jamais en dessous de l'acompte déjà payé en ligne.
 */
export async function updateAppointmentTotal(
  tx: Transaction,
  tenantId: string,
  appointmentId: string,
  amount: string,
) {
  const appointment = await loadAppointment(tx, tenantId, appointmentId, true);
  if (appointment.status === "expired") throw new AppError("not_found");
  // Réservation à plusieurs membres : tout le montant est porté par la première partie.
  if (!isLead(appointment)) throw new AppError("booking_not_modifiable");
  const totalCents = parseMoney(amount);
  if (!Number.isInteger(totalCents) || totalCents < 0 || totalCents > MAX_TOTAL_CENTS)
    throw new AppError("invalid", "total");
  if (totalCents < appointment.depositCents) throw new AppError("total_below_deposit", "total");
  await tx.update(appointments).set({ totalCents }).where(eq(appointments.id, appointment.id));
  return { totalCents };
}

/** Statuts d'un rendez-vous terminé, qu'on peut supprimer (les rendez-vous à venir s'annulent). */
const DELETABLE_STATUSES = ["attended", "no_show", "cancelled", "expired"] as const;

/** Rendez-vous supprimable : terminé, ou passé mais resté « confirmé » (jamais marqué venue / absente). */
export function isDeletable(appointment: { status: string; endsAt: Date }, now = new Date()) {
  if ((DELETABLE_STATUSES as readonly string[]).includes(appointment.status)) return true;
  return appointment.status === "confirmed" && appointment.endsAt <= now;
}

/**
 * Suppression définitive d'un rendez-vous terminé ou passé (erreur de saisie, essai) : il disparaît de
 * l'agenda, de la fiche cliente et des statistiques, avec ses prestations, ses messages et son
 * point de fidélité. Refusée si un acompte en ligne ou une carte cadeau y est lié : ces
 * mouvements d'argent restent pour la comptabilité. Un rendez-vous à venir s'annule (la
 * cliente est prévenue) au lieu d'être supprimé.
 */
export async function deleteAppointment(
  tx: Transaction,
  tenantId: string,
  appointmentId: string,
  now = new Date(),
) {
  const appointment = await loadAppointment(tx, tenantId, appointmentId, true);
  if (!isDeletable(appointment, now)) throw new AppError("appointment_not_deletable");
  const [payment] = await tx
    .select({ id: payments.id })
    .from(payments)
    .where(and(eq(payments.tenantId, tenantId), eq(payments.appointmentId, appointment.id)))
    .limit(1);
  const [giftCard] = await tx
    .select({ id: giftCardTransactions.id })
    .from(giftCardTransactions)
    .where(
      and(
        eq(giftCardTransactions.tenantId, tenantId),
        eq(giftCardTransactions.appointmentId, appointment.id),
      ),
    )
    .limit(1);
  if (payment || giftCard) throw new AppError("appointment_has_payment");
  // Un rendez-vous déplacé garde la trace de l'ancien : le lien est retiré, pas le rendez-vous.
  await tx
    .update(appointments)
    .set({ rescheduledFromId: null })
    .where(and(eq(appointments.tenantId, tenantId), eq(appointments.rescheduledFromId, appointment.id)));
  await tx.delete(appointments).where(eq(appointments.id, appointment.id));
  return { deleted: true };
}
