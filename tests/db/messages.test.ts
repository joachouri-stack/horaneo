import { and, eq, inArray } from "drizzle-orm";
import { readOffersOptInToken, readUnsubscribeToken } from "@/modules/customers/unsubscribe";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withPlatform, withTenant } from "@/db/access";
import type { Transaction } from "@/db/client";
import {
  appointments,
  assets,
  businesses,
  giftCards,
  memberships,
  messageLog,
  pushSubscriptions,
  tenants,
  plans,
  businessSettings,
  usageCounters,
  users,
} from "@/db/schema";
import {
  cancelByManager,
  createManualAppointment,
  moveAppointment,
  setAttendance,
} from "@/modules/agenda/actions";
import { createBooking, manageTokenFor, type BookingInput } from "@/modules/booking/create";
import { cancelByCustomer, findByManageToken, rescheduleByCustomer } from "@/modules/booking/manage";
import { localToUtc } from "@/modules/booking/time";
import { saveService } from "@/modules/catalog/services";
import { anonymizeCustomer } from "@/modules/customers/customers";
import { purgeReplacedAssets } from "@/modules/media/purge";
import { dispatchMessages } from "@/modules/messages/dispatch";
import {
  listNotifications,
  markNotificationsSeen,
  unseenNotificationCount,
} from "@/modules/notifications/feed";
import { saveDevice } from "@/modules/notifications/devices";
import { createUpdateRequest } from "@/modules/requests/update-requests";
import { queueDiskAlert } from "@/modules/system/disk-alert";
import { queueStripeInvite } from "@/modules/payments/connect";
import {
  queueAttendanceReminders,
  queueWeeklySummaries,
  queueEmailReminders,
  queueSmsReminders,
  queueSummaries,
} from "@/modules/messages/schedule";
import { smsSegments, smsSenderName } from "@/modules/messages/senders";
import { syncDeposit } from "@/modules/payments/deposits";
import { startOnboarding, refreshAccount } from "@/modules/payments/connect";
import { replaceOpeningHours } from "@/modules/schedule/opening-hours";
import { saveStaff } from "@/modules/team/staff";
import { createTenant } from "@/modules/tenants/create";
import { changeStatus } from "@/modules/tenants/update";
import { createFakeGateway } from "../setup/fake-gateway";
import { createFakeSenders } from "../setup/fake-senders";
import { hasTestDatabase, openAppDb, openTestDb, withLegacyBasic, type TestDb } from "../setup/db";

/**
 * Messages automatiques sur vraie base : déclenchement, contenu, langue, rappels
 * programmés, quota de SMS, réessais. « Maintenant » = lundi 5 octobre 2026, 9 h à Paris.
 */
const TZ = "Europe/Paris";
const NOW = localToUtc("2026-10-05", "09:00", TZ);
const DAY = "2026-10-06";
const at = (time: string, date = DAY) => localToUtc(date, time, TZ);

describe.skipIf(!hasTestDatabase)("messages automatiques", () => {
  let owner: TestDb;
  let restoreBasic: (() => Promise<void>) | undefined;
  let app: TestDb;
  let n = 0;
  const fake = createFakeSenders();
  const gateway = createFakeGateway();

  beforeAll(async () => {
    owner = await openTestDb();
    // Ces tests vérifient les quotas avec les règles de l'ancien Basic.
    restoreBasic = await withLegacyBasic(owner);
    app = openAppDb();
  });

  afterAll(async () => {
    await restoreBasic?.();
    await app?.$client.end();
    await owner?.$client.end();
  });

  const platform = <T>(fn: (tx: Transaction) => Promise<T>) => withPlatform(fn, app);
  const asTenant = <T>(tenantId: string, fn: (tx: Transaction) => Promise<T>) =>
    withTenant(tenantId, fn, app);

  async function setup(planCode = "serenite") {
    n += 1;
    const slug = `msg-${n}-${Date.now().toString(36)}`;
    const { tenant } = await platform((tx) =>
      createTenant(tx, {
        name: `Belle Époque ${n}`,
        slug,
        planCode,
        managerEmail: `${slug}@example.com`,
        phone: "04 72 00 00 00",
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
    const massage = await platform((tx) =>
      saveService(tx, id, { name: "Massage", durationMinutes: 60, price: "70" }),
    );
    const lea = await platform((tx) => saveStaff(tx, id, { name: "Léa", serviceIds: [massage.id] }));
    await platform((tx) => changeStatus(tx, id, "activate"));
    return { id, slug, massage, lea, managerEmail: `${slug}@example.com` };
  }

  type Setup = Awaited<ReturnType<typeof setup>>;

  async function book(s: Setup, input: Partial<BookingInput> = {}, now = NOW) {
    const result = await asTenant(s.id, (tx) =>
      createBooking(
        tx,
        s.id,
        {
          serviceIds: [s.massage.id],
          staffId: null,
          start: at("10:00"),
          customer: { firstName: "Camille", email: `camille-${n}@example.com`, phone: "06 12 34 56 78" },
          locale: "fr",
          ...input,
        },
        { now, gateway: gateway.gateway },
      ),
    );
    // Date de prise du rendez-vous = « maintenant » du test (et non l'horloge réelle).
    await owner.update(appointments).set({ createdAt: now }).where(eq(appointments.id, result.appointmentId));
    return result;
  }

  /** Envoie les messages en attente de cet établissement seulement. */
  async function dispatch(tenantId: string, now = NOW) {
    const rows = await owner
      .select({ id: messageLog.id })
      .from(messageLog)
      .where(and(eq(messageLog.tenantId, tenantId), eq(messageLog.status, "queued")));
    return dispatchMessages(platform, fake.senders, {
      productName: "Sirine",
      appUrl: "http://localhost:3000",
      now,
      ids: rows.map((row) => row.id),
    });
  }

  async function logOf(tenantId: string) {
    return owner.select().from(messageLog).where(eq(messageLog.tenantId, tenantId));
  }

  /** Intl sépare les milliers et la devise par des espaces insécables : ramenés à des espaces simples. */
  const plain = (text: string) => text.replace(/[\u202f\u00a0]/g, " ");
  const emailsTo = (address: string) =>
    fake.emails
      .filter((email) => email.to.includes(address))
      .map((email) => ({ ...email, text: plain(email.text), subject: plain(email.subject) }));

  describe("à la réservation", () => {
    it("confirmation à la cliente au nom de l'établissement, avec un lien de gestion qui fonctionne", async () => {
      const s = await setup();
      const result = await book(s);
      // Confirmation par e-mail et par SMS (le pack comprend des SMS), alerte à la gérante.
      expect(await dispatch(s.id)).toMatchObject({ sent: 3 });
      const confirmationSms = fake.sms.filter((item) => item.text.includes(`Belle Époque ${n}`));
      expect(confirmationSms).toHaveLength(1);
      expect(plain(confirmationSms[0].text)).toBe(
        `Rendez-vous confirmé le mardi 6 octobre à 10:00 chez Belle Époque ${n}. Pour annuler ou déplacer : 04 72 00 00 00`,
      );
      const [confirmation] = emailsTo(`camille-${n}@example.com`);
      expect(confirmation).toMatchObject({
        fromName: `Belle Époque ${n}`,
        replyTo: s.managerEmail,
        subject: "Votre rendez-vous du mardi 6 octobre est confirmé",
      });
      expect(confirmation.text).toContain("Massage");
      expect(confirmation.text).toContain("70 €");
      expect(confirmation.text).toContain("jusqu'au lundi 5 octobre à 10:00");
      const token = /\/rendez-vous\/([A-Za-z0-9_-]+)/.exec(confirmation.text)?.[1];
      expect(token).toBe(result.manageToken);
      expect(confirmation.text).toContain(`http://${s.slug}.localhost:3000/rendez-vous/${token}`);
      // « Ajouter à mon agenda » : fichier du site et Google Agenda.
      expect(confirmation.text).toContain(`http://${s.slug}.localhost:3000/rendez-vous/${token}/agenda`);
      expect(confirmation.text).toContain("https://calendar.google.com/calendar/render?action=TEMPLATE");
      // Cliente sans accord pour les offres : une invitation discrète à les recevoir, signée.
      const optIn = /Recevoir nos offres : (\S+)\/recevoir-nos-offres\?t=(\S+)/.exec(confirmation.text);
      expect(optIn?.[1]).toBe(`http://${s.slug}.localhost:3000`);
      expect(readOffersOptInToken(optIn![2])?.customerId).toBeTruthy();
      // Un lien d'inscription ne sert pas à se désinscrire (et inversement).
      expect(readUnsubscribeToken(optIn![2])).toBeNull();
      expect((await asTenant(s.id, (tx) => findByManageToken(tx, s.id, token!)))?.appointment.id).toBe(
        result.appointmentId,
      );
      // Alerte à la gérante, au nom du SaaS.
      const [alert] = emailsTo(s.managerEmail);
      expect(alert.fromName).toBe("Sirine");
      expect(alert.subject).toBe("Nouvelle réservation : Camille, mardi 6 octobre à 10:00");
      expect(alert.text).toContain(`/fr/espace/${s.id}/rendez-vous/${result.appointmentId}`);
      // Rien n'est envoyé deux fois.
      expect(await dispatch(s.id)).toMatchObject({ sent: 0 });
      const [counter] = await owner.select().from(usageCounters).where(eq(usageCounters.tenantId, s.id));
      expect(counter.emailsSent).toBe(2);
    });

    it("confirmation par SMS coupée par la gérante : seulement l'e-mail", async () => {
      const s = await setup();
      await owner
        .update(businessSettings)
        .set({ smsConfirmationEnabled: false })
        .where(eq(businessSettings.tenantId, s.id));
      await book(s);
      const rows = await logOf(s.id);
      expect(rows.map((row) => row.templateKey)).toContain("customer.confirmation");
      expect(rows.filter((row) => row.channel === "sms")).toHaveLength(0);
    });

    it("le lien de gestion est le même dans chaque message, et différent pour chaque rendez-vous", async () => {
      expect(manageTokenFor("a")).toBe(manageTokenFor("a"));
      expect(manageTokenFor("a")).not.toBe(manageTokenFor("b"));
      expect(manageTokenFor("a")).toMatch(/^[A-Za-z0-9_-]{32}$/);
    });

    it("avec acompte : confirmation seulement une fois le paiement reçu", async () => {
      const s = await setup();
      const [business] = await owner.select().from(businesses).where(eq(businesses.tenantId, s.id));
      const { accountId } = await platform((tx) =>
        startOnboarding(tx, s.id, business.id, gateway.gateway, {
          returnUrl: "https://x",
          refreshUrl: "https://x",
        }),
      );
      gateway.activate(accountId);
      await platform((tx) => refreshAccount(tx, s.id, business.id, gateway.gateway));
      await owner
        .update(businessSettings)
        .set({ depositEnabled: true })
        .where(eq(businessSettings.tenantId, s.id));
      const result = await book(s);
      expect(result.status).toBe("pending_payment");
      expect(await logOf(s.id)).toHaveLength(0);
      const intent = [...gateway.intents.values()].find(
        (item) => item.metadata.appointment_id === result.appointmentId,
      )!;
      gateway.pay(intent.id);
      await asTenant(s.id, (tx) => syncDeposit(tx, s.id, result.appointmentId, gateway.gateway));
      await dispatch(s.id);
      const [confirmation] = emailsTo(`camille-${n}@example.com`);
      expect(plain(confirmation.text)).toContain("Acompte payé : 21 €");
    });

    it("pack Basic : la gérante est prévenue à la 4e et à la 5e réservation du mois", async () => {
      const s = await setup("basic");
      for (const time of ["09:00", "10:00", "11:00", "12:00", "13:00"]) {
        await book(s, { start: at(time) });
      }
      await dispatch(s.id);
      const subjects = emailsTo(s.managerEmail).map((email) => email.subject);
      expect(subjects.filter((subject) => subject.startsWith("Nouvelle réservation"))).toHaveLength(5);
      expect(subjects).toContain("Plus qu'une réservation en ligne ce mois-ci");
      expect(subjects).toContain("Limite de réservations en ligne atteinte");
    });

    it("ajout manuel : confirmation à la cliente, pas d'alerte à la gérante ; sans e-mail, rien n'est envoyé", async () => {
      const s = await setup();
      await asTenant(s.id, (tx) =>
        createManualAppointment(tx, s.id, {
          serviceIds: [s.massage.id],
          staffId: s.lea.id,
          start: at("15:00"),
          newCustomer: { firstName: "Zoé", phone: "06 98 76 54 32", email: `zoe-${n}@example.com` },
        }),
      );
      await asTenant(s.id, (tx) =>
        createManualAppointment(tx, s.id, {
          serviceIds: [s.massage.id],
          staffId: s.lea.id,
          start: at("16:00"),
          newCustomer: { firstName: "Sans", phone: "06 11 11 11 11" },
        }),
      );
      // Zoé : e-mail et SMS ; sans e-mail, seulement le SMS.
      expect(await dispatch(s.id)).toMatchObject({ sent: 3, skipped: 1 });
      expect(emailsTo(`zoe-${n}@example.com`)).toHaveLength(1);
      expect(fake.sms.map((sms) => sms.to)).toEqual(expect.arrayContaining(["+33698765432", "+33611111111"]));
      expect(emailsTo(s.managerEmail)).toHaveLength(0);
      expect((await logOf(s.id)).find((row) => row.status === "skipped")?.error).toBe("no_email");
    });
  });

  describe("gérante sans compte relié", () => {
    it("nouvelle réservation : l'alerte part à l'adresse de l'entreprise, sinon du site", async () => {
      const s = await setup();
      // Site sans accès gérante (créé par l'administratrice, invitation pas encore acceptée…).
      await owner.delete(memberships).where(eq(memberships.tenantId, s.id));
      const contact = `contact-${n}@example.com`;
      await owner.update(tenants).set({ email: contact }).where(eq(tenants.id, s.id));
      // Sans adresse propre à l'entreprise : celle du site.
      await owner.update(businesses).set({ email: null }).where(eq(businesses.tenantId, s.id));
      await book(s);
      await dispatch(s.id);
      const alert = emailsTo(contact);
      expect(alert).toHaveLength(1);
      expect(alert[0].subject).toContain("Camille");
      expect(
        (await logOf(s.id)).find(
          (row) => row.templateKey === "manager.new_booking" && row.channel === "email",
        ),
      ).toMatchObject({ status: "sent" });
    });
  });

  describe("annulation et report", () => {
    it("annulation par la cliente : confirmation avec remboursement, et alerte à la gérante", async () => {
      const s = await setup();
      const result = await book(s);
      await dispatch(s.id);
      fake.clear();
      await asTenant(s.id, (tx) => cancelByCustomer(tx, s.id, result.manageToken, NOW, gateway.gateway));
      await dispatch(s.id);
      const [mail] = emailsTo(`camille-${n}@example.com`);
      expect(mail.subject).toBe("Votre rendez-vous du mardi 6 octobre est annulé");
      expect(mail.text).toContain("est bien annulé");
      expect(emailsTo(s.managerEmail)[0].subject).toBe("Annulation : Camille, mardi 6 octobre à 10:00");
    });

    it("espace gérante : l'annulation et la réservation apparaissent dans les notifications, jusqu'à ce qu'elle les ouvre", async () => {
      const s = await setup();
      const other = await setup();
      const [manager] = await owner
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, s.managerEmail));
      const input = { userId: manager.id };
      const result = await book(s);
      await book(other);
      await asTenant(s.id, (tx) => cancelByCustomer(tx, s.id, result.manageToken, NOW, gateway.gateway));
      const list = await asTenant(s.id, (tx) => listNotifications(tx, s.id, input));
      expect(list.map((item) => [item.kind, item.customer, item.unseen])).toEqual([
        ["cancelled", "Camille", true],
        ["new_booking", "Camille", true],
      ]);
      expect(list[0].appointmentId).toBe(result.appointmentId);
      expect(await asTenant(s.id, (tx) => unseenNotificationCount(tx, s.id, input))).toBe(2);
      await asTenant(s.id, (tx) => markNotificationsSeen(tx, s.id, input));
      expect(await asTenant(s.id, (tx) => unseenNotificationCount(tx, s.id, input))).toBe(0);
      expect(
        (await asTenant(s.id, (tx) => listNotifications(tx, s.id, input))).every((item) => !item.unseen),
      ).toBe(true);
      // Un autre établissement ne voit rien de celui-ci.
      expect(
        (await asTenant(other.id, (tx) => listNotifications(tx, other.id, input))).map((item) => item.kind),
      ).toEqual(["new_booking"]);
    });

    it("téléphone de la gérante : notification à l'annulation, appareil disparu oublié, rien sans appareil", async () => {
      const s = await setup();
      const [manager] = await owner
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, s.managerEmail));
      const device = (name: string) => ({
        endpoint: `https://fcm.googleapis.com/fcm/send/${s.slug}-${name}`,
        keys: {
          p256dh: Buffer.alloc(65, 4).toString("base64url"),
          auth: Buffer.alloc(16, 1).toString("base64url"),
        },
      });
      // Sans appareil : le message « push » est simplement écarté.
      const first = await book(s);
      await dispatch(s.id);
      const withoutDevice = (await logOf(s.id)).filter((row) => row.channel === "push");
      expect(withoutDevice.map((row) => [row.templateKey, row.status, row.error])).toEqual([
        ["manager.new_booking", "skipped", "no_device"],
      ]);

      await platform((tx) => saveDevice(tx, { userId: manager.id, device: device("telephone") }));
      await platform((tx) => saveDevice(tx, { userId: manager.id, device: device("ancien") }));
      fake.gone.add(device("ancien").endpoint);
      fake.clear();
      await asTenant(s.id, (tx) => cancelByCustomer(tx, s.id, first.manageToken, NOW, gateway.gateway));
      await dispatch(s.id);
      expect(fake.pushes).toHaveLength(1);
      expect(fake.pushes[0]).toMatchObject({
        title: `Belle Époque ${n}`,
        body: "Annulation : Camille, mardi 6 octobre à 10:00",
        tag: first.appointmentId,
      });
      expect(fake.pushes[0].url).toContain(`/espace/${s.id}/rendez-vous/${first.appointmentId}`);
      const left = await owner
        .select({ endpoint: pushSubscriptions.endpoint })
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, manager.id));
      expect(left.map((row) => row.endpoint)).toEqual([device("telephone").endpoint]);
      // La page Notifications ne compte pas la notification en plus de l'e-mail.
      const feed = await asTenant(s.id, (tx) => listNotifications(tx, s.id, { userId: manager.id }));
      expect(feed.map((item) => item.kind)).toEqual(["cancelled", "new_booking"]);
    });

    it("demande d'une gérante : notification sur l'appareil de l'administratrice, pas dans le fil de la gérante", async () => {
      const s = await setup();
      const [admin] = await owner
        .insert(users)
        .values({ email: `admin-${s.slug}@example.com`, isPlatformAdmin: true })
        .returning();
      const endpoint = `https://fcm.googleapis.com/fcm/send/admin-${s.slug}`;
      await platform((tx) =>
        saveDevice(tx, {
          userId: admin.id,
          device: {
            endpoint,
            keys: {
              p256dh: Buffer.alloc(65, 4).toString("base64url"),
              auth: Buffer.alloc(16, 1).toString("base64url"),
            },
          },
        }),
      );
      fake.clear();
      await asTenant(s.id, (tx) =>
        createUpdateRequest(tx, s.id, null, { subject: "Changer la photo d'accueil", message: "Merci !" }),
      );
      await dispatch(s.id);
      const mine = fake.pushes.filter((push) => push.subscription.endpoint === endpoint);
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({
        title: "Sirine",
        body: `Nouvelle demande de Belle Époque ${n} : Changer la photo d'accueil`,
      });
      expect(mine[0].url).toBe("http://localhost:3000/fr/admin/demandes");
      const [manager] = await owner
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, s.managerEmail));
      const feed = await asTenant(s.id, (tx) => listNotifications(tx, s.id, { userId: manager.id }));
      expect(feed).toEqual([]);
      await owner.delete(users).where(eq(users.id, admin.id));
    });

    it("disque du serveur presque plein : une alerte par jour au plus, rien sous le seuil", async () => {
      const day = new Date("2031-03-04T10:00:00Z");
      const [admin] = await owner
        .insert(users)
        .values({ email: `admin-disk-${Date.now()}@example.com`, isPlatformAdmin: true })
        .returning();
      const queued = () =>
        owner.select().from(messageLog).where(eq(messageLog.dedupeKey, "admin.disk_alert:2031-03-04"));
      expect(await platform((tx) => queueDiskAlert(tx, { percent: 70, freeBytes: 30e9 }, 85, day))).toBe(
        false,
      );
      expect(await queued()).toHaveLength(0);
      expect(await platform((tx) => queueDiskAlert(tx, { percent: 91, freeBytes: 8.6e9 }, 85, day))).toBe(
        true,
      );
      await platform((tx) => queueDiskAlert(tx, { percent: 93, freeBytes: 6e9 }, 85, day));
      const rows = await queued();
      expect(rows).toHaveLength(1);
      fake.clear();
      await dispatchMessages(platform, fake.senders, {
        productName: "Sirine",
        appUrl: "http://localhost:3000",
        now: day,
        ids: rows.map((row) => row.id),
      });
      const mail = fake.emails.find((email) => email.to.includes(admin.email));
      expect(mail?.subject).toBe("Disque du serveur plein à 91 %");
      expect(mail?.text).toContain("il reste 8 Go");
      await owner
        .delete(messageLog)
        .where(
          inArray(messageLog.dedupeKey, ["admin.disk_alert:2031-03-04", "push:admin.disk_alert:2031-03-04"]),
        );
      await owner.delete(users).where(eq(users.id, admin.id));
    });

    it("rappel du soir : rendez-vous du jour à pointer, une notification par jour, rien une fois pointés", async () => {
      const s = await setup();
      const [manager] = await owner
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, s.managerEmail));
      const endpoint = `https://fcm.googleapis.com/fcm/send/${s.slug}-pointage`;
      await platform((tx) =>
        saveDevice(tx, {
          userId: manager.id,
          device: {
            endpoint,
            keys: {
              p256dh: Buffer.alloc(65, 4).toString("base64url"),
              auth: Buffer.alloc(16, 1).toString("base64url"),
            },
          },
        }),
      );
      const booked = await book(s);
      const evening = at("20:02");
      // Alerte de la réservation envoyée d'abord : seul le rappel du soir est regardé ensuite.
      await dispatch(s.id);
      fake.clear();
      await platform((tx) => queueAttendanceReminders(tx, evening));
      await platform((tx) => queueAttendanceReminders(tx, at("20:07")));
      await dispatch(s.id, evening);
      const mine = fake.pushes.filter((push) => push.subscription.endpoint === endpoint);
      expect(mine).toHaveLength(1);
      expect(mine[0].body).toBe("1 rendez-vous d'aujourd'hui à pointer : venu ou absent ?");
      expect(mine[0].url).toContain(`/espace/${s.id}/agenda?date=${DAY}`);
      // Une fois pointé : plus de rappel (le lendemain non plus).
      await asTenant(s.id, (tx) => setAttendance(tx, s.id, booked.appointmentId, "attended", evening));
      fake.clear();
      await platform((tx) => queueAttendanceReminders(tx, at("20:02", "2026-10-07")));
      await dispatch(s.id, at("20:02", "2026-10-07"));
      expect(fake.pushes.filter((push) => push.subscription.endpoint === endpoint)).toHaveLength(0);
    });

    it("bilan de la semaine : le lundi matin, une notification à la gérante, une seule", async () => {
      const s = await setup();
      const [manager] = await owner
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, s.managerEmail));
      const endpoint = `https://fcm.googleapis.com/fcm/send/${s.slug}-semaine`;
      await platform((tx) =>
        saveDevice(tx, {
          userId: manager.id,
          device: {
            endpoint,
            keys: {
              p256dh: Buffer.alloc(65, 4).toString("base64url"),
              auth: Buffer.alloc(16, 1).toString("base64url"),
            },
          },
        }),
      );
      // Mardi 6 octobre : un rendez-vous, puis venue.
      const booked = await book(s);
      await asTenant(s.id, (tx) => setAttendance(tx, s.id, booked.appointmentId, "attended", at("12:00")));
      await dispatch(s.id);
      fake.clear();
      // Lundi 12 octobre au matin : bilan de la semaine du 5 au 11 octobre.
      const monday = at("08:32", "2026-10-12");
      await platform((tx) => queueWeeklySummaries(tx, monday));
      await platform((tx) => queueWeeklySummaries(tx, at("08:37", "2026-10-12")));
      // Un autre jour : rien.
      await platform((tx) => queueWeeklySummaries(tx, at("08:32", "2026-10-13")));
      await dispatch(s.id, monday);
      const mine = fake.pushes.filter((push) => push.subscription.endpoint === endpoint);
      expect(mine).toHaveLength(1);
      expect(plain(mine[0].body)).toBe("Semaine dernière : 1 rendez-vous, 70 €.");
      expect(mine[0].url).toContain(`/espace/${s.id}/plus/statistiques`);
    });

    it("lien Stripe envoyé par l'administratrice : e-mail à la gérante vers sa page Paiements", async () => {
      const s = await setup();
      const [business] = await owner.select().from(businesses).where(eq(businesses.tenantId, s.id));
      fake.clear();
      await platform((tx) => queueStripeInvite(tx, s.id, { businessId: business.id }));
      await dispatch(s.id);
      const [mail] = emailsTo(s.managerEmail);
      expect(mail.subject).toBe("Activez les acomptes en ligne sur votre site");
      expect(mail.text).toContain(`/espace/${s.id}/plus/paiements`);
      // Compte déjà actif : rien à envoyer.
      await owner
        .update(businesses)
        .set({ stripeAccountId: "acct_test", stripeChargesEnabled: true })
        .where(eq(businesses.id, business.id));
      await expect(
        platform((tx) => queueStripeInvite(tx, s.id, { businessId: business.id })),
      ).rejects.toMatchObject({
        code: "stripe_already_active",
      });
    });

    it("annulation par l'établissement et déplacement : la cliente est prévenue", async () => {
      const s = await setup();
      const first = await book(s, { start: at("10:00") });
      const second = await book(s, { start: at("14:00") });
      await dispatch(s.id);
      fake.clear();
      // Annulée avant l'heure du rendez-vous (sinon pas d'e-mail : date déjà passée).
      await asTenant(s.id, (tx) =>
        cancelByManager(tx, s.id, first.appointmentId, undefined, undefined, new Date(at("08:00"))),
      );
      await asTenant(s.id, (tx) =>
        moveAppointment(tx, s.id, second.appointmentId, { start: at("16:00"), staffId: s.lea.id }),
      );
      await dispatch(s.id);
      const subjects = fake.emails.map((email) => email.subject);
      expect(subjects).toContain("Votre rendez-vous du mardi 6 octobre est annulé");
      expect(subjects).toContain("Nouvel horaire pour votre rendez-vous du mardi 6 octobre");
      const moved = fake.emails.find((email) => email.subject.startsWith("Nouvel horaire"))!;
      expect(plain(moved.text)).toContain("ancien créneau : mardi 6 octobre à 14:00");
      expect(moved.text).toContain("mardi 6 octobre à 16:00");
      expect(fake.emails.find((email) => email.text.includes("a dû annuler"))).toBeDefined();
    });

    it("report par la cliente : nouveau lien dans l'e-mail, gérante prévenue", async () => {
      const s = await setup();
      const result = await book(s);
      await dispatch(s.id);
      fake.clear();
      const moved = await asTenant(s.id, (tx) =>
        rescheduleByCustomer(tx, s.id, result.manageToken, { start: at("15:00"), staffId: null }, NOW),
      );
      await dispatch(s.id);
      const [mail] = emailsTo(`camille-${n}@example.com`);
      expect(mail.subject).toBe("Votre rendez-vous est déplacé au mardi 6 octobre");
      expect(mail.text).toContain(moved.manageToken);
      expect(emailsTo(s.managerEmail)[0].subject).toContain("Rendez-vous déplacé");
    });
  });

  describe("rappels programmés", () => {
    it("e-mail 24 h avant, une seule fois ; pas pour un rendez-vous pris la veille ou annulé", async () => {
      const s = await setup();
      const far = await book(s, { start: at("10:00", "2026-10-08") });
      const late = await book(s, { start: at("11:00", "2026-10-08") }, localToUtc("2026-10-07", "20:00", TZ));
      const cancelled = await book(s, { start: at("12:00", "2026-10-08") });
      await dispatch(s.id);
      fake.clear();
      const dayBefore = localToUtc("2026-10-07", "12:05", TZ);
      await platform((tx) => queueEmailReminders(tx, dayBefore));
      await platform((tx) => queueEmailReminders(tx, dayBefore));
      await owner
        .update(appointments)
        .set({ status: "cancelled" })
        .where(eq(appointments.id, cancelled.appointmentId));
      const result = await dispatch(s.id, dayBefore);
      const reminders = fake.emails.filter((email) => email.subject.startsWith("Rappel"));
      expect(reminders).toHaveLength(1);
      expect(plain(reminders[0].subject)).toBe("Rappel : votre rendez-vous du jeudi 8 octobre à 10:00");
      expect(reminders[0].text).toContain(manageTokenFor(far.appointmentId));
      expect(result.skipped).toBe(1);
      const rows = await logOf(s.id);
      expect(rows.filter((row) => row.templateKey === "customer.reminder_email")).toHaveLength(2);
      expect(
        rows.find(
          (row) => row.appointmentId === late.appointmentId && row.templateKey === "customer.reminder_email",
        ),
      ).toBeUndefined();
    });

    it("SMS la veille à 18 h, au nom de l'établissement, une seule fois", async () => {
      const s = await setup();
      await book(s, { start: at("10:00") });
      // Pris 23 h avant : pas de rappel SMS (décision n° 6).
      const recent = await book(
        s,
        {
          start: at("11:30"),
          customer: { firstName: "Nina", email: `nina-${n}@example.com`, phone: "06 55 44 33 22" },
        },
        localToUtc("2026-10-05", "12:30", TZ),
      );
      await dispatch(s.id);
      const beforeTime = localToUtc("2026-10-05", "17:55", TZ);
      const atTime = localToUtc("2026-10-05", "18:05", TZ);
      const tooLate = localToUtc("2026-10-05", "22:00", TZ);
      await platform((tx) => queueSmsReminders(tx, beforeTime));
      await platform((tx) => queueSmsReminders(tx, tooLate));
      const reminderRows = async () =>
        (await logOf(s.id)).filter((row) => row.templateKey === "customer.reminder_sms");
      expect(await reminderRows()).toHaveLength(0);
      await platform((tx) => queueSmsReminders(tx, atTime));
      await platform((tx) => queueSmsReminders(tx, atTime));
      await dispatch(s.id, atTime);
      const sms = fake.sms.filter(
        (item) =>
          item.to === "+33612345678" &&
          item.text.includes(`Belle Époque ${n}`) &&
          item.text.startsWith("Rappel"),
      );
      expect(sms).toHaveLength(1);
      expect(plain(sms[0].text)).toBe(
        `Rappel : rendez-vous demain à 10:00 chez Belle Époque ${n}. Pour annuler ou déplacer : 04 72 00 00 00`,
      );
      expect(sms[0].sender).toBe(smsSenderName(`Belle Époque ${n}`, "Sirine"));
      expect(sms[0].sender.length).toBeLessThanOrEqual(11);
      const [counter] = await owner.select().from(usageCounters).where(eq(usageCounters.tenantId, s.id));
      // Deux SMS de confirmation (un par réservation), puis un seul rappel.
      expect(counter.smsSent).toBe(3);
      const smsRows = await reminderRows();
      expect(smsRows.map((row) => row.appointmentId)).not.toContain(recent.appointmentId);
    });

    it("SMS sans téléphone de l'établissement : le lien du rendez-vous, en un seul SMS", async () => {
      const s = await setup();
      await owner.update(tenants).set({ phone: null }).where(eq(tenants.id, s.id));
      fake.clear();
      const booked = await book(s, { start: at("10:00") });
      await dispatch(s.id);
      const [sms] = fake.sms.filter((item) => item.text.startsWith("Rendez-vous confirm"));
      expect(sms.text).toContain(manageTokenFor(booked.appointmentId));
      expect(plain(sms.text)).toContain("Gérer : http");
      expect(smsSegments(sms.text)).toBe(1);
    });

    it("site à plusieurs entreprises : le numéro de la professionnelle du rendez-vous", async () => {
      const s = await setup();
      await owner
        .update(businesses)
        .set({ phone: "+33611111111" })
        .where(and(eq(businesses.tenantId, s.id), eq(businesses.isPrimary, true)));
      fake.clear();
      await book(s, { start: at("10:00") });
      // Deuxième entreprise sur le site, ajoutée avant l'envoi : le SMS prend le numéro de la première.
      await owner.insert(businesses).values({ tenantId: s.id, name: "Autre", isPrimary: false });
      await dispatch(s.id);
      const [sms] = fake.sms.filter((item) => item.text.startsWith("Rendez-vous confirm"));
      expect(plain(sms.text)).toContain("Pour annuler ou déplacer : 06 11 11 11 11");
    });

    it("pas de SMS sur le pack Basic ; envoi bloqué au-delà du quota du mois", async () => {
      const basic = await setup("basic");
      await book(basic, { start: at("10:00") });
      await platform((tx) => queueSmsReminders(tx, localToUtc("2026-10-05", "18:05", TZ)));
      expect((await logOf(basic.id)).filter((row) => row.channel === "sms")).toHaveLength(0);

      const s = await setup("essentiel");
      await book(s, { start: at("10:00") });
      const [plan] = await owner.select().from(plans).where(eq(plans.code, "essentiel"));
      await owner
        .insert(usageCounters)
        .values({ tenantId: s.id, period: "2026-10", smsSent: plan.limits.smsPerMonth ?? 0 })
        .onConflictDoUpdate({
          target: [usageCounters.tenantId, usageCounters.period],
          set: { smsSent: plan.limits.smsPerMonth ?? 0 },
        });
      const atTime = localToUtc("2026-10-05", "18:05", TZ);
      await platform((tx) => queueSmsReminders(tx, atTime));
      // Quota épuisé : ni la confirmation par SMS, ni le rappel ne partent.
      expect(await dispatch(s.id, atTime)).toMatchObject({ blocked: 2 });
      expect((await logOf(s.id)).filter((row) => row.channel === "sms").map((row) => row.status)).toEqual([
        "blocked_quota",
        "blocked_quota",
      ]);
    });
  });

  describe("résumés pour la gérante", () => {
    it("résumé du lendemain chaque soir, seulement s'il y a des rendez-vous et si elle le souhaite", async () => {
      const s = await setup();
      await book(s, { start: at("10:00") });
      await book(s, {
        start: at("14:00"),
        customer: { firstName: "Inès", email: `ines-${n}@example.com`, phone: "0611223344" },
      });
      await dispatch(s.id);
      fake.clear();
      const evening = localToUtc("2026-10-05", "19:10", TZ);
      await platform((tx) => queueSummaries(tx, evening));
      await platform((tx) => queueSummaries(tx, evening));
      await dispatch(s.id, evening);
      const summaries = emailsTo(s.managerEmail);
      expect(summaries).toHaveLength(1);
      expect(summaries[0].subject).toBe("Demain : 2 rendez-vous");
      expect(summaries[0].text).toContain("10:00 · Camille · Massage · avec Léa");
      expect(summaries[0].text).toContain("14:00 · Inès");

      // Le lendemain soir : aucun rendez-vous le surlendemain → rien n'est envoyé.
      fake.clear();
      await platform((tx) => queueSummaries(tx, localToUtc("2026-10-06", "19:10", TZ)));
      await dispatch(s.id, localToUtc("2026-10-06", "19:10", TZ));
      expect(emailsTo(s.managerEmail)).toHaveLength(0);

      // Résumé coupé dans les réglages.
      await owner
        .update(businessSettings)
        .set({ dailySummaryEnabled: false })
        .where(eq(businessSettings.tenantId, s.id));
      const rowsBefore = (await logOf(s.id)).length;
      await platform((tx) => queueSummaries(tx, localToUtc("2026-10-07", "19:10", TZ)));
      expect((await logOf(s.id)).length).toBe(rowsBefore);
    });

    it("bilan mensuel le 1er, sur les packs qui l'incluent", async () => {
      const serenite = await setup("serenite");
      const essentiel = await setup("essentiel");
      const first = localToUtc("2026-11-01", "08:10", TZ);
      await platform((tx) => queueSummaries(tx, first));
      await dispatch(serenite.id, first);
      await dispatch(essentiel.id, first);
      expect(emailsTo(serenite.managerEmail).map((email) => email.subject)).toContain(
        "Votre bilan de octobre 2026",
      );
      expect(
        emailsTo(essentiel.managerEmail).filter((email) => email.subject.startsWith("Votre bilan")),
      ).toHaveLength(0);
    });
  });

  describe("fiabilité", () => {
    it("un envoi qui échoue est réessayé plus tard, puis abandonné après plusieurs essais", async () => {
      const s = await setup();
      await book(s);
      // Confirmation par e-mail et par SMS en échec ; l'alerte à la gérante part.
      fake.fail(2);
      const first = await dispatch(s.id);
      expect(first).toMatchObject({ sent: 1, retried: 2 });
      // Trop tôt pour réessayer.
      expect(await dispatch(s.id)).toMatchObject({ sent: 0 });
      const later = new Date(NOW.getTime() + 3 * 60_000);
      expect(await dispatch(s.id, later)).toMatchObject({ sent: 2 });

      const other = await setup();
      await book(other);
      fake.fail(100);
      let when = NOW;
      for (let attempt = 0; attempt < 6; attempt += 1) {
        when = new Date(when.getTime() + 60 * 60_000);
        await dispatch(other.id, when);
      }
      fake.fail(0);
      // Sans téléphone abonné, la notification jumelle est écartée : seuls les e-mails comptent ici.
      const rows = (await logOf(other.id)).filter((row) => row.channel !== "push");
      expect(rows.every((row) => row.status === "failed")).toBe(true);
      expect(rows[0].attempts).toBe(5);
    });

    it("un message repris par un autre passage pendant un envoi lent n'est pas envoyé deux fois", async () => {
      const s = await setup();
      await book(s);
      fake.clear();
      const queued = (await logOf(s.id)).filter((row) => row.status === "queued" && row.channel === "email");
      expect(queued.length).toBeGreaterThanOrEqual(2);
      const ids = queued.map((row) => row.id);
      const original = fake.senders.email;
      let nested = false;
      // Le premier envoi « dure » plus de 10 minutes : pendant ce temps, un autre passage
      // reprend les messages suivants (réservation expirée) et les envoie.
      const slow = {
        ...fake.senders,
        async email(message: Parameters<typeof original>[0]) {
          if (!nested) {
            nested = true;
            const later = new Date(Math.max(NOW.getTime(), Date.now()) + 11 * 60_000);
            await dispatchMessages(platform, fake.senders, {
              productName: "Sirine",
              appUrl: "http://localhost:3000",
              now: later,
              ids: ids.slice(1),
            });
          }
          return original(message);
        },
      };
      await dispatchMessages(platform, slow, {
        productName: "Sirine",
        appUrl: "http://localhost:3000",
        now: NOW,
        ids,
      });
      expect(fake.emails).toHaveLength(ids.length);
      const rows = (await logOf(s.id)).filter((row) => ids.includes(row.id));
      expect(rows.every((row) => row.status === "sent")).toBe(true);
    });

    it("effacer une cliente efface aussi ses coordonnées dans les messages envoyés et ses cartes cadeaux", async () => {
      const s = await setup();
      const booked = await book(s);
      await dispatch(s.id);
      const email = `camille-${n}@example.com`;
      const sent = (await logOf(s.id)).filter((row) => row.recipient === email);
      expect(sent.length).toBeGreaterThan(0);
      const [business] = await owner.select().from(businesses).where(eq(businesses.tenantId, s.id));
      const [card] = await owner
        .insert(giftCards)
        .values({
          tenantId: s.id,
          businessId: business.id,
          codeHash: "a".repeat(63) + String(n % 10),
          codeLast4: "ABCD",
          status: "active",
          initialCents: 5000,
          balanceCents: 5000,
          purchaserName: "Camille",
          purchaserEmail: email.toUpperCase(),
          sendAt: NOW,
          expiresAt: new Date(NOW.getTime() + 365 * 86_400_000),
        })
        .returning();
      const [appointment] = await owner
        .select({ customerId: appointments.customerId })
        .from(appointments)
        .where(eq(appointments.id, booked.appointmentId));
      await asTenant(s.id, (tx) =>
        anonymizeCustomer(tx, s.id, appointment.customerId, "Cliente effacée", NOW),
      );

      const rows = await logOf(s.id);
      expect(rows.some((row) => row.recipient === email)).toBe(false);
      const [after] = await owner.select().from(giftCards).where(eq(giftCards.id, card.id));
      expect(after).toMatchObject({
        purchaserName: "Cliente effacée",
        purchaserEmail: "",
        balanceCents: 5000,
      });
    });

    it("la gérante ne voit que les messages de son établissement (base)", async () => {
      const a = await setup();
      const b = await setup();
      await book(a);
      await book(b);
      const visible = await asTenant(a.id, (tx) => tx.select().from(messageLog));
      expect(visible.length).toBeGreaterThan(0);
      expect(visible.every((row) => row.tenantId === a.id)).toBe(true);
    });
  });

  describe("photos remplacées", () => {
    it("supprimées après le délai de conservation, sauf si encore utilisées", async () => {
      const s = await setup();
      const past = new Date(NOW.getTime() - 60_000);
      const [old, used] = await owner
        .insert(assets)
        .values([
          {
            tenantId: s.id,
            kind: "gallery",
            storageKey: `t/${s.id}/old.webp`,
            mimeType: "image/webp",
            bytes: 10,
            status: "replaced",
            purgeAfter: past,
          },
          {
            tenantId: s.id,
            kind: "staff",
            storageKey: `t/${s.id}/used.webp`,
            mimeType: "image/webp",
            bytes: 10,
            status: "replaced",
            purgeAfter: past,
          },
        ])
        .returning();
      await owner.execute(
        `update staff_members set photo_asset_id = '${used.id}' where id = '${s.lea.id}'` as never,
      );
      const deleted: string[] = [];
      await purgeReplacedAssets(platform, { delete: async (key) => void deleted.push(key) }, NOW);
      expect(deleted).toContain(old.storageKey);
      expect(deleted).not.toContain(used.storageKey);
      const left = await owner
        .select()
        .from(assets)
        .where(inArray(assets.id, [old.id, used.id]));
      expect(left.map((row) => row.id)).toEqual([used.id]);
    });
  });

  describe("demande d'avis Google", () => {
    const PLACE = "ChIJ-test-place";

    async function withReviews(planCode = "serenite", enabled = true) {
      const s = await setup(planCode);
      await owner.update(businesses).set({ googlePlaceId: PLACE }).where(eq(businesses.tenantId, s.id));
      await owner
        .update(businessSettings)
        .set({ reviewRequestEnabled: enabled })
        .where(eq(businessSettings.tenantId, s.id));
      return s;
    }
    const attend = (
      s: Setup,
      appointmentId: string,
      now: Date,
      status: "attended" | "no_show" = "attended",
    ) => asTenant(s.id, (tx) => setAttendance(tx, s.id, appointmentId, status, now));
    const reviewRows = async (tenantId: string) =>
      (await logOf(tenantId)).filter((row) => row.templateKey === "customer.review_request");

    it("part 3 h après la fin du rendez-vous, avec le lien direct vers la fiche Google", async () => {
      const s = await withReviews();
      const { appointmentId } = await book(s);
      await dispatch(s.id);
      // Rendez-vous de 10 h à 11 h, marqué « venue » à midi : envoi prévu à 14 h.
      await attend(s, appointmentId, at("12:00"));
      const [row] = await reviewRows(s.id);
      expect(row.nextAttemptAt?.toISOString()).toBe(at("14:00").toISOString());
      expect(await dispatch(s.id, at("13:00"))).toMatchObject({ sent: 0 });
      expect(await dispatch(s.id, at("14:05"))).toMatchObject({ sent: 1 });
      const [email] = emailsTo(`camille-${n}@example.com`).filter((e) => e.subject.startsWith("Merci"));
      expect(email.subject).toBe(`Merci pour votre visite chez Belle Époque ${n}`);
      expect(email.text).toContain(`https://search.google.com/local/writereview?placeid=${PLACE}`);
      // Marqué de nouveau « venue » : pas de deuxième demande.
      await attend(s, appointmentId, at("15:00"), "no_show");
      await attend(s, appointmentId, at("15:01"));
      expect(await reviewRows(s.id)).toHaveLength(1);
    });

    it("une seule demande par cliente sur la durée réglée", async () => {
      const s = await withReviews();
      const email = `fidele-${n}@example.com`;
      const first = await book(s, { customer: { firstName: "Inès", email, phone: "06 11 22 33 44" } });
      const second = await book(s, {
        start: at("15:00"),
        customer: { firstName: "Inès", email, phone: "06 11 22 33 44" },
      });
      await attend(s, first.appointmentId, at("12:00"));
      await attend(s, second.appointmentId, at("17:00"));
      expect(await reviewRows(s.id)).toHaveLength(1);
    });

    it("rien si la gérante ne l'a pas activée, si la fiche n'est pas reliée ou si le pack n'a pas les avis", async () => {
      const off = await withReviews("serenite", false);
      await attend(off, (await book(off)).appointmentId, at("12:00"));
      expect(await reviewRows(off.id)).toHaveLength(0);

      const noPlace = await withReviews();
      await owner.update(businesses).set({ googlePlaceId: null }).where(eq(businesses.tenantId, noPlace.id));
      await attend(noPlace, (await book(noPlace)).appointmentId, at("12:00"));
      expect(await reviewRows(noPlace.id)).toHaveLength(0);

      const essentiel = await withReviews("essentiel");
      await attend(essentiel, (await book(essentiel)).appointmentId, at("12:00"));
      expect(await reviewRows(essentiel.id)).toHaveLength(0);
    });

    it("rien si le rendez-vous est marqué venu plus d'une semaine après, ni si la gérante corrige avant l'envoi", async () => {
      const late = await withReviews();
      await attend(late, (await book(late)).appointmentId, at("12:00", "2026-10-20"));
      expect(await reviewRows(late.id)).toHaveLength(0);

      const fixed = await withReviews();
      const { appointmentId } = await book(fixed);
      await attend(fixed, appointmentId, at("12:00"));
      await attend(fixed, appointmentId, at("12:30"), "no_show");
      await dispatch(fixed.id, at("14:05"));
      const [row] = await reviewRows(fixed.id);
      expect(row.status).toBe("skipped");
    });
  });
});
