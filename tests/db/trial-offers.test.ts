import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withPlatform } from "@/db/access";
import type { Transaction } from "@/db/client";
import { orders, trialOffers, users } from "@/db/schema";
import { getPlatformSetting } from "@/modules/settings";
import {
  deleteTrialOffer,
  findOpenTrialOffer,
  saveTrialOffer,
  trialDaysFor,
} from "@/modules/billing/trial-offers";
import { createOrder, markOrderPaid } from "@/modules/orders/orders";
import { AppError } from "@/modules/errors";
import { createFakeBilling } from "../setup/fake-billing";
import { openSales } from "../setup/fixtures";
import { hasTestDatabase, openAppDb, openTestDb, withLegacyCatalog, type TestDb } from "../setup/db";

/** Essai offert à une future cliente : la page de paiement affiche cet essai, une seule fois. */
describe.skipIf(!hasTestDatabase)("essai offert", () => {
  let owner: TestDb;
  let app: TestDb;
  let restoreCatalog: (() => Promise<void>) | undefined;
  let closeSales: (() => Promise<unknown>) | undefined;
  const run = Date.now().toString(36);
  const billing = createFakeBilling();
  const urls = (orderId: string) => ({
    successUrl: `https://app.test/commander/merci?commande=${orderId}`,
    cancelUrl: "https://app.test/commander",
  });

  beforeAll(async () => {
    owner = await openTestDb();
    restoreCatalog = await withLegacyCatalog(owner, { freeOnSale: true });
    app = openAppDb();
    closeSales = await openSales(owner);
  });
  afterAll(async () => {
    await restoreCatalog?.();
    await closeSales?.();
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
  async function order(email: string, tag: string) {
    const [user] = await owner.insert(users).values({ email }).returning();
    const created = await platform((tx) =>
      createOrder(
        tx,
        user.id,
        {
          planCode: "essentiel",
          businessName: `Essai ${tag}`,
          activity: "Coiffure",
          phone: "06 12 34 56 78",
        },
        billing.gateway,
        urls,
      ),
    );
    const [row] = await owner.select().from(orders).where(eq(orders.id, created.orderId));
    return { row, checkout: billing.checkouts.get(row.stripeCheckoutSessionId!)! };
  }

  it("3 mois offerts à une adresse : essai de 3 mois sur la page de paiement, puis consommé", async () => {
    const email = `Essai-Offert-${run}@Example.com`;
    const offer = await platform((tx) => saveTrialOffer(tx, { email, months: "3" }));
    expect(offer).toMatchObject({ email: email.toLowerCase(), months: 3, usedAt: null });

    const { row, checkout } = await order(email.toLowerCase(), "a");
    const days = checkout.trialDays!;
    expect(days).toBeGreaterThanOrEqual(89);
    expect(days).toBeLessThanOrEqual(92);
    expect(days).toBe(trialDaysFor(3, new Date(row.createdAt)));
    const [linked] = await owner.select().from(trialOffers).where(eq(trialOffers.id, offer.id));
    expect(linked.orderId).toBe(row.id);

    await platform((tx) =>
      markOrderPaid(tx, { orderId: row.id, subscriptionId: `sub_essai_${run}`, customerId: null }),
    );
    const [used] = await owner.select().from(trialOffers).where(eq(trialOffers.id, offer.id));
    expect(used.usedAt).not.toBeNull();
    // Déjà servi : ni modifiable, ni supprimable.
    expect(await errorCode(platform((tx) => saveTrialOffer(tx, { email, months: "2" })))).toBe(
      "trial_offer_used",
    );
    expect(await errorCode(platform((tx) => deleteTrialOffer(tx, offer.id)))).toBe("not_found");
  });

  it("sans offre : essai habituel ; adresse invalide ou durée hors limites refusées", async () => {
    const { checkout } = await order(`sans-offre-${run}@example.com`, "b");
    const usual = Number(await platform((tx) => getPlatformSetting(tx, "trial_days")));
    expect(checkout.trialDays ?? 0).toBe(usual);
    expect(await errorCode(platform((tx) => saveTrialOffer(tx, { email: "pas-un-email", months: 3 })))).toBe(
      "invalid",
    );
    for (const months of [0, 13]) {
      expect(
        await errorCode(platform((tx) => saveTrialOffer(tx, { email: `x-${run}@example.com`, months }))),
      ).toBe("invalid");
    }
  });

  it("offre retirée avant la commande : plus d'effet", async () => {
    const email = `retire-${run}@example.com`;
    const offer = await platform((tx) => saveTrialOffer(tx, { email, months: 6 }));
    await platform((tx) => deleteTrialOffer(tx, offer.id));
    const { checkout } = await order(email, "c");
    const usual = Number(await platform((tx) => getPlatformSetting(tx, "trial_days")));
    expect(checkout.trialDays ?? 0).toBe(usual);
  });

  it("page de commande : l'offre se retrouve par son lien ou par l'adresse connectée", async () => {
    const email = `lien-${run}@example.com`;
    const offer = await platform((tx) => saveTrialOffer(tx, { email, months: 3 }));
    const other = await platform((tx) =>
      saveTrialOffer(tx, { email: `autre-${run}@example.com`, months: 2 }),
    );
    const find = (input: { offerId?: string | null; email?: string | null }) =>
      platform((tx) => findOpenTrialOffer(tx, input));
    expect((await find({ offerId: offer.id }))?.months).toBe(3);
    expect((await find({ email: email.toUpperCase() }))?.id).toBe(offer.id);
    // Connectée avec une autre adresse : le lien d'une autre cliente ne s'applique pas.
    expect(await find({ offerId: offer.id, email: `personne-${run}@example.com` })).toBeNull();
    expect(await find({ offerId: "pas-un-identifiant" })).toBeNull();
    expect(await find({})).toBeNull();
    await platform((tx) => deleteTrialOffer(tx, other.id));
    expect(await find({ offerId: other.id })).toBeNull();
  });
});
