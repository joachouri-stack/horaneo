import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withPlatform, withTenant } from "@/db/access";
import * as s from "@/db/schema";
import { saveCampaignDraft } from "@/modules/campaigns/campaigns";
import {
  cancelScheduledCampaign,
  campaignProgress,
  recordEmailEvents,
  runCampaigns,
  scheduleCampaign,
} from "@/modules/campaigns/sending";
import { anonymizeCustomer } from "@/modules/customers/customers";
import { createFakeSenders } from "../setup/fake-senders";
import { createTenantWithData } from "../setup/fixtures";
import { hasTestDatabase, openAppDb, openTestDb, type TestDb } from "../setup/db";

/** Envoi des campagnes : confirmation, programmation, envoi par lots sans doublon, retours. */
describe.skipIf(!hasTestDatabase)("envoi des campagnes e-mail", () => {
  let owner: TestDb;
  let app: TestDb;
  const NOW = new Date("2026-12-03T10:00:00Z");
  const options = (now = NOW) => ({ productName: "Sirine", appUrl: "http://localhost:3000", now });

  beforeAll(async () => {
    owner = await openTestDb();
    app = openAppDb();
  });

  afterAll(async () => {
    await app?.$client.end();
    await owner?.$client.end();
  });

  const platform = <T>(fn: Parameters<typeof withPlatform<T>>[0]) => withPlatform(fn, app);

  /** Établissement au pack Business, trois clientes d'accord (dont une sans prénom utile). */
  async function setup(tag: string) {
    const data = await createTenantWithData(owner, tag);
    const [plan] = await owner.select().from(s.plans).where(eq(s.plans.code, "business"));
    await owner.update(s.tenants).set({ planId: plan.id }).where(eq(s.tenants.id, data.tenant.id));
    await owner.update(s.customers).set({ emailConsent: false }).where(eq(s.customers.id, data.customer.id));
    const consent = { emailConsent: true, consentAt: new Date("2026-01-01T00:00:00Z") };
    const people = await owner
      .insert(s.customers)
      .values(
        [
          { firstName: "Alice", email: `alice-${tag}@example.com` },
          { firstName: "Bea", email: `bea-${tag}@example.com` },
          { firstName: "Chloé", email: `chloe-${tag}@example.com` },
        ].map((row) => ({
          tenantId: data.tenant.id,
          businessId: data.business.id,
          locale: "fr",
          ...consent,
          ...row,
        })),
      )
      .returning();
    const asTenant = <T>(fn: Parameters<typeof withTenant<T>>[1]) =>
      withTenant(data.tenant.id, fn, app, data.business.id);
    const campaign = await asTenant((tx) =>
      saveCampaignDraft(tx, data.tenant.id, {
        subject: "{prénom}, la saison des soins",
        body: "Bonjour {prénom},",
      }),
    );
    return { ...data, people, asTenant, campaign };
  }

  const recipientsOf = (campaignId: string) =>
    owner.select().from(s.campaignRecipients).where(eq(s.campaignRecipients.campaignId, campaignId));

  it("confirmation : nombre vérifié, date à venir, rien à envoyer sans destinataire", async () => {
    const { tenant, user, asTenant, campaign } = await setup("send-confirm");
    const schedule = (input: Parameters<typeof scheduleCampaign>[3]) =>
      asTenant((tx) => scheduleCampaign(tx, tenant.id, campaign.id, input, user.id, NOW));
    await expect(schedule({ when: "now", expected: 5 })).rejects.toMatchObject({
      code: "campaign_count_changed",
    });
    await expect(
      schedule({ when: "later", date: "2026-12-02", time: "10:00", expected: 3 }),
    ).rejects.toMatchObject({ code: "campaign_date_past" });
    const scheduled = await schedule({ when: "later", date: "2026-12-10", time: "09:30", expected: 3 });
    expect(scheduled.count).toBe(3);
    // Programmée : plus modifiable, mais annulable (elle redevient un brouillon).
    await expect(
      asTenant((tx) => saveCampaignDraft(tx, tenant.id, { subject: "x", body: "y" }, campaign.id)),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(schedule({ when: "now", expected: 3 })).rejects.toMatchObject({
      code: "campaign_not_draft",
    });
    await asTenant((tx) => cancelScheduledCampaign(tx, tenant.id, campaign.id));
    const [back] = await owner.select().from(s.campaigns).where(eq(s.campaigns.id, campaign.id));
    expect(back).toMatchObject({ status: "draft", scheduledAt: null });

    // Plus personne d'accord : impossible d'envoyer.
    await owner.update(s.customers).set({ emailConsent: false }).where(eq(s.customers.tenantId, tenant.id));
    await expect(schedule({ when: "now", expected: 0 })).rejects.toMatchObject({
      code: "campaign_no_recipients",
    });
  });

  it("envoi par lots : au nom de l'établissement, réponses à la gérante, désinscription personnelle, jamais deux fois", async () => {
    const { tenant, user, people, asTenant, campaign } = await setup("send-batches");
    await owner.update(s.tenants).set({ email: "contact@institut.test" }).where(eq(s.tenants.id, tenant.id));
    await asTenant((tx) =>
      scheduleCampaign(tx, tenant.id, campaign.id, { when: "now", expected: 3 }, user.id, NOW),
    );
    const fake = createFakeSenders();

    // Premier passage : liste figée, un seul e-mail (rythme limité).
    const first = await runCampaigns(platform, fake.senders, options(), { perTick: 1 });
    expect(first).toMatchObject({ started: 1, sent: 1, finished: 0 });
    expect(await recipientsOf(campaign.id)).toHaveLength(3);
    // Une cliente encore en attente se désinscrit pendant l'envoi : elle est écartée.
    const waiting = (await recipientsOf(campaign.id)).find((row) => row.status === "pending")!;
    await owner
      .update(s.customers)
      .set({ marketingOptOutAt: NOW })
      .where(eq(s.customers.id, waiting.customerId!));
    const second = await runCampaigns(platform, fake.senders, options(), { perTick: 10 });
    expect(second).toMatchObject({ started: 0, finished: 1 });
    // Passage suivant : plus rien à envoyer.
    const third = await runCampaigns(platform, fake.senders, options(), { perTick: 10 });
    expect(third).toMatchObject({ sent: 0, finished: 0 });

    const sentTo = fake.emails.map((email) => email.to[0]);
    expect(sentTo).toHaveLength(2);
    expect(sentTo).not.toContain(waiting.email);
    expect(new Set(sentTo).size).toBe(2);
    const mail = fake.emails[0];
    const name = people.find((row) => row.email === mail.to[0])!.firstName;
    expect(mail).toMatchObject({
      subject: `${name}, la saison des soins`,
      fromName: tenant.name,
      replyTo: "contact@institut.test",
    });
    expect(mail.unsubscribeUrl).toContain("/desabonnement/un-clic?t=");
    expect(mail.html).toContain("/desabonnement?t=");
    expect(mail.tags).toContain(`campaign:${campaign.id}`);

    const [done] = await owner.select().from(s.campaigns).where(eq(s.campaigns.id, campaign.id));
    expect(done.status).toBe("sent");
    expect(done.sentAt).not.toBeNull();
    const progress = await asTenant((tx) => campaignProgress(tx, tenant.id, campaign.id));
    expect(progress).toMatchObject({ total: 3, waiting: 0, sent: 2, skipped: 1 });
    // Une campagne partie ne s'annule plus.
    await expect(asTenant((tx) => cancelScheduledCampaign(tx, tenant.id, campaign.id))).rejects.toMatchObject(
      {
        code: "campaign_already_started",
      },
    );
  });

  it("programmée : rien ne part avant l'heure ; erreur passagère réessayée ; envoi interrompu jamais renvoyé", async () => {
    const { tenant, user, asTenant, campaign } = await setup("send-later");
    await asTenant((tx) =>
      scheduleCampaign(
        tx,
        tenant.id,
        campaign.id,
        { when: "later", date: "2026-12-03", time: "15:00", expected: 3 },
        user.id,
        NOW,
      ),
    );
    const fake = createFakeSenders();
    expect(await runCampaigns(platform, fake.senders, options())).toMatchObject({ started: 0, sent: 0 });

    const later = new Date("2026-12-03T16:00:00Z");
    fake.fail(1);
    const run = await runCampaigns(platform, fake.senders, options(later), { perTick: 10, batch: 10 });
    expect(run.started).toBe(1);
    expect(run.retried).toBe(1);
    // Une adresse restée « en cours » (serveur arrêté pendant l'appel) : en échec, pas renvoyée.
    const [stuck] = await recipientsOf(campaign.id).then((rows) =>
      rows.filter((row) => row.status === "pending"),
    );
    await owner
      .update(s.campaignRecipients)
      .set({ status: "sending", claimedAt: later })
      .where(eq(s.campaignRecipients.id, stuck.id));
    const after = new Date(later.getTime() + 60 * 60 * 1000);
    const next = await runCampaigns(platform, fake.senders, options(after), { perTick: 10 });
    expect(next.interrupted).toBe(1);
    const rows = await recipientsOf(campaign.id);
    expect(rows.find((row) => row.id === stuck.id)?.status).toBe("failed");
    expect(fake.emails.filter((email) => email.to[0] === stuck.email)).toHaveLength(0);
    expect(rows.filter((row) => row.status === "sent")).toHaveLength(2);
    const [done] = await owner.select().from(s.campaigns).where(eq(s.campaigns.id, campaign.id));
    expect(done.status).toBe("sent");
  });

  it("retours de la messagerie : plainte et adresse invalide retirent l'accord ; livraison notée", async () => {
    const { tenant, user, people, asTenant, campaign } = await setup("send-events");
    await asTenant((tx) =>
      scheduleCampaign(tx, tenant.id, campaign.id, { when: "now", expected: 3 }, user.id, NOW),
    );
    await runCampaigns(platform, createFakeSenders().senders, options());
    const rows = await recipientsOf(campaign.id);
    const byName = (name: string) => rows.find((row) => row.firstName === name)!;
    const alice = byName("Alice");
    const bea = byName("Bea");
    expect(alice.providerMessageId).toBeTruthy();
    // Identifiant unique, comme chez Brevo (le faux service numérote à partir de 1 à chaque test).
    await owner
      .update(s.campaignRecipients)
      .set({ providerMessageId: `<${bea.id}@brevo.test>` })
      .where(eq(s.campaignRecipients.id, bea.id));

    await platform((tx) =>
      recordEmailEvents(
        tx,
        [
          { event: "delivered", tags: [`recipient:${alice.id}`] },
          { event: "spam", tags: [`campaign:${campaign.id}`, `recipient:${alice.id}`] },
          { event: "hard_bounce", messageId: `<${bea.id}@brevo.test>` },
          // E-mail d'un rendez-vous (sans étiquette de campagne) : ignoré.
          { event: "spam", messageId: "autre" },
        ],
        NOW,
      ),
    );
    const after = await recipientsOf(campaign.id);
    expect(after.find((row) => row.id === alice.id)).toMatchObject({ status: "complained" });
    expect(after.find((row) => row.id === alice.id)?.deliveredAt).not.toBeNull();
    expect(after.find((row) => row.id === bea.id)).toMatchObject({ status: "bounced" });
    const customers = await owner.select().from(s.customers).where(eq(s.customers.tenantId, tenant.id));
    const aliceCustomer = customers.find((row) => row.id === alice.customerId)!;
    expect(aliceCustomer.marketingOptOutAt).not.toBeNull();
    const events = await owner
      .select()
      .from(s.customerConsentEvents)
      .where(
        and(eq(s.customerConsentEvents.tenantId, tenant.id), eq(s.customerConsentEvents.granted, false)),
      );
    expect(events.map((event) => event.source).sort()).toEqual(["bounce", "complaint"]);

    // Fiche anonymisée : son adresse disparaît aussi de la campagne.
    const chloe = people.find((row) => row.firstName === "Chloé")!;
    await asTenant((tx) => anonymizeCustomer(tx, tenant.id, chloe.id, "Cliente effacée", NOW));
    const erased = (await recipientsOf(campaign.id)).find((row) => row.firstName === null);
    expect(erased?.email.startsWith("anonyme-")).toBe(true);
    expect(erased?.customerId).toBeNull();
  });
});
