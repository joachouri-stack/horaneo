import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withPlatform, withTenant } from "@/db/access";
import type { Transaction } from "@/db/client";
import { appointments, customers, messageLog, plans, subscriptions, tenantDomains } from "@/db/schema";
import { createBooking } from "@/modules/booking/create";
import { loadBookingContext } from "@/modules/booking/availability";
import { localToUtc } from "@/modules/booking/time";
import { saveService } from "@/modules/catalog/services";
import { dispatchMessages } from "@/modules/messages/dispatch";
import { recentEmails } from "@/modules/messages/health";
import { replaceOpeningHours } from "@/modules/schedule/opening-hours";
import { setPlatformSetting } from "@/modules/settings";
import { cleanDemoBookings, demoTenantWarning } from "@/modules/site/demo";
import { saveStaff } from "@/modules/team/staff";
import { createTenant } from "@/modules/tenants/create";
import { changeStatus } from "@/modules/tenants/update";
import { createFakeSenders } from "../setup/fake-senders";
import { hasTestDatabase, openAppDb, openTestDb, type TestDb } from "../setup/db";
import { updatePlatformSettings } from "@/modules/billing/admin";

/** Site de démonstration : réservations fictives (ni paiement, ni SMS, ni alerte à la gérante), effacées au bout d'un jour. */
describe.skipIf(!hasTestDatabase)("site de démonstration", () => {
  let app: TestDb;
  let owner: TestDb;
  const TZ = "Europe/Paris";
  const NOW = localToUtc("2026-10-05", "09:00", TZ);
  beforeAll(async () => {
    app = openAppDb();
    owner = await openTestDb();
  });
  afterAll(async () => {
    await withPlatform((tx) => setPlatformSetting(tx, "demo_tenant_id", ""), app);
    await app?.$client.end();
    await owner?.$client.end();
  });
  const platform = <T>(fn: (tx: Transaction) => Promise<T>) => withPlatform(fn, app);
  const asTenant = <T>(tenantId: string, fn: (tx: Transaction) => Promise<T>) =>
    withTenant(tenantId, fn, app);

  it("pas de paiement, seulement la confirmation par e-mail, puis réservation et cliente effacées le lendemain", async () => {
    const slug = `demo-${Date.now()}`;
    const { tenant } = await platform((tx) =>
      createTenant(tx, {
        name: `Institut démo ${slug}`,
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
    await platform((tx) => setPlatformSetting(tx, "demo_tenant_id", id));

    const context = await asTenant(id, (tx) => loadBookingContext(tx, id));
    expect(context.features.onlinePayment).toBe(false);

    const booked = await asTenant(id, (tx) =>
      createBooking(
        tx,
        id,
        {
          serviceIds: [service.id],
          staffId: null,
          start: localToUtc("2026-10-06", "10:00", TZ),
          customer: { firstName: "Visiteuse", email: `${slug}-visite@example.com`, phone: "06 12 34 56 78" },
          locale: "fr",
        },
        { now: NOW },
      ),
    );
    // La visiteuse reçoit sa confirmation par e-mail, comme une vraie cliente ;
    // ni SMS, ni alerte à la gérante (adresse fictive du site de démonstration).
    const rows = await owner.select().from(messageLog).where(eq(messageLog.tenantId, id));
    const fake = createFakeSenders();
    await dispatchMessages(platform, fake.senders, {
      productName: "Sirine",
      appUrl: "http://localhost:3000",
      now: NOW,
      ids: rows.map((row) => row.id),
    });
    expect(fake.emails.map((email) => email.to).flat()).toEqual([`${slug}-visite@example.com`]);
    expect(fake.sms).toHaveLength(0);
    // L'admin voit ce qui est parti et ce qui a été écarté (et pourquoi).
    const recent = (await platform((tx) => recentEmails(tx, 50))).filter(
      (email) => email.tenantName === `Institut démo ${slug}`,
    );
    const byTemplate = Object.fromEntries(recent.map((email) => [email.template, email]));
    expect(byTemplate["customer.confirmation"]).toMatchObject({ state: "sent" });
    expect(byTemplate["manager.new_booking"]).toMatchObject({ state: "skipped", error: "demo" });

    // Encore là le jour même, effacée le lendemain avec la cliente.
    await owner.update(appointments).set({ createdAt: NOW }).where(eq(appointments.id, booked.appointmentId));
    expect((await platform((tx) => cleanDemoBookings(tx, NOW))).appointments).toBe(0);
    const later = new Date(NOW.getTime() + 25 * 60 * 60_000);
    expect(await platform((tx) => cleanDemoBookings(tx, later))).toEqual({ appointments: 1, customers: 1 });
    expect(await owner.select().from(customers).where(eq(customers.tenantId, id))).toHaveLength(0);
  });
  it("garde-fou : alerte si le site de démonstration est celui d'un vrai salon", async () => {
    const slug = `demo-garde-${Date.now()}`;
    const { tenant } = await platform((tx) =>
      createTenant(tx, { name: `Salon ${slug}`, slug, planCode: "pro", managerEmail: `${slug}@example.com` }),
    );
    await platform((tx) => setPlatformSetting(tx, "demo_tenant_id", tenant.id));
    // Sous-domaine de la plateforme, sans abonnement payant : rien d'inquiétant.
    expect(await platform((tx) => demoTenantWarning(tx))).toBeNull();
    // Son propre nom de domaine : alerte.
    await owner
      .insert(tenantDomains)
      .values({ tenantId: tenant.id, hostname: `${slug}.fr`, type: "custom", status: "active" });
    expect(await platform((tx) => demoTenantWarning(tx))).toEqual({
      name: `Salon ${slug}`,
      ownDomain: `${slug}.fr`,
      paying: false,
      smsBought: false,
    });
    // Abonnement payant en cours : alerte aussi.
    await owner.delete(tenantDomains).where(eq(tenantDomains.hostname, `${slug}.fr`));
    const [plan] = await owner.select().from(plans).where(eq(plans.code, "pro"));
    await owner
      .insert(subscriptions)
      .values({ tenantId: tenant.id, planId: plan.id, stripeSubscriptionId: `sub_${slug}`, status: "active" })
      .onConflictDoUpdate({
        target: subscriptions.tenantId,
        set: { stripeSubscriptionId: `sub_${slug}`, status: "active" },
      });
    expect(await platform((tx) => demoTenantWarning(tx))).toMatchObject({ ownDomain: null, paying: true });
    // Pas de site de démonstration : rien.
    await platform((tx) => setPlatformSetting(tx, "demo_tenant_id", ""));
    expect(await platform((tx) => demoTenantWarning(tx))).toBeNull();
    // Choisir ce vrai salon comme site de démonstration est refusé.
    await expect(
      platform((tx) => updatePlatformSettings(tx, { demo_tenant_id: tenant.id })),
    ).rejects.toMatchObject({ code: "demo_tenant_real" });
  });
});
