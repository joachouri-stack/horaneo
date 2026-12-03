import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withPlatform, withTenant } from "@/db/access";
import * as s from "@/db/schema";
import { consentHistory, setMarketingConsent } from "@/modules/customers/consent";
import { mergeCustomers } from "@/modules/customers/customers";
import { importCustomers } from "@/modules/customers/import";
import { optOutOfMarketing } from "@/modules/customers/unsubscribe";
import { createTenantWithData } from "../setup/fixtures";
import { hasTestDatabase, openAppDb, openTestDb, type TestDb } from "../setup/db";

/** Historique de l'accord des clientes pour recevoir les offres (preuve CNIL). */
describe.skipIf(!hasTestDatabase)("historique du consentement", () => {
  let owner: TestDb;
  let app: TestDb;

  beforeAll(async () => {
    owner = await openTestDb();
    app = openAppDb();
  });

  afterAll(async () => {
    await app?.$client.end();
    await owner?.$client.end();
  });

  it("accord puis désinscription : la fiche suit, chaque changement est inscrit une seule fois", async () => {
    const { tenant, business, user, customer } = await createTenantWithData(owner, "consent-flow");
    const asTenant = <T>(fn: Parameters<typeof withTenant<T>>[1]) =>
      withTenant(tenant.id, fn, app, business.id);
    await owner
      .update(s.customers)
      .set({ emailConsent: false, smsConsent: false, consentAt: null, marketingOptOutAt: null })
      .where(eq(s.customers.id, customer.id));
    await owner.delete(s.customerConsentEvents).where(eq(s.customerConsentEvents.customerId, customer.id));

    const granted = new Date("2026-12-01T10:00:00Z");
    const changed = await asTenant((tx) =>
      setMarketingConsent(
        tx,
        tenant.id,
        [customer.id],
        { granted: true, source: "manager", recordedBy: user.id },
        granted,
      ),
    );
    expect(changed).toHaveLength(1);
    // Déjà d'accord : rien de plus dans l'historique.
    expect(
      await asTenant((tx) =>
        setMarketingConsent(tx, tenant.id, [customer.id], { granted: true, source: "manager" }, granted),
      ),
    ).toHaveLength(0);
    let [row] = await owner.select().from(s.customers).where(eq(s.customers.id, customer.id));
    expect(row).toMatchObject({
      emailConsent: true,
      smsConsent: true,
      consentAt: granted,
      marketingOptOutAt: null,
    });

    // Lien de désinscription : retrait inscrit, et un second clic ne change rien mais réussit.
    expect(await asTenant((tx) => optOutOfMarketing(tx, tenant.id, customer.id))).toBe(true);
    expect(await asTenant((tx) => optOutOfMarketing(tx, tenant.id, customer.id))).toBe(true);
    [row] = await owner.select().from(s.customers).where(eq(s.customers.id, customer.id));
    expect(row).toMatchObject({ emailConsent: false, smsConsent: false });
    expect(row.marketingOptOutAt).not.toBeNull();

    const history = await asTenant((tx) => consentHistory(tx, tenant.id, customer.id));
    expect(history.map((event) => [event.granted, event.source])).toEqual([
      [false, "unsubscribe"],
      [true, "manager"],
    ]);
    const [proof] = await owner
      .select()
      .from(s.customerConsentEvents)
      .where(
        and(eq(s.customerConsentEvents.customerId, customer.id), eq(s.customerConsentEvents.granted, true)),
      );
    expect(proof).toMatchObject({ recordedBy: user.id, businessId: business.id, createdAt: granted });
  });

  it("preuve intouchable : l'établissement ne peut ni modifier ni effacer l'historique", async () => {
    const { tenant, business, customer } = await createTenantWithData(owner, "consent-locked");
    const asTenant = <T>(fn: Parameters<typeof withTenant<T>>[1]) =>
      withTenant(tenant.id, fn, app, business.id);
    await asTenant((tx) =>
      setMarketingConsent(tx, tenant.id, [customer.id], { granted: false, source: "manager" }),
    );
    await expect(
      asTenant((tx) => tx.execute(sql`update customer_consent_events set granted = true`)),
    ).rejects.toThrow();
    await expect(asTenant((tx) => tx.execute(sql`delete from customer_consent_events`))).rejects.toThrow();
  });

  it("import avec accord et fusion de fiches : l'historique suit la fiche gardée", async () => {
    const { tenant, business, user, customer } = await createTenantWithData(owner, "consent-import");
    const asTenant = <T>(fn: Parameters<typeof withTenant<T>>[1]) =>
      withTenant(tenant.id, fn, app, business.id);
    await asTenant((tx) =>
      importCustomers(
        tx,
        tenant.id,
        {
          consent: true,
          rows: [
            {
              line: 2,
              firstName: "Inès",
              lastName: "",
              phone: "",
              email: "ines@example.com",
              notes: "",
              birthMonth: null,
              birthDay: null,
            },
          ],
        },
        new Date(),
        user.id,
      ),
    );
    const [ines] = await owner
      .select()
      .from(s.customers)
      .where(and(eq(s.customers.tenantId, tenant.id), eq(s.customers.email, "ines@example.com")));
    const imported = await asTenant((tx) => consentHistory(tx, tenant.id, ines.id));
    expect(imported.map((event) => [event.granted, event.source])).toEqual([[true, "import"]]);

    // Fusion par le rôle plateforme (comme dans l'espace : managerPlatformMutation).
    await withPlatform(
      (tx) => mergeCustomers(tx, tenant.id, { keepId: customer.id, removeId: ines.id }),
      app,
    );
    const merged = await asTenant((tx) => consentHistory(tx, tenant.id, customer.id));
    expect(merged.map((event) => event.source)).toContain("import");
  });
});
