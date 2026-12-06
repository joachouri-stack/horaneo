"use server";

import { duplicateCampaign } from "@/modules/campaigns/tracking";
import { categoryFields } from "@/modules/catalog/icons";
import { savePackage } from "@/modules/catalog/packages";
import { redeemOnSite, updateGiftCardSettings } from "@/modules/giftcards/giftcards";
import { deletePromotion, savePromotion } from "@/modules/promotions/promotions";
import { assertFeature } from "@/modules/quotas";
import { approveSite, submitSetupAnswers } from "@/modules/setup/site-setup";
import { cancelShopOrder, markOrderCollected, markOrderReady } from "@/modules/shop/orders";
import { updateShopSettings } from "@/modules/shop/settings";
import {
  deleteProduct,
  deleteVariant,
  moveProduct,
  saveProduct,
  saveVariant,
  setProductPhoto,
} from "@/modules/shop/products";
import { headers } from "next/headers";
import { redirect as redirectTo } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { publicAppUrl } from "@/config/env";
import { withPlatform } from "@/db/access";
import { z } from "zod";
import { canAccess } from "@/modules/team/access";
import { setWinback } from "@/modules/promo/winback";
import {
  deleteCampaignDraft,
  queueCampaignTest,
  saveCampaignDraft,
  startCampaignForCustomers,
} from "@/modules/campaigns/campaigns";
import { cancelScheduledCampaign, scheduleCampaign } from "@/modules/campaigns/sending";
import { bulkGrantConsent } from "@/modules/customers/consent";
import { importCustomers, type importCustomersInput } from "@/modules/customers/import";
import { redirect } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/translator";
import type { ActionResult } from "@/lib/actions/result";
import { form } from "@/lib/admin/mutation";
import {
  managerMutation,
  managerPersonalAction,
  managerPlatformAction,
  managerPlatformMutation,
  managerQuery,
} from "@/lib/manager/access";
import { removeDevice, saveDevice, queuePushTest, type DeviceInput } from "@/modules/notifications/devices";
import { paymentGateway } from "@/lib/payments/stripe";
import { billingGateway } from "@/lib/payments/stripe-billing";
import { startSmsPackPurchase } from "@/modules/billing/sms-packs";
import { setSmsOption } from "@/modules/billing/sms-option";
import { openBillingPortal, requestPlanChange } from "@/modules/billing/subscriptions";
import {
  assertPrimaryBusiness,
  setBusinessLogo,
  setBusinessPhoto,
  updateBusinessTexts,
} from "@/modules/businesses/businesses";
import { storage } from "@/lib/storage";
import {
  cancelByManager,
  deleteAppointment,
  cancelSeriesFrom,
  createManualAppointment,
  createManualSeries,
  moveAppointment,
  resizeAppointment,
  setAttendance,
  updateAppointmentTotal,
  updateInternalNote,
} from "@/modules/agenda/actions";
import { getPlanSlotsForRange, getSlotsForRange, loadBookingContext } from "@/modules/booking/availability";
import { setOnlineBooking, updateBookingSettings } from "@/modules/booking/settings";
import { calendarFeedState, disableCalendarFeed, renewCalendarFeed } from "@/modules/agenda/calendar-feed";
import { calendarFeedToken } from "@/lib/calendar/feed-token";
import { menuFields, saveSiteMenu, type MenuPageKey } from "@/modules/site/menu";
import { DATE_PATTERN, localToUtc, utcToLocal } from "@/modules/booking/time";
import { REPEAT_MONTHS, REPEAT_WEEKS, seriesDates } from "@/modules/agenda/series";
import {
  bulkAdjustPrices,
  deleteCategory,
  deleteService,
  duplicateService,
  moveCategory,
  moveService,
  saveCategory,
  saveService,
} from "@/modules/catalog/services";
import {
  MANAGER_PAGE_KEYS,
  PAGE_TEXT_FIELDS,
  pagePhotoId,
  replaceHomeCover,
  restoreHomeCover,
  updatePageTexts,
  ensureSitePage,
  replacePagePhoto,
  restorePreviousVersion,
} from "@/modules/content/pages";
import { deleteTestimonial, saveTestimonial } from "@/modules/content/testimonials";
import {
  deleteCustomer,
  mergeCustomers,
  saveCustomer,
  saveCustomerNote,
  searchCustomers,
  setCustomerBlocked,
} from "@/modules/customers/customers";
import {
  assertSitePhoto,
  moveAsset,
  restoreAsset,
  retireAsset,
  uploadAsset,
  uploadLogo,
} from "@/modules/media/assets";
import { parseInterval } from "@/modules/billing/yearly";
import { AppError, type AppErrorCode } from "@/modules/errors";
import {
  assertAppointmentInScope,
  assertStaffInScope,
  assertTimeOffInScope,
  inviteCollaborator,
  removeCollaborator,
  resendInvitation,
  updateCollaborator,
} from "@/modules/team/access";
import { refreshAccount, startOnboarding } from "@/modules/payments/connect";
import { setBirthdayOffer } from "@/modules/promo/birthday";
import { deletePromoCode, savePromoCode } from "@/modules/promo/codes";
import { createUpdateRequest } from "@/modules/requests/update-requests";
import { replaceOpeningHours } from "@/modules/schedule/opening-hours";
import { createTimeOff, deleteTimeOff, updateTimeOff } from "@/modules/schedule/time-off";
import { updateStatsGoals } from "@/modules/stats/goals";
import { replaceStaffSchedules } from "@/modules/team/schedules";
import { setBrandPalette } from "@/modules/tenants/update";
import { deleteStaff, saveStaff, setStaffPhoto } from "@/modules/team/staff";
import type { Transaction } from "@/db/client";
import { businesses, staffMembers, tenants } from "@/db/schema";
import { resolveDataRequest } from "@/modules/customer-space/space";
import { adjustLoyalty, setLoyaltySettings, redeemReward } from "@/modules/loyalty/loyalty";
import { setChatbotEnabled } from "@/modules/chatbot/settings";
import { parseMoney } from "@/modules/money";
import { and, eq } from "drizzle-orm";

/**
 * Actions de l'espace gérante. Chacune revérifie que la personne connectée gère
 * bien cet établissement (ou est l'administratrice, et alors c'est journalisé),
 * puis agit avec le rôle du tenant.
 */

type Previous = ActionResult<unknown> | null;

const uuid = z.uuid();
const tenantIdOf = (data: FormData) => uuid.parse(form.text(data, "tenantId"));
const idOf = (data: FormData, key = "id") => {
  const value = form.optional(data, key);
  return value ? uuid.parse(value) : undefined;
};
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Début saisi (date + heure locales de l'établissement), lu dans la transaction de
 * l'action : une saisie invalide devient un message sur le champ, pas une page d'erreur.
 */
async function localStart(tx: Transaction, tenantId: string, data: FormData) {
  const date = z.string().regex(DATE_PATTERN).parse(form.text(data, "date"));
  const time = z.string().regex(TIME).parse(form.text(data, "time"));
  const [{ timezone }] = await tx
    .select({ timezone: tenants.timezone })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  return localToUtc(date, time, timezone);
}

// ─── Rendez-vous ──────────────────────────────────────────────────────────────

export async function setAttendanceAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const status = z.enum(["attended", "no_show", "confirmed"]).parse(form.text(data, "status"));
  return managerMutation(tenantId, "agenda", `appointment.${status}`, async (tx, { space }) => {
    await assertAppointmentInScope(tx, tenantId, space, idOf(data)!);
    return setAttendance(tx, tenantId, idOf(data)!, status);
  });
}

export async function cancelAppointmentAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const refund = form.bool(data, "refund");
  return managerMutation(
    tenantId,
    "agenda",
    refund ? "appointment.cancelled_refunded" : "appointment.cancelled",
    async (tx, { space }) => {
      await assertAppointmentInScope(tx, tenantId, space, idOf(data)!);
      return cancelByManager(tx, tenantId, idOf(data)!, form.optional(data, "reason"), {
        refund,
        gateway: paymentGateway(),
      });
    },
  );
}

/** Rendez-vous répété : annule celui-ci et tous les suivants de la série. */
export async function cancelSeriesAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "agenda", "appointment.series_cancelled", async (tx, { space }) => {
    await assertAppointmentInScope(tx, tenantId, space, idOf(data)!);
    return cancelSeriesFrom(tx, tenantId, idOf(data)!, form.optional(data, "reason"));
  });
}

/** Suppression d'un rendez-vous terminé, puis retour à l'agenda (la page du rendez-vous n'existe plus). */
export async function deleteAppointmentAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  // Suppression définitive (statistiques et fidélité comprises) : réservée à la gérante.
  const result = await managerMutation(tenantId, "owner", "appointment.deleted", (tx) =>
    deleteAppointment(tx, tenantId, idOf(data)!),
  );
  if (!result.ok) return result;
  redirect({ href: `/espace/${tenantId}/agenda`, locale: resolveLocale(await getLocale()) });
  return result;
}

export async function moveAppointmentAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "agenda", "appointment.moved", async (tx, { space }) => {
    await assertAppointmentInScope(tx, tenantId, space, idOf(data)!);
    // Collaborateur limité à son agenda : le rendez-vous reste chez lui.
    assertStaffInScope(space, idOf(data, "staffId"));
    return moveAppointment(tx, tenantId, idOf(data)!, {
      start: await localStart(tx, tenantId, data),
      staffId: idOf(data, "staffId")!,
    });
  });
}

/** Agenda : durée changée en étirant le bas du rendez-vous. */
export async function resizeAppointmentAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "agenda", "appointment.resized", async (tx, { space }) => {
    await assertAppointmentInScope(tx, tenantId, space, idOf(data)!);
    return resizeAppointment(tx, tenantId, idOf(data)!, Number(form.text(data, "durationMinutes")));
  });
}

export async function updateNoteAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "agenda", "appointment.note", async (tx, { space }) => {
    await assertAppointmentInScope(tx, tenantId, space, idOf(data)!);
    return updateInternalNote(tx, tenantId, idOf(data)!, form.text(data, "internalNote"));
  });
}

/** Montant réellement réglé pour un rendez-vous. */
export async function updateTotalAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  // Montant réellement réglé (chiffre d'affaires, « Dépensé » du client) : réservé à la gérante.
  return managerMutation(tenantId, "owner", "appointment.total_updated", (tx) =>
    updateAppointmentTotal(tx, tenantId, idOf(data)!, form.text(data, "total")),
  );
}

export async function createManualAction(
  _previous: Previous,
  data: FormData,
): Promise<ActionResult<unknown>> {
  const tenantId = tenantIdOf(data);
  const customerId = idOf(data, "customerId");
  // Messages précis plutôt que « informations incomplètes » : client non choisi dans la
  // liste (seulement tapé), ou aucune prestation touchée.
  if (!customerId && !form.text(data, "firstName").trim())
    return { ok: false, error: "manual_customer_missing", field: "customerId" };
  if (form.all(data, "serviceIds").length === 0)
    return { ok: false, error: "manual_service_missing", field: "serviceIds" };
  if (!form.text(data, "time")) return { ok: false, error: "manual_time_missing", field: "time" };
  // Répéter (facultatif) : toutes les N semaines pendant M mois.
  const everyWeeks = Number(form.text(data, "repeatWeeks")) || 0;
  const months = Number(form.text(data, "repeatMonths")) || 0;
  const repeated =
    (REPEAT_WEEKS as readonly number[]).includes(everyWeeks) &&
    (REPEAT_MONTHS as readonly number[]).includes(months);
  const result = await managerMutation(tenantId, "agenda", "appointment.created", async (tx, { space }) => {
    assertStaffInScope(space, form.text(data, "staffId"));
    const staffPlan = form.all(data, "staffPlan");
    for (const id of staffPlan) assertStaffInScope(space, id);
    const start = await localStart(tx, tenantId, data);
    const details = {
      serviceIds: form.all(data, "serviceIds"),
      staffId: form.text(data, "staffId"),
      staffPlan: staffPlan.length > 0 ? staffPlan : undefined,
      start,
      customerId,
      newCustomer: customerId
        ? undefined
        : {
            firstName: form.text(data, "firstName"),
            lastName: form.optional(data, "lastName"),
            phone: form.optional(data, "phone"),
            email: form.optional(data, "email"),
            birthMonth: Number(form.optional(data, "birthMonth")) || null,
            birthDay: Number(form.optional(data, "birthDay")) || null,
          },
      internalNote: form.optional(data, "internalNote"),
    };
    if (!repeated)
      return { ...(await createManualAppointment(tx, tenantId, details)), created: 1, skipped: [] };
    const [{ timezone }] = await tx
      .select({ timezone: tenants.timezone })
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    const time = form.text(data, "time");
    const series = await createManualSeries(
      tx,
      tenantId,
      details,
      seriesDates(form.text(data, "date"), everyWeeks, months).map((day) => localToUtc(day, time, timezone)),
    );
    return {
      appointmentId: series.appointmentId,
      // Premier rendez-vous réellement ajouté (la première date demandée était peut-être prise).
      date: utcToLocal(series.created[0].start, timezone).date,
      created: series.created.length,
      skipped: series.skipped.map((value) => utcToLocal(value, timezone).date),
    };
  });
  if (!result.ok) return result;
  // Retour à l'agenda, sur le jour du (premier) rendez-vous : on le voit tout de suite à sa place.
  const { appointmentId, created, skipped } = result.data!;
  const date = ("date" in result.data! && result.data.date) || form.text(data, "date");
  const search = new URLSearchParams({ date, ajoute: appointmentId });
  if (repeated) search.set("serie", String(created));
  if (skipped.length > 0) search.set("pris", skipped.join(","));
  redirect({
    href: `/espace/${tenantId}/agenda?${search.toString()}`,
    locale: resolveLocale(await getLocale()),
  });
  return result;
}

/** Créneaux libres d'un jour (aide à la saisie d'un rendez-vous manuel). */
export async function freeSlotsAction(
  tenantId: string,
  serviceIds: string[],
  staffId: string,
  date: string,
  /** Membre de chaque prestation (même ordre), quand elles sont réparties entre plusieurs membres. */
  staffPlan?: string[],
  /** Rendez-vous déplacé : son créneau actuel compte comme libre. */
  excludeAppointmentId?: string,
) {
  const ids = z.array(uuid).min(1).max(10).parse(serviceIds);
  const exclude = excludeAppointmentId ? uuid.parse(excludeAppointmentId) : undefined;
  const member = uuid.parse(staffId);
  const plan = staffPlan ? z.array(uuid).length(ids.length).parse(staffPlan) : null;
  const day = z.string().regex(DATE_PATTERN).parse(date);
  return managerQuery(uuid.parse(tenantId), "agenda", async (tx, { space }) => {
    for (const id of plan ?? [member]) assertStaffInScope(space, id);
    const loaded = await loadBookingContext(tx, tenantId);
    // Ajout à la main : chaque membre choisi par la gérante peut faire ses prestations, même si
    // elles ne sont pas dans sa fiche (seule la réservation en ligne s'en tient aux fiches).
    const chosen = plan ?? ids.map(() => member);
    const context = {
      ...loaded,
      settings: { ...loaded.settings, minNoticeMinutes: 0 },
      staff: loaded.staff.map((item) =>
        chosen.includes(item.id)
          ? {
              ...item,
              serviceIds: [
                ...new Set([...item.serviceIds, ...ids.filter((_, index) => chosen[index] === item.id)]),
              ],
            }
          : item,
      ),
    };
    const options = {
      serviceIds: ids,
      fromDate: day,
      days: 1,
      now: new Date(),
      onlineOnly: false,
      excludeAppointmentId: exclude,
      excludeAppointmentIds: exclude ? [exclude] : undefined,
    };
    const slots =
      plan && new Set(plan).size > 1
        ? ((await getPlanSlotsForRange(tx, context, { ...options, staffPlan: plan })).get(day) ?? [])
        : ((await getSlotsForRange(tx, context, { ...options, staffId: member })).get(day) ?? []);
    return slots.map((slot) => slot.time);
  }).catch(() => [] as string[]);
}

export async function searchCustomersAction(tenantId: string, query: string) {
  return managerQuery(uuid.parse(tenantId), "agenda", async (tx, { space }) => {
    const found = await searchCustomers(tx, tenantId, z.string().max(80).parse(query), 8);
    // Collaborateur sans accès au fichier clients : le nom pour choisir, pas les coordonnées
    // (seulement la fin du numéro, pour distinguer deux homonymes).
    if (canAccess(space, "customers")) return found;
    return found.map((row) => ({
      ...row,
      email: null,
      phone: row.phone ? `•• ${row.phone.slice(-2)}` : null,
      lastVisit: null,
    }));
  });
}

// ─── Indisponibilités ─────────────────────────────────────────────────────────

export type TimeOffResult = ActionResult<{ conflicts: { id: string; startsAt: Date }[] }>;

export async function createTimeOffAction(
  _previous: Previous,
  data: FormData,
): Promise<ActionResult<unknown>> {
  const tenantId = tenantIdOf(data);
  const kind = form.text(data, "kind");
  // Type inconnu : refusé (et non traité comme une fermeture de tout l'établissement).
  if (!["block", "leave", "closure"].includes(kind)) return { ok: false, error: "invalid", field: "kind" };
  const reason = form.optional(data, "reason");
  const input =
    kind === "block"
      ? {
          kind: "block" as const,
          staffId: form.text(data, "staffId"),
          date: form.text(data, "date"),
          from: form.text(data, "from"),
          to: form.text(data, "to"),
          reason,
        }
      : kind === "leave"
        ? {
            kind: "leave" as const,
            staffId: form.text(data, "staffId"),
            startDate: form.text(data, "startDate"),
            endDate: form.text(data, "endDate"),
            reason,
          }
        : {
            kind: "closure" as const,
            startDate: form.text(data, "startDate"),
            endDate: form.text(data, "endDate"),
            reason,
          };
  // Modification d'une indisponibilité existante (lien depuis l'agenda), sinon création.
  const id = idOf(data);
  return managerMutation(tenantId, "agenda", `time_off.${id ? "updated" : kind}`, async (tx, { space }) => {
    // Collaborateur limité à son agenda : ses propres absences seulement (pas de fermeture du salon).
    assertStaffInScope(space, input.kind === "closure" ? null : input.staffId);
    if (id) await assertTimeOffInScope(tx, tenantId, space, id);
    const result = id
      ? await updateTimeOff(tx, tenantId, id, input)
      : await createTimeOff(tx, tenantId, input);
    return { conflicts: result.conflicts };
  });
}

/**
 * Suppression d'une indisponibilité. Depuis sa page de modification (champ `agendaDate`),
 * retour à l'agenda ce jour-là : la page de l'indisponibilité n'existe plus.
 */
export async function deleteTimeOffAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const result = await managerMutation(tenantId, "agenda", "time_off.deleted", async (tx, { space }) => {
    await assertTimeOffInScope(tx, tenantId, space, idOf(data)!);
    return deleteTimeOff(tx, tenantId, idOf(data)!);
  });
  const agendaDate = data.get("agendaDate");
  if (result.ok && typeof agendaDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(agendaDate))
    redirect({
      href: `/espace/${tenantId}/agenda?date=${agendaDate}`,
      locale: resolveLocale(await getLocale()),
    });
  return result;
}

// ─── Clientes ─────────────────────────────────────────────────────────────────

/** Import d'un fichier clients, par lots (le navigateur découpe les gros fichiers). */
export async function importCustomersAction(tenantId: string, input: z.input<typeof importCustomersInput>) {
  return managerMutation(uuid.parse(tenantId), "customers", "customer.imported", (tx, { userId }) =>
    importCustomers(tx, tenantId, input, new Date(), userId),
  );
}

/** Bloque ou débloque un client (réservation en ligne et offres). */
export async function blockCustomerAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const blocked = form.text(data, "blocked") === "1";
  // Comme sur la fiche client : bloquer ou débloquer est réservé à la gérante.
  return managerMutation(tenantId, "owner", blocked ? "customer.blocked" : "customer.unblocked", (tx) =>
    setCustomerBlocked(tx, tenantId, idOf(data)!, { blocked, reason: form.optional(data, "reason") }),
  );
}

export async function saveCustomerAction(
  _previous: Previous,
  data: FormData,
): Promise<ActionResult<unknown>> {
  const tenantId = tenantIdOf(data);
  const id = idOf(data);
  const result = await managerMutation(
    tenantId,
    "customers",
    id ? "customer.updated" : "customer.created",
    (tx, { userId, role }) =>
      saveCustomer(
        tx,
        tenantId,
        {
          // Champ « Madame / Monsieur » présent dans le formulaire : vide si rien n'est choisi.
          civility: data.has("civilityShown") ? ((form.optional(data, "civility") ?? "") as "") : undefined,
          firstName: form.text(data, "firstName"),
          lastName: form.optional(data, "lastName"),
          phone: form.optional(data, "phone"),
          email: form.optional(data, "email"),
          notes: form.optional(data, "notes"),
          // Jour et mois : vides tous les deux pour effacer l'anniversaire.
          birthMonth: form.text(data, "birthMonth"),
          birthDay: form.text(data, "birthDay"),
          // Case « accepte mes offres » : le champ caché indique qu'elle était dans le formulaire.
          marketingConsent: data.has("marketingConsentShown")
            ? data.get("marketingConsent") === "on"
            : undefined,
        },
        id,
        { userId, admin: role === "admin" },
      ),
  );
  if (result.ok && !id)
    redirect({
      href: `/espace/${tenantId}/clientes/${(result.data as { id: string }).id}`,
      locale: resolveLocale(await getLocale()),
    });
  return result;
}

/** Note de la fiche client, modifiée sur place. */
export async function saveCustomerNoteAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "customers", "customer.updated", (tx) =>
    saveCustomerNote(tx, tenantId, idOf(data)!, { notes: form.optional(data, "notes") }),
  );
}

/** Suppression d'un client (gérante seulement), puis retour à la liste des clients. */
export async function deleteCustomerAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const t = await getTranslations("manager.customerData");
  const result = await managerMutation(tenantId, "owner", "customer.deleted", (tx) =>
    deleteCustomer(tx, tenantId, idOf(data)!, t("erasedName")),
  );
  if (!result.ok) return result;
  redirect({ href: `/espace/${tenantId}/clientes`, locale: resolveLocale(await getLocale()) });
  return result;
}

/**
 * « Marquer comme ayant accepté les offres » (gérante principale seulement) : toutes les fiches
 * proposées ou une sélection. La case de confirmation rappelle qu'elle doit pouvoir le prouver.
 */
export async function bulkConsentAction(_previous: Previous, data: FormData): Promise<ActionResult<unknown>> {
  const tenantId = tenantIdOf(data);
  if (data.get("proof") !== "on") return { ok: false, error: "invalid", field: "proof" };
  const selected = data.getAll("customerId").map(String);
  return managerMutation(tenantId, "owner", "customer.consent_bulk", (tx, { userId, role }) =>
    bulkGrantConsent(
      tx,
      tenantId,
      data.get("scope") === "selected" ? { scope: "selected", customerIds: selected } : { scope: "all" },
      { userId, admin: role === "admin" },
    ),
  );
}

/**
 * Fusionne une fiche en double dans celle-ci (gérante principale seulement) : passe par
 * le rôle plateforme, car l'historique de fidélité n'est jamais modifiable depuis l'espace.
 */
export async function mergeCustomerAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const keepId = idOf(data)!;
  return managerPlatformMutation(tenantId, "customer.merged", (tx, { businessId }) =>
    mergeCustomers(tx, tenantId, { keepId, removeId: form.text(data, "removeId"), businessId }),
  );
}

// ─── Campagnes e-mail ─────────────────────────────────────────────────────────

/** Enregistre le brouillon d'une campagne ; une nouvelle campagne ouvre sa page (aperçu, test). */
export async function saveCampaignAction(
  _previous: Previous,
  data: FormData,
): Promise<ActionResult<unknown>> {
  const tenantId = tenantIdOf(data);
  const id = idOf(data);
  const result = await managerMutation(
    tenantId,
    "marketing",
    id ? "campaign.updated" : "campaign.created",
    (tx, { userId }) =>
      saveCampaignDraft(
        tx,
        tenantId,
        {
          subject: form.text(data, "subject"),
          title: form.optional(data, "title"),
          body: form.text(data, "body"),
          imageAssetId: form.optional(data, "imageAssetId"),
          buttonLabel: form.optional(data, "buttonLabel"),
          buttonUrl: form.optional(data, "buttonUrl"),
          offer: form.optional(data, "offer"),
          firstNameFallback: form.optional(data, "firstNameFallback"),
          segment: (form.optional(data, "segment") ?? "all") as "all",
          inactiveMonths: form.optional(data, "inactiveMonths"),
          customerIds: data.getAll("customerIds").map(String),
        },
        id,
        userId,
      ),
  );
  if (result.ok && !id)
    redirect({
      href: `/espace/${tenantId}/plus/campagnes/${(result.data as { id: string }).id}`,
      locale: resolveLocale(await getLocale()),
    });
  return result;
}

/** Liste Clientes : écrit une campagne aux clientes cochées (brouillon, puis l'éditeur). */
export async function startCampaignForCustomersAction(
  _previous: Previous,
  data: FormData,
): Promise<ActionResult<unknown>> {
  const tenantId = tenantIdOf(data);
  const result = await managerMutation(tenantId, "marketing", "campaign.created", (tx, { userId }) =>
    startCampaignForCustomers(tx, tenantId, { customerIds: data.getAll("customerIds").map(String) }, userId),
  );
  if (result.ok)
    redirect({
      href: `/espace/${tenantId}/plus/campagnes/${(result.data as { id: string }).id}`,
      locale: resolveLocale(await getLocale()),
    });
  return result;
}

/** Supprime un brouillon de campagne. */
export async function deleteCampaignAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const result = await managerMutation(tenantId, "marketing", "campaign.deleted", (tx) =>
    deleteCampaignDraft(tx, tenantId, idOf(data)!),
  );
  if (result.ok)
    redirect({ href: `/espace/${tenantId}/plus/campagnes`, locale: resolveLocale(await getLocale()) });
  return result;
}

/** « M'envoyer un test » : la campagne arrive dans la boîte de la personne connectée. */
/** « Envoyer à 412 clientes ? » : tout de suite ou à la date choisie. */
export async function scheduleCampaignAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "marketing", "campaign.scheduled", (tx, { userId }) =>
    scheduleCampaign(
      tx,
      tenantId,
      idOf(data)!,
      {
        when: data.get("when") === "later" ? "later" : "now",
        date: String(data.get("date") ?? ""),
        time: String(data.get("time") ?? ""),
        expected: String(data.get("expected") ?? ""),
        spread: data.get("spread") === "yes",
      },
      userId,
    ),
  );
}

/** Annule un envoi programmé (la campagne redevient un brouillon). */
export async function cancelCampaignAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "marketing", "campaign.cancelled", (tx) =>
    cancelScheduledCampaign(tx, tenantId, idOf(data)!),
  );
}

/** Duplique une campagne (même envoyée) : nouveau brouillon ouvert dans l'éditeur. */
export async function duplicateCampaignAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const result = await managerMutation(tenantId, "marketing", "campaign.duplicated", (tx, { userId }) =>
    duplicateCampaign(tx, tenantId, idOf(data)!, userId),
  );
  if (result.ok && result.data)
    redirect({
      href: `/espace/${tenantId}/plus/campagnes/${result.data.id}`,
      locale: resolveLocale(await getLocale()),
    });
  return result;
}

export async function sendCampaignTestAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  // Même prénom d'exemple que l'aperçu : celui de la personne connectée, sinon un prénom type.
  const t = await getTranslations("manager.campaigns.preview");
  return managerMutation(tenantId, "marketing", "campaign.test_sent", (tx, { userEmail, userName }) =>
    queueCampaignTest(tx, tenantId, idOf(data)!, {
      email: userEmail ?? "",
      firstName: userName?.trim().split(/\s+/)[0] || t("sampleName"),
    }),
  );
}

// ─── Mon site ─────────────────────────────────────────────────────────────────

export async function saveCategoryAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "site", "category.saved", (tx) =>
    saveCategory(tx, tenantId, categoryFields(data), idOf(data)),
  );
}

export async function deleteCategoryAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "site", "category.deleted", (tx) =>
    deleteCategory(tx, tenantId, idOf(data)!),
  );
}

/** Place d'une catégorie ou d'une prestation (« monter » ou « descendre »). */
export async function moveCatalogAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const direction = form.text(data, "direction") === "up" ? "up" : "down";
  const kind = form.text(data, "kind") === "category" ? "category" : "service";
  return managerMutation(tenantId, "site", `${kind}.moved`, (tx) =>
    kind === "category"
      ? moveCategory(tx, tenantId, idOf(data)!, direction)
      : moveService(tx, tenantId, idOf(data)!, direction),
  );
}

export async function saveServiceAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "site", "service.saved", (tx) =>
    saveService(
      tx,
      tenantId,
      {
        name: form.text(data, "name"),
        description: form.optional(data, "description"),
        categoryId: form.optional(data, "categoryId") ?? null,
        durationMinutes: form.text(data, "durationMinutes") as unknown as number,
        bufferMinutes: (form.optional(data, "bufferMinutes") ?? "0") as unknown as number,
        price: form.text(data, "price"),
        cost: form.text(data, "cost"),
        priceFrom: form.bool(data, "priceFrom"),
        isOnlineBookable: form.bool(data, "isOnlineBookable"),
        isActive: form.bool(data, "isActive"),
        // Temps de pose : champs absents (formulaire sans pose) → inchangé.
        processingMinutes: data.has("processingMinutes")
          ? ((form.optional(data, "processingMinutes") ?? "0") as unknown as number)
          : undefined,
        processingStartMinutes: data.has("processingStartMinutes")
          ? ((form.optional(data, "processingStartMinutes") ?? null) as unknown as number | null)
          : undefined,
      },
      idOf(data),
    ),
  );
}

export async function deleteServiceAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "site", "service.deleted", (tx) =>
    deleteService(tx, tenantId, idOf(data)!),
  );
}

/** Forfait : plusieurs prestations vendues ensemble à un prix spécial. */
export async function savePackageAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "site", "package.saved", (tx) =>
    savePackage(
      tx,
      tenantId,
      {
        name: form.text(data, "name"),
        description: form.optional(data, "description"),
        categoryId: form.optional(data, "categoryId") ?? null,
        serviceIds: form.all(data, "serviceIds"),
        price: form.text(data, "price"),
        isOnlineBookable: form.bool(data, "isOnlineBookable"),
        isActive: form.bool(data, "isActive"),
      },
      idOf(data),
    ),
  );
}

/** Copie d'une prestation, rangée juste après l'originale. */
export async function duplicateServiceAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const t = await getTranslations("admin.tenant.services");
  return managerMutation(tenantId, "site", "service.duplicated", (tx) =>
    duplicateService(tx, tenantId, idOf(data)!, { nameSuffix: t("copySuffix") }),
  );
}

/** Hausse ou baisse des prix de plusieurs prestations d'un coup. */
export async function bulkPricesAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const scope = form.text(data, "scope");
  const [direction, mode] = form.text(data, "change").split(":");
  return managerMutation(tenantId, "site", "service.prices_adjusted", (tx) =>
    bulkAdjustPrices(tx, tenantId, {
      categoryId: scope === "all" ? undefined : scope === "none" ? null : scope,
      mode: mode === "percent" ? "percent" : "amount",
      direction: direction === "down" ? "down" : "up",
      value: form.text(data, "value"),
    }),
  );
}

export async function saveHoursAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "site", "hours.updated", (tx) =>
    replaceOpeningHours(tx, tenantId, parseRanges(data)),
  );
}

function parseRanges(data: FormData) {
  return form
    .all(data, "range")
    .map((value) => {
      const [weekday, opensAt, closesAt] = value.split("|");
      return { weekday: Number(weekday), opensAt, closesAt };
    })
    .filter((range) => range.opensAt && range.closesAt);
}

export async function uploadPhotoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const kind = z.enum(["gallery", "cover", "staff", "service", "other"]).parse(form.text(data, "kind"));
  const bytes = (await form.file(data, "file")) ?? new Uint8Array();
  return managerMutation(tenantId, "site", "asset.uploaded", async (tx, context) => {
    await assertPrimaryBusiness(tx, tenantId, context.businessId, "site_content_primary_only");
    return uploadAsset(tx, storage(), tenantId, {
      bytes,
      kind,
      uploadedByUserId: context.userId,
      alt: form.optional(data, "alt"),
    });
  });
}

/** Grande photo de l'accueil : envoyée, puis mise à la place de l'ancienne. */
export async function uploadHomeCoverAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const bytes = (await form.file(data, "file")) ?? new Uint8Array();
  return managerMutation(tenantId, "site", "page.cover_updated", async (tx, context) => {
    await assertPrimaryBusiness(tx, tenantId, context.businessId, "site_content_primary_only");
    const { id: assetId } = await uploadAsset(tx, storage(), tenantId, {
      bytes,
      kind: "cover",
      uploadedByUserId: context.userId,
      alt: form.optional(data, "alt"),
      replaces: await pagePhotoId(tx, tenantId, "home"),
    });
    await replaceHomeCover(tx, tenantId, assetId);
    return { assetId };
  });
}

/**
 * Page « À propos » créée si besoin (sites créés avant elle) : droits vérifiés d'abord
 * (rubrique « Mon site »), puis création avec le rôle plateforme.
 */
async function ensureStoryPage(tenantId: string): Promise<AppErrorCode | null> {
  try {
    await managerQuery(tenantId, "site", async () => null);
    await withPlatform((tx) => ensureSitePage(tx, tenantId, "story"));
    return null;
  } catch (error) {
    // Seule une session perdue se dit « session expirée » ; sinon, la vraie raison.
    if (!(error instanceof AppError)) throw error;
    return error.code === "not_found" ? "session_expired" : error.code;
  }
}

/** Photo de la page « À propos », envoyée (et recadrée) par la gérante. */
export async function uploadStoryPhotoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const bytes = (await form.file(data, "file")) ?? new Uint8Array();
  const storyError = await ensureStoryPage(tenantId);
  if (storyError) return { ok: false as const, error: storyError };
  return managerMutation(tenantId, "site", "page.story_photo_updated", async (tx, context) => {
    await assertPrimaryBusiness(tx, tenantId, context.businessId, "site_content_primary_only");
    const { id: assetId } = await uploadAsset(tx, storage(), tenantId, {
      bytes,
      kind: "cover",
      uploadedByUserId: context.userId,
      alt: form.optional(data, "alt"),
      replaces: await pagePhotoId(tx, tenantId, "story"),
    });
    await replacePagePhoto(tx, tenantId, "story", assetId);
    return { assetId };
  });
}

/** « Revenir à la version précédente » d'une page du site (textes et photo). */
export async function restorePageVersionAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const pageKey = z.enum(MANAGER_PAGE_KEYS).parse(form.text(data, "pageKey"));
  return managerMutation(tenantId, "site", "page.version_restored", async (tx, context) => {
    await assertPrimaryBusiness(tx, tenantId, context.businessId, "site_content_primary_only");
    await restorePreviousVersion(tx, tenantId, pageKey);
  });
}

/** Accueil : une grande photo retirée récemment, remise en place par la gérante. */
export async function restoreHomeCoverAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const assetId = z.uuid().parse(form.text(data, "id"));
  return managerMutation(tenantId, "site", "page.cover_restored", async (tx, context) => {
    await assertPrimaryBusiness(tx, tenantId, context.businessId, "site_content_primary_only");
    await restoreHomeCover(tx, tenantId, assetId);
  });
}

/** Accueil : petite photo en médaillon, à côté de la grande, envoyée par la gérante. */
export async function uploadHomeSecondPhotoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const bytes = (await form.file(data, "file")) ?? new Uint8Array();
  return managerMutation(tenantId, "site", "page.second_photo_updated", async (tx, context) => {
    await assertPrimaryBusiness(tx, tenantId, context.businessId, "site_content_primary_only");
    const { id: assetId } = await uploadAsset(tx, storage(), tenantId, {
      bytes,
      kind: "cover",
      uploadedByUserId: context.userId,
      alt: form.optional(data, "alt"),
      replaces: await pagePhotoId(tx, tenantId, "home", "secondPhotoAssetId"),
    });
    await replacePagePhoto(tx, tenantId, "home", assetId, "secondPhotoAssetId");
    return { assetId };
  });
}

/** Accueil : petite photo retirée (le site reprend alors celle de L'établissement). */
export async function removeHomeSecondPhotoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "site", "page.second_photo_removed", async (tx, context) => {
    await assertPrimaryBusiness(tx, tenantId, context.businessId, "site_content_primary_only");
    await replacePagePhoto(tx, tenantId, "home", null, "secondPhotoAssetId");
  });
}

/** Photo de la page « À propos » retirée (restaurable quelques jours). */
export async function removeStoryPhotoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "site", "page.story_photo_removed", async (tx, context) => {
    await assertPrimaryBusiness(tx, tenantId, context.businessId, "site_content_primary_only");
    await replacePagePhoto(tx, tenantId, "story", null);
  });
}

/** Couleurs du site : palette choisie par la gérante. */
export async function savePaletteAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "site", "brand.palette_updated", async (tx, context) => {
    await assertPrimaryBusiness(tx, tenantId, context.businessId, "site_content_primary_only");
    await setBrandPalette(tx, tenantId, { palette: form.text(data, "palette") });
  });
}

/** Textes de présentation d'une page du site, modifiés par la gérante. */
export async function savePageTextsAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const pageKey = z.enum(MANAGER_PAGE_KEYS).parse(form.text(data, "pageKey"));
  // Seuls les champs affichés sont enregistrés : un champ absent du formulaire garde son texte.
  const texts = Object.fromEntries(
    PAGE_TEXT_FIELDS[pageKey]
      .filter((field) => data.has(`text.${field}`))
      .map((field) => [field, form.text(data, `text.${field}`)]),
  );
  // Page ajoutée après la création du site (« À propos ») : créée au premier enregistrement.
  if (pageKey === "story" && !(await ensureStoryPage(tenantId))) {
    return { ok: false as const, error: "session_expired" as const };
  }
  return managerMutation(tenantId, "site", "page.texts_updated", async (tx, context) => {
    await assertPrimaryBusiness(tx, tenantId, context.businessId, "site_content_primary_only");
    await updatePageTexts(tx, tenantId, { pageKey, texts });
  });
}

/** Nouveau logo du site, envoyé par la gérante (l'ancien reste récupérable quelques jours). */
export async function uploadLogoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const bytes = (await form.file(data, "file")) ?? new Uint8Array();
  return managerMutation(tenantId, "site", "logo.uploaded", async (tx, context) => {
    await assertPrimaryBusiness(tx, tenantId, context.businessId, "site_content_primary_only");
    const { assetId } = await uploadLogo(tx, storage(), tenantId, bytes, context.userId);
    return { assetId };
  });
}

export async function photoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const id = idOf(data)!;
  const operation = z.enum(["retire", "restore", "up", "down"]).parse(form.text(data, "operation"));
  return managerMutation(tenantId, "site", `asset.${operation}`, async (tx, context) => {
    await assertPrimaryBusiness(tx, tenantId, context.businessId, "site_content_primary_only");
    await assertSitePhoto(tx, tenantId, id);
    // Monter ou descendre : place de la photo parmi celles du même emplacement.
    if (operation === "up" || operation === "down") return moveAsset(tx, tenantId, id, operation);
    return operation === "retire" ? retireAsset(tx, tenantId, id) : restoreAsset(tx, tenantId, id);
  });
}

export async function saveTestimonialAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "site", "testimonial.saved", async (tx, context) => {
    await assertPrimaryBusiness(tx, tenantId, context.businessId, "site_content_primary_only");
    return saveTestimonial(
      tx,
      tenantId,
      {
        authorName: form.text(data, "authorName"),
        text: form.text(data, "text"),
        rating: form.optional(data, "rating") ? Number(form.text(data, "rating")) : null,
        isPublished: form.bool(data, "isPublished"),
      },
      idOf(data),
    );
  });
}

export async function deleteTestimonialAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "site", "testimonial.deleted", async (tx, context) => {
    await assertPrimaryBusiness(tx, tenantId, context.businessId, "site_content_primary_only");
    return deleteTestimonial(tx, tenantId, idOf(data)!);
  });
}

// ─── Plus : équipe, réglages, demandes ───────────────────────────────────────

export async function saveStaffAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "owner", "staff.saved", (tx) =>
    saveStaff(
      tx,
      tenantId,
      {
        name: form.text(data, "name"),
        role: form.optional(data, "role"),
        bio: form.optional(data, "bio"),
        color: form.optional(data, "color"),
        isActive: form.bool(data, "isActive"),
        serviceIds: form.all(data, "serviceIds"),
      },
      idOf(data),
    ),
  );
}

/** Photo d'un membre de l'équipe : envoi (recadrée et compressée par le serveur) ou retrait. */
export async function staffPhotoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const staffId = idOf(data)!;
  const remove = form.text(data, "operation") === "remove";
  const bytes = remove ? null : ((await form.file(data, "file")) ?? new Uint8Array());
  return managerMutation(
    tenantId,
    "owner",
    remove ? "staff.photo_removed" : "staff.photo",
    async (tx, context) => {
      if (!bytes) return setStaffPhoto(tx, tenantId, staffId, null);
      const [current] = await tx
        .select({ photo: staffMembers.photoAssetId })
        .from(staffMembers)
        .where(and(eq(staffMembers.id, staffId), eq(staffMembers.tenantId, tenantId)));
      const asset = await uploadAsset(tx, storage(), tenantId, {
        bytes,
        kind: "staff",
        uploadedByUserId: context.userId,
        replaces: current?.photo ?? null,
      });
      return setStaffPhoto(tx, tenantId, staffId, asset.id);
    },
  );
}

/**
 * Photo de profil de la gérante (sa carte et sa page sur le site) : envoi ou retrait.
 * La fiche de l'entreprise s'écrit avec le rôle plateforme, après revérification des droits.
 */
export async function businessPhotoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const remove = form.text(data, "operation") === "remove";
  const bytes = remove ? null : ((await form.file(data, "file")) ?? new Uint8Array());
  return managerPlatformMutation(
    tenantId,
    remove ? "business.photo_removed" : "business.photo",
    async (tx, { businessId, userId }) => {
      if (!bytes) return setBusinessPhoto(tx, tenantId, businessId, null);
      const [current] = await tx
        .select({ profile: businesses.profile })
        .from(businesses)
        .where(and(eq(businesses.id, businessId), eq(businesses.tenantId, tenantId)));
      const asset = await uploadAsset(tx, storage(), tenantId, {
        bytes,
        kind: "staff",
        uploadedByUserId: userId,
        replaces: current?.profile?.photoAssetId ?? null,
      });
      return setBusinessPhoto(tx, tenantId, businessId, asset.id);
    },
  );
}

/** Son logo (rond à côté de son nom sur sa carte du site) : ajouté, changé ou retiré par la gérante. */
export async function businessLogoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const remove = form.text(data, "operation") === "remove";
  const bytes = remove ? null : ((await form.file(data, "file")) ?? new Uint8Array());
  return managerPlatformMutation(
    tenantId,
    remove ? "business.logo_removed" : "business.logo_updated",
    async (tx, { businessId, userId }) => {
      if (!bytes) return setBusinessLogo(tx, tenantId, businessId, null);
      // Type « logo » : transparence gardée, et pas compté dans les photos du pack. L'ancien
      // logo est mis de côté par setBusinessLogo.
      const asset = await uploadAsset(tx, storage(), tenantId, {
        bytes,
        kind: "logo",
        uploadedByUserId: userId,
      });
      return setBusinessLogo(tx, tenantId, businessId, asset.id);
    },
  );
}

/** « Mon site » → Menu du site : nom de sa page, catégories et pages affichées dans le menu. */
export async function saveSiteMenuAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerPlatformMutation(tenantId, "site.menu", async (tx, { businessId }) => {
    // Menu à plusieurs pages : seulement avec le site complet (pack).
    await assertFeature(tx, tenantId, "fullSite");
    return saveSiteMenu(tx, tenantId, businessId, {
      businessTitle: data.has("businessTitle") ? form.text(data, "businessTitle") : undefined,
      categoryIds: form.all(data, "categoryIds"),
      inMenu: form.all(data, "inMenu"),
      pageKeys: form.all(data, "pageKeys") as MenuPageKey[],
      published: form.all(data, "published") as MenuPageKey[],
      ...menuFields(data),
    });
  });
}

/** Métier, présentation, phrase et disponibilités de la gérante sur sa carte et sa page du site. */
export async function businessTextsAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerPlatformMutation(tenantId, "business.texts", (tx, { businessId }) =>
    updateBusinessTexts(tx, tenantId, businessId, {
      role: form.text(data, "role"),
      bio: form.text(data, "bio"),
      quote: form.text(data, "quote"),
      availability: form.text(data, "availability"),
    }),
  );
}

export async function deleteStaffAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const result = await managerMutation(tenantId, "owner", "staff.deleted", (tx) =>
    deleteStaff(tx, tenantId, idOf(data)!),
  );
  if (result.ok && result.data?.deleted === false) {
    const t = await getTranslations("manager.team");
    return { ...result, message: t("deactivatedInstead", { upcoming: result.data.upcoming }) };
  }
  return result;
}

export async function saveStaffScheduleAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "owner", "staff.schedule", (tx) =>
    replaceStaffSchedules(tx, tenantId, idOf(data, "staffId")!, parseRanges(data)),
  );
}

export async function updateSettingsAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "owner", "settings.updated", async (tx) => {
    // Réglages enregistrés d'un seul bouton : l'ouverture de la réservation en ligne en fait partie
    // quand le pack la propose (le champ caché signale que la case était affichée).
    if (data.has("onlineBookingShown")) {
      await setOnlineBooking(tx, tenantId, form.bool(data, "onlineBookingEnabled"));
    }
    return updateBookingSettings(tx, tenantId, {
      minNoticeHours: form.text(data, "minNoticeHours"),
      maxAdvanceDays: form.text(data, "maxAdvanceDays"),
      slotIntervalMinutes: form.text(data, "slotIntervalMinutes"),
      maxServicesPerBooking: form.text(data, "maxServicesPerBooking"),
      breakMinutes: form.text(data, "breakMinutes"),
      cancellationDeadlineHours: form.text(data, "cancellationDeadlineHours"),
      depositEnabled: form.bool(data, "depositEnabled"),
      depositType: form.text(data, "depositType") as "percent",
      depositScope: data.has("depositScope")
        ? (form.text(data, "depositScope") as "all" | "often_absent")
        : undefined,
      depositValue: form.text(data, "depositValue"),
      dailySummaryEnabled: form.bool(data, "dailySummaryEnabled"),
      // Réglages affichés seulement selon le pack : absents du formulaire, ils ne changent pas.
      monthlySummaryEnabled: data.has("monthlySummaryShown")
        ? form.bool(data, "monthlySummaryEnabled")
        : undefined,
      reviewRequestEnabled: data.has("reviewRequestShown")
        ? form.bool(data, "reviewRequestEnabled")
        : undefined,
      smsConfirmationEnabled: form.bool(data, "smsConfirmationEnabled"),
    } as never);
  });
}

export async function createRequestAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "site", "update_request.created", (tx, context) =>
    createUpdateRequest(tx, tenantId, context.role === "owner" ? context.userId : null, {
      subject: form.text(data, "subject"),
      message: form.text(data, "message"),
    }),
  );
}

// ─── Paiements (compte Stripe) et codes promo ────────────────────────────────

function paymentsPage(locale: string, tenantId: string) {
  return `${publicAppUrl()}/${locale}/espace/${tenantId}/plus/paiements`;
}

/** Ouvre (ou reprend) les étapes guidées de Stripe pour le compte de l'établissement. */
export async function openStripeOnboarding(
  rawLocale: string,
  rawTenantId: string,
  options: { resumeOnly?: boolean } = {},
): Promise<string> {
  const tenantId = uuid.parse(rawTenantId);
  const page = paymentsPage(resolveLocale(rawLocale), tenantId);
  try {
    const { url } = await managerPlatformAction(tenantId, "stripe.onboarding", (tx, { businessId }) =>
      startOnboarding(
        tx,
        tenantId,
        businessId,
        paymentGateway(),
        {
          returnUrl: `${page}?retour=1`,
          refreshUrl: `${page}/relance`,
        },
        options,
      ),
    );
    return url;
  } catch (error) {
    if (error instanceof AppError) return `${page}?erreur=${error.code}`;
    throw error;
  }
}

export async function startStripeOnboardingAction(data: FormData) {
  const tenantId = tenantIdOf(data);
  const locale = resolveLocale(await getLocale());
  redirectTo(await openStripeOnboarding(locale, tenantId));
}

/** Relit l'état du compte Stripe (retour des étapes guidées). */
export async function refreshStripeAccount(tenantId: string) {
  return managerPlatformAction(tenantId, "stripe.refresh", (tx, { businessId }) =>
    refreshAccount(tx, tenantId, businessId, paymentGateway()),
  );
}

function promoValues(data: FormData) {
  return {
    code: form.text(data, "code"),
    discountType: z.enum(["percent", "fixed"]).parse(form.text(data, "discountType")),
    discountValue: form.text(data, "discountValue"),
    validFrom: form.optional(data, "validFrom") ?? "",
    validUntil: form.optional(data, "validUntil") ?? "",
    maxUses: form.optional(data, "maxUses") ?? "",
    isActive: form.bool(data, "isActive"),
  };
}

export async function savePromoCodeAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "marketing", "promo.saved", (tx) =>
    savePromoCode(tx, tenantId, promoValues(data), idOf(data)),
  );
}

export async function deletePromoCodeAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "marketing", "promo.deleted", (tx) =>
    deletePromoCode(tx, tenantId, idOf(data)!),
  );
}

// ─── Promotions datées ───────────────────────────────────────────────────────

export async function savePromotionAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "marketing", "promotion.saved", (tx) =>
    savePromotion(
      tx,
      tenantId,
      {
        title: form.text(data, "title"),
        serviceIds: form.all(data, "serviceIds"),
        discountType: form.text(data, "discountType") as "percent",
        discountValue: form.text(data, "discountValue"),
        startsOn: form.text(data, "startsOn"),
        endsOn: form.text(data, "endsOn"),
      },
      idOf(data),
    ),
  );
}

export async function deletePromotionAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "marketing", "promotion.deleted", (tx) =>
    deletePromotion(tx, tenantId, idOf(data)!),
  );
}

// ─── Boutique (solution Commerce) ────────────────────────────────────────────

export async function saveProductAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "shop", "product.saved", (tx) =>
    saveProduct(
      tx,
      tenantId,
      {
        name: form.text(data, "name"),
        description: form.optional(data, "description"),
        category: form.optional(data, "category"),
        price: form.text(data, "price"),
        compareAtPrice: form.optional(data, "compareAtPrice"),
        cost: form.text(data, "cost"),
        stock: form.optional(data, "stock"),
        stockShown: data.has("stockShown") ? String(data.get("stockShown")) : undefined,
        isActive: form.bool(data, "isActive"),
      },
      idOf(data),
    ),
  );
}

export async function saveVariantAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const productId = idOf(data, "productId")!;
  return managerMutation(tenantId, "shop", "product.variant_saved", (tx) =>
    saveVariant(
      tx,
      tenantId,
      productId,
      {
        name: form.text(data, "name"),
        price: form.optional(data, "price"),
        stock: form.optional(data, "stock"),
        stockShown: data.has("stockShown") ? String(data.get("stockShown")) : undefined,
        isActive: form.bool(data, "isActive"),
      },
      idOf(data),
    ),
  );
}

export async function deleteVariantAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "shop", "product.variant_deleted", (tx) =>
    deleteVariant(tx, tenantId, idOf(data, "productId")!, idOf(data)!),
  );
}

export async function deleteProductAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "shop", "product.deleted", (tx) =>
    deleteProduct(tx, tenantId, idOf(data)!),
  );
}

export async function moveProductAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const direction = form.text(data, "direction") === "up" ? "up" : "down";
  return managerMutation(tenantId, "shop", "product.moved", (tx) =>
    moveProduct(tx, tenantId, idOf(data)!, direction),
  );
}

/** Photo d'un produit : envoi (recadrée et compressée par le serveur) ou retrait. */
export async function productPhotoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const productId = idOf(data)!;
  const remove = form.text(data, "operation") === "remove";
  const bytes = remove ? null : ((await form.file(data, "file")) ?? new Uint8Array());
  return managerMutation(
    tenantId,
    "shop",
    remove ? "product.photo_removed" : "product.photo",
    async (tx, context) => {
      if (!bytes) return setProductPhoto(tx, tenantId, productId, null);
      // Boutique du pack vérifiée avant d'enregistrer la photo.
      await assertFeature(tx, tenantId, "commerce");
      const asset = await uploadAsset(tx, storage(), tenantId, {
        bytes,
        kind: "product",
        uploadedByUserId: context.userId,
      });
      return setProductPhoto(tx, tenantId, productId, asset.id);
    },
  );
}

/** Suivi d'une commande de la boutique : prête, retirée, ou annulée et remboursée. */
export async function shopOrderAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const orderId = idOf(data)!;
  const operation = form.text(data, "operation");
  if (operation === "ready")
    return managerMutation(tenantId, "shop", "shop_order.ready", (tx) =>
      markOrderReady(tx, tenantId, orderId),
    );
  if (operation === "collected")
    return managerMutation(tenantId, "shop", "shop_order.collected", (tx) =>
      markOrderCollected(tx, tenantId, orderId),
    );
  if (operation === "cancel")
    return managerMutation(tenantId, "shop", "shop_order.cancelled", (tx) =>
      cancelShopOrder(tx, tenantId, orderId, paymentGateway()),
    );
  return { ok: false as const, error: "invalid" as const };
}

// ─── Cartes cadeaux ──────────────────────────────────────────────────────────

/** Sur place : la gérante saisit le code et le montant du soin. */
export async function redeemGiftCardAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const result = await managerMutation(tenantId, "marketing", "gift_card.redeemed", (tx, { userId }) =>
    redeemOnSite(
      tx,
      tenantId,
      { code: form.text(data, "code"), amount: form.text(data, "amount"), note: form.optional(data, "note") },
      userId,
    ),
  );
  if (result.ok && result.data) {
    const t = await getTranslations("manager.giftCards");
    const amount = new Intl.NumberFormat(await getLocale(), {
      style: "currency",
      currency: result.data.currency,
    }).format(result.data.balanceCents / 100);
    return { ...result, message: t("redeemed", { last4: result.data.codeLast4, balance: amount }) };
  }
  return result;
}

export async function saveGiftCardSettingsAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "marketing", "gift_card.settings", (tx) =>
    updateGiftCardSettings(tx, tenantId, {
      enabled: form.bool(data, "enabled"),
      validityMonths: form.text(data, "validityMonths") as unknown as number,
      amounts: form.text(data, "amounts"),
      min: form.text(data, "min"),
      max: form.text(data, "max"),
    }),
  );
}

// ─── Abonnement ──────────────────────────────────────────────────────────────

function subscriptionPage(locale: string, tenantId: string) {
  return `${publicAppUrl()}/${locale}/espace/${tenantId}/plus/abonnement`;
}

/** Changement de pack : page de paiement Stripe depuis le Basic, sinon changement direct. */
export async function changeSubscriptionAction(data: FormData) {
  const tenantId = tenantIdOf(data);
  const planId = uuid.parse(form.text(data, "planId"));
  const locale = resolveLocale(await getLocale());
  const page = subscriptionPage(locale, tenantId);
  let target: string;
  try {
    const result = await managerPlatformAction(
      tenantId,
      "subscription.change",
      async (tx, { businessId }) => {
        await assertPrimaryBusiness(tx, tenantId, businessId);
        return requestPlanChange(tx, tenantId, planId, billingGateway(), {
          successUrl: `${page}?retour=ok`,
          cancelUrl: `${page}?retour=annule`,
          // Formule choisie à la souscription (avec engagement par défaut), et périodicité.
          withCommitment: data.get("commitment") !== "no",
          interval: parseInterval(data.get("billing")),
        });
      },
    );
    target = result.kind === "redirect" ? result.url : `${page}?resultat=${result.kind}`;
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    target = `${page}?erreur=${error.code}`;
  }
  redirectTo(target);
}

/** Pack de SMS supplémentaires : page de paiement Stripe (rien n'est facturé sans ce geste). */
export async function buySmsPackAction(data: FormData) {
  const tenantId = tenantIdOf(data);
  const locale = resolveLocale(await getLocale());
  const page = subscriptionPage(locale, tenantId);
  let target: string;
  try {
    target = await managerPlatformAction(
      tenantId,
      "sms.pack_purchase",
      async (tx, { businessId, userId }) => {
        await assertPrimaryBusiness(tx, tenantId, businessId);
        return startSmsPackPurchase(
          tx,
          tenantId,
          {
            userId,
            // Stripe remplace {CHECKOUT_SESSION_ID} : le pack est crédité dès le retour.
            successUrl: `${page}?sms=ok&paiement={CHECKOUT_SESSION_ID}#sms`,
            cancelUrl: `${page}?sms=annule#sms`,
          },
          billingGateway(),
        );
      },
    );
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    target = `${page}?erreur=${error.code}#sms`;
  }
  redirectTo(target);
}

/** Option « Rappels par SMS » : ajoutée à l'abonnement (ou retirée) par la gérante de l'entreprise principale. */
export async function setSmsOptionAction(data: FormData) {
  const tenantId = tenantIdOf(data);
  const page = subscriptionPage(resolveLocale(await getLocale()), tenantId);
  const active = data.get("active") === "1";
  let target: string;
  try {
    await managerPlatformAction(
      tenantId,
      active ? "sms.option_on" : "sms.option_off",
      async (tx, { businessId }) => {
        await assertPrimaryBusiness(tx, tenantId, businessId);
        return setSmsOption(tx, tenantId, { active }, billingGateway());
      },
    );
    target = `${page}?sms=${active ? "option" : "option-coupee"}#sms`;
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    // Message d'erreur en haut de la page.
    target = `${page}?erreur=${error.code}`;
  }
  redirectTo(target);
}

/** Portail Stripe : carte bancaire et factures. */
export async function openBillingPortalAction(data: FormData) {
  const tenantId = tenantIdOf(data);
  const locale = resolveLocale(await getLocale());
  const page = subscriptionPage(locale, tenantId);
  let target: string;
  try {
    target = await managerPlatformAction(tenantId, "subscription.portal", async (tx, { businessId }) => {
      await assertPrimaryBusiness(tx, tenantId, businessId);
      return openBillingPortal(tx, tenantId, billingGateway(), page);
    });
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    target = `${page}?erreur=${error.code}`;
  }
  redirectTo(target);
}

// ─── Fidélité et demandes des clientes ───────────────────────────────────────

export async function saveLoyaltySettingsAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const amount = form.optional(data, "rewardAmount");
  return managerMutation(tenantId, "marketing", "loyalty.settings", (tx) =>
    setLoyaltySettings(tx, tenantId, {
      enabled: form.bool(data, "enabled"),
      visitsRequired: form.text(data, "visitsRequired") as unknown as number,
      rewardLabel: form.optional(data, "rewardLabel"),
      rewardCents: amount ? parseMoney(amount) : undefined,
      validityDays: form.text(data, "validityDays") as unknown as number,
    }),
  );
}

/** Assistant du site (chatbot) : la gérante l'active ou le coupe. */
export async function saveChatbotSettingsAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "owner", "chatbot.settings", (tx) =>
    setChatbotEnabled(tx, tenantId, { enabled: form.bool(data, "enabled") }),
  );
}

export async function saveBirthdayOfferAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "marketing", "birthday_offer.settings", (tx) =>
    setBirthdayOffer(tx, tenantId, {
      enabled: form.bool(data, "enabled"),
      discountPercent: form.text(data, "discountPercent"),
      validityDays: form.text(data, "validityDays"),
    }),
  );
}

export async function saveWinbackAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "marketing", "winback.settings", (tx) =>
    setWinback(tx, tenantId, {
      enabled: form.bool(data, "enabled"),
      afterDays: form.text(data, "afterDays"),
      discountPercent: form.text(data, "discountPercent"),
      validityDays: form.text(data, "validityDays"),
    }),
  );
}

export async function adjustLoyaltyAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "marketing", "loyalty.adjusted", (tx, { userId }) =>
    adjustLoyalty(
      tx,
      tenantId,
      idOf(data, "customerId")!,
      { points: form.text(data, "points") as unknown as number, reason: form.text(data, "reason") },
      userId,
    ),
  );
}

export async function useLoyaltyRewardAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "marketing", "loyalty.reward_used", (tx, { userId }) =>
    redeemReward(tx, tenantId, idOf(data, "rewardId")!, userId),
  );
}

export async function resolveDataRequestAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const status = z.enum(["done", "rejected"]).parse(form.text(data, "status"));
  const t = await getTranslations("manager.customerData");
  return managerMutation(tenantId, "owner", `customer_data.${status}`, (tx, { userId }) =>
    resolveDataRequest(tx, tenantId, idOf(data)!, status, userId, t("erasedName")),
  );
}

// ─── Notifications sur le téléphone de la gérante ───

export async function enablePushAction(tenantId: string, device: DeviceInput) {
  const userAgent = (await headers()).get("user-agent");
  return managerPersonalAction(tenantId, (tx, { userId }) => saveDevice(tx, { userId, device, userAgent }));
}

export async function disablePushAction(tenantId: string, endpoint: string) {
  return managerPersonalAction(tenantId, (tx, { userId }) =>
    removeDevice(tx, { userId, endpoint: z.string().max(1000).parse(endpoint) }),
  );
}

export async function testPushAction(tenantId: string) {
  return managerMutation(tenantId, "owner", "push.test", (tx, { role, businessId }) => {
    if (role === "admin") throw new AppError("personal_setting");
    return queuePushTest(tx, tenantId, { businessId });
  });
}

export async function renewCalendarFeedAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "owner", "calendar_feed.renewed", (tx) => renewCalendarFeed(tx, tenantId));
}

/**
 * Relier l'agenda du téléphone en une touche (bandeau de l'agenda) : crée le lien d'abonnement
 * s'il n'existe pas encore, et le renvoie pour l'ouvrir aussitôt dans le Calendrier.
 */
export async function connectPhoneCalendarAction(tenantId: string) {
  const id = uuid.parse(tenantId);
  return managerMutation(id, "owner", "calendar_feed.connected", async (tx) => {
    const current = await calendarFeedState(tx, id);
    const state = current.version > 0 ? current : await renewCalendarFeed(tx, id);
    return {
      url: `${publicAppUrl()}/api/calendar/${calendarFeedToken({
        tenantId: id,
        businessId: state.businessId,
        version: state.version,
      })}.ics`,
    };
  });
}

export async function disableCalendarFeedAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "owner", "calendar_feed.disabled", (tx) =>
    disableCalendarFeed(tx, tenantId),
  );
}

/** Objectifs du mois (statistiques) : chiffre d'affaires, rendez-vous, nouvelles clientes. */
export async function updateStatsGoalsAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "stats", "stats.goals", (tx) =>
    updateStatsGoals(tx, tenantId, {
      revenue: form.text(data, "revenue"),
      appointments: form.text(data, "appointments"),
      newCustomers: form.text(data, "newCustomers"),
    }),
  );
}

export async function saveShopSettingsAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "shop", "shop.settings_saved", (tx) =>
    updateShopSettings(tx, tenantId, {
      pickup: form.bool(data, "pickup"),
      delivery: form.bool(data, "delivery"),
      deliveryFee: form.optional(data, "deliveryFee"),
      freeDeliveryFrom: form.optional(data, "freeDeliveryFrom"),
    }),
  );
}

// ─── Accès de l'équipe à l'espace ─────────────────────────────────────────────

/** Droits cochés par la gérante (case absente : partie fermée). */
function permissionsOf(data: FormData) {
  return {
    agendaScope: form.text(data, "agendaScope") === "all" ? ("all" as const) : ("own" as const),
    customers: form.bool(data, "customers"),
    stats: form.bool(data, "stats"),
    site: form.bool(data, "site"),
    shop: form.bool(data, "shop"),
    marketing: form.bool(data, "marketing"),
    documents: form.bool(data, "documents"),
  };
}

export async function inviteCollaboratorAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const locale = resolveLocale(await getLocale());
  return managerPlatformMutation(tenantId, "collaborator.invited", (tx, { businessId }) =>
    inviteCollaborator(tx, tenantId, {
      staffId: form.text(data, "staffId"),
      email: form.text(data, "email"),
      permissions: permissionsOf(data),
      businessId,
      locale,
    }),
  );
}

export async function updateCollaboratorAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerPlatformMutation(tenantId, "collaborator.updated", (tx, { businessId }) =>
    updateCollaborator(tx, tenantId, {
      staffId: form.text(data, "staffId"),
      permissions: permissionsOf(data),
      businessId,
    }),
  );
}

export async function removeCollaboratorAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerPlatformMutation(tenantId, "collaborator.removed", (tx, { businessId }) =>
    removeCollaborator(tx, tenantId, { staffId: form.text(data, "staffId"), businessId }),
  );
}

export async function resendInvitationAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const locale = resolveLocale(await getLocale());
  return managerPlatformMutation(tenantId, "collaborator.invitation_resent", (tx, { businessId }) =>
    resendInvitation(tx, tenantId, { staffId: form.text(data, "staffId"), businessId, locale }),
  );
}

// ─── Mise en route du site ───────────────────────────────────────────────────

export async function submitSetupAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  // Questionnaire commun à tout le site : seulement la gérante de l'entreprise principale.
  return managerMutation(tenantId, "owner", "setup.submitted", async (tx, context) => {
    await assertPrimaryBusiness(tx, tenantId, context.businessId, "site_content_primary_only");
    return submitSetupAnswers(tx, tenantId, {
      activity: form.text(data, "activity"),
      services: form.optional(data, "services") ?? "",
      hours: form.optional(data, "hours") ?? "",
      style: form.optional(data, "style") ?? "",
      domain: form.optional(data, "domain") ?? "",
      links: form.optional(data, "links") ?? "",
      notes: form.optional(data, "notes") ?? "",
    });
  });
}

export async function approveSiteAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "owner", "setup.approved", async (tx, context) => {
    await assertPrimaryBusiness(tx, tenantId, context.businessId, "site_content_primary_only");
    return approveSite(tx, tenantId);
  });
}
