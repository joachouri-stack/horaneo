import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withPlatform, withTenant } from "@/db/access";
import * as s from "@/db/schema";
import {
  bulkGrantConsent,
  consentHistory,
  emailReach,
  grantableCustomers,
  setMarketingConsent,
} from "@/modules/customers/consent";
import { mergeCustomers, saveCustomer } from "@/modules/customers/customers";
import { importCustomers } from "@/modules/customers/import";
import {
  offersOptInUrl,
  optInToMarketing,
  optOutOfMarketing,
  readOffersOptInToken,
} from "@/modules/customers/unsubscribe";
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

  /** Quelques fiches dans des états différents, pour une entreprise. */
  async function people(label: string) {
    const data = await createTenantWithData(owner, label);
    const { tenant, business } = data;
    const add = (values: Partial<typeof s.customers.$inferInsert>) =>
      owner
        .insert(s.customers)
        .values({ tenantId: tenant.id, businessId: business.id, firstName: "X", ...values })
        .returning()
        .then((rows) => rows[0]);
    const nina = await add({ firstName: "Nina", email: `nina-${label}@example.com` });
    const lou = await add({ firstName: "Lou", phone: "+33611111111" });
    const zoe = await add({
      firstName: "Zoé",
      email: `zoe-${label}@example.com`,
      marketingOptOutAt: new Date("2026-11-01T10:00:00Z"),
    });
    const ana = await add({ firstName: "Ana", email: `ana-${label}@example.com`, blockedAt: new Date() });
    const ok = await add({
      firstName: "Inès",
      email: `ines-${label}@example.com`,
      emailConsent: true,
      smsConsent: true,
      consentAt: new Date(),
    });
    const ghost = await add({ firstName: "Sans contact" });
    // La fiche de la fixture : sans accord.
    await owner
      .update(s.customers)
      .set({ emailConsent: false, smsConsent: false, consentAt: null, marketingOptOutAt: null })
      .where(eq(s.customers.id, data.customer.id));
    const asTenant = <T>(fn: Parameters<typeof withTenant<T>>[1]) =>
      withTenant(tenant.id, fn, app, business.id);
    return { ...data, asTenant, nina, lou, zoe, ana, ok, ghost };
  }

  it("fiche cliente : la case enregistre l'accord ou le retrait, rien quand elle ne change pas", async () => {
    const { tenant, user, nina, asTenant } = await people("consent-form");
    const save = (marketingConsent: boolean | undefined, admin = false) =>
      asTenant((tx) =>
        saveCustomer(tx, tenant.id, { firstName: "Nina", email: nina.email!, marketingConsent }, nina.id, {
          userId: user.id,
          admin,
        }),
      );
    await save(false);
    await save(undefined);
    expect(await asTenant((tx) => consentHistory(tx, tenant.id, nina.id))).toEqual([]);
    await save(true);
    await save(true);
    await save(false, true);
    const history = await asTenant((tx) => consentHistory(tx, tenant.id, nina.id));
    expect(history.map((event) => [event.granted, event.source])).toEqual([
      [false, "admin"],
      [true, "manager"],
    ]);
  });

  it("joignables et action groupée : jamais les désinscrites, les bloquées ni les fiches sans contact", async () => {
    const { tenant, user, customer, nina, lou, zoe, ana, ok, ghost, asTenant } = await people("consent-bulk");
    expect(await asTenant((tx) => emailReach(tx, tenant.id))).toMatchObject({
      reachable: 1,
      noEmail: 2,
      optedOut: 1,
      blocked: 1,
      noConsent: 2,
    });
    const proposed = await asTenant((tx) => grantableCustomers(tx, tenant.id));
    expect(proposed.rows.map((row) => row.id).sort()).toEqual([customer.id, nina.id, lou.id].sort());

    // Sélection : seules les fiches proposées sont marquées (Zoé désinscrite est ignorée).
    expect(
      await asTenant((tx) =>
        bulkGrantConsent(
          tx,
          tenant.id,
          { scope: "selected", customerIds: [nina.id, zoe.id] },
          { userId: user.id, admin: false },
        ),
      ),
    ).toEqual({ marked: 1 });
    // Toutes : le reste des fiches proposées.
    expect(
      await asTenant((tx) =>
        bulkGrantConsent(tx, tenant.id, { scope: "all" }, { userId: user.id, admin: true }),
      ),
    ).toEqual({ marked: 2 });
    const rows = await owner
      .select({ id: s.customers.id, consent: s.customers.emailConsent })
      .from(s.customers)
      .where(eq(s.customers.tenantId, tenant.id));
    const consent = Object.fromEntries(rows.map((row) => [row.id, row.consent]));
    expect(consent).toMatchObject({
      [nina.id]: true,
      [lou.id]: true,
      [customer.id]: true,
      [zoe.id]: false,
      [ana.id]: false,
      [ok.id]: true,
      [ghost.id]: false,
    });
    const [ninaEvent] = await asTenant((tx) => consentHistory(tx, tenant.id, nina.id));
    const [louEvent] = await asTenant((tx) => consentHistory(tx, tenant.id, lou.id));
    expect([ninaEvent.source, louEvent.source]).toEqual(["manager", "admin"]);
  });

  it("import « mettre à jour » : complète les champs vides sans rien écraser, accord sauf désinscrites", async () => {
    const { tenant, user, nina, zoe, asTenant } = await people("consent-update");
    await owner.update(s.customers).set({ lastName: "Garde" }).where(eq(s.customers.id, nina.id));
    const line = (n: number, values: Record<string, unknown>) => ({
      line: n,
      firstName: "",
      lastName: "",
      phone: "",
      email: "",
      notes: "",
      birthMonth: null,
      birthDay: null,
      ...values,
    });
    const report = await asTenant((tx) =>
      importCustomers(
        tx,
        tenant.id,
        {
          consent: true,
          updateExisting: true,
          rows: [
            line(2, {
              firstName: "Nina",
              lastName: "Remplacé",
              email: nina.email,
              phone: "06 22 33 44 55",
              notes: "Peau sensible",
              birthMonth: 5,
              birthDay: 12,
            }),
            line(3, { firstName: "Zoé", email: zoe.email }),
          ],
        },
        new Date(),
        user.id,
      ),
    );
    expect(report).toMatchObject({ created: 0, duplicates: 2, updated: 1 });
    const [after] = await owner.select().from(s.customers).where(eq(s.customers.id, nina.id));
    expect(after).toMatchObject({
      lastName: "Garde",
      phone: "+33622334455",
      notes: "Peau sensible",
      birthMonth: 5,
      birthDay: 12,
      emailConsent: true,
    });
    const [zoeAfter] = await owner.select().from(s.customers).where(eq(s.customers.id, zoe.id));
    expect(zoeAfter.emailConsent).toBe(false);
    const history = await asTenant((tx) => consentHistory(tx, tenant.id, nina.id));
    expect(history.map((event) => event.source)).toEqual(["import"]);
  });

  it("lien « Recevoir nos offres » : la cliente donne son accord, jamais une fiche bloquée", async () => {
    const { tenant, business, nina, ana, asTenant } = await people("consent-optin");
    const url = offersOptInUrl("https://institut.example", { businessId: business.id, customerId: nina.id });
    const token = new URL(url).searchParams.get("t")!;
    expect(readOffersOptInToken(token)).toEqual({ businessId: business.id, customerId: nina.id });
    expect(await asTenant((tx) => optInToMarketing(tx, tenant.id, nina.id))).toBe(true);
    expect(await asTenant((tx) => optInToMarketing(tx, tenant.id, ana.id))).toBe(false);
    const history = await asTenant((tx) => consentHistory(tx, tenant.id, nina.id));
    expect(history.map((event) => [event.granted, event.source])).toEqual([[true, "offers_link"]]);
  });
});
