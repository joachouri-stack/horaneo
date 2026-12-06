import { and, asc, desc, eq, gt, gte, ilike, inArray, isNull, like, lt, ne, or, sql } from "drizzle-orm";
import type { Transaction } from "@/db/client";
import { appointmentItems, appointments, customers, openingHours, staffMembers, timeOff } from "@/db/schema";
import { pickLocalized, type Locale } from "@/i18n/locales";
import { addDays, localToUtc, utcToLocal } from "@/modules/booking/time";
import { NO_SHOW_ALERT } from "@/config/customers";

/**
 * Lectures de l'agenda de la gérante (rôle du tenant).
 * Les rendez-vous annulés ou expirés ne sont pas affichés dans l'agenda.
 */

export const VISIBLE_STATUSES = ["confirmed", "pending_payment", "attended", "no_show"] as const;

export function dayRange(date: string, timezone: string, days = 1) {
  return {
    start: localToUtc(date, "00:00", timezone),
    end: localToUtc(addDays(date, days), "00:00", timezone),
  };
}

/**
 * Absences récentes de chaque client (rendez-vous marqués « absent » sur les derniers mois) :
 * l'agenda et la fiche avertissent la gérante au-delà du seuil (configuration).
 */
export async function recentNoShows(
  tx: Transaction,
  tenantId: string,
  customerIds: string[],
  now = new Date(),
) {
  const counts = new Map<string, number>();
  if (customerIds.length === 0) return counts;
  const since = new Date(now);
  since.setMonth(since.getMonth() - NO_SHOW_ALERT.months);
  const rows = await tx
    .select({
      customerId: appointments.customerId,
      count: sql<number>`count(distinct coalesce(${appointments.groupId}, ${appointments.id}))`.mapWith(
        Number,
      ),
    })
    .from(appointments)
    .where(
      and(
        eq(appointments.tenantId, tenantId),
        inArray(appointments.customerId, [...new Set(customerIds)]),
        eq(appointments.status, "no_show"),
        gte(appointments.startsAt, since),
      ),
    )
    .groupBy(appointments.customerId);
  for (const row of rows) if (row.customerId) counts.set(row.customerId, row.count);
  return counts;
}

export async function listAgenda(
  tx: Transaction,
  tenantId: string,
  options: {
    from: Date;
    to: Date;
    staffId?: string | null;
    locale: Locale;
    includeCancelled?: boolean;
    /** Seulement ces rendez-vous (résultats d'une recherche), quelle que soit la période. */
    ids?: string[];
  },
) {
  const rows = await tx
    .select({
      id: appointments.id,
      startsAt: appointments.startsAt,
      endsAt: appointments.endsAt,
      blockedUntil: appointments.blockedUntil,
      /** Temps de pose : fenêtre libre au milieu du rendez-vous. */
      gapStartsAt: appointments.gapStartsAt,
      gapEndsAt: appointments.gapEndsAt,
      status: appointments.status,
      source: appointments.source,
      totalCents: appointments.totalCents,
      discountCents: appointments.discountCents,
      depositCents: appointments.depositCents,
      currency: appointments.currency,
      customerNote: appointments.customerNote,
      internalNote: appointments.internalNote,
      createdAt: appointments.createdAt,
      updatedAt: appointments.updatedAt,
      staffId: appointments.staffId,
      staffName: staffMembers.name,
      staffColor: staffMembers.color,
      /** Rendez-vous à plusieurs membres : identifiant du premier (vide pour un rendez-vous seul). */
      groupId: appointments.groupId,
      customerId: customers.id,
      customerFirstName: customers.firstName,
      customerLastName: customers.lastName,
      customerPhone: customers.phone,
      customerEmail: customers.email,
    })
    .from(appointments)
    .innerJoin(staffMembers, eq(staffMembers.id, appointments.staffId))
    .innerJoin(customers, eq(customers.id, appointments.customerId))
    .where(
      and(
        eq(appointments.tenantId, tenantId),
        options.ids ? inArray(appointments.id, options.ids) : lt(appointments.startsAt, options.to),
        options.ids ? undefined : gt(appointments.endsAt, options.from),
        options.includeCancelled
          ? ne(appointments.status, "expired")
          : inArray(appointments.status, [...VISIBLE_STATUSES]),
        options.staffId ? eq(appointments.staffId, options.staffId) : undefined,
      ),
    )
    .orderBy(asc(appointments.startsAt));
  if (rows.length === 0) return [];
  const items = await tx
    .select({
      appointmentId: appointmentItems.appointmentId,
      name: appointmentItems.serviceName,
      position: appointmentItems.position,
    })
    .from(appointmentItems)
    .where(
      and(
        eq(appointmentItems.tenantId, tenantId),
        inArray(
          appointmentItems.appointmentId,
          rows.map((row) => row.id),
        ),
      ),
    )
    .orderBy(asc(appointmentItems.position));
  const noShows = await recentNoShows(
    tx,
    tenantId,
    rows.map((row) => row.customerId),
  );
  return rows.map((row) => ({
    ...row,
    customerName: [row.customerFirstName, row.customerLastName].filter(Boolean).join(" "),
    /** Absences récentes du client : avertissement au-delà de `NO_SHOW_ALERT.count`. */
    customerNoShows: noShows.get(row.customerId) ?? 0,
    services: items
      .filter((item) => item.appointmentId === row.id)
      .map((item) => pickLocalized(item.name, options.locale)),
  }));
}

export type AgendaAppointment = Awaited<ReturnType<typeof listAgenda>>[number];

export async function listTimeOff(
  tx: Transaction,
  tenantId: string,
  from: Date,
  to: Date,
  staffId?: string | null,
) {
  return tx
    .select({
      id: timeOff.id,
      staffId: timeOff.staffId,
      kind: timeOff.kind,
      startsAt: timeOff.startsAt,
      endsAt: timeOff.endsAt,
      reason: timeOff.reason,
      staffName: staffMembers.name,
    })
    .from(timeOff)
    .leftJoin(staffMembers, eq(staffMembers.id, timeOff.staffId))
    .where(
      and(
        eq(timeOff.tenantId, tenantId),
        lt(timeOff.startsAt, to),
        gt(timeOff.endsAt, from),
        staffId ? or(isNull(timeOff.staffId), eq(timeOff.staffId, staffId)) : undefined,
      ),
    )
    .orderBy(asc(timeOff.startsAt));
}

/** Écran « Aujourd'hui » : rendez-vous du jour, chiffre d'affaires prévu, nouvelles réservations. */
export async function todaySummary(
  tx: Transaction,
  tenantId: string,
  timezone: string,
  locale: Locale,
  now = new Date(),
  /** Un seul membre (collaborateur limité à son agenda) ; par défaut toute l'équipe. */
  staffId: string | null = null,
) {
  const today = utcToLocal(now, timezone).date;
  const { start, end } = dayRange(today, timezone);
  const list = await listAgenda(tx, tenantId, { from: start, to: end, locale, staffId });
  const counted = list.filter((item) => item.status !== "no_show");
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const recent = await tx
    .select({ id: appointments.id })
    .from(appointments)
    .where(
      and(
        eq(appointments.tenantId, tenantId),
        eq(appointments.source, "online"),
        staffId ? eq(appointments.staffId, staffId) : undefined,
        gte(appointments.createdAt, since),
        inArray(appointments.status, ["confirmed", "pending_payment", "attended"]),
      ),
    );
  const next = list.find(
    (item) => item.endsAt > now && (item.status === "confirmed" || item.status === "pending_payment"),
  );
  return {
    date: today,
    appointments: list,
    count: counted.length,
    revenueCents: counted.reduce((sum, item) => sum + item.totalCents, 0),
    newBookings: recent.length,
    nextId: next?.id ?? null,
  };
}

/** Prochains rendez-vous à venir (accueil quand la journée est vide). */
export async function upcomingAppointments(
  tx: Transaction,
  tenantId: string,
  options: { timezone: string; locale: Locale; days?: number; limit?: number; staffId?: string | null },
  now = new Date(),
) {
  const tomorrow = addDays(utcToLocal(now, options.timezone).date, 1);
  const { start, end } = dayRange(tomorrow, options.timezone, options.days ?? 14);
  const list = await listAgenda(tx, tenantId, {
    from: start,
    to: end,
    locale: options.locale,
    staffId: options.staffId,
  });
  return list
    .filter((item) => item.status === "confirmed" || item.status === "pending_payment")
    .slice(0, options.limit ?? 3);
}

/** Un rendez-vous avec tous ses détails (écran de la gérante). */
export async function getAppointmentDetail(
  tx: Transaction,
  tenantId: string,
  appointmentId: string,
  locale: Locale,
) {
  const [row] = await tx
    .select({
      startsAt: appointments.startsAt,
      groupId: appointments.groupId,
      seriesId: appointments.seriesId,
    })
    .from(appointments)
    .where(and(eq(appointments.id, appointmentId), eq(appointments.tenantId, tenantId)));
  if (!row) return null;
  const list = await listAgenda(tx, tenantId, {
    from: new Date(row.startsAt.getTime() - 1),
    to: new Date(row.startsAt.getTime() + 1),
    locale,
    includeCancelled: true,
  });
  const item = list.find((entry) => entry.id === appointmentId);
  if (!item) return null;
  // Réservation à plusieurs collaboratrices : les autres parties, dans l'ordre.
  const linked = row.groupId
    ? await tx
        .select({
          id: appointments.id,
          startsAt: appointments.startsAt,
          endsAt: appointments.endsAt,
          staffName: staffMembers.name,
          lead: sql<boolean>`${appointments.id} = ${appointments.groupId}`,
        })
        .from(appointments)
        .innerJoin(staffMembers, eq(staffMembers.id, appointments.staffId))
        .where(
          and(
            eq(appointments.tenantId, tenantId),
            eq(appointments.groupId, row.groupId),
            ne(appointments.id, appointmentId),
          ),
        )
        .orderBy(asc(appointments.startsAt))
    : [];
  // Rendez-vous répété : toute la série (une ligne par rendez-vous, premières parties seulement).
  const series = row.seriesId
    ? await tx
        .select({ id: appointments.id, startsAt: appointments.startsAt, status: appointments.status })
        .from(appointments)
        .where(
          and(
            eq(appointments.tenantId, tenantId),
            eq(appointments.seriesId, row.seriesId),
            or(isNull(appointments.groupId), eq(appointments.groupId, appointments.id)),
          ),
        )
        .orderBy(asc(appointments.startsAt))
    : [];
  return { ...item, linked, series, isLead: !row.groupId || row.groupId === appointmentId };
}

/**
 * Recherche de rendez-vous (barre « Trouver un rendez-vous » de l'agenda) : par nom,
 * téléphone ou e-mail du client. Les prochains d'abord (du plus proche au plus
 * lointain), puis les passés (du plus récent au plus ancien).
 */
export async function searchAppointments(
  tx: Transaction,
  tenantId: string,
  options: { query: string; locale: Locale; staffId?: string | null; now?: Date; limit?: number },
) {
  const words = options.query.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 4);
  if (words.length === 0 || options.query.trim().length < 2) return [];
  const now = options.now ?? new Date();
  const limit = options.limit ?? 10;
  // Numéro tapé seul (« 06 12 34… ») : comparé sans le 0 du début (numéros enregistrés en +33…).
  const phoneOnly = !/\p{L}|@/u.test(options.query);
  const phoneDigits = (value: string) => value.replace(/\D/g, "").replace(/^0+/, "").slice(-9);
  const digits = phoneDigits(options.query);
  // Sinon, chaque mot doit se retrouver dans le prénom, le nom, l'e-mail ou le téléphone.
  const matches =
    phoneOnly && digits.length >= 4
      ? like(customers.phone, `%${digits}%`)
      : and(
          ...words.map((word) => {
            const pattern = `%${word.replace(/[%_\\]/g, (char) => `\\${char}`)}%`;
            const wordDigits = phoneDigits(word);
            return or(
              ilike(customers.firstName, pattern),
              ilike(customers.lastName, pattern),
              ilike(customers.email, pattern),
              wordDigits.length >= 4 ? like(customers.phone, `%${wordDigits}%`) : undefined,
            );
          }),
        );
  const window = async (upcoming: boolean) => {
    const rows = await tx
      .select({ id: appointments.id, startsAt: appointments.startsAt, endsAt: appointments.endsAt })
      .from(appointments)
      .innerJoin(customers, eq(customers.id, appointments.customerId))
      .where(
        and(
          eq(appointments.tenantId, tenantId),
          inArray(appointments.status, [...VISIBLE_STATUSES]),
          options.staffId ? eq(appointments.staffId, options.staffId) : undefined,
          upcoming ? gte(appointments.startsAt, now) : lt(appointments.startsAt, now),
          matches,
        ),
      )
      .orderBy(upcoming ? asc(appointments.startsAt) : desc(appointments.startsAt))
      .limit(limit);
    return rows;
  };
  const found = [...(await window(true)), ...(await window(false))];
  if (found.length === 0) return [];
  // Détail complet (client, membre, prestations), dans l'ordre trouvé.
  const detailed = await listAgenda(tx, tenantId, {
    from: now,
    to: now,
    locale: options.locale,
    ids: found.map((row) => row.id),
  });
  const byId = new Map(detailed.map((row) => [row.id, row]));
  return found.map((row) => byId.get(row.id)).filter((row) => row !== undefined);
}

/**
 * Rendez-vous passés des 14 derniers jours encore « confirmés » : à pointer (venu ou absent)
 * depuis l'accueil. Renvoie leur nombre et le jour du plus ancien (pour ouvrir l'agenda dessus).
 */
export async function appointmentsToMark(
  tx: Transaction,
  tenantId: string,
  timezone: string,
  now = new Date(),
  staffId: string | null = null,
) {
  const rows = await tx
    .select({ startsAt: appointments.startsAt })
    .from(appointments)
    .where(
      and(
        eq(appointments.tenantId, tenantId),
        eq(appointments.status, "confirmed"),
        lt(appointments.endsAt, now),
        gt(appointments.endsAt, new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000)),
        staffId ? eq(appointments.staffId, staffId) : undefined,
      ),
    )
    .orderBy(asc(appointments.startsAt));
  return {
    count: rows.length,
    oldestDate: rows[0] ? utcToLocal(rows[0].startsAt, timezone).date : null,
  };
}

/**
 * Accueil : nombre de rendez-vous de chacun des prochains jours (aujourd'hui compris), hors
 * annulés et absences, dans le fuseau de l'établissement.
 */
export async function weekCounts(
  tx: Transaction,
  tenantId: string,
  timezone: string,
  now = new Date(),
  staffId: string | null = null,
  days = 7,
) {
  const first = utcToLocal(now, timezone).date;
  const { start, end } = dayRange(first, timezone, days);
  const rows = await tx
    .select({ startsAt: appointments.startsAt })
    .from(appointments)
    .where(
      and(
        eq(appointments.tenantId, tenantId),
        inArray(appointments.status, ["confirmed", "pending_payment", "attended"]),
        gte(appointments.startsAt, start),
        lt(appointments.startsAt, end),
        staffId ? eq(appointments.staffId, staffId) : undefined,
      ),
    );
  const counts = new Map<string, number>();
  for (const row of rows) {
    const date = utcToLocal(row.startsAt, timezone).date;
    counts.set(date, (counts.get(date) ?? 0) + 1);
  }
  return Array.from({ length: days }, (_, index) => {
    const date = addDays(first, index);
    return { date, count: counts.get(date) ?? 0 };
  });
}

/** Jours de fermeture habituels d'une entreprise (1 = lundi … 7 = dimanche ; aucun horaire saisi : aucun). */
export async function closedWeekdays(tx: Transaction, businessId: string) {
  const hours = await tx
    .select({ weekday: openingHours.weekday })
    .from(openingHours)
    .where(eq(openingHours.businessId, businessId));
  const open = new Set(hours.map((hour) => hour.weekday));
  return open.size ? [1, 2, 3, 4, 5, 6, 7].filter((day) => !open.has(day)) : [];
}

/** « Déplacer » un rendez-vous : ses prestations (pour les créneaux libres) et les jours de fermeture. */
export async function moveChoices(tx: Transaction, tenantId: string, appointmentId: string) {
  const [row] = await tx
    .select({ businessId: appointments.businessId })
    .from(appointments)
    .where(and(eq(appointments.id, appointmentId), eq(appointments.tenantId, tenantId)));
  if (!row) return { serviceIds: [], closedWeekdays: [] };
  const items = await tx
    .select({ serviceId: appointmentItems.serviceId })
    .from(appointmentItems)
    .where(eq(appointmentItems.appointmentId, appointmentId))
    .orderBy(asc(appointmentItems.position));
  return {
    serviceIds: items.map((item) => item.serviceId).filter((id): id is string => Boolean(id)),
    closedWeekdays: await closedWeekdays(tx, row.businessId),
  };
}

/**
 * Jours (date locale « AAAA-MM-JJ ») qui ont au moins un rendez-vous affiché, sur une période :
 * points du petit calendrier du mois de l'agenda.
 */
export async function agendaBusyDays(
  tx: Transaction,
  tenantId: string,
  input: { from: Date; to: Date; timezone: string; staffIds?: string[] | null },
) {
  const rows = await tx
    .select({ startsAt: appointments.startsAt })
    .from(appointments)
    .where(
      and(
        eq(appointments.tenantId, tenantId),
        gte(appointments.startsAt, input.from),
        lt(appointments.startsAt, input.to),
        inArray(appointments.status, [...VISIBLE_STATUSES]),
        input.staffIds?.length ? inArray(appointments.staffId, input.staffIds) : undefined,
      ),
    );
  return new Set(rows.map((row) => utcToLocal(row.startsAt, input.timezone).date));
}
