import { tenantFeatures, tenantLimits } from "@/modules/billing/entitlements";
import { isDemoTenant } from "@/modules/site/demo";
import { and, asc, eq, gt, inArray, isNull, lt, or } from "drizzle-orm";
import { planAllowsBooking } from "@/modules/billing/features";
import { currentBusinessId } from "@/db/access";
import type { Transaction } from "@/db/client";
import {
  appointments,
  businesses,
  openingHours,
  plans,
  services,
  staffMembers,
  staffSchedules,
  staffServices,
  businessSettings,
  tenants,
  timeOff,
  type PlanFeatures,
  type PlanLimits,
} from "@/db/schema";
import { AppError } from "@/modules/errors";
import { currentPeriod } from "@/modules/tenants/queries";
import { usageCounters } from "@/db/schema";
import { activePromotionPrices } from "@/modules/promotions/promotions";
import { computeTotals, withBreak } from "./pricing";
import { occupiedByRow, poseOf } from "./pose";
import {
  computeDaySlots,
  computePlanSlots,
  type Interval,
  type PlanSlot,
  type Slot,
  type StaffInput,
} from "./slots";
import { addDays, localToUtc } from "./time";

/**
 * Disponibilités d'un établissement, lues dans la base (rôle du tenant) puis
 * calculées par computeDaySlots.
 */

export type BookingContext = Awaited<ReturnType<typeof loadBookingContext>>;

/**
 * Contexte de réservation d'UNE entreprise (celle déclarée pour la transaction,
 * ou celle passée en paramètre) : ses réglages, ses prestations, son équipe.
 */
export async function loadBookingContext(tx: Transaction, tenantId: string, businessId?: string) {
  const targetId = businessId ?? (await currentBusinessId(tx));
  if (!targetId) throw new AppError("not_found");
  const [row] = await tx
    .select({
      tenant: tenants,
      business: businesses,
      settings: businessSettings,
      features: tenantFeatures,
      limits: tenantLimits,
    })
    .from(tenants)
    .innerJoin(plans, eq(plans.id, tenants.planId))
    // Entreprise retirée du site : plus de réservation (introuvable).
    .innerJoin(
      businesses,
      and(eq(businesses.tenantId, tenants.id), eq(businesses.id, targetId), eq(businesses.isActive, true)),
    )
    .innerJoin(businessSettings, eq(businessSettings.businessId, businesses.id))
    .where(eq(tenants.id, tenantId));
  if (!row) throw new AppError("not_found");
  const [serviceRows, staffRows, links] = await Promise.all([
    tx
      .select()
      .from(services)
      .where(and(eq(services.businessId, targetId), eq(services.isActive, true)))
      .orderBy(asc(services.sortOrder)),
    tx
      .select()
      .from(staffMembers)
      .where(and(eq(staffMembers.businessId, targetId), eq(staffMembers.isActive, true)))
      .orderBy(asc(staffMembers.sortOrder)),
    tx.select().from(staffServices).where(eq(staffServices.businessId, targetId)),
  ]);
  // Site de démonstration : réservations fictives, jamais de paiement en ligne.
  const features = (await isDemoTenant(tx, tenantId))
    ? { ...(row.features as PlanFeatures), onlinePayment: false }
    : (row.features as PlanFeatures);
  // Promotion en cours : le prix réduit est celui de la réservation (et de l'acompte).
  const promoted = features.promotions
    ? await activePromotionPrices(tx, tenantId, {
        timezone: row.tenant.timezone,
        locale: row.tenant.defaultLocale,
      })
    : new Map();
  return {
    tenant: row.tenant,
    business: row.business,
    // Pack « site seul » : la réservation en ligne est fermée, quel que soit le réglage de l'entreprise.
    settings: {
      ...row.settings,
      onlineBookingEnabled: row.settings.onlineBookingEnabled && planAllowsBooking(features),
    },
    features,
    limits: row.limits as PlanLimits,
    services: serviceRows.map((service) => {
      const promotion = promoted.get(service.id);
      return {
        ...service,
        priceCents: promotion?.priceCents ?? service.priceCents,
        regularPriceCents: service.priceCents,
        promotion: promotion ?? null,
      };
    }),
    staff: staffRows.map((member) => ({
      id: member.id,
      name: member.name,
      sortOrder: member.sortOrder,
      serviceIds: links.filter((link) => link.staffId === member.id).map((link) => link.serviceId),
    })),
  };
}

/** Prestations choisies : actives, réservables en ligne (sauf ajout manuel), dans la limite du nombre autorisé. */
export function resolveServices(context: BookingContext, serviceIds: string[], { onlineOnly = true } = {}) {
  const unique = [...new Set(serviceIds)];
  if (unique.length === 0) throw new AppError("service_unavailable", "serviceIds");
  if (unique.length > context.settings.maxServicesPerBooking)
    throw new AppError("too_many_services", "serviceIds");
  const chosen = unique.map((id) => context.services.find((service) => service.id === id));
  if (chosen.some((service) => !service || (onlineOnly && !service.isOnlineBookable))) {
    throw new AppError("service_unavailable", "serviceIds");
  }
  const list = chosen as NonNullable<(typeof chosen)[number]>[];
  return { services: list, totals: withBreak(computeTotals(list), context.settings.breakMinutes) };
}

/**
 * Membres proposés à la réservation en ligne : pas plus que le pack n'en prévoit
 * (les premiers de la liste), par exemple après un passage à un pack inférieur.
 * La gérante, elle, peut toujours noter un rendez-vous avec n'importe quel membre.
 */
export function onlineStaff(context: BookingContext) {
  const limit = context.limits.members;
  return limit === null || limit === undefined ? context.staff : context.staff.slice(0, Math.max(0, limit));
}

/**
 * Contexte pour déplacer un rendez-vous : seulement les membres proposés en ligne par le
 * pack, plus celui du rendez-vous (la cliente peut toujours garder sa praticienne).
 */
export function rescheduleContext(context: BookingContext, currentStaffId: string | null): BookingContext {
  const online = new Set(onlineStaff(context).map((member) => member.id));
  return {
    ...context,
    staff: context.staff.filter((member) => online.has(member.id) || member.id === currentStaffId),
  };
}

/** Membres capables de réaliser TOUTES les prestations choisies (décision n° 3). */
export function eligibleStaff(context: BookingContext, serviceIds: string[], staffId: string | null) {
  return context.staff.filter(
    (member) =>
      serviceIds.every((id) => member.serviceIds.includes(id)) && (!staffId || member.id === staffId),
  );
}

/** Le quota de réservations en ligne du mois est-il atteint (pack Basic) ? */
export async function isOnlineQuotaReached(tx: Transaction, context: BookingContext, now = new Date()) {
  const limit = context.limits.onlineBookingsPerMonth;
  if (limit === null || limit === undefined) return false;
  if (limit <= 0) return true;
  const [usage] = await tx
    .select({ value: usageCounters.onlineBookings })
    .from(usageCounters)
    .where(
      and(
        eq(usageCounters.tenantId, context.tenant.id),
        eq(usageCounters.period, currentPeriod(context.tenant.timezone, now)),
      ),
    );
  return (usage?.value ?? 0) >= limit;
}

type RangeOptions = {
  serviceIds: string[];
  staffId: string | null;
  fromDate: string;
  days: number;
  now: Date;
  /** Rendez-vous à ignorer (report : l'ancien créneau compte comme libre). */
  excludeAppointmentId?: string;
  onlineOnly?: boolean;
};

/** Horaires, rendez-vous, congés et fermetures lus pour un calcul de créneaux. */
async function loadSlotInputs(
  tx: Transaction,
  context: BookingContext,
  candidates: BookingContext["staff"],
  options: {
    fromDate: string;
    days: number;
    now: Date;
    excludeAppointmentId?: string;
    excludeAppointmentIds?: string[];
  },
) {
  const timezone = context.tenant.timezone;
  const rangeStart = localToUtc(options.fromDate, "00:00", timezone);
  const rangeEnd = localToUtc(addDays(options.fromDate, options.days), "00:00", timezone);
  const staffIds = candidates.map((member) => member.id);

  const [hours, schedules, appointmentRows, timeOffRows] = await Promise.all([
    tx.select().from(openingHours).where(eq(openingHours.businessId, context.business.id)),
    tx
      .select()
      .from(staffSchedules)
      .where(and(eq(staffSchedules.tenantId, context.tenant.id), inArray(staffSchedules.staffId, staffIds))),
    tx
      .select({
        id: appointments.id,
        staffId: appointments.staffId,
        start: appointments.startsAt,
        end: appointments.blockedUntil,
        gapStartsAt: appointments.gapStartsAt,
        gapEndsAt: appointments.gapEndsAt,
        status: appointments.status,
        holdExpiresAt: appointments.holdExpiresAt,
      })
      .from(appointments)
      .where(
        and(
          eq(appointments.tenantId, context.tenant.id),
          inArray(appointments.staffId, staffIds),
          // Rendez-vous en cours déjà marqué « venue » : le créneau reste occupé.
          inArray(appointments.status, ["confirmed", "attended", "pending_payment"]),
          lt(appointments.startsAt, rangeEnd),
          gt(appointments.blockedUntil, rangeStart),
        ),
      ),
    tx
      .select()
      .from(timeOff)
      .where(
        and(
          eq(timeOff.businessId, context.business.id),
          or(isNull(timeOff.staffId), inArray(timeOff.staffId, staffIds)),
          lt(timeOff.startsAt, rangeEnd),
          gt(timeOff.endsAt, rangeStart),
        ),
      ),
  ]);

  // Une réservation temporaire expirée ne bloque plus le créneau.
  const active = appointmentRows.filter(
    (row) =>
      !(options.excludeAppointmentIds ?? []).includes(row.id) &&
      row.id !== options.excludeAppointmentId &&
      (row.status !== "pending_payment" || (row.holdExpiresAt !== null && row.holdExpiresAt > options.now)),
  );

  const staffInputs: StaffInput[] = candidates.map((member) => ({
    id: member.id,
    sortOrder: member.sortOrder,
    schedules: schedules
      .filter((schedule) => schedule.staffId === member.id)
      .map((schedule) => ({
        weekday: schedule.weekday,
        startsAt: schedule.startsAt.slice(0, 5),
        endsAt: schedule.endsAt.slice(0, 5),
        validFrom: schedule.validFrom,
        validUntil: schedule.validUntil,
      })),
    appointments: active
      .filter((row) => row.staffId === member.id)
      // Rendez-vous avec un temps de pose : le membre est libre pendant la pose.
      .flatMap((row) => occupiedByRow(row)),
    timeOff: timeOffRows
      .filter((row) => row.staffId === member.id)
      .map((row) => ({ start: row.startsAt, end: row.endsAt })),
  }));
  const closures: Interval[] = timeOffRows
    .filter((row) => row.staffId === null)
    .map((row) => ({ start: row.startsAt, end: row.endsAt }));
  const opening = hours.map((range) => ({
    weekday: range.weekday,
    opensAt: range.opensAt.slice(0, 5),
    closesAt: range.closesAt.slice(0, 5),
  }));

  return { timezone, opening, closures, staffInputs };
}

/** Créneaux disponibles jour par jour, sur une période (une seule série de lectures). */
export async function getSlotsForRange(
  tx: Transaction,
  context: BookingContext,
  options: RangeOptions,
): Promise<Map<string, Slot[]>> {
  const { services: chosen, totals } = resolveServices(context, options.serviceIds, {
    onlineOnly: options.onlineOnly ?? true,
  });
  const allowed =
    (options.onlineOnly ?? true) ? new Set(onlineStaff(context).map((member) => member.id)) : null;
  const candidates = eligibleStaff(context, options.serviceIds, options.staffId).filter(
    (member) => !allowed || allowed.has(member.id),
  );
  const result = new Map<string, Slot[]>();
  if (candidates.length === 0) return result;

  const { timezone, opening, closures, staffInputs } = await loadSlotInputs(tx, context, candidates, options);

  for (let i = 0; i < options.days; i++) {
    const date = addDays(options.fromDate, i);
    result.set(
      date,
      computeDaySlots({
        date,
        now: options.now,
        rules: {
          timezone,
          minNoticeMinutes: context.settings.minNoticeMinutes,
          maxAdvanceDays: context.settings.maxAdvanceDays,
          slotIntervalMinutes: context.settings.slotIntervalMinutes,
        },
        durationMinutes: totals.durationMinutes,
        bufferMinutes: totals.bufferMinutes,
        pose: poseOf(chosen),
        openingHours: opening,
        closures,
        staff: staffInputs,
      }),
    );
  }
  return result;
}

/**
 * Plusieurs prestations à la suite, une collaboratrice par prestation (choisie, ou null pour
 * « sans préférence ») : créneaux jour par jour, avec les membres possibles pour chacune.
 */
export async function getPlanSlotsForRange(
  tx: Transaction,
  context: BookingContext,
  options: Omit<RangeOptions, "staffId"> & {
    staffPlan: (string | null)[];
    excludeAppointmentIds?: string[];
  },
): Promise<Map<string, PlanSlot[]>> {
  const onlineOnly = options.onlineOnly ?? true;
  const { services: chosen } = resolveServices(context, options.serviceIds, { onlineOnly });
  if (options.staffPlan.length !== chosen.length) throw new AppError("invalid", "staffPlan");
  const allowed = onlineOnly ? new Set(onlineStaff(context).map((member) => member.id)) : null;
  const stepStaff = chosen.map((service, index) =>
    context.staff.filter(
      (member) =>
        member.serviceIds.includes(service.id) &&
        (!allowed || allowed.has(member.id)) &&
        (!options.staffPlan[index] || member.id === options.staffPlan[index]),
    ),
  );
  const result = new Map<string, PlanSlot[]>();
  if (stepStaff.some((list) => list.length === 0)) return result;
  const candidates = [...new Map(stepStaff.flat().map((member) => [member.id, member])).values()];
  const { timezone, opening, closures, staffInputs } = await loadSlotInputs(tx, context, candidates, options);
  const inputOf = new Map(staffInputs.map((input) => [input.id, input]));
  const breakMinutes = context.settings.breakMinutes;
  for (let i = 0; i < options.days; i++) {
    const date = addDays(options.fromDate, i);
    result.set(
      date,
      computePlanSlots({
        date,
        now: options.now,
        rules: {
          timezone,
          minNoticeMinutes: context.settings.minNoticeMinutes,
          maxAdvanceDays: context.settings.maxAdvanceDays,
          slotIntervalMinutes: context.settings.slotIntervalMinutes,
        },
        openingHours: opening,
        closures,
        steps: chosen.map((service, index) => ({
          durationMinutes: service.durationMinutes,
          bufferMinutes: Math.max(service.bufferMinutes, breakMinutes),
          pose: poseOf([service]),
          staff: stepStaff[index].map((member) => inputOf.get(member.id)!),
        })),
      }),
    );
  }
  return result;
}

/** Minutes déjà réservées par membre sur une journée (pour « sans préférence »). */
export async function bookedMinutesOn(tx: Transaction, context: BookingContext, date: string, now: Date) {
  const dayStart = localToUtc(date, "00:00", context.tenant.timezone);
  const dayEnd = localToUtc(addDays(date, 1), "00:00", context.tenant.timezone);
  const rows = await tx
    .select({
      staffId: appointments.staffId,
      start: appointments.startsAt,
      end: appointments.endsAt,
      status: appointments.status,
      holdExpiresAt: appointments.holdExpiresAt,
    })
    .from(appointments)
    .where(
      and(
        eq(appointments.businessId, context.business.id),
        inArray(appointments.status, ["confirmed", "attended", "pending_payment"]),
        lt(appointments.startsAt, dayEnd),
        gt(appointments.endsAt, dayStart),
      ),
    );
  const minutes = new Map<string, number>();
  for (const row of rows) {
    if (row.status === "pending_payment" && (!row.holdExpiresAt || row.holdExpiresAt <= now)) continue;
    minutes.set(
      row.staffId,
      (minutes.get(row.staffId) ?? 0) + (row.end.getTime() - row.start.getTime()) / 60000,
    );
  }
  return minutes;
}
