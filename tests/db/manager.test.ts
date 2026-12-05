import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withPlatform, withTenant } from "@/db/access";
import type { Transaction } from "@/db/client";
import {
  appointmentItems,
  appointments,
  assets,
  authSessions,
  businesses,
  customers,
  messageLog,
  payments,
  products,
  shopOrderItems,
  shopOrders,
  staffServices,
  usageCounters,
  formResponses,
  formTemplates,
} from "@/db/schema";
import { setPlatformAdmin } from "@/db/admin-role";
import {
  cancelByManager,
  cancelSeriesFrom,
  createManualAppointment,
  createManualSeries,
  deleteAppointment,
  moveAppointment,
  resizeAppointment,
  setAttendance,
  updateAppointmentTotal,
} from "@/modules/agenda/actions";
import { dayRange, listAgenda, recentNoShows, todaySummary } from "@/modules/agenda/queries";
import { getSlotsForRange, loadBookingContext, onlineStaff } from "@/modules/booking/availability";
import { createBooking } from "@/modules/booking/create";
import { updateBookingSettings } from "@/modules/booking/settings";
import { localToUtc } from "@/modules/booking/time";
import {
  deleteService,
  duplicateService,
  listServices,
  moveService,
  saveService,
} from "@/modules/catalog/services";
import { listPackageItems, savePackage } from "@/modules/catalog/packages";
import {
  customerDirectory,
  deleteCustomer,
  mergeCustomers,
  possibleDuplicates,
  getCustomer,
  saveCustomer,
  searchCustomers,
} from "@/modules/customers/customers";
import { AppError } from "@/modules/errors";
import {
  createUpdateRequest,
  listAllRequests,
  monthlyRequestCounts,
  setRequestStatus,
} from "@/modules/requests/update-requests";
import { replaceOpeningHours } from "@/modules/schedule/opening-hours";
import { createTimeOff, getTimeOff, updateTimeOff } from "@/modules/schedule/time-off";
import { getStatsGoals, updateStatsGoals } from "@/modules/stats/goals";
import { monthDetails, monthOccupancy, monthSales, monthStats } from "@/modules/stats/month";
import { replaceStaffSchedules } from "@/modules/team/schedules";
import { toolsOverview } from "@/modules/stats/tools";
import { deleteStaff, listStaff, saveStaff, setStaffPhoto } from "@/modules/team/staff";
import { setBusinessPhoto } from "@/modules/businesses/businesses";
import { createTenant } from "@/modules/tenants/create";
import { changePlan, changeStatus } from "@/modules/tenants/update";
import { resolveManagerRole } from "@/lib/manager/role";
import { renderMessage } from "@/modules/messages/render";
import { hasTestDatabase, openAppDb, openTestDb, type TestDb } from "../setup/db";

const TZ = "Europe/Paris";
const NOW = localToUtc("2026-10-05", "09:00", TZ);
const DAY = "2026-10-06";
const at = (time: string, date = DAY) => localToUtc(date, time, TZ);

/** Modules de l'espace gérante, avec le rôle du tenant (comme dans l'application). */
describe.skipIf(!hasTestDatabase)("espace gérante : modules", () => {
  let owner: TestDb;
  let app: TestDb;
  let n = 0;

  beforeAll(async () => {
    owner = await openTestDb();
    app = openAppDb();
  });
  afterAll(async () => {
    await app?.$client.end();
    await owner?.$client.end();
  });

  const platform = <T>(fn: (tx: Transaction) => Promise<T>) => withPlatform(fn, app);
  const asManager = <T>(tenantId: string, fn: (tx: Transaction) => Promise<T>) =>
    withTenant(tenantId, fn, app);

  async function errorCode(promise: Promise<unknown>) {
    try {
      await promise;
      return undefined;
    } catch (error) {
      if (error instanceof AppError) return error.code;
      throw error;
    }
  }

  async function setup(planCode = "serenite") {
    n += 1;
    const slug = `gerante-${n}-${Date.now().toString(36)}`;
    const { tenant, managerId } = await platform((tx) =>
      createTenant(tx, { name: `Institut ${n}`, slug, planCode, managerEmail: `${slug}@example.com` }),
    );
    const id = tenant.id;
    await platform((tx) =>
      replaceOpeningHours(tx, id, [{ weekday: 2, opensAt: "09:00", closesAt: "18:00" }]),
    );
    const massage = await platform((tx) =>
      saveService(tx, id, { name: "Massage", durationMinutes: 60, price: "70" }),
    );
    const surPlace = await platform((tx) =>
      saveService(tx, id, { name: "Sur place", durationMinutes: 30, price: "20", isOnlineBookable: false }),
    );
    const lea = await platform((tx) =>
      saveStaff(tx, id, { name: "Léa", serviceIds: [massage.id, surPlace.id] }),
    );
    const ines =
      planCode === "basic"
        ? null
        : await platform((tx) => saveStaff(tx, id, { name: "Inès", serviceIds: [] }));
    await platform((tx) => changeStatus(tx, id, "activate"));
    return { id, managerId, massage, surPlace, lea, ines };
  }

  const onlineBooking = (
    tenantId: string,
    serviceId: string,
    start: Date,
    email = `c${Math.random()}@example.com`,
  ) =>
    asManager(tenantId, (tx) =>
      createBooking(
        tx,
        tenantId,
        {
          serviceIds: [serviceId],
          staffId: null,
          start,
          customer: { firstName: "Camille", email, phone: "0612345678" },
        },
        { now: NOW },
      ),
    );

  describe("accès", () => {
    it("la gérante accède à son établissement, pas aux autres", async () => {
      const a = await setup();
      const b = await setup();
      const session = { user: { id: a.managerId }, session: {} };
      expect(await resolveManagerRole(session, a.id, app)).toBe("owner");
      expect(await resolveManagerRole(session, b.id, app)).toBeNull();
      expect(await resolveManagerRole(session, "pas-un-identifiant", app)).toBeNull();
    });

    it("l'administratrice n'y accède qu'avec une double vérification valide", async () => {
      const s = await setup();
      const admin = await setPlatformAdmin(owner, `admin-voir-${Date.now()}@example.com`, true);
      expect(await resolveManagerRole({ user: { id: admin.id }, session: {} }, s.id, app)).toBeNull();
      await owner.execute(
        `INSERT INTO admin_two_factors (user_id, secret_encrypted, confirmed_at) VALUES ('${admin.id}', 'x', now())` as never,
      );
      expect(
        await resolveManagerRole(
          { user: { id: admin.id }, session: { twoFactorVerifiedAt: null } },
          s.id,
          app,
        ),
      ).toBeNull();
      expect(
        await resolveManagerRole(
          { user: { id: admin.id }, session: { twoFactorVerifiedAt: new Date() } },
          s.id,
          app,
        ),
      ).toBe("admin");
      await owner.delete(authSessions).where(eq(authSessions.userId, admin.id));
    });
  });

  describe("agenda et écran « Aujourd'hui »", () => {
    it("liste les rendez-vous du jour avec cliente, membre et prestations", async () => {
      const s = await setup();
      await onlineBooking(s.id, s.massage.id, at("10:00"));
      await onlineBooking(s.id, s.massage.id, at("14:00"));
      const { start, end } = dayRange(DAY, TZ);
      const list = await asManager(s.id, (tx) =>
        listAgenda(tx, s.id, { from: start, to: end, locale: "fr" }),
      );
      expect(list.map((item) => item.services)).toEqual([["Massage"], ["Massage"]]);
      expect(list[0]).toMatchObject({ customerName: "Camille", staffName: "Léa", status: "confirmed" });
    });

    it("chiffres du jour : rendez-vous, chiffre d'affaires prévu, nouvelles réservations, prochain rendez-vous", async () => {
      const s = await setup();
      const first = await onlineBooking(s.id, s.massage.id, at("10:00"));
      const second = await onlineBooking(s.id, s.massage.id, at("14:00"));
      // Les réservations ont été faites la veille au soir (moins de 24 h avant midi).
      await owner
        .update(appointments)
        .set({ createdAt: at("20:00", "2026-10-05") })
        .where(eq(appointments.tenantId, s.id));
      const midday = at("12:00");
      const summary = await asManager(s.id, (tx) => todaySummary(tx, s.id, TZ, "fr", midday));
      expect(summary).toMatchObject({
        date: DAY,
        count: 2,
        revenueCents: 14000,
        newBookings: 2,
        nextId: second.appointmentId,
      });
      await asManager(s.id, (tx) => setAttendance(tx, s.id, first.appointmentId, "no_show"));
      const after = await asManager(s.id, (tx) => todaySummary(tx, s.id, TZ, "fr", midday));
      expect(after).toMatchObject({ count: 1, revenueCents: 7000 });
    });
  });

  describe("forfaits", () => {
    it("durée calculée, membre qui sait tout faire, réservable en ligne comme une prestation", async () => {
      const s = await setup();
      const forfait = await asManager(s.id, (tx) =>
        savePackage(tx, s.id, {
          name: "Forfait détente",
          serviceIds: [s.massage.id, s.surPlace.id],
          price: "80",
        }),
      );
      expect(forfait).toMatchObject({
        isPackage: true,
        durationMinutes: 90,
        priceCents: 8000,
        priceFrom: false,
      });
      const items = await asManager(s.id, (tx) => listPackageItems(tx, s.id));
      expect(items.map((item) => item.serviceId)).toEqual([s.massage.id, s.surPlace.id]);
      // Seule Léa fait les deux prestations.
      const team = await owner.select().from(staffServices).where(eq(staffServices.serviceId, forfait.id));
      expect(team.map((link) => link.staffId)).toEqual([s.lea.id]);

      const booking = await onlineBooking(s.id, forfait.id, at("10:00"));
      const [row] = await owner.select().from(appointments).where(eq(appointments.id, booking.appointmentId));
      expect(row).toMatchObject({ staffId: s.lea.id, totalCents: 8000 });
      expect(row.endsAt.getTime() - row.startsAt.getTime()).toBe(90 * 60_000);

      // Il se modifie avec son propre formulaire ; une prestation comprise n'est que masquée.
      expect(
        await errorCode(
          asManager(s.id, (tx) =>
            saveService(tx, s.id, { name: "X", durationMinutes: 30, price: "10" }, forfait.id),
          ),
        ),
      ).toBe("invalid");
      expect(await asManager(s.id, (tx) => deleteService(tx, s.id, s.surPlace.id))).toEqual({
        deleted: false,
      });

      // La copie garde le contenu.
      const copy = await asManager(s.id, (tx) =>
        duplicateService(tx, s.id, forfait.id, { nameSuffix: "(copie)" }),
      );
      const after = await asManager(s.id, (tx) => listPackageItems(tx, s.id));
      expect(after.filter((item) => item.packageId === copy.id).map((item) => item.serviceId)).toEqual([
        s.massage.id,
        s.surPlace.id,
      ]);
    });

    it("refuse un forfait d'une seule prestation, ou qui en contient un autre", async () => {
      const s = await setup();
      await expect(
        asManager(s.id, (tx) =>
          savePackage(tx, s.id, { name: "Seul", serviceIds: [s.massage.id], price: "60" }),
        ),
      ).rejects.toThrow();
      const forfait = await asManager(s.id, (tx) =>
        savePackage(tx, s.id, { name: "A", serviceIds: [s.massage.id, s.surPlace.id], price: "80" }),
      );
      expect(
        await errorCode(
          asManager(s.id, (tx) =>
            savePackage(tx, s.id, { name: "B", serviceIds: [forfait.id, s.massage.id], price: "90" }),
          ),
        ),
      ).toBe("invalid");
    });
  });

  describe("client souvent absent", () => {
    it("compte les absences des 6 derniers mois, pas les plus anciennes", async () => {
      const s = await setup();
      const first = await onlineBooking(s.id, s.massage.id, at("10:00"), "souvent.absente@example.com");
      const second = await onlineBooking(s.id, s.massage.id, at("14:00"), "souvent.absente@example.com");
      for (const booking of [first, second])
        await asManager(s.id, (tx) => setAttendance(tx, s.id, booking.appointmentId, "no_show"));
      const [row] = await owner
        .select({ customerId: appointments.customerId })
        .from(appointments)
        .where(eq(appointments.id, first.appointmentId));
      const customerId = row.customerId!;
      const soon = new Date(at("14:00").getTime() + 30 * 24 * 60 * 60 * 1000);
      const counted = await asManager(s.id, (tx) => recentNoShows(tx, s.id, [customerId], soon));
      expect(counted.get(customerId)).toBe(2);
      // Huit mois plus tard : les absences sont trop anciennes pour compter.
      const later = new Date(at("14:00").getTime() + 240 * 24 * 60 * 60 * 1000);
      const old = await asManager(s.id, (tx) => recentNoShows(tx, s.id, [customerId], later));
      expect(old.get(customerId)).toBeUndefined();
      // Liste des clients : filtre « Souvent absents ».
      const directory = await asManager(s.id, (tx) =>
        customerDirectory(tx, s.id, { segment: "absent", now: soon }),
      );
      expect(directory.customers.map((row) => row.id)).toEqual([customerId]);
      expect(directory.customers[0].absent).toBe(true);
      expect(directory.counts.absent).toBe(1);
    });
  });

  describe("actions sur un rendez-vous", () => {
    it("venue / absente, puis annulation refusée sur un rendez-vous déjà passé", async () => {
      const s = await setup();
      const booking = await onlineBooking(s.id, s.massage.id, at("10:00"));
      expect(
        await asManager(s.id, (tx) => setAttendance(tx, s.id, booking.appointmentId, "attended")),
      ).toEqual({ before: "confirmed", after: "attended" });
      expect(await errorCode(asManager(s.id, (tx) => cancelByManager(tx, s.id, booking.appointmentId)))).toBe(
        "booking_not_modifiable",
      );
    });

    it("absente puis créneau repris : la corriger en « venue » est refusé avec un message clair", async () => {
      const s = await setup();
      const booking = await onlineBooking(s.id, s.massage.id, at("10:00"));
      await asManager(s.id, (tx) => setAttendance(tx, s.id, booking.appointmentId, "no_show"));
      const [first] = await owner
        .select()
        .from(appointments)
        .where(eq(appointments.id, booking.appointmentId));
      // Une cliente de passage prend le créneau libéré.
      await asManager(s.id, (tx) =>
        createManualAppointment(tx, s.id, {
          serviceIds: [s.massage.id],
          staffId: first.staffId!,
          start: at("10:30"),
          newCustomer: { firstName: "Passage", phone: "0677777777" },
        }),
      );
      expect(
        await errorCode(asManager(s.id, (tx) => setAttendance(tx, s.id, booking.appointmentId, "attended"))),
      ).toBe("slot_unavailable");
    });

    it("annulation par la gérante : le créneau se libère", async () => {
      const s = await setup();
      const booking = await onlineBooking(s.id, s.massage.id, at("10:00"));
      await asManager(s.id, (tx) => cancelByManager(tx, s.id, booking.appointmentId, "Maladie"));
      const [row] = await owner.select().from(appointments).where(eq(appointments.id, booking.appointmentId));
      expect(row).toMatchObject({
        status: "cancelled",
        cancelledBy: "manager",
        cancellationReason: "Maladie",
      });
    });

    it("annulation d'un rendez-vous déjà passé : pas d'e-mail « annulé » à la cliente", async () => {
      const s = await setup();
      const future = await onlineBooking(s.id, s.massage.id, at("10:00"));
      const past = await onlineBooking(s.id, s.massage.id, at("14:00"));
      await asManager(s.id, (tx) =>
        cancelByManager(tx, s.id, future.appointmentId, undefined, undefined, new Date(at("08:00"))),
      );
      await asManager(s.id, (tx) =>
        cancelByManager(tx, s.id, past.appointmentId, undefined, undefined, new Date(at("15:00"))),
      );
      const sent = await owner
        .select({ appointmentId: messageLog.appointmentId })
        .from(messageLog)
        .where(and(eq(messageLog.tenantId, s.id), eq(messageLog.templateKey, "customer.cancelled")));
      expect(sent.map((row) => row.appointmentId)).toEqual([future.appointmentId]);
    });

    it("déplacer : nouvel horaire ; refus si conflit ou si le membre ne fait pas la prestation", async () => {
      const s = await setup();
      const a = await onlineBooking(s.id, s.massage.id, at("10:00"));
      await onlineBooking(s.id, s.massage.id, at("14:00"));
      await asManager(s.id, (tx) =>
        moveAppointment(tx, s.id, a.appointmentId, { start: at("11:30"), staffId: s.lea.id }),
      );
      const [moved] = await owner.select().from(appointments).where(eq(appointments.id, a.appointmentId));
      expect(moved.startsAt.toISOString()).toBe(at("11:30").toISOString());
      expect(moved.endsAt.toISOString()).toBe(at("12:30").toISOString());
      expect(
        await errorCode(
          asManager(s.id, (tx) =>
            moveAppointment(tx, s.id, a.appointmentId, { start: at("14:30"), staffId: s.lea.id }),
          ),
        ),
      ).toBe("slot_unavailable");
      expect(
        await errorCode(
          asManager(s.id, (tx) =>
            moveAppointment(tx, s.id, a.appointmentId, { start: at("16:00"), staffId: s.ines!.id }),
          ),
        ),
      ).toBe("staff_lacks_service");
      // Rendez-vous confié (à la main) à un membre hors de ses prestations : il change quand même
      // d'heure chez ce membre.
      await owner
        .update(appointments)
        .set({ staffId: s.ines!.id })
        .where(eq(appointments.id, a.appointmentId));
      await asManager(s.id, (tx) =>
        moveAppointment(tx, s.id, a.appointmentId, { start: at("16:00"), staffId: s.ines!.id }),
      );
      const [later] = await owner.select().from(appointments).where(eq(appointments.id, a.appointmentId));
      expect(later.startsAt.toISOString()).toBe(at("16:00").toISOString());
    });

    it("déplacé par la gérante : la cliente est prévenue par e-mail et par SMS (nouvelle date)", async () => {
      const s = await setup();
      const a = await onlineBooking(s.id, s.massage.id, at("10:00"));
      await asManager(s.id, (tx) =>
        moveAppointment(tx, s.id, a.appointmentId, { start: at("11:30"), staffId: s.lea.id }),
      );
      const sent = await owner.select().from(messageLog).where(eq(messageLog.appointmentId, a.appointmentId));
      const kinds = sent.map((row) => row.templateKey);
      expect(kinds).toContain("customer.moved");
      // Même règle que le SMS de confirmation (réglage de l'entreprise et SMS disponibles).
      expect(kinds.includes("customer.moved_sms")).toBe(kinds.includes("customer.confirmation_sms"));
      const sms = sent.find((row) => row.templateKey === "customer.moved_sms");
      expect(sms?.channel).toBe("sms");
      const rendered = await platform((tx) =>
        renderMessage(tx, sms!, {
          appUrl: "https://sirine.test",
          productName: "Sirine",
          now: new Date(at("08:00")),
        } as never),
      );
      expect(rendered.kind).toBe("sms");
      if (rendered.kind === "sms") expect(rendered.text).toMatch(/déplacé au .* à 11:30/);
    });
  });

  it("durée : la fin bouge (pause gardée), sans message au client ; refus si conflit", async () => {
    const s = await setup();
    const a = await onlineBooking(s.id, s.massage.id, at("10:00"));
    await onlineBooking(s.id, s.massage.id, at("14:00"));
    const [before] = await owner.select().from(appointments).where(eq(appointments.id, a.appointmentId));
    const buffer = before.blockedUntil.getTime() - before.endsAt.getTime();
    const messagesBefore = (
      await owner.select().from(messageLog).where(eq(messageLog.appointmentId, a.appointmentId))
    ).length;
    await asManager(s.id, (tx) => resizeAppointment(tx, s.id, a.appointmentId, 90));
    const [after] = await owner.select().from(appointments).where(eq(appointments.id, a.appointmentId));
    expect(after.startsAt.toISOString()).toBe(at("10:00").toISOString());
    expect(after.endsAt.toISOString()).toBe(at("11:30").toISOString());
    expect(after.blockedUntil.getTime() - after.endsAt.getTime()).toBe(buffer);
    expect(
      (await owner.select().from(messageLog).where(eq(messageLog.appointmentId, a.appointmentId))).length,
    ).toBe(messagesBefore);
    expect(
      await errorCode(asManager(s.id, (tx) => resizeAppointment(tx, s.id, a.appointmentId, 5 * 60))),
    ).toBe("slot_unavailable");
  });

  describe("équipe", () => {
    it("un membre sans rendez-vous est supprimé ; avec des rendez-vous, il est désactivé et on le dit", async () => {
      const s = await setup();
      expect(await asManager(s.id, (tx) => deleteStaff(tx, s.id, s.ines!.id, NOW))).toEqual({
        deleted: true,
        upcoming: 0,
      });
      await onlineBooking(s.id, s.massage.id, at("10:00"));
      expect(await asManager(s.id, (tx) => deleteStaff(tx, s.id, s.lea.id, NOW))).toEqual({
        deleted: false,
        upcoming: 1,
      });
      // Ses rendez-vous restent visibles dans l'agenda (colonne « désactivée »).
      const range = dayRange(DAY, TZ, 1);
      const agenda = await asManager(s.id, (tx) =>
        listAgenda(tx, s.id, { from: range.start, to: range.end, locale: "fr" }),
      );
      expect(agenda.map((item) => item.staffName)).toEqual(["Léa"]);
    });

    it("photo d'un membre (photo « équipe » de l'établissement) et jours travaillés", async () => {
      const s = await setup();
      const photo = async (tenantId: string, kind: "staff" | "gallery") =>
        (
          await owner
            .insert(assets)
            .values({
              tenantId,
              kind,
              storageKey: `t/${tenantId}/${kind}.webp`,
              mimeType: "image/webp",
              bytes: 1,
            })
            .returning()
        )[0];
      const staffPhoto = await photo(s.id, "staff");
      await asManager(s.id, (tx) => setStaffPhoto(tx, s.id, s.lea.id, staffPhoto.id));
      let lea = (await asManager(s.id, (tx) => listStaff(tx, s.id))).find((m) => m.id === s.lea.id)!;
      expect(lea.photoKey).toBe(staffPhoto.storageKey);
      // Les horaires d'ouverture servent d'horaires par défaut.
      expect(lea.workDays.length).toBeGreaterThan(0);
      // Une photo de galerie, ou celle d'un autre établissement, est refusée.
      const gallery = await photo(s.id, "gallery");
      expect(await errorCode(asManager(s.id, (tx) => setStaffPhoto(tx, s.id, s.lea.id, gallery.id)))).toBe(
        "not_found",
      );
      const other = await setup();
      const foreign = await photo(other.id, "staff");
      expect(await errorCode(asManager(s.id, (tx) => setStaffPhoto(tx, s.id, s.lea.id, foreign.id)))).toBe(
        "not_found",
      );
      await asManager(s.id, (tx) => setStaffPhoto(tx, s.id, s.lea.id, null));
      lea = (await asManager(s.id, (tx) => listStaff(tx, s.id))).find((m) => m.id === s.lea.id)!;
      expect(lea.photoKey).toBeNull();
    });

    it("photo de profil de la gérante : envoyée, remplacée (l'ancienne mise de côté), retirée", async () => {
      const s = await setup();
      const photo = async (tenantId: string, kind: "staff" | "gallery") =>
        (
          await owner
            .insert(assets)
            .values({
              tenantId,
              kind,
              storageKey: `t/${tenantId}/${kind}-${n++}.webp`,
              mimeType: "image/webp",
              bytes: 1,
            })
            .returning()
        )[0];
      const [business] = await owner.select().from(businesses).where(eq(businesses.tenantId, s.id));
      const first = await photo(s.id, "staff");
      await platform((tx) => setBusinessPhoto(tx, s.id, business.id, first.id));
      const second = await photo(s.id, "staff");
      const updated = await platform((tx) => setBusinessPhoto(tx, s.id, business.id, second.id));
      expect(updated.profile?.photoAssetId).toBe(second.id);
      const [old] = await owner.select().from(assets).where(eq(assets.id, first.id));
      expect(old.status).toBe("replaced");
      // Une photo de la galerie, ou celle d'un autre établissement, est refusée.
      const gallery = await photo(s.id, "gallery");
      expect(await errorCode(platform((tx) => setBusinessPhoto(tx, s.id, business.id, gallery.id)))).toBe(
        "not_found",
      );
      const other = await setup();
      const foreign = await photo(other.id, "staff");
      expect(await errorCode(platform((tx) => setBusinessPhoto(tx, s.id, business.id, foreign.id)))).toBe(
        "not_found",
      );
      const removed = await platform((tx) => setBusinessPhoto(tx, s.id, business.id, null));
      expect(removed.profile?.photoAssetId).toBeNull();
    });
  });

  describe("limites du pack", () => {
    it("une fiche archivée ne compte plus ; la réactiver est contrôlé", async () => {
      const s = await setup("basic");
      await onlineBooking(s.id, s.massage.id, at("10:00"));
      expect((await asManager(s.id, (tx) => deleteStaff(tx, s.id, s.lea.id, NOW))).deleted).toBe(false);
      // Basic : 1 membre. Léa archivée (elle a un historique), une nouvelle fiche est possible.
      await asManager(s.id, (tx) => saveStaff(tx, s.id, { name: "Nora", serviceIds: [s.massage.id] }));
      expect(
        await errorCode(
          asManager(s.id, (tx) => saveStaff(tx, s.id, { name: "Léa", isActive: true }, s.lea.id)),
        ),
      ).toBe("quota_reached");
    });

    it("après un passage à un pack inférieur, seuls les premiers membres sont proposés en ligne", async () => {
      const s = await setup();
      await platform((tx) => changePlan(tx, s.id, "basic"));
      const context = await asManager(s.id, (tx) => loadBookingContext(tx, s.id));
      expect(context.staff.map((member) => member.name)).toEqual(["Léa", "Inès"]);
      expect(onlineStaff(context).map((member) => member.name)).toEqual(["Léa"]);
    });

    it("les réservations en ligne sont comptées même sans limite", async () => {
      const s = await setup();
      await onlineBooking(s.id, s.massage.id, at("10:00"));
      const [row] = await owner.select().from(usageCounters).where(eq(usageCounters.tenantId, s.id));
      expect(row.onlineBookings).toBe(1);
    });
  });

  describe("ajout manuel", () => {
    it("toute prestation, nouvelle cliente, hors quota Basic, même hors horaires", async () => {
      const s = await setup("basic");
      const result = await asManager(s.id, (tx) =>
        createManualAppointment(tx, s.id, {
          serviceIds: [s.surPlace.id],
          staffId: s.lea.id,
          start: at("19:00"),
          newCustomer: { firstName: "Zoé", phone: "06 11 22 33 44" },
          internalNote: "Appel du matin",
        }),
      );
      const [row] = await owner.select().from(appointments).where(eq(appointments.id, result.appointmentId));
      expect(row).toMatchObject({
        source: "manual",
        status: "confirmed",
        totalCents: 2000,
        internalNote: "Appel du matin",
      });
      expect(await owner.select().from(usageCounters).where(eq(usageCounters.tenantId, s.id))).toHaveLength(
        0,
      );
    });

    it("garde la pause entre deux rendez-vous après un ajout manuel", async () => {
      const s = await setup();
      await asManager(s.id, (tx) =>
        updateBookingSettings(tx, s.id, {
          minNoticeHours: "0",
          maxAdvanceDays: "30",
          slotIntervalMinutes: "15",
          maxServicesPerBooking: "2",
          cancellationDeadlineHours: "24",
          breakMinutes: "15",
          depositEnabled: false,
          depositType: "percent",
          depositValue: "30",
          dailySummaryEnabled: true,
          monthlySummaryEnabled: true,
        } as never),
      );
      const result = await asManager(s.id, (tx) =>
        createManualAppointment(tx, s.id, {
          serviceIds: [s.surPlace.id],
          staffId: s.lea.id,
          start: at("10:00"),
          newCustomer: { firstName: "Zoé", phone: "06 11 22 33 44" },
        }),
      );
      const [row] = await owner.select().from(appointments).where(eq(appointments.id, result.appointmentId));
      expect(row.blockedUntil.getTime() - row.endsAt.getTime()).toBe(15 * 60_000);
    });

    it("refuse un chevauchement avec un autre rendez-vous du membre", async () => {
      const s = await setup();
      await onlineBooking(s.id, s.massage.id, at("10:00"));
      expect(
        await errorCode(
          asManager(s.id, (tx) =>
            createManualAppointment(tx, s.id, {
              serviceIds: [s.massage.id],
              staffId: s.lea.id,
              start: at("10:30"),
              newCustomer: { firstName: "Zoé", phone: "0611223344" },
            }),
          ),
        ),
      ).toBe("slot_unavailable");
    });

    it("rendez-vous répété : une date prise est passée, une seule confirmation, annulation des suivants", async () => {
      const s = await setup();
      const tuesday = (day: string) => localToUtc(day, "10:00", TZ);
      // Le 2e mardi est déjà pris pour Léa.
      await onlineBooking(s.id, s.massage.id, tuesday("2026-10-13"));
      const series = await asManager(s.id, (tx) =>
        createManualSeries(
          tx,
          s.id,
          {
            serviceIds: [s.massage.id],
            staffId: s.lea.id,
            start: tuesday("2026-10-06"),
            newCustomer: { firstName: "Régulière", email: "reguliere@example.com" },
          },
          ["2026-10-06", "2026-10-13", "2026-10-20", "2026-10-27"].map(tuesday),
        ),
      );
      expect(series.created).toHaveLength(3);
      expect(series.skipped.map((value) => value.toISOString())).toEqual([
        tuesday("2026-10-13").toISOString(),
      ]);
      const ids = series.created.map((item) => item.appointmentId);
      const rows = await owner.select().from(appointments).where(inArray(appointments.id, ids));
      expect(new Set(rows.map((row) => row.seriesId)).size).toBe(1);
      expect(new Set(rows.map((row) => row.customerId)).size).toBe(1);
      const confirmations = await owner
        .select()
        .from(messageLog)
        .where(
          and(inArray(messageLog.appointmentId, ids), eq(messageLog.templateKey, "customer.confirmation")),
        );
      expect(confirmations).toHaveLength(1);
      // Annuler à partir du 2e rendez-vous de la série : les deux derniers.
      const result = await asManager(s.id, (tx) => cancelSeriesFrom(tx, s.id, ids[1]));
      expect(result.cancelled).toBe(2);
      const after = await owner.select().from(appointments).where(inArray(appointments.id, ids));
      expect(after.find((row) => row.id === ids[0])!.status).toBe("confirmed");
      expect(after.filter((row) => row.status === "cancelled")).toHaveLength(2);
    });

    it("plusieurs membres : un rendez-vous chacun, à la suite, reliés, une seule confirmation", async () => {
      const s = await setup();
      const created = await asManager(s.id, (tx) =>
        createManualAppointment(tx, s.id, {
          serviceIds: [s.massage.id, s.surPlace.id],
          staffId: s.lea.id,
          staffPlan: [s.lea.id, s.ines!.id],
          start: at("10:00"),
          newCustomer: { firstName: "Johane", email: "johane@example.com" },
        }),
      );
      expect(created.appointmentIds).toHaveLength(2);
      const rows = await owner
        .select()
        .from(appointments)
        .where(inArray(appointments.id, created.appointmentIds));
      const lead = rows.find((row) => row.id === created.appointmentId)!;
      const second = rows.find((row) => row.id !== created.appointmentId)!;
      expect(lead).toMatchObject({ staffId: s.lea.id, groupId: lead.id, totalCents: 9000 });
      expect(second).toMatchObject({ staffId: s.ines!.id, groupId: lead.id, totalCents: 0 });
      // Massage (1 h) avec Léa, puis « Sur place » (30 min) avec Inès.
      expect(lead.endsAt.toISOString()).toBe(at("11:00").toISOString());
      expect(second.startsAt.toISOString()).toBe(at("11:00").toISOString());
      expect(second.endsAt.toISOString()).toBe(at("11:30").toISOString());
      const items = await owner
        .select()
        .from(appointmentItems)
        .where(inArray(appointmentItems.appointmentId, created.appointmentIds));
      expect(items.map((item) => item.position).sort()).toEqual([1, 2]);
      const confirmations = await owner
        .select()
        .from(messageLog)
        .where(
          and(
            inArray(messageLog.appointmentId, created.appointmentIds),
            eq(messageLog.templateKey, "customer.confirmation"),
          ),
        );
      expect(confirmations).toHaveLength(1);
    });

    it("avec le membre choisi, même si la prestation n'est pas dans sa fiche", async () => {
      const s = await setup();
      const created = await asManager(s.id, (tx) =>
        createManualAppointment(tx, s.id, {
          serviceIds: [s.massage.id],
          staffId: s.ines!.id,
          start: at("11:00"),
          newCustomer: { firstName: "Johane" },
        }),
      );
      const [row] = await owner.select().from(appointments).where(eq(appointments.id, created.appointmentId));
      expect(row.staffId).toBe(s.ines!.id);
    });

    it("nouvelle cliente avec seulement un prénom (sans téléphone ni e-mail)", async () => {
      const s = await setup();
      const created = await asManager(s.id, (tx) =>
        createManualAppointment(tx, s.id, {
          serviceIds: [s.massage.id],
          staffId: s.lea.id,
          start: at("10:00"),
          newCustomer: { firstName: "Zoé" },
        }),
      );
      expect(created).toBeTruthy();
      const [zoe] = await owner
        .select()
        .from(customers)
        .where(and(eq(customers.tenantId, s.id), eq(customers.firstName, "Zoé")));
      expect(zoe).toMatchObject({ phone: null, email: null });
    });
  });

  describe("clientes", () => {
    it("recherche par nom ou téléphone, fiche avec historique et statistiques", async () => {
      const s = await setup();
      const a = await onlineBooking(s.id, s.massage.id, at("10:00"), "marie.dupont@example.com");
      await asManager(s.id, (tx) => setAttendance(tx, s.id, a.appointmentId, "attended"));
      const byName = await asManager(s.id, (tx) => searchCustomers(tx, s.id, "cami"));
      expect(byName).toHaveLength(1);
      // La liste affiche la dernière visite (et non « Pas encore venue »).
      expect(new Date(byName[0].lastVisit!).getTime()).toBe(at("10:00").getTime());
      const byPhone = await asManager(s.id, (tx) => searchCustomers(tx, s.id, "06 12 34"));
      expect(byPhone).toHaveLength(1);
      const card = await asManager(s.id, (tx) => getCustomer(tx, s.id, byName[0].id, "fr"));
      expect(card?.stats).toEqual({
        visits: 1,
        noShows: 0,
        toCheck: 0,
        spentCents: 7000,
        lastVisitAt: at("10:00"),
      });
      expect(card?.history[0].services).toEqual(["Massage"]);
    });

    it("compteurs de « Tous les outils »", async () => {
      const s = await setup();
      const counts = await asManager(s.id, (tx) => toolsOverview(tx, s.id, "Europe/Paris"));
      expect(counts).toEqual({
        orders: 0,
        team: 2,
        unavailability: 0,
        promotions: 0,
        promo: 0,
        giftCards: 0,
        requests: 0,
        customerData: 0,
      });
    });

    it("fiche client avec seulement un prénom (sans téléphone ni e-mail)", async () => {
      const s = await setup();
      const created = await asManager(s.id, (tx) => saveCustomer(tx, s.id, { firstName: "Inès" }));
      const [row] = await owner.select().from(customers).where(eq(customers.id, created.id));
      expect(row).toMatchObject({ firstName: "Inès", phone: null, email: null });
    });

    it("fichier clientes : visites, dépenses et groupes (nouvelles, à relancer)", async () => {
      const s = await setup();
      const a = await onlineBooking(s.id, s.massage.id, at("10:00"), "marie.dupont@example.com");
      await asManager(s.id, (tx) => setAttendance(tx, s.id, a.appointmentId, "attended"));
      await asManager(s.id, (tx) => saveCustomer(tx, s.id, { firstName: "Zoé", phone: "0611223344" }));

      // Date du jeu d'essai (et non la date du jour) : le test ne vieillit pas.
      const now = at("18:00");
      const today = await asManager(s.id, (tx) => customerDirectory(tx, s.id, { now }));
      expect(today.counts).toEqual({
        all: 2,
        visited: 1,
        loyal: 0,
        new: 2,
        inactive: 0,
        absent: 0,
        blocked: 0,
      });
      const camille = today.customers.find((row) => row.firstName === "Camille")!;
      expect(camille).toMatchObject({ visits: 1, spentCents: 7000, isNew: true, inactive: false });
      expect(camille.lastVisit?.getTime()).toBe(at("10:00").getTime());
      expect(today.customers.find((row) => row.firstName === "Zoé")).toMatchObject({ visits: 0 });
      // Tri : par nom (Camille, Zoé), par montant dépensé ou dernière visite (Camille d'abord).
      const bySpent = await asManager(s.id, (tx) => customerDirectory(tx, s.id, { now, sort: "spent" }));
      expect(bySpent.customers.map((row) => row.firstName)).toEqual(["Camille", "Zoé"]);
      const byVisit = await asManager(s.id, (tx) => customerDirectory(tx, s.id, { now, sort: "lastVisit" }));
      expect(byVisit.customers[0].firstName).toBe("Camille");

      // Trois mois plus tard : Camille n'est pas revenue, elle est à relancer.
      // (Comptés depuis aujourd'hui au plus tôt : les fiches viennent d'être créées et restent
      // « nouvelles » 30 jours, quelle que soit la date du jeu d'essai.)
      const later = new Date(Math.max(now.getTime(), Date.now()) + 90 * 24 * 60 * 60 * 1000);
      const inactive = await asManager(s.id, (tx) =>
        customerDirectory(tx, s.id, { now: later, segment: "inactive" }),
      );
      expect(inactive.counts).toMatchObject({ new: 0, inactive: 1 });
      expect(inactive.customers.map((row) => row.firstName)).toEqual(["Camille"]);
      const search = await asManager(s.id, (tx) => customerDirectory(tx, s.id, { now: later, query: "zo" }));
      expect(search.customers.map((row) => row.firstName)).toEqual(["Zoé"]);
      // Sans accent ni majuscule : « ZOE » trouve « Zoé ».
      const folded = await asManager(s.id, (tx) => customerDirectory(tx, s.id, { now: later, query: "ZOE" }));
      expect(folded.customers.map((row) => row.firstName)).toEqual(["Zoé"]);
    });

    it("notes et coordonnées ; refuse un e-mail déjà utilisé", async () => {
      const s = await setup();
      const created = await asManager(s.id, (tx) =>
        saveCustomer(tx, s.id, { firstName: "Zoé", phone: "0611223344", notes: "Allergie aux huiles" }),
      );
      expect(created).toMatchObject({ phone: "+33611223344", notes: "Allergie aux huiles" });
      await asManager(s.id, (tx) => saveCustomer(tx, s.id, { firstName: "Nina", email: "nina@example.com" }));
      expect(
        await errorCode(
          asManager(s.id, (tx) =>
            saveCustomer(tx, s.id, { firstName: "Zoé", email: "NINA@example.com" }, created.id),
          ),
        ),
      ).toBe("invalid");
    });
  });

  describe("montant d'un rendez-vous", () => {
    it("la gérante corrige le montant réglé : il compte dans « Dépensé » du client", async () => {
      const s = await setup();
      const booked = await asManager(s.id, (tx) =>
        createManualAppointment(tx, s.id, {
          serviceIds: [s.massage.id],
          staffId: s.lea.id,
          start: at("10:30"),
          newCustomer: { firstName: "Montant", phone: "0633333333" },
        }),
      );
      await asManager(s.id, (tx) => updateAppointmentTotal(tx, s.id, booked.appointmentId, "50,00"));
      const [row] = await owner.select().from(appointments).where(eq(appointments.id, booked.appointmentId));
      expect(row.totalCents).toBe(5000);
      const card = await asManager(s.id, (tx) => getCustomer(tx, s.id, row.customerId, "fr"));
      expect(card?.stats.spentCents).toBe(5000);
      expect(
        await errorCode(
          asManager(s.id, (tx) => updateAppointmentTotal(tx, s.id, booked.appointmentId, "abc")),
        ),
      ).toBe("invalid");
      expect(
        await errorCode(
          asManager(s.id, (tx) => updateAppointmentTotal(tx, s.id, booked.appointmentId, "999999")),
        ),
      ).toBe("invalid");
    });
  });

  describe("ordre des prestations", () => {
    it("la gérante fait monter une prestation : l'ordre change sur le site", async () => {
      const s = await setup();
      const before = await asManager(s.id, (tx) => listServices(tx, s.id));
      expect(before.map((row) => row.id)).toEqual([s.massage.id, s.surPlace.id]);
      await asManager(s.id, (tx) => moveService(tx, s.id, s.surPlace.id, "up"));
      const after = await asManager(s.id, (tx) => listServices(tx, s.id));
      expect(after.map((row) => row.id)).toEqual([s.surPlace.id, s.massage.id]);
      // Déjà en tête : rien ne change.
      await asManager(s.id, (tx) => moveService(tx, s.id, s.surPlace.id, "up"));
      expect((await asManager(s.id, (tx) => listServices(tx, s.id)))[0].id).toBe(s.surPlace.id);
    });
  });

  describe("doublons et fusion de fiches", () => {
    it("même téléphone et même prénom : la fiche existante est reprise, pas de doublon", async () => {
      const s = await setup();
      const zoe = await asManager(s.id, (tx) =>
        saveCustomer(tx, s.id, { firstName: "Zoé", phone: "06 11 22 33 44" }),
      );
      // Formulaire « Nouveau client » : refusé, la fiche existe déjà.
      expect(
        await errorCode(
          asManager(s.id, (tx) => saveCustomer(tx, s.id, { firstName: " zoé ", phone: "+33611223344" })),
        ),
      ).toBe("customer_exists");
      // Même numéro mais autre prénom (une mère et sa fille) : deux fiches.
      const lina = await asManager(s.id, (tx) =>
        saveCustomer(tx, s.id, { firstName: "Lina", phone: "0611223344" }),
      );
      expect(lina.id).not.toBe(zoe.id);
      // Rendez-vous avec « Nouveau client » : rattaché à la fiche de Zoé.
      const booked = await asManager(s.id, (tx) =>
        createManualAppointment(tx, s.id, {
          serviceIds: [s.massage.id],
          staffId: s.lea.id,
          start: at("10:30"),
          newCustomer: { firstName: "ZOÉ", phone: "0611223344" },
        }),
      );
      const [row] = await owner.select().from(appointments).where(eq(appointments.id, booked.appointmentId));
      expect(row.customerId).toBe(zoe.id);
    });

    it("fusion : rendez-vous et coordonnées réunis sur la fiche gardée, la fiche en double disparaît", async () => {
      const s = await setup();
      const first = await asManager(s.id, (tx) =>
        saveCustomer(tx, s.id, { firstName: "Camille", lastName: "Martin", phone: "0644444444" }),
      );
      const second = await asManager(s.id, (tx) =>
        saveCustomer(tx, s.id, {
          firstName: "Camille",
          lastName: "Martin",
          email: "camille.m@example.com",
          notes: "Préfère le matin",
        }),
      );
      const booked = await asManager(s.id, (tx) =>
        createManualAppointment(tx, s.id, {
          serviceIds: [s.massage.id],
          staffId: s.lea.id,
          start: at("10:30"),
          customerId: second.id,
        }),
      );
      const duplicates = await asManager(s.id, (tx) => possibleDuplicates(tx, s.id, first.id));
      expect(duplicates.map((row) => row.id)).toEqual([second.id]);
      // Une décharge remplie sur la fiche en double : elle suit la fiche gardée.
      const [template] = await owner
        .insert(formTemplates)
        .values({ tenantId: s.id, title: "Décharge" })
        .returning();
      const [response] = await owner
        .insert(formResponses)
        .values({ tenantId: s.id, templateId: template.id, customerId: second.id, snapshot: {} as never })
        .returning();

      expect(
        await errorCode(platform((tx) => mergeCustomers(tx, s.id, { keepId: first.id, removeId: first.id }))),
      ).toBe("merge_same_customer");
      // Réservée à la gérante principale : passe par le rôle plateforme (fidélité en lecture seule).
      const merged = await platform((tx) =>
        mergeCustomers(tx, s.id, { keepId: first.id, removeId: second.id }),
      );
      expect(merged).toMatchObject({
        phone: "+33644444444",
        email: "camille.m@example.com",
        notes: "Préfère le matin",
      });
      const [row] = await owner.select().from(appointments).where(eq(appointments.id, booked.appointmentId));
      expect(row.customerId).toBe(first.id);
      const [kept] = await owner.select().from(formResponses).where(eq(formResponses.id, response.id));
      expect(kept?.customerId).toBe(first.id);
      expect(await asManager(s.id, (tx) => getCustomer(tx, s.id, second.id, "fr"))).toBeNull();
      // Fiche d'un autre établissement : introuvable.
      const other = await setup();
      const foreign = await asManager(other.id, (tx) =>
        saveCustomer(tx, other.id, { firstName: "Autre", phone: "0655555555" }),
      );
      expect(
        await errorCode(
          platform((tx) => mergeCustomers(tx, s.id, { keepId: first.id, removeId: foreign.id })),
        ),
      ).toBe("not_found");
    });
  });

  describe("suppression d'un client", () => {
    it("sans rendez-vous : supprimé ; avec un rendez-vous à venir : refusé ; avec un historique : effacé", async () => {
      const s = await setup();
      const alone = await asManager(s.id, (tx) =>
        saveCustomer(tx, s.id, { firstName: "Sans", phone: "0611111111" }),
      );
      expect(
        (await asManager(s.id, (tx) => deleteCustomer(tx, s.id, alone.id, "Client effacé"))).erased,
      ).toBe(false);
      expect(await asManager(s.id, (tx) => getCustomer(tx, s.id, alone.id, "fr"))).toBeNull();

      const booked = await asManager(s.id, (tx) =>
        createManualAppointment(tx, s.id, {
          serviceIds: [s.massage.id],
          staffId: s.lea.id,
          start: at("10:30"),
          newCustomer: { firstName: "Avec", phone: "0622222222" },
        }),
      );
      const [row] = await owner.select().from(appointments).where(eq(appointments.id, booked.appointmentId));
      // La veille : le rendez-vous est à venir, il faut d'abord l'annuler.
      expect(
        await errorCode(
          asManager(s.id, (tx) => deleteCustomer(tx, s.id, row.customerId, "Client effacé", NOW)),
        ),
      ).toBe("customer_has_upcoming");
      // Le lendemain : la fiche est effacée, le rendez-vous reste dans l'historique.
      const after = new Date(at("12:00").getTime() + 24 * 3600 * 1000);
      expect(
        (await asManager(s.id, (tx) => deleteCustomer(tx, s.id, row.customerId, "Client effacé", after)))
          .erased,
      ).toBe(true);
      const card = await asManager(s.id, (tx) => getCustomer(tx, s.id, row.customerId, "fr"));
      expect(card?.customer).toMatchObject({ firstName: "Client effacé", phone: null, email: null });
      expect(card?.history).toHaveLength(1);
      expect(
        await errorCode(asManager(s.id, (tx) => deleteCustomer(tx, s.id, row.customerId, "Client effacé"))),
      ).toBe("not_found");
    });
  });

  describe("indisponibilités et horaires", () => {
    it("bloquer un créneau, poser un congé, fermer une journée : les créneaux disparaissent", async () => {
      const s = await setup();
      const slots = () =>
        asManager(s.id, async (tx) => {
          const context = await loadBookingContext(tx, s.id);
          return (
            (
              await getSlotsForRange(tx, context, {
                serviceIds: [s.massage.id],
                staffId: null,
                fromDate: DAY,
                days: 1,
                now: NOW,
              })
            ).get(DAY) ?? []
          ).map((slot) => slot.time);
        });
      await asManager(s.id, (tx) =>
        createTimeOff(tx, s.id, { kind: "block", staffId: s.lea.id, date: DAY, from: "14:00", to: "15:00" }),
      );
      expect(await slots()).not.toContain("14:00");
      expect(await slots()).toContain("15:00");
      await asManager(s.id, (tx) =>
        createTimeOff(tx, s.id, { kind: "closure", startDate: DAY, endDate: DAY, reason: "Inventaire" }),
      );
      expect(await slots()).toEqual([]);
    });

    it("signale les rendez-vous déjà pris pendant un congé", async () => {
      const s = await setup();
      await onlineBooking(s.id, s.massage.id, at("10:00"));
      const result = await asManager(s.id, (tx) =>
        createTimeOff(tx, s.id, { kind: "leave", staffId: s.lea.id, startDate: DAY, endDate: "2026-10-08" }),
      );
      expect(result.conflicts).toHaveLength(1);
      expect(
        await errorCode(
          asManager(s.id, (tx) =>
            createTimeOff(tx, s.id, {
              kind: "block",
              staffId: s.lea.id,
              date: DAY,
              from: "15:00",
              to: "14:00",
            }),
          ),
        ),
      ).toBe("hours_invalid");
    });

    it("modifie un congé : dates, motif, conflits et autre entreprise refusée", async () => {
      const s = await setup();
      await onlineBooking(s.id, s.massage.id, at("10:00"));
      const { timeOff, conflicts } = await asManager(s.id, (tx) =>
        createTimeOff(tx, s.id, {
          kind: "leave",
          staffId: s.lea.id,
          startDate: "2026-10-07",
          endDate: "2026-10-07",
        }),
      );
      expect(conflicts).toHaveLength(0);
      const updated = await asManager(s.id, (tx) =>
        updateTimeOff(tx, s.id, timeOff.id, {
          kind: "leave",
          staffId: s.lea.id,
          startDate: DAY,
          endDate: "2026-10-08",
          reason: "Vacances",
        }),
      );
      expect(updated.timeOff.id).toBe(timeOff.id);
      expect(updated.conflicts).toHaveLength(1);
      const saved = await asManager(s.id, (tx) => getTimeOff(tx, s.id, timeOff.id));
      expect(saved).toMatchObject({ reason: "Vacances", endsAt: localToUtc("2026-10-09", "00:00", TZ) });
      const other = await setup();
      expect(
        await errorCode(
          asManager(other.id, (tx) =>
            updateTimeOff(tx, other.id, timeOff.id, {
              kind: "closure",
              startDate: DAY,
              endDate: DAY,
            }),
          ),
        ),
      ).toBe("not_found");
    });

    it("horaires d'un membre : seule la plage indiquée est proposée", async () => {
      const s = await setup();
      await asManager(s.id, (tx) =>
        replaceStaffSchedules(tx, s.id, s.lea.id, [{ weekday: 2, opensAt: "13:00", closesAt: "16:00" }]),
      );
      const times = await asManager(s.id, async (tx) => {
        const context = await loadBookingContext(tx, s.id);
        return (
          (
            await getSlotsForRange(tx, context, {
              serviceIds: [s.massage.id],
              staffId: s.lea.id,
              fromDate: DAY,
              days: 1,
              now: NOW,
            })
          ).get(DAY) ?? []
        ).map((slot) => slot.time);
      });
      expect(times[0]).toBe("13:00");
      expect(times.at(-1)).toBe("15:00");
    });
  });

  describe("réglages", () => {
    const base = {
      minNoticeHours: "3",
      maxAdvanceDays: "30",
      slotIntervalMinutes: "30",
      maxServicesPerBooking: "2",
      cancellationDeadlineHours: "48",
      depositEnabled: false,
      depositType: "percent" as const,
      depositValue: "30",
      dailySummaryEnabled: true,
      monthlySummaryEnabled: false,
    };

    it("enregistre les règles de réservation", async () => {
      const s = await setup();
      const updated = await asManager(s.id, (tx) =>
        updateBookingSettings(tx, s.id, { ...base, breakMinutes: "15" } as never),
      );
      expect(updated).toMatchObject({
        breakMinutes: 15,
        minNoticeMinutes: 180,
        maxAdvanceDays: 30,
        slotIntervalMinutes: 30,
        maxServicesPerBooking: 2,
        cancellationDeadlineHours: 48,
        monthlySummaryEnabled: false,
      });
    });

    it("acompte : montant fixe en euros ; refusé sur un pack sans paiement en ligne", async () => {
      const s = await setup();
      const updated = await asManager(s.id, (tx) =>
        updateBookingSettings(tx, s.id, {
          ...base,
          depositEnabled: true,
          depositType: "fixed",
          depositValue: "15,50",
        } as never),
      );
      expect(updated).toMatchObject({ depositEnabled: true, depositType: "fixed", depositValue: 1550 });
      const basic = await setup("basic");
      expect(
        await errorCode(
          asManager(basic.id, (tx) =>
            updateBookingSettings(tx, basic.id, { ...base, depositEnabled: true } as never),
          ),
        ),
      ).toBe("feature_unavailable");
      // Pause non proposée (7 min) : refusée par la validation.
      await expect(
        asManager(s.id, (tx) => updateBookingSettings(tx, s.id, { ...base, breakMinutes: "7" } as never)),
      ).rejects.toThrow();
      // Intervalle non proposé (7 min) : refusé par la validation.
      await expect(
        asManager(s.id, (tx) =>
          updateBookingSettings(tx, s.id, { ...base, slotIntervalMinutes: "7" } as never),
        ),
      ).rejects.toThrow();
    });
  });

  describe("demandes de mise à jour", () => {
    it("la gérante envoie une demande ; l'administratrice la voit, la traite, et compte celles du mois", async () => {
      const s = await setup();
      const created = await asManager(s.id, (tx) =>
        createUpdateRequest(tx, s.id, s.managerId, {
          subject: "Nouveau logo",
          message: "Merci de changer le logo.",
        }),
      );
      const listed = await platform((tx) => listAllRequests(tx, { tenantId: s.id }));
      expect(listed.map((item) => item.subject)).toEqual(["Nouveau logo"]);
      expect((await platform((tx) => monthlyRequestCounts(tx))).get(s.id)).toBe(1);
      await platform((tx) => setRequestStatus(tx, created.id, "in_progress"));
      await platform((tx) => setRequestStatus(tx, created.id, "in_progress"));
      await platform((tx) => setRequestStatus(tx, created.id, "done"));
      expect(await platform((tx) => listAllRequests(tx, { tenantId: s.id }))).toHaveLength(0);
      expect(await platform((tx) => listAllRequests(tx, { tenantId: s.id, status: "done" }))).toHaveLength(1);
      // La gérante est prévenue à chaque étape (une seule fois par étape), par e-mail et sur son téléphone,
      // dans son entreprise (visible dans sa cloche de notifications).
      const notices = await owner
        .select()
        .from(messageLog)
        .where(and(eq(messageLog.tenantId, s.id), eq(messageLog.templateKey, "manager.request_status")));
      expect(
        notices
          .filter((row) => row.channel === "email")
          .map((row) => (row.data as { status: string }).status)
          .sort(),
      ).toEqual(["done", "in_progress"]);
      expect(notices.filter((row) => row.channel === "push")).toHaveLength(2);
      expect(notices.every((row) => row.businessId === created.businessId)).toBe(true);
    });
  });

  describe("statistiques", () => {
    it("rendez-vous, absences, chiffre d'affaires et prestations du mois", async () => {
      const s = await setup();
      const a = await onlineBooking(s.id, s.massage.id, at("10:00"));
      await onlineBooking(s.id, s.massage.id, at("14:00"));
      await asManager(s.id, (tx) => setAttendance(tx, s.id, a.appointmentId, "no_show"));
      // Fiches créées au mois étudié (et non au jour où le test tourne).
      await owner.update(customers).set({ createdAt: NOW }).where(eq(customers.tenantId, s.id));
      const stats = await asManager(s.id, (tx) => monthStats(tx, s.id, "2026-10", TZ, "fr"));
      expect(stats).toMatchObject({
        appointments: 2,
        online: 2,
        noShows: 1,
        revenueCents: 7000,
        newCustomers: 2,
      });
      expect(stats.topServices).toEqual([["Massage", 2]]);
      // Détail pour les graphiques : jour par jour, équipe, jour de la semaine, heures.
      const details = await asManager(s.id, (tx) => monthDetails(tx, s.id, "2026-10", TZ));
      expect(details.days).toHaveLength(31);
      expect(details.days[5]).toMatchObject({ date: "2026-10-06", online: 2, manual: 0, revenueCents: 7000 });
      expect(details.staff).toHaveLength(1);
      expect(details.staff[0]).toMatchObject({ count: 2, revenueCents: 7000 });
      expect(details.weekdays[1]).toBe(2); // mardi
      expect(details.hours[10] + details.hours[14]).toBe(2);
      expect(details.averageBasketCents).toBe(7000);
      expect(details).toMatchObject({ customers: 2, returningCustomers: 0 });
    });

    it("chiffre d'affaires et marge par prestation et par produit, taux de remplissage", async () => {
      const s = await setup();
      const a = await onlineBooking(s.id, s.massage.id, at("10:00"));
      await onlineBooking(s.id, s.massage.id, at("14:00"));
      await onlineBooking(s.id, s.massage.id, at("15:00"));
      await asManager(s.id, (tx) => setAttendance(tx, s.id, a.appointmentId, "no_show"));
      // Coût de revient de la prestation (seulement pour les marges) : 25 € → marge 45 € × 2.
      await asManager(s.id, (tx) =>
        saveService(
          tx,
          s.id,
          { name: "Massage", durationMinutes: 60, price: "70", cost: "25" },
          s.massage.id,
        ),
      );
      // Sans champ « cost » : le coût n'est pas effacé ; vide : non renseigné.
      await asManager(s.id, (tx) =>
        saveService(tx, s.id, { name: "Massage", durationMinutes: 60, price: "70" }, s.massage.id),
      );
      const [booked] = await owner.select().from(appointments).where(eq(appointments.id, a.appointmentId));
      const businessId = booked.businessId;
      // Boutique : une commande payée (2 bougies avec coût, 1 savon sans coût), une remboursée (exclue).
      const [candle, soap] = await owner
        .insert(products)
        .values([
          { tenantId: s.id, businessId, name: { fr: "Bougie" }, priceCents: 1500, costCents: 600 },
          { tenantId: s.id, businessId, name: { fr: "Savon" }, priceCents: 800 },
        ])
        .returning();
      const order = (status: "paid" | "refunded") => ({
        tenantId: s.id,
        businessId,
        status,
        customerName: "Camille",
        customerEmail: "camille@example.com",
        totalCents: 3800,
        paidAt: at("11:00"),
      });
      const [paid, refunded] = await owner
        .insert(shopOrders)
        .values([order("paid"), order("refunded")])
        .returning();
      await owner.insert(shopOrderItems).values(
        [paid, refunded].flatMap((row) => [
          {
            tenantId: s.id,
            businessId,
            orderId: row.id,
            productId: candle.id,
            name: "Bougie",
            unitPriceCents: 1500,
            quantity: 2,
          },
          {
            tenantId: s.id,
            businessId,
            orderId: row.id,
            productId: soap.id,
            name: "Savon",
            unitPriceCents: 800,
            quantity: 1,
          },
        ]),
      );
      const sales = await asManager(s.id, (tx) => monthSales(tx, s.id, "2026-10", TZ, "fr"));
      expect(sales.services).toMatchObject({ revenueCents: 14000, marginCents: 9000, withCost: 1 });
      expect(sales.services.lines).toEqual([
        {
          key: s.massage.id,
          name: "Massage",
          quantity: 2,
          revenueCents: 14000,
          costCents: 5000,
          marginCents: 9000,
        },
      ]);
      expect(sales.products).toMatchObject({ revenueCents: 3800, marginCents: 1800, withCost: 1 });
      expect(sales.products.lines.map((line) => [line.name, line.quantity, line.marginCents])).toEqual([
        ["Bougie", 2, 1800],
        ["Savon", 1, null],
      ]);
      // Avant les rendez-vous : prestations seulement « à venir », pas encore réalisées.
      const early = new Date("2026-10-01T00:00:00Z");
      const ahead = await asManager(s.id, (tx) => monthSales(tx, s.id, "2026-10", TZ, "fr", early));
      expect(ahead.services.lines).toEqual([]);
      expect(ahead.upcomingServices).toEqual({ count: 2, revenueCents: 14000 });
      expect(sales.upcomingServices).toEqual({ count: 0, revenueCents: 0 });
      // Chiffres clés : ventes payées de la boutique à part (commande remboursée exclue).
      const month = await asManager(s.id, (tx) => monthStats(tx, s.id, "2026-10", TZ, "fr", early));
      expect(month).toMatchObject({ shopRevenueCents: 3800, upcomingRevenueCents: month.revenueCents });

      // Remplissage : Léa et Inès n'ont pas d'horaires → ouverture (mardi 9 h-18 h, 4 mardis).
      // Léa : créneau bloqué le 13 (3 h) ; fermeture de l'établissement le 27 (une journée).
      await asManager(s.id, (tx) =>
        createTimeOff(tx, s.id, {
          kind: "block",
          staffId: s.lea.id,
          date: "2026-10-13",
          from: "09:00",
          to: "12:00",
        }),
      );
      await asManager(s.id, (tx) =>
        createTimeOff(tx, s.id, { kind: "closure", startDate: "2026-10-27", endDate: "2026-10-27" }),
      );
      // Inès : ses propres horaires (mercredi 10 h-12 h, 4 mercredis) remplacent l'ouverture.
      await asManager(s.id, (tx) =>
        replaceStaffSchedules(tx, s.id, s.ines!.id, [{ weekday: 3, opensAt: "10:00", closesAt: "12:00" }]),
      );
      const occupancy = await asManager(s.id, (tx) => monthOccupancy(tx, s.id, "2026-10", TZ));
      const lea = occupancy.staff.find((member) => member.id === s.lea.id)!;
      const ines = occupancy.staff.find((member) => member.id === s.ines!.id)!;
      // Absence comprise : le créneau était occupé (3 × 60 min).
      expect(lea).toMatchObject({ bookedMinutes: 180, availableMinutes: 4 * 540 - 180 - 540 });
      expect(lea.rate).toBeCloseTo(180 / 1440);
      expect(ines).toMatchObject({ bookedMinutes: 0, availableMinutes: 480, rate: 0 });
      expect(occupancy).toMatchObject({ bookedMinutes: 180, availableMinutes: 1920 });
      // Mois sans horaires disponibles (fermeture tout le mois, Inès sans mercredi) : pas de division par zéro.
      await asManager(s.id, (tx) =>
        createTimeOff(tx, s.id, { kind: "closure", startDate: "2026-11-01", endDate: "2026-11-30" }),
      );
      const closed = await asManager(s.id, (tx) => monthOccupancy(tx, s.id, "2026-11", TZ));
      expect(closed.rate).toBeNull();
      expect(closed.staff.every((member) => member.rate === null)).toBe(true);
    });

    it("rendez-vous terminé supprimé : il sort des statistiques ; à venir ou payé en ligne : refusé", async () => {
      const s = await setup();
      const a = await onlineBooking(s.id, s.massage.id, at("10:00"));
      const b = await onlineBooking(s.id, s.massage.id, at("14:00"));
      await asManager(s.id, (tx) => setAttendance(tx, s.id, a.appointmentId, "attended"));
      // Encore à venir (« confirmé », pas encore passé) : il faut l'annuler, pas le supprimer.
      expect(
        await errorCode(asManager(s.id, (tx) => deleteAppointment(tx, s.id, b.appointmentId, NOW))),
      ).toBe("appointment_not_deletable");
      await asManager(s.id, (tx) => deleteAppointment(tx, s.id, a.appointmentId));
      expect(
        await owner.select().from(appointments).where(eq(appointments.id, a.appointmentId)),
      ).toHaveLength(0);
      const stats = await asManager(s.id, (tx) => monthStats(tx, s.id, "2026-10", TZ, "fr"));
      expect(stats).toMatchObject({ appointments: 1, revenueCents: 7000 });
      // Acompte payé en ligne : gardé pour la comptabilité.
      await asManager(s.id, (tx) => setAttendance(tx, s.id, b.appointmentId, "attended"));
      const [row] = await owner.select().from(appointments).where(eq(appointments.id, b.appointmentId));
      await owner.insert(payments).values({
        tenantId: s.id,
        businessId: row.businessId,
        appointmentId: b.appointmentId,
        stripePaymentIntentId: `pi_${Math.random()}`,
        stripeAccountId: "acct_test",
        amountCents: 2000,
        currency: "EUR",
        status: "succeeded",
      });
      expect(await errorCode(asManager(s.id, (tx) => deleteAppointment(tx, s.id, b.appointmentId)))).toBe(
        "appointment_has_payment",
      );
    });

    it("rendez-vous passé resté « confirmé » (jamais marqué venue) : supprimable", async () => {
      const s = await setup();
      const a = await onlineBooking(s.id, s.massage.id, at("10:00"));
      // Le lendemain du rendez-vous, sans l'avoir marqué venue ni absente.
      await asManager(s.id, (tx) => deleteAppointment(tx, s.id, a.appointmentId, at("10:00", "2026-10-07")));
      expect(
        await owner.select().from(appointments).where(eq(appointments.id, a.appointmentId)),
      ).toHaveLength(0);
    });

    it("objectifs du mois : enregistrés, retirés quand le champ est vide, refusés s'ils sont invalides", async () => {
      const s = await setup();
      await asManager(s.id, (tx) =>
        updateStatsGoals(tx, s.id, { revenue: "3 000,50", appointments: "80", newCustomers: "" }),
      );
      expect(await asManager(s.id, (tx) => getStatsGoals(tx, s.id))).toEqual({
        revenueCents: 300050,
        appointments: 80,
        newCustomers: null,
      });
      await asManager(s.id, (tx) =>
        updateStatsGoals(tx, s.id, { revenue: "", appointments: "", newCustomers: "5" }),
      );
      expect(await asManager(s.id, (tx) => getStatsGoals(tx, s.id))).toEqual({
        revenueCents: null,
        appointments: null,
        newCustomers: 5,
      });
      await expect(
        asManager(s.id, (tx) =>
          updateStatsGoals(tx, s.id, { revenue: "abc", appointments: "", newCustomers: "" }),
        ),
      ).rejects.toThrow(AppError);
    });
  });
});
