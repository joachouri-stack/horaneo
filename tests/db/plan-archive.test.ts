import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withPlatform } from "@/db/access";
import type { Transaction } from "@/db/client";
import { plans, subscriptions, tenants } from "@/db/schema";
import { archivePlan, planUsage } from "@/modules/billing/admin";
import { AppError } from "@/modules/errors";
import { getDashboardStats, listPlans } from "@/modules/tenants/queries";
import { createTenant } from "@/modules/tenants/create";
import { hasTestDatabase, openAppDb, openTestDb, type TestDb } from "../setup/db";

/** Suppression d'un ancien pack : seulement s'il n'est plus en vente ni utilisé ; gardé en base, caché partout. */
describe.skipIf(!hasTestDatabase)("suppression d'un ancien pack", () => {
  let app: TestDb;
  let owner: TestDb;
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

  it("refusé en vente ou encore utilisé, puis caché de l'admin une fois sans client", async () => {
    const code = `ancien-${Date.now()}`;
    const [plan] = await owner
      .insert(plans)
      .values({ code, name: { fr: "Ancien" }, priceCents: 1500, isPublic: true, sortOrder: 999 })
      .returning();
    // En vente : refusé.
    expect(await errorCode(platform((tx) => archivePlan(tx, plan.id)))).toBe("plan_on_sale");
    await owner.update(plans).set({ isPublic: false }).where(eq(plans.id, plan.id));
    // Un client l'a encore : refusé.
    const slug = `pack-${Date.now()}`;
    const { tenant } = await platform((tx) =>
      createTenant(tx, { name: "Salon", slug, planCode: code, managerEmail: `${slug}@example.com` }),
    );
    expect(await errorCode(platform((tx) => archivePlan(tx, plan.id)))).toBe("plan_in_use");
    // Changement de pack prévu à l'échéance : l'admin voit qui retient le pack, et vers quoi il part.
    const [onSale] = await owner.select().from(plans).where(eq(plans.isPublic, true)).limit(1);
    const switchAt = new Date("2027-01-05T00:00:00Z");
    await owner.insert(subscriptions).values({
      tenantId: tenant.id,
      planId: plan.id,
      status: "active",
      scheduledPlanId: onSale.id,
      currentPeriodEnd: switchAt,
    });
    const usage = await platform((tx) => planUsage(tx, plan.id));
    expect(usage).toMatchObject({ fallback: false, deletable: false });
    expect(usage.clients).toEqual([
      expect.objectContaining({ id: tenant.id, name: "Salon", nextPlanName: onSale.name, switchAt }),
    ]);
    // Client supprimé (effacement en cours) : ne retient plus le pack.
    await owner.update(tenants).set({ status: "deleted" }).where(eq(tenants.id, tenant.id));
    expect((await platform((tx) => planUsage(tx, plan.id))).clients).toEqual([]);
    await owner.update(tenants).set({ status: "active" }).where(eq(tenants.id, tenant.id));
    await owner
      .update(subscriptions)
      .set({ scheduledPlanId: null })
      .where(eq(subscriptions.tenantId, tenant.id));
    // Client passé sur un pack en vente : supprimé, et caché de l'admin.
    await owner.update(tenants).set({ planId: onSale.id }).where(eq(tenants.id, tenant.id));
    expect(await platform((tx) => archivePlan(tx, plan.id))).toEqual({ code });
    expect((await platform((tx) => listPlans(tx))).map((item) => item.code)).not.toContain(code);
    expect((await platform((tx) => getDashboardStats(tx))).byPlan.map((item) => item.code)).not.toContain(
      code,
    );
    // Gardé en base (historique) ; une seconde suppression ne trouve rien.
    const [kept] = await owner.select().from(plans).where(eq(plans.id, plan.id));
    expect(kept.archivedAt).not.toBeNull();
    expect(await errorCode(platform((tx) => archivePlan(tx, plan.id)))).toBe("not_found");
    // Ménage : la base de test garde son nombre de packs (vérifié par le test de la graine).
    await owner.update(subscriptions).set({ planId: onSale.id }).where(eq(subscriptions.planId, plan.id));
    await owner.delete(plans).where(eq(plans.id, plan.id));
  });

  it("le pack gratuit (repli en fin d'abonnement) ne se supprime jamais", async () => {
    const [basic] = await owner.select().from(plans).where(eq(plans.priceCents, 0)).limit(1);
    expect(await errorCode(platform((tx) => archivePlan(tx, basic.id)))).toBe("plan_is_fallback");
    expect(await platform((tx) => planUsage(tx, basic.id))).toMatchObject({
      fallback: true,
      deletable: false,
    });
  });
});
