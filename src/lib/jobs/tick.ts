import "server-only";
import { after } from "next/server";
import { env, publicAppUrl } from "@/config/env";
import { withPlatform } from "@/db/access";
import { brevoSenders } from "@/lib/messages/brevo";
import { googlePlacesProvider } from "@/lib/reviews/google-places";
import { refreshGoogleReviews } from "@/modules/reviews/google";
import { billingGateway } from "@/lib/payments/stripe-billing";
import { applyPriceChanges } from "@/modules/billing/price-change";
import { expireAllShopHolds } from "@/modules/shop/orders";
import { documentStorage, storage } from "@/lib/storage";
import { purgeReplacedAssets } from "@/modules/media/purge";
import { cleanDemoBookings } from "@/modules/site/demo";
import { eraseDueTenants } from "@/modules/tenants/deletion";
import { getTranslator } from "@/i18n/translator";
import { purgeExpiredTrash } from "@/modules/documents/documents";
import { processSignatureRequests } from "@/modules/documents/signatures";
import { processAutoInvoices } from "@/modules/documents/invoices";
import { processFormRequests } from "@/modules/documents/forms";
import { runCampaigns } from "@/modules/campaigns/sending";
import { dispatchMessages } from "@/modules/messages/dispatch";
import { diskUsage } from "@/lib/system/disk";
import { queueDiskAlert } from "@/modules/system/disk-alert";
import {
  expireAllHolds,
  queueBirthdayOffers,
  queueWinbacks,
  queueEmailReminders,
  queueSmsReminders,
  queueSummaries,
  queueAttendanceReminders,
  queueNoteReminders,
  queueWeeklySummaries,
} from "@/modules/messages/schedule";

/**
 * Tâche planifiée, lancée toutes les 5 minutes (voir README) :
 * libère les créneaux non payés, prépare les rappels, les résumés et les e-mails
 * d'anniversaire, envoie les messages en attente et supprime les photos
 * remplacées depuis plus de 7 jours.
 * Chaque étape peut être rejouée sans risque de doublon.
 */

const platform = <T>(fn: Parameters<typeof withPlatform<T>>[0]) => withPlatform(fn);

function dispatchOptions(now: Date) {
  return {
    productName: env().PRODUCT_NAME,
    appUrl: publicAppUrl(),
    now,
    mediaUrl: (key: string) => storage().publicUrl(key),
  };
}

let running = false;

export async function runTick(now = new Date()) {
  if (running) return { alreadyRunning: true as const };
  running = true;
  try {
    const expired = await platform((tx) => expireAllHolds(tx, now));
    // Paniers de la boutique non payés à temps : stock remis en vente.
    const shopExpired = await platform((tx) => expireAllShopHolds(tx, now));
    const emailReminders = await platform((tx) => queueEmailReminders(tx, now));
    const smsReminders = await platform((tx) => queueSmsReminders(tx, now));
    const summaries = await platform((tx) => queueSummaries(tx, now));
    // Rappel du soir : rendez-vous du jour encore à pointer (notification à la gérante).
    const attendance = await platform((tx) => queueAttendanceReminders(tx, now));
    // Notes dont le jour de rappel est arrivé (notification à la personne qui l'a écrite).
    const noteReminders = await platform((tx) => queueNoteReminders(tx, now));
    // Lundi matin : bilan de la semaine passée (notification à la gérante).
    const weekly = await platform((tx) => queueWeeklySummaries(tx, now));
    // Anniversaires du jour (offre de l'entreprise), à l'heure réglée dans l'admin.
    const birthdays = await platform((tx) => queueBirthdayOffers(tx, now));
    // Clients qui ne sont pas revenus depuis le délai choisi par l'entreprise.
    const winbacks = await platform((tx) => queueWinbacks(tx, now));
    const purged = await purgeReplacedAssets(platform, storage(), now);
    // Site de démonstration : réservations fictives effacées au bout d'un jour.
    const demo = await platform((tx) => cleanDemoBookings(tx, now));
    // Clients supprimés par l'administratrice : données effacées une fois le délai d'annulation passé.
    const t = await getTranslator("fr");
    const tenantsErased = await eraseDueTenants(
      platform,
      { media: storage(), documents: documentStorage() },
      t("manager.customerData.erasedName"),
      now,
    );
    // Documents restés plus de 30 jours dans la corbeille : supprimés définitivement.
    const documentsPurged = await platform((tx) => purgeExpiredTrash(tx, documentStorage(), now));
    // Signatures demandées : demandes expirées fermées, relances automatiques.
    const signatures = await platform((tx) => processSignatureRequests(tx, now));
    // Factures automatiques : rendez-vous venus et commandes payées (si l'entreprise l'a activé).
    const invoices = await platform((tx) => processAutoInvoices(tx, documentStorage(), now));
    // Formulaires et décharges : envoyés après la réservation des prestations concernées.
    const forms = await platform((tx) => processFormRequests(tx, now));
    // Avis Google : chaque fiche relue une fois par jour au plus.
    const reviews = await platform((tx) => refreshGoogleReviews(tx, googlePlacesProvider(), now));
    // Nouveaux prix des packs : préavis puis application, abonné par abonné.
    const prices = await platform((tx) => applyPriceChanges(tx, billingGateway(), now));
    // Disque du serveur presque plein : alerte aux administratrices (une fois par jour au plus).
    const disk = await diskUsage();
    const diskAlert = disk
      ? await platform((tx) => queueDiskAlert(tx, disk, env().DISK_ALERT_PERCENT, now))
      : false;
    const sent = { sent: 0, skipped: 0, blocked: 0, retried: 0, failed: 0 };
    // Jusqu'à 5 lots de 50 messages par passage.
    for (let round = 0; round < 5; round += 1) {
      const result = await dispatchMessages(platform, brevoSenders, { ...dispatchOptions(now), limit: 50 });
      for (const key of Object.keys(sent) as (keyof typeof sent)[]) sent[key] += result[key];
      if (Object.values(result).reduce((sum, value) => sum + value, 0) < 50) break;
    }
    // Campagnes e-mail : départs programmés, puis envoi par lots au rythme de la configuration.
    const campaigns = await runCampaigns(platform, brevoSenders, dispatchOptions(now));
    return {
      alreadyRunning: false as const,
      campaigns,
      expired,
      shopExpired,
      emailReminders,
      smsReminders,
      summaries,
      attendance,
      noteReminders,
      weekly,
      birthdays,
      winbacks,
      purged,
      demo,
      tenantsErased,
      documentsPurged,
      signatures,
      invoices,
      forms,
      reviews,
      prices,
      disk: disk?.percent ?? null,
      diskAlert,
      messages: sent,
    };
  } finally {
    running = false;
  }
}

/**
 * Envoie tout de suite (après la réponse au visiteur) les messages qui viennent
 * d'être ajoutés : la confirmation arrive en quelques secondes. La tâche
 * planifiée reprend ceux qui auraient échoué.
 */
export function sendQueuedSoon() {
  after(async () => {
    try {
      await dispatchMessages(platform, brevoSenders, { ...dispatchOptions(new Date()), limit: 20 });
    } catch (error) {
      console.error("[messages] envoi immédiat", error);
    }
  });
}
