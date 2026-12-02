import { and, eq, gte, lt, sql } from "drizzle-orm";
import type { Transaction } from "@/db/client";
import { appointments, customers } from "@/db/schema";
import { addDays, localToUtc } from "@/modules/booking/time";

/**
 * Bilan d'une semaine (du lundi `monday` au dimanche, fuseau de l'établissement), pour une
 * entreprise : rendez-vous, chiffre d'affaires (absences exclues), absences et nouveaux clients,
 * et le chiffre d'affaires de la semaine d'avant pour comparer.
 */
export async function weekStats(
  tx: Transaction,
  tenantId: string,
  businessId: string | null,
  monday: string,
  timezone: string,
) {
  const range = (start: string) => ({
    from: localToUtc(start, "00:00", timezone),
    to: localToUtc(addDays(start, 7), "00:00", timezone),
  });
  const totals = async (start: string) => {
    const { from, to } = range(start);
    const booking = sql`coalesce(${appointments.groupId}, ${appointments.id})`;
    const [row] = await tx
      .select({
        appointments:
          sql<number>`count(distinct ${booking}) filter (where ${appointments.status} in ('confirmed','attended'))`.mapWith(
            Number,
          ),
        revenueCents:
          sql<number>`coalesce(sum(${appointments.totalCents}) filter (where ${appointments.status} in ('confirmed','attended')), 0)`.mapWith(
            Number,
          ),
        noShows:
          sql<number>`count(distinct ${booking}) filter (where ${appointments.status} = 'no_show')`.mapWith(
            Number,
          ),
      })
      .from(appointments)
      .where(
        and(
          eq(appointments.tenantId, tenantId),
          businessId ? eq(appointments.businessId, businessId) : undefined,
          gte(appointments.startsAt, from),
          lt(appointments.startsAt, to),
        ),
      );
    return row;
  };
  const current = await totals(monday);
  const previous = await totals(addDays(monday, -7));
  const { from, to } = range(monday);
  const [{ value: newCustomers }] = await tx
    .select({ value: sql<number>`count(*)`.mapWith(Number) })
    .from(customers)
    .where(
      and(
        eq(customers.tenantId, tenantId),
        businessId ? eq(customers.businessId, businessId) : undefined,
        gte(customers.createdAt, from),
        lt(customers.createdAt, to),
      ),
    );
  return {
    appointments: current.appointments,
    revenueCents: current.revenueCents,
    previousRevenueCents: previous.revenueCents,
    noShows: current.noShows,
    newCustomers,
  };
}
