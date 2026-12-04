import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withPlatform, withTenant } from "@/db/access";
import * as s from "@/db/schema";
import { saveCampaignDraft } from "@/modules/campaigns/campaigns";
import { runCampaigns, scheduleCampaign } from "@/modules/campaigns/sending";
import {
  adminCampaigns,
  campaignStats,
  checkCampaignHealth,
  duplicateCampaign,
  resumeCampaigns,
  stopCampaign,
  suspendCampaigns,
} from "@/modules/campaigns/tracking";
import { createFakeSenders } from "../setup/fake-senders";
import { createTenantWithData } from "../setup/fixtures";
import { hasTestDatabase, openAppDb, openTestDb, type TestDb } from "../setup/db";

/** Suivi des campagnes : résultats, duplication, campagnes par jour, suspension. */
describe.skipIf(!hasTestDatabase)("suivi des campagnes e-mail", () => {
  let owner: TestDb;
  let app: TestDb;
  const NOW = new Date("2027-08-10T10:00:00Z");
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

  /** Établissement au pack Business avec `count` clientes d'accord pour les offres. */
  async function setup(tag: string, count = 3) {
    const data = await createTenantWithData(owner, tag);
    const [plan] = await owner.select().from(s.plans).where(eq(s.plans.code, "business"));
    await owner.update(s.tenants).set({ planId: plan.id }).where(eq(s.tenants.id, data.tenant.id));
    await owner.update(s.customers).set({ emailConsent: false }).where(eq(s.customers.id, data.customer.id));
    await owner.insert(s.customers).values(
      Array.from({ length: count }, (_, index) => ({
        tenantId: data.tenant.id,
        businessId: data.business.id,
        locale: "fr",
        firstName: `Cliente${index}`,
        email: `c${index}-${tag}@example.com`,
        emailConsent: true,
        consentAt: new Date("2026-01-01T00:00:00Z"),
      })),
    );
    const asTenant = <T>(fn: Parameters<typeof withTenant<T>>[1]) =>
      withTenant(data.tenant.id, fn, app, data.business.id);
    const draft = (subject = "Les soins de la rentrée") =>
      asTenant((tx) => saveCampaignDraft(tx, data.tenant.id, { subject, body: "Bonjour {prénom}," }));
    return { ...data, asTenant, draft };
  }

  async function withSetting(key: string, value: number, fn: () => Promise<void>) {
    await owner.insert(s.platformSettings).values({ key, value }).onConflictDoUpdate({
      target: s.platformSettings.key,
      set: { value },
    });
    try {
      await fn();
    } finally {
      await owner.delete(s.platformSettings).where(eq(s.platformSettings.key, key));
    }
  }

  it("résultats d'une campagne envoyée, puis « Dupliquer » en brouillon", async () => {
    const { tenant, user, asTenant, draft } = await setup("track-stats");
    const campaign = await draft();
    await asTenant((tx) =>
      scheduleCampaign(tx, tenant.id, campaign.id, { when: "now", expected: 3 }, user.id, NOW),
    );
    await runCampaigns(platform, createFakeSenders().senders, options());
    const rows = await owner
      .select()
      .from(s.campaignRecipients)
      .where(eq(s.campaignRecipients.campaignId, campaign.id));
    await owner
      .update(s.campaignRecipients)
      .set({ deliveredAt: NOW })
      .where(eq(s.campaignRecipients.campaignId, campaign.id));
    await owner
      .update(s.campaignRecipients)
      .set({ openedAt: NOW, clickedAt: NOW })
      .where(eq(s.campaignRecipients.id, rows[0].id));
    await owner
      .update(s.campaignRecipients)
      .set({ status: "unsubscribed" })
      .where(eq(s.campaignRecipients.id, rows[1].id));

    const stats = await asTenant((tx) => campaignStats(tx, [campaign.id]));
    expect(stats.get(campaign.id)).toEqual({
      recipients: 3,
      sent: 3,
      delivered: 3,
      opened: 1,
      clicked: 1,
      unsubscribed: 1,
      bounced: 0,
      complained: 0,
    });

    const copy = await asTenant((tx) => duplicateCampaign(tx, tenant.id, campaign.id, user.id));
    expect(copy).toMatchObject({
      status: "draft",
      subject: campaign.subject,
      content: campaign.content,
      audience: campaign.audience,
      recipientsCount: 0,
      scheduledAt: null,
    });
    expect(copy.id).not.toBe(campaign.id);
  });

  it("nombre de campagnes par jour : au-delà du réglage, un autre jour", async () => {
    await withSetting("campaign_max_per_day", 1, async () => {
      const { tenant, user, asTenant, draft } = await setup("track-daily");
      const first = await draft("Première");
      const second = await draft("Seconde");
      const schedule = (id: string, date: string, time: string) =>
        asTenant((tx) =>
          scheduleCampaign(tx, tenant.id, id, { when: "later", date, time, expected: 3 }, user.id, NOW),
        );
      await schedule(first.id, "2027-08-12", "09:00");
      await expect(schedule(second.id, "2027-08-12", "18:00")).rejects.toMatchObject({
        code: "campaign_daily_limit",
      });
      await schedule(second.id, "2027-08-13", "09:00");
    });
  });

  it("trop de plaintes : campagnes suspendues, admins alertées une fois, envoi repris à la levée", async () => {
    const { tenant, user, asTenant, draft } = await setup("track-health", 60);
    const campaign = await draft();
    await asTenant((tx) =>
      scheduleCampaign(tx, tenant.id, campaign.id, { when: "now", expected: 60 }, user.id, NOW),
    );
    const fake = createFakeSenders();
    await runCampaigns(platform, fake.senders, options(), { perTick: 55 });
    // 2 plaintes sur 55 envoyés : au-delà du seuil.
    const sent = await owner
      .select()
      .from(s.campaignRecipients)
      .where(and(eq(s.campaignRecipients.campaignId, campaign.id), eq(s.campaignRecipients.status, "sent")));
    await owner
      .update(s.campaignRecipients)
      .set({ status: "complained" })
      .where(inArray(s.campaignRecipients.id, [sent[0].id, sent[1].id]));

    const flagged = await platform((tx) => checkCampaignHealth(tx, NOW));
    expect(flagged).toEqual([{ id: campaign.id, tenantId: tenant.id, reason: "complaints" }]);
    const [suspended] = await owner.select().from(s.tenants).where(eq(s.tenants.id, tenant.id));
    expect(suspended).toMatchObject({ campaignsSuspendedReason: "complaints" });
    expect(suspended.campaignsSuspendedAt).not.toBeNull();
    const alerts = await owner
      .select()
      .from(s.messageLog)
      .where(eq(s.messageLog.dedupeKey, `admin.campaign_suspended:${campaign.id}`));
    expect(alerts).toHaveLength(1);

    // Suspendu : rien ne part, aucune nouvelle campagne.
    expect(await runCampaigns(platform, fake.senders, options())).toMatchObject({ sent: 0 });
    const other = await draft("Autre");
    await expect(
      asTenant((tx) =>
        scheduleCampaign(tx, tenant.id, other.id, { when: "now", expected: 58 }, user.id, NOW),
      ),
    ).rejects.toMatchObject({ code: "campaigns_suspended" });
    // La gérante ne peut pas lever la suspension elle-même.
    await expect(
      asTenant((tx) =>
        tx.update(s.tenants).set({ campaignsSuspendedAt: null }).where(eq(s.tenants.id, tenant.id)),
      ),
    ).rejects.toThrow();

    // Levée par l'administratrice : la suite part, et la campagne n'est pas signalée deux fois.
    await platform((tx) => resumeCampaigns(tx, tenant.id));
    expect(await runCampaigns(platform, fake.senders, options())).toMatchObject({ sent: 5, flagged: 0 });
    expect(await platform((tx) => checkCampaignHealth(tx, NOW))).toEqual([]);

    // Vue admin : la campagne, ses plaintes, le nom du client.
    const list = await platform((tx) => adminCampaigns(tx, 500));
    const row = list.find((item) => item.id === campaign.id)!;
    expect(row).toMatchObject({ tenantName: tenant.name, status: "sent" });
    expect(row.stats).toMatchObject({ sent: 60, complained: 2 });
    expect(row.flaggedAt).not.toBeNull();
  });

  it("suspension par l'administratrice et arrêt d'une campagne en cours", async () => {
    const { tenant, user, asTenant, draft } = await setup("track-stop", 4);
    const campaign = await draft();
    await asTenant((tx) =>
      scheduleCampaign(tx, tenant.id, campaign.id, { when: "now", expected: 4 }, user.id, NOW),
    );
    const fake = createFakeSenders();
    await runCampaigns(platform, fake.senders, options(), { perTick: 1 });
    expect(await platform((tx) => suspendCampaigns(tx, tenant.id, "admin", NOW))).toBe(true);
    expect(await runCampaigns(platform, fake.senders, options())).toMatchObject({ sent: 0 });

    await platform((tx) => stopCampaign(tx, tenant.id, campaign.id, NOW));
    await platform((tx) => resumeCampaigns(tx, tenant.id));
    expect(await runCampaigns(platform, fake.senders, options())).toMatchObject({ sent: 0 });
    const [stopped] = await owner.select().from(s.campaigns).where(eq(s.campaigns.id, campaign.id));
    expect(stopped.status).toBe("cancelled");
    const rows = await owner
      .select()
      .from(s.campaignRecipients)
      .where(eq(s.campaignRecipients.campaignId, campaign.id));
    expect(rows.filter((row) => row.status === "skipped")).toHaveLength(3);
    expect(fake.emails).toHaveLength(1);
  });
});
