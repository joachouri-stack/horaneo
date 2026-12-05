import { and, asc, count, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Transaction } from "@/db/client";
import { servicePackageItems, services, staffServices, tenants } from "@/db/schema";
import { setLocalized } from "@/modules/content/localized";
import { AppError } from "@/modules/errors";
import { assertQuota } from "@/modules/quotas";
import { TEXT_LIMITS } from "@/config/text-limits";
import { priceInput } from "./services";

/**
 * Forfaits : plusieurs prestations vendues ensemble à un prix spécial. Un forfait est une
 * prestation comme les autres (réservation, agenda, statistiques), marquée `isPackage`, dont
 * le contenu est dans service_package_items. Sa durée est la somme des durées comprises, son
 * temps de battement celui de la dernière prestation ; il est fait par un seul membre.
 */

/** Nombre de prestations dans un forfait. */
export const PACKAGE_SIZE = { min: 2, max: 10 } as const;

export const packageInput = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(TEXT_LIMITS.serviceDescription).optional(),
  categoryId: z.uuid().nullable().optional(),
  /** Prestations comprises, dans l'ordre où elles sont faites. */
  serviceIds: z
    .array(z.uuid())
    .min(PACKAGE_SIZE.min)
    .max(PACKAGE_SIZE.max)
    .refine((ids) => new Set(ids).size === ids.length),
  price: priceInput,
  isOnlineBookable: z.boolean().default(true),
  isActive: z.boolean().default(true),
});

/** Contenu de tous les forfaits de l'établissement, dans l'ordre. */
export async function listPackageItems(tx: Transaction, tenantId: string) {
  return tx
    .select({
      packageId: servicePackageItems.packageId,
      serviceId: servicePackageItems.serviceId,
      position: servicePackageItems.position,
    })
    .from(servicePackageItems)
    .where(eq(servicePackageItems.tenantId, tenantId))
    .orderBy(asc(servicePackageItems.packageId), asc(servicePackageItems.position));
}

/** Membres qui savent faire toutes les prestations données. */
async function staffForAll(tx: Transaction, tenantId: string, serviceIds: string[]) {
  const links = await tx
    .select({ staffId: staffServices.staffId, serviceId: staffServices.serviceId })
    .from(staffServices)
    .where(and(eq(staffServices.tenantId, tenantId), inArray(staffServices.serviceId, serviceIds)));
  const counts = new Map<string, number>();
  for (const link of links) counts.set(link.staffId, (counts.get(link.staffId) ?? 0) + 1);
  return [...counts].filter(([, value]) => value === serviceIds.length).map(([staffId]) => staffId);
}

export async function savePackage(
  tx: Transaction,
  tenantId: string,
  raw: z.input<typeof packageInput>,
  packageId?: string,
) {
  const input = packageInput.parse(raw);
  const [tenant] = await tx
    .select({ locale: tenants.defaultLocale, currency: tenants.currency })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  if (!tenant) throw new AppError("not_found");

  // Prestations comprises : de cet établissement, et pas elles-mêmes des forfaits.
  const found = await tx
    .select()
    .from(services)
    .where(
      and(
        eq(services.tenantId, tenantId),
        inArray(services.id, input.serviceIds),
        eq(services.isPackage, false),
      ),
    );
  if (found.length !== input.serviceIds.length) throw new AppError("invalid", "serviceIds");
  const ordered = input.serviceIds.map((id) => found.find((service) => service.id === id)!);
  const durationMinutes = ordered.reduce((sum, service) => sum + service.durationMinutes, 0);
  if (durationMinutes > 1440) throw new AppError("invalid", "serviceIds");
  const costs = ordered.map((service) => service.costCents);
  const values = {
    categoryId: input.categoryId ?? null,
    durationMinutes,
    bufferMinutes: ordered[ordered.length - 1].bufferMinutes,
    priceCents: input.price,
    costCents: costs.every((cost) => cost !== null)
      ? costs.reduce((sum: number, cost) => sum + (cost ?? 0), 0)
      : null,
    currency: tenant.currency,
    priceFrom: false,
    isOnlineBookable: input.isOnlineBookable,
    isActive: input.isActive,
    isPackage: true,
  };

  let row: typeof services.$inferSelect;
  let compositionChanged = true;
  if (packageId) {
    const [existing] = await tx
      .select()
      .from(services)
      .where(and(eq(services.id, packageId), eq(services.tenantId, tenantId), eq(services.isPackage, true)));
    if (!existing) throw new AppError("not_found");
    if (!existing.isActive && input.isActive) await assertQuota(tx, tenantId, "services");
    const before = await tx
      .select({ serviceId: servicePackageItems.serviceId })
      .from(servicePackageItems)
      .where(and(eq(servicePackageItems.tenantId, tenantId), eq(servicePackageItems.packageId, packageId)))
      .orderBy(asc(servicePackageItems.position));
    // Même prestations dans un autre ordre : l'équipe ne change pas.
    compositionChanged =
      before
        .map((item) => item.serviceId)
        .sort()
        .join() !== [...input.serviceIds].sort().join();
    [row] = await tx
      .update(services)
      .set({
        ...values,
        name: setLocalized(existing.name, tenant.locale, input.name),
        description: setLocalized(existing.description, tenant.locale, input.description),
      })
      .where(eq(services.id, existing.id))
      .returning();
    await tx
      .delete(servicePackageItems)
      .where(and(eq(servicePackageItems.tenantId, tenantId), eq(servicePackageItems.packageId, packageId)));
  } else {
    if (input.isActive) await assertQuota(tx, tenantId, "services");
    const [{ value: position }] = await tx
      .select({ value: count() })
      .from(services)
      .where(eq(services.tenantId, tenantId));
    [row] = await tx
      .insert(services)
      .values({
        tenantId,
        businessId: ordered[0].businessId,
        ...values,
        name: setLocalized({}, tenant.locale, input.name),
        description: setLocalized({}, tenant.locale, input.description),
        sortOrder: position,
      })
      .returning();
  }
  await tx.insert(servicePackageItems).values(
    input.serviceIds.map((serviceId, position) => ({
      tenantId,
      businessId: row.businessId,
      packageId: row.id,
      serviceId,
      position,
    })),
  );
  // Équipe : les membres qui savent faire toutes les prestations comprises (recalculée seulement
  // si le contenu change, pour garder les ajustements faits ensuite dans la fiche des membres).
  if (compositionChanged) {
    await tx
      .delete(staffServices)
      .where(and(eq(staffServices.tenantId, tenantId), eq(staffServices.serviceId, row.id)));
    const staffIds = await staffForAll(tx, tenantId, input.serviceIds);
    if (staffIds.length > 0)
      await tx
        .insert(staffServices)
        .values(
          staffIds.map((staffId) => ({ tenantId, businessId: row.businessId, staffId, serviceId: row.id })),
        );
  }
  return row;
}
