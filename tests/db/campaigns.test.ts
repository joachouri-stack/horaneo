import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withPlatform, withTenant } from "@/db/access";
import * as s from "@/db/schema";
import {
  campaignChoices,
  deleteCampaignDraft,
  personalize,
  queueCampaignTest,
  saveCampaignDraft,
  startCampaignForCustomers,
} from "@/modules/campaigns/campaigns";
import { audienceCounts, countRecipients, listRecipients } from "@/modules/campaigns/recipients";
import { dispatchMessages } from "@/modules/messages/dispatch";
import { buildCampaignEmail } from "@/modules/messages/render";
import { createFakeSenders } from "../setup/fake-senders";
import { createTenantWithData } from "../setup/fixtures";
import { hasTestDatabase, openAppDb, openTestDb, type TestDb } from "../setup/db";

describe("prénom dans une campagne", () => {
  it("remplace {prénom}, avec la formule de repli ou sans rien", () => {
    expect(personalize("Bonjour {prénom}, à bientôt", "Léa", "")).toBe("Bonjour Léa, à bientôt");
    expect(personalize("Bonjour {Prenom} !", " ", "chère cliente")).toBe("Bonjour chère cliente !");
    expect(personalize("Bonjour {prénom}, à bientôt", null, "")).toBe("Bonjour, à bientôt");
  });
});

/** Campagnes e-mail : brouillon, aperçu au nom de l'établissement, e-mail de test. */
describe.skipIf(!hasTestDatabase)("campagnes e-mail", () => {
  let owner: TestDb;
  let app: TestDb;
  const options = {
    productName: "Sirine",
    appUrl: "http://localhost:3000",
    now: new Date("2026-12-03T10:00:00Z"),
    mediaUrl: (key: string) => `https://media.test/${key}`,
  };

  beforeAll(async () => {
    owner = await openTestDb();
    app = openAppDb();
  });

  afterAll(async () => {
    await app?.$client.end();
    await owner?.$client.end();
  });

  async function setup(tag: string, withCampaigns = true) {
    const data = await createTenantWithData(owner, tag);
    if (withCampaigns) {
      const [plan] = await owner.select().from(s.plans).where(eq(s.plans.code, "business"));
      await owner.update(s.tenants).set({ planId: plan.id }).where(eq(s.tenants.id, data.tenant.id));
    }
    const asTenant = <T>(fn: Parameters<typeof withTenant<T>>[1]) =>
      withTenant(data.tenant.id, fn, app, data.business.id);
    return { ...data, asTenant };
  }

  const draft = {
    subject: "{prénom}, une surprise pour vous",
    title: "Offre de décembre",
    body: "Bonjour {prénom},\n\nProfitez de -20 % sur les soins.",
    firstNameFallback: "chère cliente",
    buttonLabel: "Découvrir",
    buttonUrl: "https://exemple.fr/noel",
    segment: "inactive" as const,
    inactiveMonths: 6,
  };

  it("pack sans campagnes : refusé", async () => {
    const { tenant, asTenant } = await setup("campaign-locked", false);
    await expect(asTenant((tx) => saveCampaignDraft(tx, tenant.id, draft))).rejects.toMatchObject({
      code: "feature_unavailable",
    });
  });

  it("brouillon : enregistré, modifiable tant qu'il n'est pas parti, jamais l'offre d'un autre", async () => {
    const { tenant, user, asTenant } = await setup("campaign-draft");
    const other = await setup("campaign-other");
    const created = await asTenant((tx) => saveCampaignDraft(tx, tenant.id, draft, null, user.id));
    expect(created).toMatchObject({
      status: "draft",
      channel: "email",
      subject: draft.subject,
      audience: { segment: "inactive", inactiveMonths: 6 },
      createdBy: user.id,
    });
    const updated = await asTenant((tx) =>
      saveCampaignDraft(tx, tenant.id, { ...draft, subject: "Nouveau", segment: "all" as const }, created.id),
    );
    expect(updated).toMatchObject({ subject: "Nouveau", audience: { segment: "all" } });

    // Bouton sans lien ni offre ; offre d'un autre établissement.
    await expect(
      asTenant((tx) => saveCampaignDraft(tx, tenant.id, { ...draft, buttonUrl: "" })),
    ).rejects.toMatchObject({ code: "invalid" });
    const [foreign] = await owner
      .insert(s.promoCodes)
      .values({
        tenantId: other.tenant.id,
        businessId: other.business.id,
        code: "AUTRE10",
        discountType: "percent",
        discountValue: 10,
      })
      .returning();
    await expect(
      asTenant((tx) => saveCampaignDraft(tx, tenant.id, { ...draft, offer: `promo_code:${foreign.id}` })),
    ).rejects.toMatchObject({ code: "invalid" });

    // Partie : plus modifiable ni supprimable.
    await owner.update(s.campaigns).set({ status: "sent" }).where(eq(s.campaigns.id, created.id));
    await expect(asTenant((tx) => saveCampaignDraft(tx, tenant.id, draft, created.id))).rejects.toMatchObject(
      {
        code: "not_found",
      },
    );
    await expect(asTenant((tx) => deleteCampaignDraft(tx, tenant.id, created.id))).rejects.toMatchObject({
      code: "not_found",
    });
    // Un autre établissement ne la voit pas.
    await expect(
      other.asTenant((tx) => saveCampaignDraft(tx, other.tenant.id, draft, created.id)),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("e-mail au nom de l'établissement : prénom, offre, adresse et désinscription, jamais la marque de la plateforme", async () => {
    const { tenant, asTenant } = await setup("campaign-render");
    const [code] = await owner
      .insert(s.promoCodes)
      .values({ tenantId: tenant.id, code: "NOEL20", discountType: "percent", discountValue: 20 })
      .returning();
    const campaign = await asTenant((tx) =>
      saveCampaignDraft(tx, tenant.id, {
        ...draft,
        buttonLabel: "",
        buttonUrl: "",
        offer: `promo_code:${code.id}`,
      }),
    );
    const email = await asTenant((tx) =>
      buildCampaignEmail(
        tx,
        tenant.id,
        campaign,
        {
          firstName: "Léa",
          unsubscribe: {
            page: "https://site.test/desabonnement?t=x",
            oneClick: "https://site.test/un-clic?t=x",
          },
        },
        options,
      ),
    );
    expect(email?.subject).toBe("Léa, une surprise pour vous");
    expect(email?.text).toContain("Bonjour Léa,");
    expect(email?.text).toContain("NOEL20");
    expect(email?.text).toContain(tenant.name);
    expect(email?.html).toContain("https://site.test/desabonnement?t=x");
    expect(email?.html).not.toContain("Sirine");

    // Sans prénom : la formule de repli.
    const anonymous = await asTenant((tx) =>
      buildCampaignEmail(tx, tenant.id, campaign, { firstName: null, unsubscribe: null }, options),
    );
    expect(anonymous?.text).toContain("Bonjour chère cliente,");
  });

  it("choix de l'éditeur : codes actifs et non expirés, jamais les codes personnels", async () => {
    const { tenant, customer, asTenant } = await setup("campaign-choices");
    await owner.insert(s.promoCodes).values([
      {
        tenantId: tenant.id,
        code: "VALIDE",
        discountType: "percent",
        discountValue: 10,
        validUntil: new Date("2027-01-31T00:00:00Z"),
      },
      {
        tenantId: tenant.id,
        code: "EXPIRE",
        discountType: "percent",
        discountValue: 10,
        validUntil: new Date("2026-11-01T00:00:00Z"),
      },
      {
        tenantId: tenant.id,
        code: "PERSO",
        discountType: "percent",
        discountValue: 10,
        customerId: customer.id,
      },
    ]);
    const found = await asTenant((tx) => campaignChoices(tx, tenant.id, "2026-12-03", options.now));
    const codes = found.promoCodes.map((code) => code.code);
    expect(codes).toContain("VALIDE");
    expect(codes).not.toContain("EXPIRE");
    expect(codes).not.toContain("PERSO");
  });

  it("destinataires : seulement les clientes d'accord, avec une adresse, ni bloquées, ni désinscrites, ni anonymisées", async () => {
    const { tenant, business, customer, staff, asTenant } = await setup("campaign-recipients");
    const now = new Date("2026-12-03T10:00:00Z");
    const old = new Date("2026-01-10T10:00:00Z");
    // Fiche du jeu d'essai : sans accord.
    await owner.update(s.customers).set({ emailConsent: false }).where(eq(s.customers.id, customer.id));
    const consent = { emailConsent: true, consentAt: old };
    const people = await owner
      .insert(s.customers)
      .values(
        [
          { firstName: "Alice", email: "alice@example.com", ...consent, createdAt: old },
          { firstName: "Bea", email: "bea@example.com", createdAt: old },
          {
            firstName: "Chloé",
            email: "chloe@example.com",
            ...consent,
            marketingOptOutAt: old,
            createdAt: old,
          },
          { firstName: "Dina", email: "dina@example.com", ...consent, blockedAt: old, createdAt: old },
          { firstName: "Emma", phone: "+33611223344", ...consent, createdAt: old },
          { firstName: "Fanny", email: "fanny@example.com", ...consent, anonymizedAt: old, createdAt: old },
          // Nouvelle : fiche de la semaine.
          {
            firstName: "Gaëlle",
            email: "gaelle@example.com",
            ...consent,
            createdAt: new Date("2026-11-28T10:00:00Z"),
          },
          // Fidèle et pas revenue depuis quatre mois.
          { firstName: "Hélène", email: "helene@example.com", ...consent, createdAt: old },
        ].map((row) => ({ tenantId: tenant.id, businessId: business.id, locale: "fr", ...row })),
      )
      .returning();
    const helene = people.find((row) => row.firstName === "Hélène")!;
    const alice = people.find((row) => row.firstName === "Alice")!;
    const visit = (customerId: string, day: string) => ({
      tenantId: tenant.id,
      businessId: business.id,
      customerId,
      staffId: staff.id,
      startsAt: new Date(`${day}T09:00:00Z`),
      endsAt: new Date(`${day}T10:00:00Z`),
      blockedUntil: new Date(`${day}T10:00:00Z`),
      status: "attended" as const,
      source: "manual" as const,
      totalCents: 5000,
      depositCents: 0,
    });
    await owner
      .insert(s.appointments)
      .values([
        visit(helene.id, "2026-06-02"),
        visit(helene.id, "2026-07-02"),
        visit(helene.id, "2026-08-02"),
        visit(alice.id, "2026-11-20"),
      ]);

    const names = async (audience: Parameters<typeof listRecipients>[3]) =>
      (await asTenant((tx) => listRecipients(tx, tenant.id, business.id, audience, now))).map(
        (row) => row.firstName,
      );
    expect(await names({ segment: "all" })).toEqual(["Alice", "Gaëlle", "Hélène"]);
    expect(await names({ segment: "loyal" })).toEqual(["Hélène"]);
    expect(await names({ segment: "new" })).toEqual(["Gaëlle"]);
    expect(await names({ segment: "inactive", inactiveMonths: 3 })).toEqual(["Hélène"]);
    expect(await names({ segment: "inactive", inactiveMonths: 6 })).toEqual([]);
    expect(await asTenant((tx) => countRecipients(tx, tenant.id, business.id, { segment: "all" }, now))).toBe(
      3,
    );
    expect(await asTenant((tx) => audienceCounts(tx, tenant.id, business.id, now, [3, 6]))).toEqual({
      all: 3,
      loyal: 1,
      new: 1,
      inactive: { 3: 1, 6: 0 },
    });
  });

  it("clientes cochées dans la liste : brouillon pour elles seules, joignables, jamais celles d'un autre", async () => {
    const { tenant, business, user, asTenant } = await setup("campaign-selected");
    const other = await setup("campaign-selected-other");
    const now = new Date("2026-12-03T10:00:00Z");
    const old = new Date("2026-01-10T10:00:00Z");
    const consent = { emailConsent: true, consentAt: old };
    const people = await owner
      .insert(s.customers)
      .values(
        [
          { firstName: "Alice", email: "alice@example.com", ...consent },
          { firstName: "Bea", email: "bea@example.com" },
          { firstName: "Chloé", email: "chloe@example.com", ...consent },
        ].map((row) => ({
          tenantId: tenant.id,
          businessId: business.id,
          locale: "fr",
          createdAt: old,
          ...row,
        })),
      )
      .returning();
    const id = (name: string) => people.find((row) => row.firstName === name)!.id;
    const created = await asTenant((tx) =>
      startCampaignForCustomers(
        tx,
        tenant.id,
        { customerIds: [id("Alice"), id("Bea"), id("Alice"), other.customer.id] },
        user.id,
      ),
    );
    expect(created.status).toBe("draft");
    expect(created.subject).toBe("");
    // Doublon et fiche d'une autre entreprise retirés.
    expect(created.audience).toEqual({ segment: "selected", customerIds: [id("Alice"), id("Bea")] });
    // Bea n'a pas accepté les offres : seule Alice recevra l'e-mail (Chloé n'est pas cochée).
    const recipients = await asTenant((tx) =>
      listRecipients(tx, tenant.id, business.id, created.audience, now),
    );
    expect(recipients.map((row) => row.firstName)).toEqual(["Alice"]);

    // L'éditeur garde la sélection, ou passe à un groupe.
    const kept = await asTenant((tx) =>
      saveCampaignDraft(
        tx,
        tenant.id,
        { ...draft, segment: "selected", customerIds: [id("Alice"), id("Chloé")] },
        created.id,
      ),
    );
    expect(kept.audience).toEqual({ segment: "selected", customerIds: [id("Alice"), id("Chloé")] });
    expect(await asTenant((tx) => countRecipients(tx, tenant.id, business.id, kept.audience, now))).toBe(2);
    expect(
      await asTenant((tx) =>
        countRecipients(tx, tenant.id, business.id, { segment: "selected", customerIds: [] }, now),
      ),
    ).toBe(0);

    // Aucune fiche de l'entreprise : refusé.
    await expect(
      asTenant((tx) => startCampaignForCustomers(tx, tenant.id, { customerIds: [other.customer.id] })),
    ).rejects.toMatchObject({ code: "invalid" });
  });

  it("« Pas revenues depuis » : seulement un des choix proposés", async () => {
    const { tenant, asTenant } = await setup("campaign-months");
    await expect(
      asTenant((tx) => saveCampaignDraft(tx, tenant.id, { ...draft, inactiveMonths: 5 })),
    ).rejects.toThrow();
  });

  it("« M'envoyer un test » : l'e-mail réel, marqué [Test], à l'adresse de la personne connectée", async () => {
    const { tenant, asTenant } = await setup("campaign-test");
    const campaign = await asTenant((tx) => saveCampaignDraft(tx, tenant.id, draft));
    await asTenant((tx) =>
      queueCampaignTest(tx, tenant.id, campaign.id, { email: "gerante@example.com", firstName: "Inès" }),
    );
    const rows = await owner
      .select({ id: s.messageLog.id })
      .from(s.messageLog)
      .where(and(eq(s.messageLog.tenantId, tenant.id), eq(s.messageLog.templateKey, "campaign.test")));
    expect(rows).toHaveLength(1);
    const fake = createFakeSenders();
    await dispatchMessages((fn) => withPlatform(fn, app), fake.senders, {
      ...options,
      ids: rows.map((row) => row.id),
    });
    expect(fake.emails).toHaveLength(1);
    expect(fake.emails[0]).toMatchObject({
      to: ["gerante@example.com"],
      subject: "[Test] Inès, une surprise pour vous",
      fromName: tenant.name,
    });
  });
});
