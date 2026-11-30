import { and, asc, eq, inArray, notInArray, sql } from "drizzle-orm";
import type { Transaction } from "@/db/client";
import type { PlanFeatures } from "@/db/schema";
import {
  appointmentItems,
  appointments,
  customers,
  giftCards,
  loyaltyEvents,
  payments,
  products,
  promoCodes,
  serviceCategories,
  services,
  shopOrderItems,
  shopOrders,
  staffMembers,
  subscriptions,
} from "@/db/schema";

/**
 * Export permis : packs qui le comprennent, ou, quel que soit le pack, abonnement en cours
 * de résiliation ou résilié, pour que la gérante récupère ses données avant de partir.
 */
export async function dataExportAllowed(tx: Transaction, tenantId: string, features: PlanFeatures) {
  if (features.dataExport) return true;
  const [subscription] = await tx
    .select({ cancelAt: subscriptions.cancelAt, status: subscriptions.status })
    .from(subscriptions)
    .where(eq(subscriptions.tenantId, tenantId));
  return Boolean(subscription && (subscription.cancelAt || subscription.status === "canceled"));
}

/**
 * Toutes les données d'une entreprise, pour que la gérante les récupère (avant de résilier
 * ou à tout moment). À appeler avec le rôle du tenant et l'entreprise de la gérante : la base
 * ne renvoie que ses propres données. Valeurs brutes ; libellés et formats sont choisis à l'export.
 */
export async function businessDataExport(tx: Transaction, tenantId: string) {
  const past = sql`${appointments.status} in ('confirmed','attended')`;
  const stats = tx
    .select({
      customerId: appointments.customerId,
      visits: sql<number>`count(*) filter (where ${past} and ${appointments.startsAt} <= now())`
        .mapWith(Number)
        .as("visits"),
      spentCents:
        sql<number>`coalesce(sum(${appointments.totalCents}) filter (where ${past} and ${appointments.startsAt} <= now()), 0)`
          .mapWith(Number)
          .as("spent_cents"),
    })
    .from(appointments)
    .where(eq(appointments.tenantId, tenantId))
    .groupBy(appointments.customerId)
    .as("stats");

  const customerRows = await tx
    .select({
      id: customers.id,
      firstName: customers.firstName,
      lastName: customers.lastName,
      email: customers.email,
      phone: customers.phone,
      birthMonth: customers.birthMonth,
      birthDay: customers.birthDay,
      notes: customers.notes,
      emailConsent: customers.emailConsent,
      smsConsent: customers.smsConsent,
      anonymizedAt: customers.anonymizedAt,
      createdAt: customers.createdAt,
      visits: sql<number>`coalesce(${stats.visits}, 0)`.mapWith(Number),
      spentCents: sql<number>`coalesce(${stats.spentCents}, 0)`.mapWith(Number),
    })
    .from(customers)
    .leftJoin(stats, eq(stats.customerId, customers.id))
    .where(eq(customers.tenantId, tenantId))
    .orderBy(asc(customers.lastName), asc(customers.firstName));

  const appointmentRows = await tx
    .select({
      id: appointments.id,
      startsAt: appointments.startsAt,
      endsAt: appointments.endsAt,
      status: appointments.status,
      source: appointments.source,
      totalCents: appointments.totalCents,
      discountCents: appointments.discountCents,
      depositCents: appointments.depositCents,
      currency: appointments.currency,
      customerNote: appointments.customerNote,
      internalNote: appointments.internalNote,
      customerFirstName: customers.firstName,
      customerLastName: customers.lastName,
      staffName: staffMembers.name,
    })
    .from(appointments)
    .innerJoin(customers, eq(customers.id, appointments.customerId))
    .innerJoin(staffMembers, eq(staffMembers.id, appointments.staffId))
    .where(eq(appointments.tenantId, tenantId))
    .orderBy(asc(appointments.startsAt));
  const ids = appointmentRows.map((row) => row.id);
  const itemRows = ids.length
    ? await tx
        .select({ appointmentId: appointmentItems.appointmentId, serviceName: appointmentItems.serviceName })
        .from(appointmentItems)
        .where(inArray(appointmentItems.appointmentId, ids))
        .orderBy(asc(appointmentItems.appointmentId), asc(appointmentItems.position))
    : [];
  const itemsByAppointment = new Map<string, (typeof itemRows)[number]["serviceName"][]>();
  for (const item of itemRows) {
    itemsByAppointment.set(item.appointmentId, [
      ...(itemsByAppointment.get(item.appointmentId) ?? []),
      item.serviceName,
    ]);
  }

  const serviceRows = await tx
    .select({
      name: services.name,
      category: serviceCategories.name,
      durationMinutes: services.durationMinutes,
      priceCents: services.priceCents,
      priceFrom: services.priceFrom,
      currency: services.currency,
      isActive: services.isActive,
      isOnlineBookable: services.isOnlineBookable,
    })
    .from(services)
    .leftJoin(serviceCategories, eq(serviceCategories.id, services.categoryId))
    .where(eq(services.tenantId, tenantId))
    .orderBy(asc(services.sortOrder));

  const paymentRows = await tx
    .select({
      createdAt: payments.createdAt,
      amountCents: payments.amountCents,
      currency: payments.currency,
      status: payments.status,
      appointmentStartsAt: appointments.startsAt,
      customerFirstName: customers.firstName,
      customerLastName: customers.lastName,
    })
    .from(payments)
    .leftJoin(appointments, eq(appointments.id, payments.appointmentId))
    .leftJoin(customers, eq(customers.id, appointments.customerId))
    .where(eq(payments.tenantId, tenantId))
    .orderBy(asc(payments.createdAt));

  const giftCardRows = await tx
    .select({
      codeLast4: giftCards.codeLast4,
      status: giftCards.status,
      initialCents: giftCards.initialCents,
      balanceCents: giftCards.balanceCents,
      currency: giftCards.currency,
      purchaserName: giftCards.purchaserName,
      purchaserEmail: giftCards.purchaserEmail,
      recipientName: giftCards.recipientName,
      paidAt: giftCards.paidAt,
      expiresAt: giftCards.expiresAt,
    })
    .from(giftCards)
    .where(eq(giftCards.tenantId, tenantId))
    .orderBy(asc(giftCards.createdAt));

  const promoRows = await tx
    .select({
      code: promoCodes.code,
      discountType: promoCodes.discountType,
      discountValue: promoCodes.discountValue,
      validFrom: promoCodes.validFrom,
      validUntil: promoCodes.validUntil,
      maxUses: promoCodes.maxUses,
      usedCount: promoCodes.usedCount,
      isActive: promoCodes.isActive,
    })
    .from(promoCodes)
    .where(eq(promoCodes.tenantId, tenantId))
    .orderBy(asc(promoCodes.createdAt));

  // Boutique : commandes payées (ou terminées, annulées, remboursées), avec leurs articles.
  const orderRows = await tx
    .select({
      id: shopOrders.id,
      createdAt: shopOrders.createdAt,
      paidAt: shopOrders.paidAt,
      status: shopOrders.status,
      fulfillment: shopOrders.fulfillment,
      customerName: shopOrders.customerName,
      customerEmail: shopOrders.customerEmail,
      customerPhone: shopOrders.customerPhone,
      totalCents: shopOrders.totalCents,
      deliveryFeeCents: shopOrders.deliveryFeeCents,
      currency: shopOrders.currency,
    })
    .from(shopOrders)
    .where(
      and(eq(shopOrders.tenantId, tenantId), notInArray(shopOrders.status, ["pending_payment", "expired"])),
    )
    .orderBy(asc(shopOrders.createdAt));
  const orderItems = orderRows.length
    ? await tx
        .select({
          orderId: shopOrderItems.orderId,
          name: shopOrderItems.name,
          quantity: shopOrderItems.quantity,
        })
        .from(shopOrderItems)
        .where(
          inArray(
            shopOrderItems.orderId,
            orderRows.map((row) => row.id),
          ),
        )
        .orderBy(asc(shopOrderItems.createdAt))
    : [];

  const productRows = await tx
    .select({
      name: products.name,
      category: products.category,
      priceCents: products.priceCents,
      costCents: products.costCents,
      stockQuantity: products.stockQuantity,
      currency: products.currency,
      isActive: products.isActive,
    })
    .from(products)
    .where(eq(products.tenantId, tenantId))
    .orderBy(asc(products.sortOrder));

  // Fidélité : chaque mouvement du compteur (visite, correction, bon utilisé).
  const loyaltyRows = await tx
    .select({
      createdAt: loyaltyEvents.createdAt,
      kind: loyaltyEvents.kind,
      points: loyaltyEvents.points,
      reason: loyaltyEvents.reason,
      customerFirstName: customers.firstName,
      customerLastName: customers.lastName,
    })
    .from(loyaltyEvents)
    .innerJoin(customers, eq(customers.id, loyaltyEvents.customerId))
    .where(eq(loyaltyEvents.tenantId, tenantId))
    .orderBy(asc(loyaltyEvents.createdAt));

  return {
    customers: customerRows,
    appointments: appointmentRows.map((row) => ({ ...row, services: itemsByAppointment.get(row.id) ?? [] })),
    services: serviceRows,
    payments: paymentRows,
    giftCards: giftCardRows,
    promoCodes: promoRows,
    shopOrders: orderRows.map((row) => ({
      ...row,
      items: orderItems.filter((item) => item.orderId === row.id),
    })),
    products: productRows,
    loyalty: loyaltyRows,
  };
}

export type BusinessDataExport = Awaited<ReturnType<typeof businessDataExport>>;
