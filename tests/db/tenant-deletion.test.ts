import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withPlatform, withTenant } from "@/db/access";
import type { Transaction } from "@/db/client";
import {
  appointments,
  assets,
  businesses,
  customers,
  memberships,
  services,
  subscriptions,
  tenantDomains,
  tenants,
} from "@/db/schema";
import { createBooking } from "@/modules/booking/create";
import { localToUtc } from "@/modules/booking/time";
import { saveService } from "@/modules/catalog/services";
import { AppError } from "@/modules/errors";
import { replaceOpeningHours } from "@/modules/schedule/opening-hours";
import { saveStaff } from "@/modules/team/staff";
import { createTenant } from "@/modules/tenants/create";
import { cancelTenantDeletion, eraseDueTenants, scheduleTenantDeletion } from "@/modules/tenants/deletion";
import { changeStatus } from "@/modules/tenants/update";
import { hasTestDatabase, openAppDb, openTestDb, type TestDb } from "../setup/db";

/** Suppression définitive d'un client : programmée, annulable, puis données effacées (comptabilité gardée). */
describe.skipIf(!hasTestDatabase)("suppression définitive d'un client", () => {
  let app: TestDb;
  let owner: TestDb;
  const TZ = "Europe/Paris";
  const NOW = localToUtc("2026-10-05", "09:00", TZ);
  beforeAll(async () => {
    app = openAppDb();
    owner = await openTestDb();
  });
  afterAll(async () => {
    await app?.$client.end();
    await owner?.$client.end();
  });
  const platform = <T>(fn: (tx: Transaction) => Promise<T>) => withPlatform(fn, app);
  async function errorCode(promise: Promise<unknown>) {
    try {
      await promise;
      return null;
    } catch (error) {
      return error instanceof AppError ? error.code : String(error);
    }
  }

  it("nom retapé, abonnement par carte refusé, annulation, puis effacement au bout du délai", async () => {
    const slug = `efface-${Date.now()}`;
    const { tenant } = await platform((tx) =>
      createTenant(tx, {
        name: "Salon Éphémère",
        slug,
        planCode: "pro",
        managerEmail: `${slug}@example.com`,
      }),
    );
    const id = tenant.id;
    await platform((tx) =>
      replaceOpeningHours(
        tx,
        id,
        [1, 2, 3, 4, 5].map((weekday) => ({ weekday, opensAt: "09:00", closesAt: "18:00" })),
      ),
    );
    const service = await platform((tx) =>
      saveService(tx, id, { name: "Soin", durationMinutes: 60, price: "50" }),
    );
    await platform((tx) => saveStaff(tx, id, { name: "Léa", serviceIds: [service.id] }));
    await platform((tx) => changeStatus(tx, id, "activate"));
    await withTenant(
      id,
      (tx) =>
        createBooking(
          tx,
          id,
          {
            serviceIds: [service.id],
            staffId: null,
            start: localToUtc("2026-10-06", "10:00", TZ),
            customer: { firstName: "Cliente", email: `${slug}-c@example.com`, phone: "06 12 34 56 78" },
            locale: "fr",
          },
          { now: NOW },
        ),
      app,
    );
    await owner.insert(assets).values({
      tenantId: id,
      kind: "gallery",
      storageKey: `t/${id}/photo.webp`,
      mimeType: "image/webp",
      bytes: 1,
    });

    // Mauvais nom : refusé.
    expect(
      await errorCode(platform((tx) => scheduleTenantDeletion(tx, id, { confirmName: "Autre" }, NOW))),
    ).toBe("invalid");
    // Abonnement payé par carte en cours : refusé.
    await owner
      .insert(subscriptions)
      .values({ tenantId: id, planId: tenant.planId, stripeSubscriptionId: `sub_${slug}`, status: "active" })
      .onConflictDoUpdate({
        target: subscriptions.tenantId,
        set: { stripeSubscriptionId: `sub_${slug}`, status: "active" },
      });
    expect(
      await errorCode(
        platform((tx) => scheduleTenantDeletion(tx, id, { confirmName: "salon éphémère" }, NOW)),
      ),
    ).toBe("subscription_active");
    await owner.update(subscriptions).set({ status: "canceled" }).where(eq(subscriptions.tenantId, id));

    // Programmée (nom retapé sans tenir compte des majuscules), puis annulée.
    await platform((tx) => scheduleTenantDeletion(tx, id, { confirmName: " salon éphémère " }, NOW));
    let [row] = await owner.select().from(tenants).where(eq(tenants.id, id));
    expect(row.status).toBe("deleted");
    await platform((tx) => cancelTenantDeletion(tx, id));
    [row] = await owner.select().from(tenants).where(eq(tenants.id, id));
    expect(row).toMatchObject({ status: "suspended", deletionScheduledAt: null });

    // Programmée de nouveau : rien n'est effacé avant la fin du délai.
    await platform((tx) => scheduleTenantDeletion(tx, id, { confirmName: "Salon Éphémère" }, NOW));
    const deleted: string[] = [];
    const store = { delete: async (key: string) => void deleted.push(key) };
    const stores = { media: store, documents: store };
    const early = new Date(NOW.getTime() + 29 * 24 * 60 * 60_000);
    await eraseDueTenants(platform, stores, "Client effacé", early);
    expect(await owner.select().from(services).where(eq(services.tenantId, id))).not.toHaveLength(0);

    // Délai passé : données et fichiers effacés ; fiche, entreprise et abonnement gardés.
    const late = new Date(NOW.getTime() + 31 * 24 * 60 * 60_000);
    expect(await eraseDueTenants(platform, stores, "Client effacé", late)).toBeGreaterThanOrEqual(1);
    expect(deleted).toContain(`t/${id}/photo.webp`);
    for (const table of [services, appointments, customers, assets, memberships, tenantDomains]) {
      expect(await owner.select().from(table).where(eq(table.tenantId, id))).toHaveLength(0);
    }
    [row] = await owner.select().from(tenants).where(eq(tenants.id, id));
    expect(row).toMatchObject({
      status: "deleted",
      deletionScheduledAt: null,
      slug: `supprime-${id.slice(0, 8)}`,
    });
    expect(await owner.select().from(businesses).where(eq(businesses.tenantId, id))).toHaveLength(1);
    expect(await owner.select().from(subscriptions).where(eq(subscriptions.tenantId, id))).toHaveLength(1);
  });
});
