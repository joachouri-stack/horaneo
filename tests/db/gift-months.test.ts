import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withPlatform } from "@/db/access";
import type { Transaction } from "@/db/client";
import { plans, subscriptions } from "@/db/schema";
import { giftMonths } from "@/modules/billing/gift-months";
import { withVatCents } from "@/modules/billing/vat";
import { AppError } from "@/modules/errors";
import { getPlatformSetting } from "@/modules/settings";
import { createTenant } from "@/modules/tenants/create";
import { createFakeBilling } from "../setup/fake-billing";
import { hasTestDatabase, openAppDb, openTestDb, type TestDb } from "../setup/db";

/** Mois offerts par l'administratrice : crédit TTC du prix du pack sur le compte Stripe du client. */
describe.skipIf(!hasTestDatabase)("mois offerts", () => {
  let owner: TestDb;
  let app: TestDb;
  const run = Date.now().toString(36);
  const billing = createFakeBilling();
  beforeAll(async () => {
    owner = await openTestDb();
    app = openAppDb();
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

  it("refusé sans abonnement par carte ; ensuite, crédit du prix du pack × mois", async () => {
    const slug = `offert-${run}`;
    const { tenant } = await platform((tx) =>
      createTenant(tx, { name: "Salon Offert", slug, planCode: "pro", managerEmail: `${slug}@example.com` }),
    );
    // Pas encore abonné par carte : refusé, rien n'est crédité.
    expect(await errorCode(platform((tx) => giftMonths(tx, tenant.id, { months: 2 }, billing.gateway)))).toBe(
      "gift_needs_subscription",
    );
    expect(billing.credits).toHaveLength(0);

    const [plan] = await owner.select().from(plans).where(eq(plans.code, "pro"));
    await owner
      .insert(subscriptions)
      .values({
        tenantId: tenant.id,
        planId: plan.id,
        stripeCustomerId: `cus_${run}`,
        stripeSubscriptionId: `sub_${run}`,
        status: "trialing",
      })
      .onConflictDoUpdate({
        target: subscriptions.tenantId,
        set: {
          planId: plan.id,
          stripeCustomerId: `cus_${run}`,
          stripeSubscriptionId: `sub_${run}`,
          status: "trialing",
        },
      });
    // Nombre de mois hors limites : refusé.
    expect(
      await errorCode(platform((tx) => giftMonths(tx, tenant.id, { months: 0 }, billing.gateway))),
    ).not.toBeNull();
    expect(
      await errorCode(platform((tx) => giftMonths(tx, tenant.id, { months: 13 }, billing.gateway))),
    ).not.toBeNull();

    // Pendant l'essai : 2 mois offerts, crédités TTC si les prix sont affichés HT.
    const result = await platform((tx) => giftMonths(tx, tenant.id, { months: "2" }, billing.gateway));
    const month = await platform(async (tx) =>
      (await getPlatformSetting(tx, "prices_display")) === "HT"
        ? withVatCents(plan.priceCents, Number(await getPlatformSetting(tx, "vat_rate_percent")))
        : plan.priceCents,
    );
    expect(result).toMatchObject({ months: 2, creditCents: month * 2 });
    expect(billing.credits).toHaveLength(1);
    expect(billing.credits[0]).toMatchObject({
      customerId: `cus_${run}`,
      amountCents: month * 2,
      description: "Offert : 2 mois",
    });
    // Sans Stripe configuré : refusé.
    expect(await errorCode(platform((tx) => giftMonths(tx, tenant.id, { months: 1 }, null)))).toBe(
      "billing_unavailable",
    );
  });
});
