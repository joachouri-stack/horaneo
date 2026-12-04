import { tenantFeatures, tenantLimits } from "@/modules/billing/entitlements";
import { appointmentEvent, googleCalendarUrl } from "@/lib/calendar/appointment";
import { and, asc, eq, sql } from "drizzle-orm";
import { declareBusiness } from "@/db/access";
import { dateFormatter, formatMoney } from "@/lib/format";
import type { Transaction } from "@/db/client";
import {
  appointmentItems,
  assets,
  campaigns,
  promotions,
  appointments,
  customers,
  memberships,
  messageLog,
  orders,
  plans,
  staffMembers,
  tenantDomains,
  managerNotes,
  pushSubscriptions,
  businessSettings,
  businesses,
  giftCards,
  giftCardTransactions,
  promoCodes,
  siteSetups,
  documents,
  signatureRequests,
  signatureSigners,
  documentShares,
  invoices,
  quotes,
  formResponses,
  tenants,
  updateRequests,
  users,
  type PlanFeatures,
  type PlanLimits,
} from "@/db/schema";
import { pickLocalized, type Locale } from "@/i18n/locales";
import { getTranslator, resolveLocale } from "@/i18n/translator";
import { tenantSiteUrl } from "@/lib/tenancy/urls";
import { manageTokenFor } from "@/modules/booking/create";
import { loginCodeForMessage } from "@/modules/customer-space/auth";
import { giftCardCodeFor } from "@/modules/giftcards/giftcards";
import { loadShopOrder, orderReference } from "@/modules/shop/orders";
import { addMinutes } from "@/modules/booking/time";
import { depositSummary } from "@/modules/payments/refunds";
import { formatPhone } from "@/modules/phone";
import { offersOptInUrl, unsubscribeUrls } from "@/modules/customers/unsubscribe";
import { sameBooking } from "@/modules/booking/groups";
import { formatDuration } from "@/modules/site/format";
import { getPlatformSetting } from "@/modules/settings";
import { monthStats } from "@/modules/stats/month";
import { weekStats } from "@/modules/stats/week";
import { writeReviewUrl } from "@/modules/reviews/google";
import { appointmentCalendarPath, SITE_PATHS } from "@/modules/site/paths";
import { isDemoTenant } from "@/modules/site/demo";
import { signerLinkToken } from "@/lib/documents/signer-link";
import { shareLinkToken } from "@/lib/documents/share-link";
import { formLinkToken } from "@/lib/documents/form-link";
import { personalize } from "@/modules/campaigns/campaigns";
import { renderEmail } from "./layout";
import type { MessageTemplate } from "./queue";
import { fitSingleSms, smsSegments, smsSenderName, toGsm7 } from "./senders";
import { dailyAgenda } from "./summaries";

/**
 * Prépare le contenu d'un message de la file, au moment de l'envoi, avec les
 * données à jour (rôle plateforme). Les messages aux clientes partent au nom de
 * l'établissement, dans la langue de la cliente ; ceux aux gérantes, au nom du SaaS.
 */

export type MessageRow = typeof messageLog.$inferSelect;

export type Rendered =
  | {
      kind: "email";
      to: string[];
      subject: string;
      html: string;
      text: string;
      fromName: string;
      replyTo: string | null;
      /** E-mail d'offres : désinscription en un clic par la messagerie. */
      unsubscribeUrl?: string;
    }
  | { kind: "sms"; to: string; sender: string; text: string }
  | {
      kind: "push";
      devices: { id: string; endpoint: string; p256dh: string; auth: string }[];
      title: string;
      body: string;
      url: string;
      tag: string;
    }
  | { kind: "skip"; reason: string };

export type RenderOptions = {
  productName: string;
  appUrl: string;
  now: Date;
  /** Adresse publique d'un fichier stocké (logo de l'établissement dans les e-mails). */
  mediaUrl?: (key: string) => string;
};

type Translator = Awaited<ReturnType<typeof getTranslator>>;

async function loadTenant(tx: Transaction, tenantId: string) {
  const [row] = await tx
    .select({ tenant: tenants, features: tenantFeatures, limits: tenantLimits })
    .from(tenants)
    .innerJoin(plans, eq(plans.id, tenants.planId))
    .where(eq(tenants.id, tenantId));
  if (!row) return null;
  const [domain] = await tx
    .select({ hostname: tenantDomains.hostname })
    .from(tenantDomains)
    .where(
      and(
        eq(tenantDomains.tenantId, tenantId),
        eq(tenantDomains.isPrimary, true),
        eq(tenantDomains.status, "active"),
      ),
    );
  const logoId = row.tenant.brand.logoAssetId;
  const [logo] = logoId
    ? await tx.select({ storageKey: assets.storageKey }).from(assets).where(eq(assets.id, logoId))
    : [];
  return {
    ...row.tenant,
    logoKey: logo?.storageKey ?? null,
    features: row.features as PlanFeatures,
    limits: row.limits as PlanLimits,
    siteUrl: domain ? tenantSiteUrl(domain.hostname) : null,
    color: row.tenant.brand.colors?.primary ?? null,
  };
}

type TenantInfo = NonNullable<Awaited<ReturnType<typeof loadTenant>>>;

/** Logo de l'établissement pour les e-mails : adresse complète, ou rien. */
function logoUrlOf(tenant: TenantInfo, options: RenderOptions) {
  if (!tenant.logoKey || !options.mediaUrl) return null;
  return new URL(options.mediaUrl(tenant.logoKey), options.appUrl).href;
}

/**
 * Téléphone de l'entreprise d'un rendez-vous, sur un site qui en regroupe plusieurs ; null sinon
 * (site à une seule entreprise : c'est le numéro du site qui compte).
 */
async function businessPhone(tx: Transaction, tenantId: string, businessId: string) {
  const rows = await tx
    .select({ id: businesses.id, phone: businesses.phone })
    .from(businesses)
    .where(and(eq(businesses.tenantId, tenantId), eq(businesses.isActive, true)));
  if (rows.length < 2) return null;
  return rows.find((row) => row.id === businessId)?.phone || null;
}

async function loadAppointment(tx: Transaction, tenantId: string, appointmentId: string, locale: Locale) {
  const [row] = await tx
    .select({ appointment: appointments, customer: customers, staffName: staffMembers.name })
    .from(appointments)
    .innerJoin(customers, eq(customers.id, appointments.customerId))
    .innerJoin(staffMembers, eq(staffMembers.id, appointments.staffId))
    .where(and(eq(appointments.tenantId, tenantId), eq(appointments.id, appointmentId)));
  if (!row) return null;
  // Réservation à plusieurs collaboratrices : toutes ses prestations et ses collaboratrices,
  // et la fin de sa dernière partie.
  const items = await tx
    .select({
      name: appointmentItems.serviceName,
      durationMinutes: appointmentItems.durationMinutes,
      staffName: staffMembers.name,
      endsAt: appointments.endsAt,
    })
    .from(appointmentItems)
    .innerJoin(appointments, eq(appointments.id, appointmentItems.appointmentId))
    .innerJoin(staffMembers, eq(staffMembers.id, appointments.staffId))
    .where(and(eq(appointments.tenantId, tenantId), sameBooking(row.appointment)))
    .orderBy(asc(appointmentItems.position));
  const groupEnd = items.reduce(
    (latest, item) => (item.endsAt > latest ? item.endsAt : latest),
    row.appointment.endsAt,
  );
  return {
    ...row,
    appointment: { ...row.appointment, endsAt: groupEnd },
    staffName: [...new Set(items.map((item) => item.staffName))].join(", ") || row.staffName,
    services: items.map((item) => pickLocalized(item.name, locale)),
    durations: items.map((item) => item.durationMinutes),
    deposit: await depositSummary(tx, tenantId, appointmentId),
  };
}

type AppointmentInfo = NonNullable<Awaited<ReturnType<typeof loadAppointment>>>;

function formatters(locale: Locale, timeZone: string) {
  const date = {
    format: dateFormatter(locale, { weekday: "long", day: "numeric", month: "long", timeZone }),
  };
  const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone });
  return {
    date: (value: Date) => date.format(value),
    time: (value: Date) => time.format(value),
    when: (t: Translator, value: Date) =>
      t("notifications.common.when", { date: date.format(value), time: time.format(value) }),
    money: (cents: number, currency: string) => formatMoney(cents, currency, locale),
  };
}

/** Pied de page des e-mails aux clientes : coordonnées de l'établissement. */
function tenantFooter(tenant: TenantInfo) {
  const address = [tenant.addressLine1, [tenant.postalCode, tenant.city].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
  return [tenant.name, address, tenant.phone ? formatPhone(tenant.phone, tenant.country) : ""].filter(
    Boolean,
  );
}

/** Prestations suivies de leur durée : « Massage (1 h), Gommage (30 min) ». */
function serviceList(t: Translator, info: AppointmentInfo) {
  return info.services
    .map((name, index) =>
      t("booking.serviceDuration", {
        name,
        duration: formatDuration(
          (key, values) => t(`site.services.${key}` as "site.services.durationMinutes", values),
          info.durations[index] ?? 0,
        ),
      }),
    )
    .join(", ");
}

function appointmentDetails(
  t: Translator,
  fmt: ReturnType<typeof formatters>,
  info: AppointmentInfo,
  { withMoney = true } = {},
) {
  const a = info.appointment;
  const details = [
    { label: t("notifications.common.date"), value: fmt.when(t, a.startsAt) },
    { label: t("notifications.common.with"), value: info.staffName },
    { label: t("notifications.common.services"), value: serviceList(t, info) },
  ];
  if (withMoney) {
    if (a.discountCents > 0)
      details.push({
        label: t("notifications.common.discount"),
        value: `− ${fmt.money(a.discountCents, a.currency)}`,
      });
    details.push({ label: t("notifications.common.total"), value: fmt.money(a.totalCents, a.currency) });
    if (info.deposit?.status === "succeeded") {
      details.push({
        label: t("notifications.common.depositPaid"),
        value: fmt.money(info.deposit.amountCents, info.deposit.currency),
      });
      // Ce qui reste à payer au salon, une fois l'acompte versé.
      if (info.deposit.refundedCents === 0 && a.totalCents > info.deposit.amountCents)
        details.push({
          label: t("notifications.common.remaining"),
          value: fmt.money(a.totalCents - info.deposit.amountCents, a.currency),
        });
    }
  }
  return details;
}

function customerName(customer: AppointmentInfo["customer"]) {
  return [customer.firstName, customer.lastName].filter(Boolean).join(" ");
}

/**
 * Destinataires d'un message aux gérantes : celles de l'entreprise concernée ;
 * pour l'abonnement (réglé par l'entreprise principale), celles de l'entreprise
 * principale ; sinon (quota du site), toutes les gérantes du site.
 */
async function managerEmails(tx: Transaction, tenantId: string, row: MessageRow) {
  // Abonnement et SMS (achetés par l'entreprise principale) : ses gérantes.
  const subscription =
    row.templateKey === "manager.payment_failed" ||
    row.templateKey === "manager.subscription_ended" ||
    row.templateKey === "manager.price_change" ||
    row.templateKey === "manager.sms_quota" ||
    row.templateKey === "manager.usage_quota";
  const rows = await tx
    .select({ email: users.email })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .innerJoin(businesses, eq(businesses.id, memberships.businessId))
    .where(
      and(
        eq(memberships.tenantId, tenantId),
        // Gérantes seulement : les collaborateurs ne reçoivent pas les alertes de l'établissement.
        eq(memberships.role, "owner"),
        row.businessId ? eq(memberships.businessId, row.businessId) : undefined,
        !row.businessId && subscription ? eq(businesses.isPrimary, true) : undefined,
      ),
    );
  const emails = [...new Set(rows.map((row) => row.email).filter(Boolean))];
  if (emails.length > 0) return emails;
  // Aucun compte gérante relié à cette entreprise (site créé par l'administratrice, deuxième
  // professionnelle sans accès…) : l'alerte part à l'adresse de l'entreprise, sinon du site.
  const [contact] = await tx
    .select({ business: businesses.email, site: tenants.email })
    .from(tenants)
    .leftJoin(
      businesses,
      and(
        eq(businesses.tenantId, tenants.id),
        row.businessId ? eq(businesses.id, row.businessId) : eq(businesses.isPrimary, true),
      ),
    )
    .where(eq(tenants.id, tenantId));
  const fallback = contact?.business || contact?.site;
  return fallback ? [fallback] : [];
}

/** E-mails envoyés aussi sur le site de démonstration (ceux du rendez-vous de la personne qui l'essaie). */
const DEMO_EMAILS: MessageTemplate[] = [
  "customer.confirmation",
  "customer.reminder_email",
  "customer.cancelled",
  "customer.rescheduled",
  "customer.moved",
  "customer.login_link",
];

/** Téléphones et ordinateurs abonnés des gérantes concernées (mêmes personnes que pour l'e-mail). */
async function managerDevices(tx: Transaction, tenantId: string, row: MessageRow) {
  return tx
    .selectDistinct({
      id: pushSubscriptions.id,
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
    })
    .from(pushSubscriptions)
    .innerJoin(memberships, eq(memberships.userId, pushSubscriptions.userId))
    .where(
      and(
        eq(memberships.tenantId, tenantId),
        eq(memberships.role, "owner"),
        row.businessId ? eq(memberships.businessId, row.businessId) : undefined,
      ),
    );
}

/**
 * Rappel d'une note : notification sur les appareils de la seule personne qui l'a écrite,
 * si elle fait toujours partie de l'entreprise. Rien si la note a été faite, supprimée ou
 * déplacée à un autre jour entre-temps.
 */
async function renderNoteReminder(
  tx: Transaction,
  row: MessageRow,
  tenant: TenantInfo,
  options: RenderOptions,
): Promise<Rendered> {
  const data = row.data as { noteId?: string; userId?: string; date?: string };
  if (!data.noteId || !data.userId) return { kind: "skip", reason: "no_note" };
  const [note] = await tx
    .select({ body: managerNotes.body, remindOn: managerNotes.remindOn, isDone: managerNotes.isDone })
    .from(managerNotes)
    .where(
      and(
        eq(managerNotes.tenantId, tenant.id),
        eq(managerNotes.id, data.noteId),
        eq(managerNotes.userId, data.userId),
      ),
    );
  if (!note || note.isDone || note.remindOn !== data.date) return { kind: "skip", reason: "no_note" };
  const devices = await tx
    .selectDistinct({
      id: pushSubscriptions.id,
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
    })
    .from(pushSubscriptions)
    .innerJoin(memberships, eq(memberships.userId, pushSubscriptions.userId))
    .where(
      and(
        eq(pushSubscriptions.userId, data.userId),
        eq(memberships.tenantId, tenant.id),
        row.businessId ? eq(memberships.businessId, row.businessId) : undefined,
      ),
    );
  if (devices.length === 0) return { kind: "skip", reason: "no_device" };
  const t = await getTranslator(resolveLocale(row.locale));
  // Début de la note seulement : une notification reste courte sur l'écran verrouillé.
  const text = note.body.length > 120 ? `${note.body.slice(0, 119).trimEnd()}…` : note.body;
  return {
    kind: "push",
    devices,
    title: tenant.name,
    body: t("notifications.manager.note_reminder.body", { text }),
    url: `${options.appUrl}/${resolveLocale(row.locale)}/espace/${tenant.id}/plus/notes`,
    tag: row.id,
  };
}

/** Appareils des administratrices qui ont activé les notifications. */
async function adminDevices(tx: Transaction) {
  return tx
    .selectDistinct({
      id: pushSubscriptions.id,
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
    })
    .from(pushSubscriptions)
    .innerJoin(users, eq(users.id, pushSubscriptions.userId))
    .where(eq(users.isPlatformAdmin, true));
}

/**
 * Notification d'une demande à traiter sur les appareils de l'administratrice : le nom du
 * produit, l'objet de l'e-mail correspondant (ou un texte court), la page de l'admin concernée.
 */
async function renderAdminPush(
  tx: Transaction,
  row: MessageRow,
  template: MessageTemplate,
  options: RenderOptions,
): Promise<Rendered> {
  const devices = await adminDevices(tx);
  if (devices.length === 0) return { kind: "skip", reason: "no_device" };
  const locale = resolveLocale("fr");
  const t = await getTranslator(locale);
  const admin = `${options.appUrl}/${locale}/admin`;
  let body: string;
  let url = admin;
  if (template === "admin.push_test") {
    body = t("notifications.admin.push_test.body");
  } else if (template === "admin.update_request") {
    const requestId = (row.data as { requestId?: string }).requestId;
    const [request] = requestId
      ? await tx
          .select({ subject: updateRequests.subject, name: tenants.name })
          .from(updateRequests)
          .innerJoin(tenants, eq(tenants.id, updateRequests.tenantId))
          .where(eq(updateRequests.id, requestId))
      : [];
    if (!request) return { kind: "skip", reason: "no_request" };
    body = t("notifications.admin.update_request.body", { name: request.name, subject: request.subject });
    url = `${admin}/demandes`;
  } else {
    const email = await renderMessage(tx, { ...row, channel: "email" }, options);
    if (email.kind !== "email") return email;
    body = email.subject;
    if (template === "admin.new_order") url = `${admin}/commandes`;
    if (template === "admin.setup_submitted" && row.tenantId) url = `${admin}/clients/${row.tenantId}`;
    if (template === "admin.campaign_suspended") url = `${admin}/campagnes`;
  }
  return { kind: "push", devices, title: options.productName, body, url, tag: row.id };
}

export async function renderMessage(
  tx: Transaction,
  row: MessageRow,
  options: RenderOptions,
): Promise<Rendered> {
  const template = row.templateKey as MessageTemplate;
  if (row.channel === "push" && template.startsWith("admin."))
    return renderAdminPush(tx, row, template, options);
  if (template === "admin.callback_request") return renderCallback(tx, row, options);
  if (template === "admin.setup_submitted") return renderSetupSubmitted(tx, row, options);
  if (template === "admin.disk_alert") return renderDiskAlert(tx, row, options);
  if (template === "admin.email_quota") return renderEmailQuota(tx, row, options);
  if (template === "admin.campaign_suspended") return renderCampaignSuspended(tx, row, options);
  if (template.startsWith("account.") || template.startsWith("admin."))
    return renderAccount(tx, row, template, options);
  if (!row.tenantId) return { kind: "skip", reason: "no_tenant" };
  // Site de démonstration : réservations fictives. La personne qui l'essaie reçoit, comme une
  // vraie cliente, les e-mails de son rendez-vous ; ni SMS, ni message à la gérante, ni relance.
  if (!DEMO_EMAILS.includes(template) && (await isDemoTenant(tx, row.tenantId)))
    return { kind: "skip", reason: "demo" };
  // Message d'une entreprise : seules ses données (agenda, réglages…) sont lues.
  await declareBusiness(tx, row.businessId);
  const tenant = await loadTenant(tx, row.tenantId);
  if (!tenant) return { kind: "skip", reason: "no_tenant" };
  if (template === "customer.gift_card" || template === "customer.gift_card_receipt")
    return renderGiftCard(tx, row, template, tenant, options);
  if (template === "customer.login_link" || template === "customer.login_code")
    return renderLogin(tx, row, tenant, options);
  if (
    template === "customer.shop_order" ||
    template === "customer.shop_order_ready" ||
    template === "customer.shop_order_cancelled"
  )
    return renderShopOrder(tx, row, template, tenant, options);
  if (template === "customer.birthday") return renderBirthday(tx, row, tenant, options);
  if (template === "customer.winback") return renderWinback(tx, row, tenant, options);
  if (template === "manager.note_reminder") return renderNoteReminder(tx, row, tenant, options);
  if (template === "collaborator.invite") return renderCollaboratorInvite(tx, row, tenant, options);
  if (template === "signer.request" || template === "signer.completed")
    return renderSigner(tx, row, template, tenant, options);
  if (template === "customer.invoice") return renderInvoice(tx, row, tenant, options);
  if (template === "customer.quote") return renderQuote(tx, row, tenant, options);
  if (template === "campaign.test") return renderCampaignTest(tx, row, tenant, options);
  if (template === "customer.form_request") return renderFormRequest(tx, row, tenant, options);
  if (template.startsWith("manager.")) return renderManager(tx, row, template, tenant, options);
  return renderCustomer(tx, row, template, tenant, options);
}

// ─── Cartes cadeaux ───────────────────────────────────────────────────────────

async function loadGiftCard(tx: Transaction, row: MessageRow) {
  const giftCardId = (row.data as { giftCardId?: string }).giftCardId;
  if (!giftCardId) return null;
  const [found] = await tx
    .select({
      card: giftCards,
      businessName: businesses.name,
      multi: sql<boolean>`(select count(*) > 1 from ${businesses} b where b.tenant_id = ${giftCards.tenantId})`,
    })
    .from(giftCards)
    .innerJoin(businesses, eq(businesses.id, giftCards.businessId))
    .where(eq(giftCards.id, giftCardId));
  return found ?? null;
}

/** La carte (au destinataire, à la date choisie) et le reçu (à l'acheteuse, tout de suite). */
async function renderGiftCard(
  tx: Transaction,
  row: MessageRow,
  template: MessageTemplate,
  tenant: TenantInfo,
  options: RenderOptions,
): Promise<Rendered> {
  const found = await loadGiftCard(tx, row);
  if (!found || found.card.status !== "active") return { kind: "skip", reason: "no_gift_card" };
  const { card } = found;
  const locale = resolveLocale(row.locale);
  const t = await getTranslator(locale);
  const fmt = formatters(locale, tenant.timezone);
  const siteUrl = tenant.siteUrl ?? options.appUrl;
  const amount = fmt.money(card.initialCents, card.currency);
  const where = found.multi
    ? t("notifications.giftCard.atBusiness", { business: tenant.name, name: found.businessName })
    : tenant.name;
  const validity = t("notifications.giftCard.validUntil", { date: fmt.date(card.expiresAt) });
  let to: string;
  let subject: string;
  let title: string;
  let paragraphs: string[];
  let details: { label: string; value: string }[];
  if (template === "customer.gift_card") {
    to = card.recipientEmail ?? card.purchaserEmail;
    const name = card.recipientName || "";
    subject = t("notifications.giftCard.subject", { from: card.purchaserName, business: tenant.name });
    title = t("notifications.giftCard.title");
    paragraphs = [
      name ? t("notifications.common.hello", { name }) : "",
      t("notifications.giftCard.intro", { from: card.purchaserName, amount, where }),
      ...(card.message ? [`« ${card.message} »`] : []),
    ].filter(Boolean);
    details = [
      { label: t("notifications.giftCard.code"), value: giftCardCodeFor(card.id) },
      { label: t("notifications.giftCard.amount"), value: amount },
      { label: t("notifications.giftCard.validity"), value: validity },
    ];
  } else {
    to = card.purchaserEmail;
    subject = t("notifications.giftCard.receiptSubject", { business: tenant.name });
    title = t("notifications.giftCard.receiptTitle");
    paragraphs = [
      t("notifications.common.hello", { name: card.purchaserName }),
      t("notifications.giftCard.receiptIntro", { amount, where }),
      card.sendAt > options.now
        ? t("notifications.giftCard.receiptScheduled", {
            email: card.recipientEmail ?? card.purchaserEmail,
            date: fmt.date(card.sendAt),
          })
        : t("notifications.giftCard.receiptSent", { email: card.recipientEmail ?? card.purchaserEmail }),
    ];
    details = [
      { label: t("notifications.giftCard.amount"), value: amount },
      { label: t("notifications.giftCard.codeEnd"), value: `•••• ${card.codeLast4}` },
      { label: t("notifications.giftCard.validity"), value: validity },
    ];
  }
  const { html, text } = renderEmail({
    locale,
    brandName: tenant.name,
    logoUrl: logoUrlOf(tenant, options),
    color: tenant.color,
    title,
    paragraphs,
    details,
    action: { label: t("notifications.giftCard.book"), url: `${siteUrl}${SITE_PATHS.booking}` },
    after: [t("notifications.giftCard.howTo"), t("notifications.giftCard.rules")],
    footer: tenantFooter(tenant),
  });
  return { kind: "email", to: [to], subject, html, text, fromName: tenant.name, replyTo: tenant.email };
}

// ─── Boutique ─────────────────────────────────────────────────────────────────

async function loadOrderForMessage(tx: Transaction, row: MessageRow) {
  const orderId = (row.data as { orderId?: string }).orderId;
  if (!orderId || !row.tenantId) return null;
  return loadShopOrder(tx, row.tenantId, orderId);
}

/** Articles d'une commande, une ligne chacun : « 2 × Sérum éclat — 59,80 € ». */
function orderLines(
  items: { name: string; quantity: number; unitPriceCents: number }[],
  money: (cents: number) => string,
) {
  return items.map(
    (item) => `${item.quantity} × ${item.name} — ${money(item.unitPriceCents * item.quantity)}`,
  );
}

/** Adresse de livraison d'une commande, sur une ligne (vide pour un retrait sur place). */
function deliveryAddressOf(order: {
  deliveryAddressLine1: string | null;
  deliveryAddressLine2: string | null;
  deliveryPostalCode: string | null;
  deliveryCity: string | null;
}) {
  return [
    order.deliveryAddressLine1,
    order.deliveryAddressLine2,
    [order.deliveryPostalCode, order.deliveryCity].filter(Boolean).join(" "),
  ]
    .filter(Boolean)
    .join(", ");
}

/** Lignes « Livraison » et « Livrée à » d'une commande livrée. */
function deliveryDetailsOf(
  order: Parameters<typeof deliveryAddressOf>[0] & { fulfillment: string; deliveryFeeCents: number },
  t: Translator,
  money: (cents: number) => string,
) {
  if (order.fulfillment !== "delivery") return [];
  return [
    {
      label: t("notifications.shop.deliveryFee"),
      value: order.deliveryFeeCents === 0 ? t("notifications.shop.free") : money(order.deliveryFeeCents),
    },
    { label: t("notifications.shop.deliveryTo"), value: deliveryAddressOf(order) },
  ];
}

/** Commande confirmée (ou remboursée faute de stock), puis « prête à retirer » (ou expédiée). */
async function renderShopOrder(
  tx: Transaction,
  row: MessageRow,
  template: MessageTemplate,
  tenant: TenantInfo,
  options: RenderOptions,
): Promise<Rendered> {
  const found = await loadOrderForMessage(tx, row);
  if (!found) return { kind: "skip", reason: "no_order" };
  const { order, items } = found;
  const locale = resolveLocale(order.locale);
  const t = await getTranslator(locale);
  const fmt = formatters(locale, tenant.timezone);
  const money = (cents: number) => fmt.money(cents, order.currency);
  const reference = orderReference(order.id);
  const address = [tenant.addressLine1, [tenant.postalCode, tenant.city].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
  let subject: string;
  let title: string;
  let paragraphs: string[];
  const delivered = order.fulfillment === "delivery";
  if (template === "customer.shop_order_ready") {
    if (order.status !== "ready") return { kind: "skip", reason: "not_ready" };
    if (delivered) {
      subject = t("notifications.shop.shippedSubject", { business: tenant.name, reference });
      title = t("notifications.shop.shippedTitle");
      paragraphs = [
        t("notifications.common.hello", { name: order.customerName }),
        t("notifications.shop.shippedIntro", { business: tenant.name }),
      ];
    } else {
      subject = t("notifications.shop.readySubject", { business: tenant.name, reference });
      title = t("notifications.shop.readyTitle");
      paragraphs = [
        t("notifications.common.hello", { name: order.customerName }),
        t("notifications.shop.readyIntro", { business: tenant.name }),
        ...(address ? [t("notifications.shop.where", { address })] : []),
      ];
    }
  } else if (template === "customer.shop_order_cancelled") {
    if (order.status !== "refunded") return { kind: "skip", reason: "not_cancelled" };
    subject = t("notifications.shop.cancelledSubject", { business: tenant.name, reference });
    title = t("notifications.shop.cancelledTitle");
    paragraphs = [
      t("notifications.common.hello", { name: order.customerName }),
      t("notifications.shop.cancelledIntro", { business: tenant.name, amount: money(order.totalCents) }),
    ];
  } else if (order.status === "refunded") {
    subject = t("notifications.shop.refundedSubject", { business: tenant.name });
    title = t("notifications.shop.refundedTitle");
    paragraphs = [
      t("notifications.common.hello", { name: order.customerName }),
      t("notifications.shop.refundedIntro", { amount: money(order.totalCents) }),
    ];
  } else {
    if (order.status === "pending_payment" || order.status === "expired")
      return { kind: "skip", reason: "not_paid" };
    subject = t("notifications.shop.confirmedSubject", { business: tenant.name, reference });
    title = t("notifications.shop.confirmedTitle");
    paragraphs = [
      t("notifications.common.hello", { name: order.customerName }),
      t("notifications.shop.confirmedIntro", { business: tenant.name }),
      t(delivered ? "notifications.shop.deliveryLater" : "notifications.shop.pickupLater"),
    ];
  }
  const { html, text } = renderEmail({
    locale,
    brandName: tenant.name,
    logoUrl: logoUrlOf(tenant, options),
    color: tenant.color,
    title,
    paragraphs,
    details: [
      { label: t("notifications.shop.reference"), value: reference },
      ...deliveryDetailsOf(order, t, money),
      { label: t("notifications.shop.total"), value: money(order.totalCents) },
    ],
    list: orderLines(items, money),
    footer: tenantFooter(tenant),
  });
  return {
    kind: "email",
    to: [order.customerEmail],
    subject,
    html,
    text,
    fromName: tenant.name,
    replyTo: tenant.email,
  };
}

// ─── Connexion à l'espace des clientes ────────────────────────────────────────

/** Lien (e-mail) ou code (SMS) de connexion, au nom de l'établissement. Rien s'il a expiré ou servi. */
async function renderLogin(
  tx: Transaction,
  row: MessageRow,
  tenant: TenantInfo,
  options: RenderOptions,
): Promise<Rendered> {
  const loginCodeId = (row.data as { loginCodeId?: string }).loginCodeId;
  const code = loginCodeId ? await loginCodeForMessage(tx, loginCodeId) : null;
  if (!code || code.usedAt || code.expiresAt <= options.now) return { kind: "skip", reason: "login_expired" };
  const locale = resolveLocale(row.locale);
  const t = await getTranslator(locale);
  const minutes = Math.round((code.expiresAt.getTime() - code.createdAt.getTime()) / 60_000);
  if (code.channel === "sms") {
    return {
      kind: "sms",
      to: code.identifier,
      sender: smsSenderName(tenant.name, options.productName),
      text: toGsm7(
        t("notifications.customer.login_code.text", {
          code: code.secret,
          business: tenant.name,
          minutes,
        }),
      ),
    };
  }
  const siteUrl = tenant.siteUrl ?? options.appUrl;
  const { html, text } = renderEmail({
    locale,
    brandName: tenant.name,
    logoUrl: logoUrlOf(tenant, options),
    color: tenant.color,
    title: t("notifications.customer.login_link.title"),
    paragraphs: [t("notifications.customer.login_link.intro", { business: tenant.name })],
    action: {
      label: t("notifications.customer.login_link.action"),
      url: `${siteUrl}${SITE_PATHS.account}/connexion?jeton=${code.secret}`,
    },
    after: [
      t("notifications.customer.login_link.expiry", { minutes }),
      t("notifications.customer.login_link.ignore"),
    ],
    footer: tenantFooter(tenant),
  });
  return {
    kind: "email",
    to: [code.identifier],
    subject: t("notifications.customer.login_link.subject", { business: tenant.name }),
    html,
    text,
    fromName: tenant.name,
    replyTo: tenant.email,
  };
}

// ─── Anniversaire ─────────────────────────────────────────────────────────────

/**
 * E-mail d'anniversaire (offre de l'entreprise) avec le code personnel de la
 * cliente. Rien si le code n'est plus utilisable ou si la cliente n'a plus d'e-mail.
 */
async function renderBirthday(
  tx: Transaction,
  row: MessageRow,
  tenant: TenantInfo,
  options: RenderOptions,
): Promise<Rendered> {
  const promoCodeId = (row.data as { promoCodeId?: string }).promoCodeId;
  if (!promoCodeId) return { kind: "skip", reason: "no_code" };
  const [found] = await tx
    .select({
      code: promoCodes,
      customer: customers,
      businessName: businesses.name,
      multi: sql<boolean>`(select count(*) > 1 from ${businesses} b where b.tenant_id = ${promoCodes.tenantId})`,
    })
    .from(promoCodes)
    .innerJoin(customers, eq(customers.id, promoCodes.customerId))
    .innerJoin(businesses, eq(businesses.id, promoCodes.businessId))
    .where(and(eq(promoCodes.tenantId, tenant.id), eq(promoCodes.id, promoCodeId)));
  if (!found) return { kind: "skip", reason: "no_code" };
  const { code, customer } = found;
  if (
    !code.isActive ||
    (code.validUntil && code.validUntil <= options.now) ||
    (code.maxUses !== null && code.usedCount >= code.maxUses)
  )
    return { kind: "skip", reason: "code_unusable" };
  if (customer.anonymizedAt || !customer.email) return { kind: "skip", reason: "no_email" };
  if (customer.marketingOptOutAt) return { kind: "skip", reason: "no_consent" };
  const locale = resolveLocale(row.locale);
  const t = await getTranslator(locale);
  const siteUrl = tenant.siteUrl ?? options.appUrl;
  const unsubscribe = unsubscribeUrls(siteUrl, { businessId: customer.businessId, customerId: customer.id });
  // Site à plusieurs entreprises : l'entreprise de la cliente, présélectionnée à la réservation.
  const business = found.multi ? found.businessName : tenant.name;
  const bookingUrl = `${siteUrl}${SITE_PATHS.booking}${found.multi ? `?avec=${code.businessId}` : ""}`;
  // Fin exclusive (minuit le lendemain) : dernier jour de validité affiché.
  const lastDay = code.validUntil ? new Date(code.validUntil.getTime() - 60_000) : null;
  const until = lastDay
    ? new Intl.DateTimeFormat(locale, {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: tenant.timezone,
      }).format(lastDay)
    : "";
  const { html, text } = renderEmail({
    locale,
    brandName: tenant.name,
    logoUrl: logoUrlOf(tenant, options),
    color: tenant.color,
    title: t("notifications.customer.birthday.title", { firstName: customer.firstName }),
    paragraphs: [t("notifications.customer.birthday.intro", { business, percent: code.discountValue })],
    highlight: code.code,
    action: { label: t("notifications.customer.birthday.action"), url: bookingUrl },
    after: until ? [t("notifications.customer.birthday.validity", { date: until })] : [],
    footer: tenantFooter(tenant),
    unsubscribe: { label: t("notifications.customer.winback.unsubscribe"), url: unsubscribe.page },
  });
  return {
    kind: "email",
    to: [customer.email],
    subject: t("notifications.customer.birthday.subject", { firstName: customer.firstName }),
    html,
    text,
    fromName: tenant.name,
    replyTo: tenant.email,
    unsubscribeUrl: unsubscribe.oneClick,
  };
}

// ─── Relance ──────────────────────────────────────────────────────────────────

/**
 * Relance d'un client qui n'est pas revenu (offre de l'entreprise), avec son code
 * personnel si la gérante offre une réduction. Rien si, entre-temps, il a repris
 * rendez-vous, retiré son accord pour les offres ou n'a plus d'e-mail.
 */
async function renderWinback(
  tx: Transaction,
  row: MessageRow,
  tenant: TenantInfo,
  options: RenderOptions,
): Promise<Rendered> {
  const { customerId, promoCodeId } = row.data as { customerId?: string; promoCodeId?: string };
  if (!customerId) return { kind: "skip", reason: "no_customer" };
  const [found] = await tx
    .select({
      customer: customers,
      businessId: businesses.id,
      businessName: businesses.name,
      multi: sql<boolean>`(select count(*) > 1 from ${businesses} b where b.tenant_id = ${customers.tenantId})`,
      booked: sql<boolean>`exists (select 1 from ${appointments} a where a.customer_id = ${customers.id} and a.status in ('confirmed', 'pending_payment') and a.starts_at > ${options.now.toISOString()}::timestamptz)`,
    })
    .from(customers)
    .innerJoin(businesses, eq(businesses.id, customers.businessId))
    .where(and(eq(customers.tenantId, tenant.id), eq(customers.id, customerId)));
  if (!found) return { kind: "skip", reason: "no_customer" };
  const { customer } = found;
  if (customer.anonymizedAt || !customer.email) return { kind: "skip", reason: "no_email" };
  if (!customer.emailConsent || customer.marketingOptOutAt) return { kind: "skip", reason: "no_consent" };
  if (found.booked) return { kind: "skip", reason: "already_booked" };
  const [code] = promoCodeId
    ? await tx
        .select()
        .from(promoCodes)
        .where(and(eq(promoCodes.tenantId, tenant.id), eq(promoCodes.id, promoCodeId)))
    : [];
  if (
    promoCodeId &&
    (!code ||
      !code.isActive ||
      (code.validUntil && code.validUntil <= options.now) ||
      (code.maxUses !== null && code.usedCount >= code.maxUses))
  )
    return { kind: "skip", reason: "code_unusable" };
  const locale = resolveLocale(row.locale);
  const t = await getTranslator(locale);
  const siteUrl = tenant.siteUrl ?? options.appUrl;
  const unsubscribe = unsubscribeUrls(siteUrl, { businessId: customer.businessId, customerId: customer.id });
  const business = found.multi ? found.businessName : tenant.name;
  const bookingUrl = `${siteUrl}${SITE_PATHS.booking}${found.multi ? `?avec=${found.businessId}` : ""}`;
  const lastDay = code?.validUntil ? new Date(code.validUntil.getTime() - 60_000) : null;
  const until = lastDay
    ? new Intl.DateTimeFormat(locale, {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: tenant.timezone,
      }).format(lastDay)
    : "";
  const { html, text } = renderEmail({
    locale,
    brandName: tenant.name,
    logoUrl: logoUrlOf(tenant, options),
    color: tenant.color,
    title: t("notifications.customer.winback.title", { firstName: customer.firstName }),
    paragraphs: [
      t("notifications.customer.winback.intro", { business }),
      ...(code ? [t("notifications.customer.winback.offer", { percent: code.discountValue })] : []),
    ],
    highlight: code?.code,
    action: { label: t("notifications.customer.winback.action"), url: bookingUrl },
    after: until ? [t("notifications.customer.winback.validity", { date: until })] : [],
    footer: tenantFooter(tenant),
    unsubscribe: { label: t("notifications.customer.winback.unsubscribe"), url: unsubscribe.page },
  });
  return {
    kind: "email",
    to: [customer.email],
    subject: t("notifications.customer.winback.subject", { firstName: customer.firstName, business }),
    html,
    text,
    fromName: tenant.name,
    replyTo: tenant.email,
    unsubscribeUrl: unsubscribe.oneClick,
  };
}

// ─── Campagnes e-mail ─────────────────────────────────────────────────────────

/**
 * E-mail d'une campagne, aux couleurs de l'établissement (jamais la marque de la plateforme) :
 * prénom de la cliente, image, offre mise en avant, bouton, adresse de l'établissement et lien
 * de désinscription en bas. Sert à l'envoi, à l'e-mail de test et à l'aperçu de l'espace.
 */
export async function buildCampaignEmail(
  tx: Transaction,
  tenantId: string,
  campaign: typeof campaigns.$inferSelect,
  recipient: CampaignRecipientInfo,
  options: RenderOptions,
) {
  const prepared = await prepareCampaignEmail(tx, tenantId, campaign, options);
  return prepared ? { ...prepared.render(recipient), tenant: prepared.tenant } : null;
}

export type CampaignRecipientInfo = {
  firstName: string | null;
  unsubscribe: { page: string; oneClick: string } | null;
};

/**
 * Prépare une campagne une seule fois (établissement, offre, image), puis rend l'e-mail de
 * chaque destinataire (prénom, lien de désinscription personnel) sans relire la base.
 */
export async function prepareCampaignEmail(
  tx: Transaction,
  tenantId: string,
  campaign: typeof campaigns.$inferSelect,
  options: RenderOptions,
) {
  const tenant = await loadTenant(tx, tenantId);
  if (!tenant) return null;
  const locale = resolveLocale(tenant.defaultLocale);
  const t = await getTranslator(locale);
  const fmt = formatters(locale, tenant.timezone);
  const siteUrl = tenant.siteUrl ?? options.appUrl;
  const content = campaign.content;
  const fallback = content.firstNameFallback ?? "";

  let highlight: string | undefined;
  let details: { label: string; value: string }[] | undefined;
  let action: { label: string; url: string } | null = null;
  const offer = content.offer;
  if (offer?.kind === "promotion") {
    const [promotion] = await tx
      .select()
      .from(promotions)
      .where(and(eq(promotions.tenantId, tenantId), eq(promotions.id, offer.id)));
    if (promotion) {
      const discount =
        promotion.discountType === "percent"
          ? `-${promotion.discountValue} %`
          : `-${formatMoney(promotion.discountValue, tenant.currency, locale, { cents: true })}`;
      details = [
        {
          label: t("notifications.campaign.offer"),
          value: `${pickLocalized(promotion.title, locale)} · ${discount}`,
        },
        {
          label: t("notifications.campaign.until"),
          value: fmt.date(new Date(`${promotion.endsOn}T12:00:00Z`)),
        },
      ];
      action = { label: t("notifications.campaign.book"), url: `${siteUrl}${SITE_PATHS.booking}` };
    }
  } else if (offer?.kind === "promo_code") {
    const [code] = await tx
      .select()
      .from(promoCodes)
      .where(and(eq(promoCodes.tenantId, tenantId), eq(promoCodes.id, offer.id)));
    if (code) {
      highlight = code.code;
      details = [
        {
          label: t("notifications.campaign.codeOffer"),
          value:
            code.discountType === "percent"
              ? `-${code.discountValue} %`
              : `-${formatMoney(code.discountValue, tenant.currency, locale, { cents: true })}`,
        },
        ...(code.validUntil
          ? [
              {
                label: t("notifications.campaign.until"),
                value: fmt.date(new Date(code.validUntil.getTime() - 1)),
              },
            ]
          : []),
      ];
      action = { label: t("notifications.campaign.book"), url: `${siteUrl}${SITE_PATHS.booking}` };
    }
  } else if (offer?.kind === "gift_card") {
    action = { label: t("notifications.campaign.giftCard"), url: `${siteUrl}${SITE_PATHS.giftCard}` };
  }
  // Libellé choisi par la gérante ; lien libre quand aucune offre n'est mise en avant.
  if (action && content.buttonLabel) action = { ...action, label: content.buttonLabel };
  if (!action && content.buttonLabel && content.buttonUrl)
    action = { label: content.buttonLabel, url: content.buttonUrl };

  let image: { url: string; alt: string } | null = null;
  if (content.imageAssetId && options.mediaUrl) {
    const [photo] = await tx
      .select({ storageKey: assets.storageKey, alt: assets.alt })
      .from(assets)
      .where(and(eq(assets.tenantId, tenantId), eq(assets.id, content.imageAssetId)));
    if (photo)
      image = {
        url: new URL(options.mediaUrl(photo.storageKey), options.appUrl).href,
        alt: pickLocalized(photo.alt, locale) || tenant.name,
      };
  }

  const render = (recipient: CampaignRecipientInfo) => {
    const write = (value: string) => personalize(value, recipient.firstName, fallback);
    const paragraphs = write(content.body ?? "")
      .split(/\n\s*\n/)
      .map((value) => value.trim())
      .filter(Boolean);
    const { html, text } = renderEmail({
      locale,
      brandName: tenant.name,
      logoUrl: logoUrlOf(tenant, options),
      color: tenant.color,
      title: write(content.title || campaign.subject),
      image,
      paragraphs,
      highlight,
      details,
      action,
      footer: [...tenantFooter(tenant), t("notifications.campaign.why", { business: tenant.name })],
      unsubscribe: recipient.unsubscribe
        ? { label: t("notifications.campaign.unsubscribe"), url: recipient.unsubscribe.page }
        : { label: t("notifications.campaign.unsubscribe"), url: `${siteUrl}${SITE_PATHS.unsubscribe}` },
    });
    return { subject: write(campaign.subject), html, text };
  };
  return { tenant, render };
}

/** « M'envoyer un test » : l'e-mail tel que les clientes le recevront, à l'adresse de la gérante. */
async function renderCampaignTest(
  tx: Transaction,
  row: MessageRow,
  tenant: TenantInfo,
  options: RenderOptions,
): Promise<Rendered> {
  const data = row.data as { campaignId?: string; to?: string; firstName?: string };
  if (!data.campaignId || !data.to) return { kind: "skip", reason: "no_recipient" };
  const [campaign] = await tx
    .select()
    .from(campaigns)
    .where(and(eq(campaigns.tenantId, tenant.id), eq(campaigns.id, data.campaignId)));
  if (!campaign) return { kind: "skip", reason: "no_campaign" };
  const email = await buildCampaignEmail(
    tx,
    tenant.id,
    campaign,
    { firstName: data.firstName ?? null, unsubscribe: null },
    options,
  );
  if (!email) return { kind: "skip", reason: "no_tenant" };
  const t = await getTranslator(resolveLocale(tenant.defaultLocale));
  return {
    kind: "email",
    to: [data.to],
    subject: t("notifications.campaign.testSubject", { subject: email.subject }),
    html: email.html,
    text: email.text,
    fromName: tenant.name,
    replyTo: tenant.email,
  };
}

// ─── Messages aux clientes ────────────────────────────────────────────────────

async function renderCustomer(
  tx: Transaction,
  row: MessageRow,
  template: MessageTemplate,
  tenant: TenantInfo,
  options: RenderOptions,
): Promise<Rendered> {
  if (!row.appointmentId) return { kind: "skip", reason: "no_appointment" };
  const locale = resolveLocale(row.locale);
  const info = await loadAppointment(tx, tenant.id, row.appointmentId, locale);
  if (!info) return { kind: "skip", reason: "no_appointment" };
  const t = await getTranslator(locale);
  const fmt = formatters(locale, tenant.timezone);
  const a = info.appointment;
  const business = tenant.name;
  const siteUrl = tenant.siteUrl ?? options.appUrl;
  const data = row.data as {
    refundedCents?: number;
    by?: string;
    previousStartsAt?: string;
    depositKept?: boolean;
  };

  // Un rappel ou une confirmation n'a plus de sens si le rendez-vous a été annulé ou est passé.
  const needsConfirmed: MessageTemplate[] = [
    "customer.confirmation",
    "customer.confirmation_sms",
    "customer.reminder_email",
    "customer.reminder_sms",
    "customer.rescheduled",
    "customer.moved",
    "customer.moved_sms",
  ];
  if (needsConfirmed.includes(template) && a.status !== "confirmed")
    return { kind: "skip", reason: "not_confirmed" };
  if (
    (template.includes("reminder") ||
      template === "customer.confirmation_sms" ||
      template === "customer.moved_sms") &&
    a.startsAt <= options.now
  )
    return { kind: "skip", reason: "past" };

  if (
    template === "customer.confirmation_sms" ||
    template === "customer.reminder_sms" ||
    template === "customer.moved_sms"
  ) {
    if (!info.customer.phone) return { kind: "skip", reason: "no_phone" };
    // Pour annuler ou déplacer : le numéro de la professionnelle du rendez-vous (site à plusieurs
    // entreprises), sinon celui du site ; sans numéro, le lien de gestion du rendez-vous.
    const smsPhone = (await businessPhone(tx, tenant.id, a.businessId)) ?? tenant.phone;
    const manageLink = `${siteUrl}${SITE_PATHS.appointment}/${manageTokenFor(a.id)}`;
    const ending = smsPhone
      ? t("notifications.customer.reminder_sms.phone", { phone: formatPhone(smsPhone, tenant.country) })
      : t("notifications.customer.reminder_sms.link", { url: manageLink });
    const intro = (name: string) =>
      template === "customer.reminder_sms"
        ? t("notifications.customer.reminder_sms.text", { time: fmt.time(a.startsAt), business: name })
        : t(
            `notifications.customer.${template === "customer.moved_sms" ? "moved_sms" : "confirmation_sms"}.text`,
            {
              date: fmt.date(a.startsAt),
              time: fmt.time(a.startsAt),
              business: name,
            },
          );
    // Un seul SMS : alphabet standard (un « ê » doublerait le prix) et 160 caractères au plus (un nom
    // très long est raccourci) ; si le lien ne tient toujours pas, le SMS part sans lui.
    let text = fitSingleSms((name) => intro(name) + ending, business);
    if (smsSegments(text) > 1) text = fitSingleSms(intro, business);
    return {
      kind: "sms",
      to: info.customer.phone,
      sender: smsSenderName(business, options.productName),
      text,
    };
  }

  if (!info.customer.email) return { kind: "skip", reason: "no_email" };
  const greeting = t("notifications.common.hello", { name: info.customer.firstName });
  const manageUrl = `${siteUrl}${SITE_PATHS.appointment}/${manageTokenFor(a.id)}`;
  // « Répondez à cet e-mail » seulement si les réponses arrivent bien à l'établissement.
  // Numéro en espaces insécables : jamais coupé en fin de ligne (« 04 72 00 » / « 00 00 »).
  const phone = formatPhone(tenant.phone, tenant.country).replace(/ /g, "\u00a0");
  const contact = tenant.email
    ? tenant.phone
      ? t("notifications.common.contact", { phone })
      : t("notifications.common.contactEmail")
    : tenant.phone
      ? t("notifications.common.contactPhone", { phone })
      : null;
  const rebook = { label: t("notifications.common.rebook"), url: `${siteUrl}${SITE_PATHS.booking}` };
  const manageAction = { label: t("notifications.common.manage"), url: manageUrl };
  // Espace des clientes (pack qui l'inclut) : « Retrouvez tous vos rendez-vous sur … ».
  const spaceLine = tenant.features.customerSpace ? [t("notifications.common.spaceHint")] : [];
  const spaceLink = tenant.features.customerSpace
    ? [{ label: t("notifications.common.openSpace"), url: `${siteUrl}${SITE_PATHS.account}` }]
    : [];
  const refundLine = (cents: number | undefined) =>
    cents && cents > 0 ? [t("notifications.common.refund", { amount: fmt.money(cents, a.currency) })] : [];

  let subject: string;
  let title: string;
  let paragraphs: string[];
  let details: { label: string; value: string }[] | undefined = appointmentDetails(t, fmt, info);
  let action: { label: string; url: string } | null = manageAction;
  let after: string[] = [];
  // Rendez-vous confirmé : l'ajouter à l'agenda du téléphone (fichier du site, ou Google Agenda).
  const calendarLinks = [
    {
      label: t("notifications.common.addToCalendar"),
      url: `${siteUrl}${appointmentCalendarPath(manageTokenFor(a.id))}`,
    },
    {
      label: t("notifications.common.googleCalendar"),
      url: googleCalendarUrl(
        appointmentEvent({
          id: a.id,
          start: a.startsAt,
          end: a.endsAt,
          services: info.services,
          businessName: business,
          address: [tenant.addressLine1, [tenant.postalCode, tenant.city].filter(Boolean).join(" ")]
            .filter(Boolean)
            .join(", "),
          manageUrl,
          host: new URL(siteUrl).host,
        }),
      ),
    },
  ];
  let links: { label: string; url: string }[] = [];
  let hint: { text: string; open: boolean } | null = null;

  switch (template) {
    case "customer.confirmation":
      subject = t("notifications.customer.confirmation.subject", { date: fmt.date(a.startsAt) });
      title = t("notifications.customer.confirmation.title");
      paragraphs = [greeting, t("notifications.customer.confirmation.intro", { business })];
      links = [...calendarLinks, ...spaceLink];
      hint = await manageHint(tx, t, fmt, info, tenant, options.now);
      after = [hint.text, ...spaceLine];
      break;
    case "customer.reminder_email":
      subject = t("notifications.customer.reminder_email.subject", {
        date: fmt.date(a.startsAt),
        time: fmt.time(a.startsAt),
      });
      title = t("notifications.customer.reminder_email.title");
      paragraphs = [greeting, t("notifications.customer.reminder_email.intro", { business })];
      links = spaceLink;
      hint = await manageHint(tx, t, fmt, info, tenant, options.now);
      after = [hint.text, ...spaceLine];
      break;
    case "customer.cancelled":
      subject = t("notifications.customer.cancelled.subject", { date: fmt.date(a.startsAt) });
      title = t("notifications.customer.cancelled.title");
      paragraphs = [
        greeting,
        data.by === "customer"
          ? t("notifications.customer.cancelled.byCustomer", { business, when: fmt.when(t, a.startsAt) })
          : t("notifications.customer.cancelled.byEstablishment", {
              business,
              when: fmt.when(t, a.startsAt),
            }),
        ...refundLine(data.refundedCents),
        ...((await creditedBack(tx, tenant.id, a.id)) ? [t("notifications.common.creditedBack")] : []),
        ...(data.depositKept ? [t("notifications.customer.cancelled.depositContact", { business })] : []),
      ];
      details = undefined;
      action = rebook;
      break;
    case "customer.rescheduled":
    case "customer.moved": {
      const previous = data.previousStartsAt ? fmt.when(t, new Date(data.previousStartsAt)) : "";
      const key = template === "customer.rescheduled" ? "rescheduled" : "moved";
      subject = t(`notifications.customer.${key}.subject`, { date: fmt.date(a.startsAt) });
      title = t(`notifications.customer.${key}.title`);
      paragraphs = [greeting, t(`notifications.customer.${key}.intro`, { business, previous })];
      links = calendarLinks;
      hint = await manageHint(tx, t, fmt, info, tenant, options.now);
      after = [hint.text];
      break;
    }
    case "customer.review_request": {
      // La gérante a corrigé (absente, à venir) avant l'envoi : plus de demande.
      if (a.status !== "attended") return { kind: "skip", reason: "not_attended" };
      const [listing] = await tx
        .select({ placeId: businesses.googlePlaceId })
        .from(businesses)
        .where(and(eq(businesses.tenantId, tenant.id), eq(businesses.id, a.businessId)));
      if (!listing?.placeId) return { kind: "skip", reason: "no_place" };
      subject = t("notifications.customer.review_request.subject", { business });
      title = t("notifications.customer.review_request.title");
      paragraphs = [
        greeting,
        t("notifications.customer.review_request.intro", { business }),
        t("notifications.customer.review_request.ask"),
      ];
      details = undefined;
      action = {
        label: t("notifications.customer.review_request.action"),
        url: writeReviewUrl(listing.placeId),
      };
      after = [t("notifications.customer.review_request.once")];
      break;
    }
    case "customer.payment_refunded":
      subject = t("notifications.customer.payment_refunded.subject");
      title = t("notifications.customer.payment_refunded.title");
      paragraphs = [
        greeting,
        t("notifications.customer.payment_refunded.intro", { business }),
        ...refundLine(data.refundedCents),
      ];
      details = undefined;
      action = rebook;
      break;
    default:
      return { kind: "skip", reason: "unknown_template" };
  }
  // Délai d'annulation passé : le bouton mène au même lien, mais pour consulter le rendez-vous.
  if (hint && !hint.open && action === manageAction)
    action = { label: t("notifications.common.view"), url: manageUrl };

  // Confirmation et rappel : une cliente qui n'a pas (encore) accepté les offres peut le faire
  // d'un lien. Jamais pour une cliente désinscrite ou bloquée : son choix est respecté.
  const customer = info.customer;
  const offersInvite =
    (template === "customer.confirmation" || template === "customer.reminder_email") &&
    !customer.emailConsent &&
    !customer.marketingOptOutAt &&
    !customer.blockedAt
      ? {
          text: t("notifications.customer.offersInvite.text", { business }),
          label: t("notifications.customer.offersInvite.label"),
          url: offersOptInUrl(siteUrl, { businessId: customer.businessId, customerId: customer.id }),
        }
      : undefined;
  const { html, text } = renderEmail({
    locale,
    brandName: business,
    logoUrl: logoUrlOf(tenant, options),
    color: tenant.color,
    title,
    paragraphs,
    details,
    action,
    links,
    after: contact ? [...after, contact] : after,
    footer: tenantFooter(tenant),
    optIn: offersInvite,
  });
  return {
    kind: "email",
    to: [info.customer.email],
    subject,
    html,
    text,
    fromName: business,
    replyTo: tenant.email,
  };
}

/** « Annulation gratuite jusqu'au … » ou, si le délai est passé, « contactez l'établissement ». */
/** Phrase sur le délai d'annulation, et si le rendez-vous peut encore être modifié en ligne. */
async function manageHint(
  tx: Transaction,
  t: Translator,
  fmt: ReturnType<typeof formatters>,
  info: AppointmentInfo,
  tenant: TenantInfo,
  now: Date,
) {
  // Délai de l'entreprise du rendez-vous (sur un site à plusieurs entreprises, chacune a le sien).
  const [settings] = await tx
    .select({ hours: businessSettings.cancellationDeadlineHours })
    .from(businessSettings)
    .where(
      and(
        eq(businessSettings.tenantId, tenant.id),
        eq(businessSettings.businessId, info.appointment.businessId),
      ),
    );
  const deadline = addMinutes(info.appointment.startsAt, -(settings?.hours ?? 24) * 60);
  const open = deadline > now;
  return {
    text: open
      ? t("notifications.common.manageHint", { deadline: fmt.when(t, deadline) })
      : t("notifications.common.tooLateHint"),
    /** Délai d'annulation encore ouvert : le bouton propose de gérer, sinon de consulter. */
    open,
  };
}

/** Acompte réglé avec une carte cadeau, remis sur la carte à l'annulation ? */
async function creditedBack(tx: Transaction, tenantId: string, appointmentId: string) {
  const [row] = await tx
    .select({ id: giftCardTransactions.id })
    .from(giftCardTransactions)
    .where(
      and(
        eq(giftCardTransactions.tenantId, tenantId),
        eq(giftCardTransactions.appointmentId, appointmentId),
        eq(giftCardTransactions.kind, "credit_back"),
      ),
    )
    .limit(1);
  return Boolean(row);
}

// ─── Signature d'un document par une personne extérieure ─────────────────────

/**
 * Invitation à signer (ou relance) et document signé : envoyés seulement si la
 * situation est toujours la même (demande en cours, pas encore signé…).
 */
async function renderSigner(
  tx: Transaction,
  row: MessageRow,
  template: MessageTemplate,
  tenant: TenantInfo,
  options: RenderOptions,
): Promise<Rendered> {
  const data = row.data as { signerId?: string; reminder?: boolean };
  if (!data.signerId) return { kind: "skip", reason: "no_signer" };
  const [found] = await tx
    .select({
      signer: signatureSigners,
      request: signatureRequests,
      title: documents.title,
      business: businesses.name,
    })
    .from(signatureSigners)
    .innerJoin(signatureRequests, eq(signatureRequests.id, signatureSigners.requestId))
    .innerJoin(documents, eq(documents.id, signatureRequests.documentId))
    .innerJoin(businesses, eq(businesses.id, signatureRequests.businessId))
    .where(eq(signatureSigners.id, data.signerId));
  if (!found) return { kind: "skip", reason: "no_signer" };
  const { signer, request } = found;
  if (template === "signer.request" && (request.status !== "pending" || signer.status !== "pending"))
    return { kind: "skip", reason: "not_pending" };
  if (template === "signer.completed" && request.status !== "completed")
    return { kind: "skip", reason: "not_completed" };
  const locale = resolveLocale(tenant.defaultLocale);
  const t = await getTranslator(locale);
  const fmt = formatters(locale, tenant.timezone);
  const token = signerLinkToken({
    tenantId: tenant.id,
    businessId: request.businessId,
    signerId: signer.id,
    version: signer.linkVersion,
  });
  const url = `${options.appUrl}/${locale}/signer/${token}`;
  const business = found.business || tenant.name;
  let subject: string;
  let title: string;
  let paragraphs: string[];
  let label: string;
  if (template === "signer.request") {
    subject = t(
      data.reminder ? "notifications.signer.request.reminderSubject" : "notifications.signer.request.subject",
      {
        business,
        title: found.title,
      },
    );
    title = t("notifications.signer.request.title");
    paragraphs = [
      t("notifications.common.hello", { name: signer.name }),
      t("notifications.signer.request.intro", { business, title: found.title }),
      ...(request.message ? [`« ${request.message} »`] : []),
      t("notifications.signer.request.until", { date: fmt.date(request.expiresAt) }),
      t("notifications.signer.request.how"),
    ];
    label = t("notifications.signer.request.open");
  } else {
    subject = t("notifications.signer.completed.subject", { title: found.title });
    title = t("notifications.signer.completed.title");
    paragraphs = [
      t("notifications.common.hello", { name: signer.name }),
      t("notifications.signer.completed.intro", { business, title: found.title }),
      t("notifications.signer.completed.keep"),
    ];
    label = t("notifications.signer.completed.open");
  }
  const { html, text } = renderEmail({
    locale,
    brandName: business,
    logoUrl: logoUrlOf(tenant, options),
    color: tenant.color,
    title,
    paragraphs,
    action: { label, url },
    after: [t("notifications.signer.security")],
    footer: tenantFooter(tenant),
  });
  return {
    kind: "email",
    to: [signer.email],
    subject,
    html,
    text,
    fromName: business,
    replyTo: tenant.email,
  };
}

// ─── Factures ─────────────────────────────────────────────────────────────────

/** Facture ou avoir envoyé à la cliente : un lien de téléchargement (lien de partage). */
async function renderInvoice(
  tx: Transaction,
  row: MessageRow,
  tenant: TenantInfo,
  options: RenderOptions,
): Promise<Rendered> {
  const data = row.data as { invoiceId?: string; shareId?: string };
  if (!data.invoiceId || !data.shareId) return { kind: "skip", reason: "no_invoice" };
  const [found] = await tx
    .select({ invoice: invoices, business: businesses.name, share: documentShares })
    .from(invoices)
    .innerJoin(businesses, eq(businesses.id, invoices.businessId))
    .innerJoin(documentShares, eq(documentShares.id, data.shareId))
    .where(eq(invoices.id, data.invoiceId));
  if (!found || !found.invoice.customerEmail) return { kind: "skip", reason: "no_invoice" };
  if (found.share.revokedAt) return { kind: "skip", reason: "share_revoked" };
  const { invoice } = found;
  const email = invoice.customerEmail!;
  const locale = resolveLocale(row.locale);
  const t = await getTranslator(locale);
  const fmt = formatters(locale, tenant.timezone);
  const business = found.business || tenant.name;
  const credit = invoice.kind === "credit_note";
  const token = shareLinkToken({
    tenantId: tenant.id,
    businessId: invoice.businessId,
    shareId: found.share.id,
  });
  const url = `${options.appUrl}/${locale}/partage/${token}`;
  const amount = formatMoney(Math.abs(invoice.totalCents), tenant.currency, locale, { cents: true });
  const { html, text } = renderEmail({
    locale,
    brandName: business,
    logoUrl: logoUrlOf(tenant, options),
    color: tenant.color,
    title: t(credit ? "notifications.invoice.creditTitle" : "notifications.invoice.title"),
    paragraphs: [
      t("notifications.common.hello", { name: invoice.customerName }),
      t(credit ? "notifications.invoice.creditIntro" : "notifications.invoice.intro", {
        business,
        number: invoice.number,
        amount,
      }),
      t("notifications.invoice.until", { date: fmt.date(found.share.expiresAt) }),
    ],
    action: { label: t("notifications.invoice.open"), url },
    footer: tenantFooter(tenant),
  });
  return {
    kind: "email",
    to: [email],
    subject: t(credit ? "notifications.invoice.creditSubject" : "notifications.invoice.subject", {
      business,
      number: invoice.number,
    }),
    html,
    text,
    fromName: business,
    replyTo: tenant.email,
  };
}

// ─── Formulaires ──────────────────────────────────────────────────────────────

/** Formulaire à remplir : envoyé seulement s'il attend toujours (pas rempli, pas annulé). */
async function renderFormRequest(
  tx: Transaction,
  row: MessageRow,
  tenant: TenantInfo,
  options: RenderOptions,
): Promise<Rendered> {
  const data = row.data as { responseId?: string; version?: number };
  if (!data.responseId) return { kind: "skip", reason: "no_form" };
  const [found] = await tx
    .select({
      response: formResponses,
      business: businesses.name,
      email: customers.email,
      firstName: customers.firstName,
      startsAt: appointments.startsAt,
    })
    .from(formResponses)
    .innerJoin(businesses, eq(businesses.id, formResponses.businessId))
    .innerJoin(customers, eq(customers.id, formResponses.customerId))
    .leftJoin(appointments, eq(appointments.id, formResponses.appointmentId))
    .where(eq(formResponses.id, data.responseId));
  if (!found || !found.email) return { kind: "skip", reason: "no_form" };
  const { response } = found;
  if (response.status !== "pending" || (data.version && data.version !== response.linkVersion))
    return { kind: "skip", reason: "not_pending" };
  const locale = resolveLocale(row.locale);
  const t = await getTranslator(locale);
  const fmt = formatters(locale, tenant.timezone);
  const business = found.business || tenant.name;
  const token = formLinkToken({
    tenantId: tenant.id,
    businessId: response.businessId,
    responseId: response.id,
    version: response.linkVersion,
  });
  const url = `${options.appUrl}/${locale}/formulaire/${token}`;
  const title = response.snapshot.title;
  const { html, text } = renderEmail({
    locale,
    brandName: business,
    logoUrl: logoUrlOf(tenant, options),
    color: tenant.color,
    title: t("notifications.form.title"),
    paragraphs: [
      t("notifications.common.hello", { name: found.firstName }),
      found.startsAt
        ? t("notifications.form.introAppointment", {
            business,
            title,
            date: fmt.date(found.startsAt),
          })
        : t("notifications.form.intro", { business, title }),
      t("notifications.form.how"),
    ],
    action: { label: t("notifications.form.open"), url },
    footer: tenantFooter(tenant),
  });
  return {
    kind: "email",
    to: [found.email],
    subject: t("notifications.form.subject", { business, title }),
    html,
    text,
    fromName: business,
    replyTo: tenant.email,
  };
}

// ─── Invitation d'un collaborateur ────────────────────────────────────────────

/**
 * Invitation d'un membre de l'équipe : envoyée à son adresse, seulement s'il a
 * toujours accès (la gérante a pu retirer l'accès avant l'envoi).
 */
async function renderCollaboratorInvite(
  tx: Transaction,
  row: MessageRow,
  tenant: TenantInfo,
  options: RenderOptions,
): Promise<Rendered> {
  const userId = (row.data as { userId?: string }).userId;
  if (!userId) return { kind: "skip", reason: "no_user" };
  const [found] = await tx
    .select({ email: users.email })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.tenantId, tenant.id),
        eq(memberships.role, "collaborator"),
      ),
    );
  if (!found) return { kind: "skip", reason: "no_access" };
  const locale = resolveLocale(row.locale);
  const t = await getTranslator(locale);
  const product = options.productName;
  const { html, text } = renderEmail({
    locale,
    brandName: product,
    title: t("notifications.collaborator.invite.title", { business: tenant.name }),
    paragraphs: [
      t("notifications.collaborator.invite.intro", { business: tenant.name, product }),
      t("notifications.collaborator.invite.login", { email: found.email }),
    ],
    action: {
      label: t("notifications.collaborator.invite.open"),
      url: `${options.appUrl}/${locale}/espace/${tenant.id}`,
    },
    footer: [tenant.name, t("notifications.common.managerFooter", { product })],
  });
  return {
    kind: "email",
    to: [found.email],
    subject: t("notifications.collaborator.invite.subject", { business: tenant.name, product }),
    html,
    text,
    fromName: product,
    replyTo: tenant.email,
  };
}

// ─── Messages aux gérantes ────────────────────────────────────────────────────

async function renderManager(
  tx: Transaction,
  row: MessageRow,
  template: MessageTemplate,
  tenant: TenantInfo,
  options: RenderOptions,
): Promise<Rendered> {
  const to = await managerEmails(tx, tenant.id, row);
  if (to.length === 0) return { kind: "skip", reason: "no_manager" };
  const locale = resolveLocale(tenant.defaultLocale);
  const t = await getTranslator(locale);
  const fmt = formatters(locale, tenant.timezone);
  const space = `${options.appUrl}/${locale}/espace/${tenant.id}`;
  const data = row.data as {
    refundedCents?: number;
    previousStartsAt?: string;
    date?: string;
    period?: string;
    used?: number;
    limit?: number;
  };
  const footer = [t("notifications.common.managerFooter", { product: options.productName })];
  if (template === "manager.daily_summary" || template === "manager.monthly_summary")
    footer.push(t("notifications.common.summaryFooter"));

  let subject: string;
  let title: string;
  let paragraphs: string[] = [];
  let details: { label: string; value: string }[] | undefined;
  let list: string[] | undefined;
  let action: { label: string; url: string };

  if (
    template === "manager.new_booking" ||
    template === "manager.cancelled" ||
    template === "manager.rescheduled"
  ) {
    if (!row.appointmentId) return { kind: "skip", reason: "no_appointment" };
    const info = await loadAppointment(tx, tenant.id, row.appointmentId, locale);
    if (!info) return { kind: "skip", reason: "no_appointment" };
    const a = info.appointment;
    const customer = customerName(info.customer);
    const when = fmt.when(t, a.startsAt);
    details = appointmentDetails(t, fmt, info);
    action = { label: t("notifications.common.openSpace"), url: `${space}/rendez-vous/${a.id}` };
    if (template === "manager.new_booking") {
      if (a.status !== "confirmed") return { kind: "skip", reason: "not_confirmed" };
      subject = t("notifications.manager.new_booking.subject", { customer, when });
      title = t("notifications.manager.new_booking.title");
      paragraphs = [t("notifications.manager.new_booking.intro", { customer })];
    } else if (template === "manager.cancelled") {
      subject = t("notifications.manager.cancelled.subject", { customer, when });
      title = t("notifications.manager.cancelled.title");
      const refunded = info.deposit?.refundedCents ?? 0;
      paragraphs = [
        t("notifications.manager.cancelled.intro", { customer, when }),
        ...(refunded > 0
          ? [t("notifications.manager.cancelled.refund", { amount: fmt.money(refunded, a.currency) })]
          : []),
      ];
    } else {
      const previous = data.previousStartsAt ? fmt.when(t, new Date(data.previousStartsAt)) : "";
      subject = t("notifications.manager.rescheduled.subject", { customer, when });
      title = t("notifications.manager.rescheduled.title");
      paragraphs = [t("notifications.manager.rescheduled.intro", { customer, previous })];
    }
  } else if (template === "manager.daily_summary") {
    const date = data.date;
    if (!date) return { kind: "skip", reason: "no_date" };
    const day = await dailyAgenda(tx, tenant.id, date, tenant.timezone, locale);
    if (day.length === 0) return { kind: "skip", reason: "empty_day" };
    subject = t("notifications.manager.daily_summary.subject", { count: day.length });
    title = t("notifications.manager.daily_summary.title");
    paragraphs = [t("notifications.manager.daily_summary.intro", { date: fmt.date(day[0].startsAt) })];
    list = day.map((item) =>
      t("notifications.manager.daily_summary.line", {
        time: fmt.time(item.startsAt),
        customer: item.customer,
        services: item.services.join(" + "),
        staff: item.staff,
      }),
    );
    action = { label: t("notifications.manager.daily_summary.open"), url: `${space}/agenda?date=${date}` };
  } else if (template === "manager.monthly_summary") {
    if (!data.period) return { kind: "skip", reason: "no_period" };
    const stats = await monthStats(tx, tenant.id, data.period, tenant.timezone, locale);
    const month = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(
      new Date(`${data.period}-15T12:00:00Z`),
    );
    subject = t("notifications.manager.monthly_summary.subject", { month });
    title = t("notifications.manager.monthly_summary.title", { month });
    details = [
      { label: t("notifications.manager.monthly_summary.appointments"), value: String(stats.appointments) },
      { label: t("notifications.manager.monthly_summary.online"), value: String(stats.online) },
      {
        label: t("notifications.manager.monthly_summary.revenue"),
        value: fmt.money(stats.revenueCents, tenant.currency),
      },
      { label: t("notifications.manager.monthly_summary.newCustomers"), value: String(stats.newCustomers) },
      { label: t("notifications.manager.monthly_summary.cancelled"), value: String(stats.cancelled) },
      { label: t("notifications.manager.monthly_summary.noShows"), value: String(stats.noShows) },
    ];
    if (stats.topServices.length > 0) {
      paragraphs = [t("notifications.manager.monthly_summary.top")];
      list = stats.topServices.map(([name, count]) => `${name} (${count})`);
    }
    action = { label: t("notifications.manager.monthly_summary.open"), url: `${space}/plus/statistiques` };
  } else if (template === "manager.basic_quota") {
    const used = data.used ?? 0;
    const limit = data.limit ?? 0;
    const reached = used >= limit;
    subject = reached
      ? t("notifications.manager.basic_quota.subjectReached")
      : t("notifications.manager.basic_quota.subjectAlmost");
    title = subject;
    paragraphs = [
      reached
        ? t("notifications.manager.basic_quota.reached", { limit })
        : t("notifications.manager.basic_quota.almost", { used, limit }),
      t("notifications.manager.basic_quota.upgrade"),
    ];
    action = { label: t("notifications.manager.basic_quota.open"), url: `${space}/plus/abonnement` };
  } else if (template === "manager.gift_card_sold") {
    const found = await loadGiftCard(tx, row);
    if (!found) return { kind: "skip", reason: "no_gift_card" };
    const amount = fmt.money(found.card.initialCents, found.card.currency);
    subject = t("notifications.manager.gift_card_sold.subject", { amount });
    title = t("notifications.manager.gift_card_sold.title");
    paragraphs = [
      t("notifications.manager.gift_card_sold.intro", { name: found.card.purchaserName, amount }),
    ];
    details = [
      { label: t("notifications.giftCard.codeEnd"), value: `•••• ${found.card.codeLast4}` },
      { label: t("notifications.giftCard.validity"), value: fmt.date(found.card.expiresAt) },
    ];
    action = { label: t("notifications.manager.gift_card_sold.open"), url: `${space}/plus/cartes-cadeaux` };
  } else if (template === "manager.shop_order") {
    const found = await loadOrderForMessage(tx, row);
    if (!found || found.order.status === "pending_payment" || found.order.status === "expired")
      return { kind: "skip", reason: "no_order" };
    const { order, items } = found;
    const money = (cents: number) => fmt.money(cents, order.currency);
    subject = t("notifications.manager.shop_order.subject", {
      reference: orderReference(order.id),
      amount: money(order.totalCents),
    });
    title = t("notifications.manager.shop_order.title");
    paragraphs = [
      t("notifications.manager.shop_order.intro", { name: order.customerName, mode: order.fulfillment }),
    ];
    list = orderLines(items, money);
    details = [
      { label: t("notifications.shop.reference"), value: orderReference(order.id) },
      ...deliveryDetailsOf(order, t, money),
      { label: t("notifications.shop.total"), value: money(order.totalCents) },
      ...(order.customerPhone
        ? [{ label: t("notifications.shop.phone"), value: formatPhone(order.customerPhone, tenant.country) }]
        : []),
      ...(order.note ? [{ label: t("notifications.shop.note"), value: order.note }] : []),
    ];
    action = { label: t("notifications.manager.shop_order.open"), url: `${space}/plus/commandes` };
  } else if (template === "manager.data_request") {
    const kind = (row.data as { kind?: string }).kind === "deletion" ? "deletion" : "export";
    const name = (row.data as { customerName?: string }).customerName ?? "";
    subject = t(`notifications.manager.data_request.subject_${kind}`, { customer: name });
    title = t(`notifications.manager.data_request.title_${kind}`);
    paragraphs = [
      t(`notifications.manager.data_request.intro_${kind}`, { customer: name }),
      t("notifications.manager.data_request.delay"),
    ];
    action = {
      label: t("notifications.manager.data_request.open"),
      url: `${space}/plus/donnees-clientes`,
    };
  } else if (template === "manager.request_status") {
    const info = row.data as { subject?: string; status?: string };
    const step = info.status === "done" ? "done" : info.status === "rejected" ? "rejected" : "in_progress";
    const request = info.subject ?? "";
    subject = t(`notifications.manager.request_status.subject_${step}`, { subject: request });
    title = t(`notifications.manager.request_status.title_${step}`);
    paragraphs = [t(`notifications.manager.request_status.intro_${step}`, { subject: request })];
    action = { label: t("notifications.manager.request_status.open"), url: `${space}/plus/demandes` };
  } else if (template === "manager.refund_failed") {
    const info = row.data as { amountCents?: number; currency?: string; kind?: string; customer?: string };
    const amount = fmt.money(info.amountCents ?? 0, info.currency ?? tenant.currency);
    const customer = info.customer || t("notifications.manager.refund_failed.unknownCustomer");
    subject = t("notifications.manager.refund_failed.subject", { amount });
    title = t("notifications.manager.refund_failed.title");
    paragraphs = [
      t("notifications.manager.refund_failed.intro", { amount, customer }),
      t("notifications.manager.refund_failed.what"),
    ];
    action =
      info.kind === "order"
        ? { label: t("notifications.manager.refund_failed.openOrder"), url: `${space}/plus/commandes` }
        : info.kind === "giftCard"
          ? {
              label: t("notifications.manager.refund_failed.openGiftCard"),
              url: `${space}/plus/cartes-cadeaux`,
            }
          : {
              label: t("notifications.manager.refund_failed.openDeposit"),
              url: row.appointmentId ? `${space}/rendez-vous/${row.appointmentId}` : `${space}/agenda`,
            };
  } else if (template === "manager.signature_completed" || template === "manager.signature_declined") {
    const requestId = (row.data as { requestId?: string }).requestId;
    const [found] = requestId
      ? await tx
          .select({ documentId: signatureRequests.documentId, title: documents.title })
          .from(signatureRequests)
          .innerJoin(documents, eq(documents.id, signatureRequests.documentId))
          .where(eq(signatureRequests.id, requestId))
      : [];
    if (!found) return { kind: "skip", reason: "no_request" };
    const signerId = (row.data as { signerId?: string }).signerId;
    const [signer] = signerId
      ? await tx
          .select({ name: signatureSigners.name, reason: signatureSigners.declineReason })
          .from(signatureSigners)
          .where(eq(signatureSigners.id, signerId))
      : [];
    const key = template === "manager.signature_completed" ? "completed" : "declined";
    subject = t(`notifications.manager.signature.${key}.subject`, { title: found.title });
    title = t(`notifications.manager.signature.${key}.title`);
    paragraphs =
      key === "completed"
        ? [t("notifications.manager.signature.completed.intro", { title: found.title })]
        : [
            t("notifications.manager.signature.declined.intro", {
              title: found.title,
              name: signer?.name ?? "",
            }),
            ...(signer?.reason
              ? [t("notifications.manager.signature.declined.reason", { reason: signer.reason })]
              : []),
          ];
    action = {
      label: t("notifications.manager.signature.open"),
      url: `${space}/documents/${found.documentId}`,
    };
  } else if (template === "manager.site_review") {
    subject = t("notifications.manager.site_review.subject");
    title = t("notifications.manager.site_review.title");
    paragraphs = [t("notifications.manager.site_review.intro"), t("notifications.manager.site_review.what")];
    action = { label: t("notifications.manager.site_review.open"), url: `${space}/mise-en-route` };
  } else if (template === "manager.stripe_invite") {
    const resume = (row.data as { state?: string }).state === "incomplete";
    subject = t("notifications.manager.stripe_invite.subject");
    title = t("notifications.manager.stripe_invite.title");
    paragraphs = [
      t(
        resume
          ? "notifications.manager.stripe_invite.introResume"
          : "notifications.manager.stripe_invite.intro",
      ),
      t("notifications.manager.stripe_invite.steps"),
      t("notifications.manager.stripe_invite.money"),
      t("notifications.manager.stripe_invite.login"),
    ];
    action = { label: t("notifications.manager.stripe_invite.open"), url: `${space}/plus/paiements` };
  } else if (template === "manager.weekly_summary") {
    const data = row.data as { monday?: string };
    if (!data.monday) return { kind: "skip", reason: "no_period" };
    const week = await weekStats(tx, tenant.id, row.businessId, data.monday, tenant.timezone);
    // Semaine sans rendez-vous : pas de notification.
    if (week.appointments === 0 && week.noShows === 0) return { kind: "skip", reason: "empty_week" };
    const trend =
      week.previousRevenueCents > 0
        ? Math.round(((week.revenueCents - week.previousRevenueCents) / week.previousRevenueCents) * 100)
        : null;
    subject = t("notifications.manager.weekly_summary.body", {
      appointments: week.appointments,
      revenue: fmt.money(week.revenueCents, tenant.currency),
      trend: trend === null ? "" : t("notifications.manager.weekly_summary.trend", { percent: trend }),
      noShows: week.noShows,
      newCustomers: week.newCustomers,
    });
    title = subject;
    paragraphs = [];
    action = { label: title, url: `${space}/plus/statistiques` };
  } else if (template === "manager.attendance_reminder") {
    const data = row.data as { date?: string; count?: number };
    subject = t("notifications.manager.attendance_reminder.body", { count: data.count ?? 0 });
    title = subject;
    paragraphs = [];
    action = {
      label: title,
      url: `${space}/agenda${data.date ? `?date=${data.date}` : ""}`,
    };
  } else if (template === "manager.push_test") {
    subject = t("notifications.manager.push_test.body");
    title = subject;
    paragraphs = [];
    action = { label: title, url: `${space}/notifications` };
  } else if (template === "manager.sms_quota") {
    const data = row.data as { level?: number; used?: number; limit?: number; resetsOn?: string };
    const reached = (data.level ?? 0) >= 100;
    const resetsOn = data.resetsOn ? fmt.date(new Date(`${data.resetsOn}T12:00:00Z`)) : "";
    subject = reached
      ? t("notifications.manager.sms_quota.subjectReached")
      : t("notifications.manager.sms_quota.subjectAlmost", { percent: data.level ?? 0 });
    title = subject;
    paragraphs = [
      reached
        ? t("notifications.manager.sms_quota.reached", { limit: data.limit ?? 0, date: resetsOn })
        : t("notifications.manager.sms_quota.almost", {
            used: data.used ?? 0,
            limit: data.limit ?? 0,
            date: resetsOn,
          }),
      t("notifications.manager.sms_quota.email"),
      t("notifications.manager.sms_quota.packs"),
    ];
    action = { label: t("notifications.manager.sms_quota.open"), url: `${space}/plus/abonnement` };
  } else if (template === "manager.usage_quota") {
    // Quota mensuel d'un outil (chatbot, WhatsApp, textes ou images générés).
    const data = row.data as {
      key?: string;
      level?: number;
      used?: number;
      limit?: number;
      resetsOn?: string;
    };
    const reached = (data.level ?? 0) >= 100;
    const resetsOn = data.resetsOn ? fmt.date(new Date(`${data.resetsOn}T12:00:00Z`)) : "";
    const tool = t(
      `notifications.manager.usage_quota.keys.${data.key ?? "aiTexts"}` as "notifications.manager.usage_quota.keys.aiTexts",
    );
    subject = reached
      ? t("notifications.manager.usage_quota.subjectReached", { tool })
      : t("notifications.manager.usage_quota.subjectAlmost", { tool, percent: data.level ?? 0 });
    title = subject;
    paragraphs = [
      t(reached ? "notifications.manager.usage_quota.reached" : "notifications.manager.usage_quota.almost", {
        used: data.used ?? 0,
        limit: data.limit ?? 0,
        date: resetsOn,
      }),
      t("notifications.manager.usage_quota.noCharge"),
    ];
    action = { label: t("notifications.manager.usage_quota.open"), url: `${space}/plus/abonnement` };
  } else if (template === "manager.payment_failed") {
    subject = t("notifications.manager.payment_failed.subject");
    title = t("notifications.manager.payment_failed.title");
    paragraphs = [
      t("notifications.manager.payment_failed.intro"),
      t("notifications.manager.payment_failed.action"),
    ];
    action = { label: t("notifications.manager.payment_failed.open"), url: `${space}/plus/abonnement` };
  } else if (template === "manager.price_change") {
    // Nouveau prix du pack : annoncé à l'avance, appliqué à la date prévue (fin d'engagement).
    const data = row.data as { planId?: string; priceCents?: number; interval?: string; changeAt?: string };
    const [plan] = data.planId ? await tx.select().from(plans).where(eq(plans.id, data.planId)) : [];
    subject = t("notifications.manager.price_change.subject");
    title = t("notifications.manager.price_change.title");
    paragraphs = [
      t("notifications.manager.price_change.intro", {
        plan: plan ? pickLocalized(plan.name, locale) : "",
        price: fmt.money(data.priceCents ?? 0, "EUR"),
        interval: data.interval === "year" ? "year" : "month",
        date: data.changeAt ? fmt.date(new Date(data.changeAt)) : "",
      }),
      t("notifications.manager.price_change.until"),
      t("notifications.manager.price_change.choice"),
    ];
    action = { label: t("notifications.manager.price_change.open"), url: `${space}/plus/abonnement` };
  } else if (template === "manager.subscription_ended") {
    const { reason, paused } = row.data as { reason?: string; paused?: boolean };
    const mode = { paused: paused ? "yes" : "no" };
    subject = t("notifications.manager.subscription_ended.subject", mode);
    title = t("notifications.manager.subscription_ended.title", mode);
    paragraphs = [
      reason === "unpaid"
        ? t("notifications.manager.subscription_ended.unpaid", mode)
        : t("notifications.manager.subscription_ended.requested", mode),
      t("notifications.manager.subscription_ended.back"),
    ];
    action = { label: t("notifications.manager.subscription_ended.open"), url: `${space}/plus/abonnement` };
  } else {
    return { kind: "skip", reason: "unknown_template" };
  }

  // Notification sur les téléphones : le nom de l'établissement, l'objet de l'e-mail, la même page.
  if (row.channel === "push") {
    const devices = await managerDevices(tx, tenant.id, row);
    if (devices.length === 0) return { kind: "skip", reason: "no_device" };
    return {
      kind: "push",
      devices,
      title: tenant.name,
      body: subject,
      url: action.url,
      tag: row.appointmentId ?? row.id,
    };
  }

  const { html, text } = renderEmail({
    locale,
    brandName: options.productName,
    title,
    paragraphs,
    details,
    list,
    action,
    footer: [tenant.name, ...footer],
  });
  return { kind: "email", to, subject, html, text, fromName: options.productName, replyTo: null };
}

// ─── Demande « Être rappelé » (commande en ligne fermée) ─────────────────────

async function renderCallback(tx: Transaction, row: MessageRow, options: RenderOptions): Promise<Rendered> {
  const admins = await tx.select({ email: users.email }).from(users).where(eq(users.isPlatformAdmin, true));
  if (admins.length === 0) return { kind: "skip", reason: "no_admin" };
  const data = row.data as {
    name?: string;
    businessName?: string;
    phone?: string;
    email?: string;
    planCode?: string;
    solution?: "booking" | "commerce" | "formation" | "";
    message?: string;
  };
  const locale = resolveLocale("fr");
  const t = await getTranslator(locale);
  const [plan] = data.planCode ? await tx.select().from(plans).where(eq(plans.code, data.planCode)) : [];
  const details = [
    { label: t("notifications.admin.callback_request.name"), value: data.name ?? "" },
    {
      label: t("notifications.admin.callback_request.phone"),
      value: formatPhone(data.phone) || data.phone || "",
    },
    ...(data.businessName
      ? [{ label: t("notifications.admin.callback_request.business"), value: data.businessName }]
      : []),
    ...(data.email ? [{ label: t("notifications.admin.callback_request.email"), value: data.email }] : []),
    ...(plan
      ? [{ label: t("notifications.admin.callback_request.plan"), value: pickLocalized(plan.name, locale) }]
      : []),
    ...(data.solution
      ? [
          {
            label: t("notifications.admin.callback_request.solution"),
            value: t(`home.solutions.items.${data.solution}.name`),
          },
        ]
      : []),
    ...(data.message
      ? [{ label: t("notifications.admin.callback_request.message"), value: data.message }]
      : []),
  ];
  const { html, text } = renderEmail({
    locale,
    brandName: options.productName,
    title: t("notifications.admin.callback_request.title"),
    paragraphs: [t("notifications.admin.callback_request.intro")],
    details,
    footer: [options.productName],
  });
  return {
    kind: "email",
    to: admins.map((admin) => admin.email),
    subject: t("notifications.admin.callback_request.subject", { name: data.name ?? "" }),
    html,
    text,
    fromName: options.productName,
    replyTo: data.email || null,
  };
}

// ─── Disque du serveur presque plein (à l'administratrice) ────────────────────

async function renderDiskAlert(tx: Transaction, row: MessageRow, options: RenderOptions): Promise<Rendered> {
  const admins = await tx.select({ email: users.email }).from(users).where(eq(users.isPlatformAdmin, true));
  if (admins.length === 0) return { kind: "skip", reason: "no_admin" };
  const data = row.data as { percent?: number; freeGb?: number };
  const locale = resolveLocale("fr");
  const t = await getTranslator(locale);
  const values = { percent: data.percent ?? 0, free: data.freeGb ?? 0 };
  const { html, text } = renderEmail({
    locale,
    brandName: options.productName,
    title: t("notifications.admin.disk_alert.title"),
    paragraphs: [
      t("notifications.admin.disk_alert.intro", values),
      t("notifications.admin.disk_alert.action"),
    ],
    footer: [options.productName],
  });
  return {
    kind: "email",
    to: admins.map((admin) => admin.email),
    subject: t("notifications.admin.disk_alert.subject", values),
    html,
    text,
    fromName: options.productName,
    replyTo: null,
  };
}

// ─── Forfait Brevo presque épuisé (à l'administratrice) ───────────────────────

/** Campagnes d'un établissement suspendues (plaintes ou adresses invalides) : alerte aux admins. */
async function renderCampaignSuspended(
  tx: Transaction,
  row: MessageRow,
  options: RenderOptions,
): Promise<Rendered> {
  const admins = await tx.select({ email: users.email }).from(users).where(eq(users.isPlatformAdmin, true));
  if (admins.length === 0) return { kind: "skip", reason: "no_admin" };
  if (!row.tenantId) return { kind: "skip", reason: "no_tenant" };
  const [tenant] = await tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, row.tenantId));
  if (!tenant) return { kind: "skip", reason: "no_tenant" };
  const data = row.data as { reason?: string; sent?: number; complaints?: number; bounces?: number };
  const locale = resolveLocale("fr");
  const t = await getTranslator(locale);
  const number = new Intl.NumberFormat(locale);
  const values = {
    name: tenant.name,
    reason: data.reason === "complaints" ? "complaints" : "bounces",
    sent: number.format(data.sent ?? 0),
    complaints: number.format(data.complaints ?? 0),
    bounces: number.format(data.bounces ?? 0),
  };
  const { html, text } = renderEmail({
    locale,
    brandName: options.productName,
    title: t("notifications.admin.campaign_suspended.title"),
    paragraphs: [
      t("notifications.admin.campaign_suspended.intro", values),
      t("notifications.admin.campaign_suspended.action"),
    ],
    action: {
      label: t("notifications.admin.campaign_suspended.open"),
      url: `${options.appUrl}/${locale}/admin/campagnes`,
    },
    footer: [options.productName],
  });
  return {
    kind: "email",
    to: admins.map((admin) => admin.email),
    subject: t("notifications.admin.campaign_suspended.subject", values),
    html,
    text,
    fromName: options.productName,
    replyTo: null,
  };
}

async function renderEmailQuota(tx: Transaction, row: MessageRow, options: RenderOptions): Promise<Rendered> {
  const admins = await tx.select({ email: users.email }).from(users).where(eq(users.isPlatformAdmin, true));
  if (admins.length === 0) return { kind: "skip", reason: "no_admin" };
  const data = row.data as { total?: number; plan?: number; percent?: number; campaigns?: number };
  const locale = resolveLocale("fr");
  const t = await getTranslator(locale);
  const number = new Intl.NumberFormat(locale);
  const values = {
    percent: data.percent ?? 0,
    total: number.format(data.total ?? 0),
    plan: number.format(data.plan ?? 0),
    campaigns: number.format(data.campaigns ?? 0),
  };
  const { html, text } = renderEmail({
    locale,
    brandName: options.productName,
    title: t("notifications.admin.email_quota.title"),
    paragraphs: [
      t("notifications.admin.email_quota.intro", values),
      t("notifications.admin.email_quota.action"),
    ],
    footer: [options.productName],
  });
  return {
    kind: "email",
    to: admins.map((admin) => admin.email),
    subject: t("notifications.admin.email_quota.subject", values),
    html,
    text,
    fromName: options.productName,
    replyTo: null,
  };
}

// ─── Mise en route : questionnaire reçu (à l'administratrice) ────────────────

async function renderSetupSubmitted(
  tx: Transaction,
  row: MessageRow,
  options: RenderOptions,
): Promise<Rendered> {
  if (!row.tenantId) return { kind: "skip", reason: "no_tenant" };
  const admins = await tx.select({ email: users.email }).from(users).where(eq(users.isPlatformAdmin, true));
  if (admins.length === 0) return { kind: "skip", reason: "no_admin" };
  const [site] = await tx
    .select({ name: tenants.name, answers: siteSetups.answers })
    .from(tenants)
    .innerJoin(siteSetups, eq(siteSetups.tenantId, tenants.id))
    .where(eq(tenants.id, row.tenantId));
  if (!site) return { kind: "skip", reason: "no_tenant" };
  const locale = resolveLocale("fr");
  const t = await getTranslator(locale);
  const details = (["activity", "domain"] as const)
    .filter((key) => site.answers[key])
    .map((key) => ({ label: t(`admin.tenant.setup.fields.${key}`), value: site.answers[key] ?? "" }));
  const { html, text } = renderEmail({
    locale,
    brandName: options.productName,
    title: t("notifications.admin.setup_submitted.title"),
    paragraphs: [t("notifications.admin.setup_submitted.intro", { name: site.name })],
    details,
    action: {
      label: t("notifications.admin.setup_submitted.open"),
      url: `${options.appUrl}/${locale}/admin/clients/${row.tenantId}`,
    },
    footer: [options.productName],
  });
  return {
    kind: "email",
    to: admins.map((admin) => admin.email),
    subject: t("notifications.admin.setup_submitted.subject", { name: site.name }),
    html,
    text,
    fromName: options.productName,
    replyTo: null,
  };
}

// ─── Commandes : au professionnel (avant son site) et à l'administratrice ────

async function renderAccount(
  tx: Transaction,
  row: MessageRow,
  template: MessageTemplate,
  options: RenderOptions,
): Promise<Rendered> {
  const orderId = (row.data as { orderId?: string }).orderId;
  if (!orderId) return { kind: "skip", reason: "no_order" };
  const [found] = await tx
    .select({ order: orders, plan: plans, email: users.email })
    .from(orders)
    .innerJoin(plans, eq(plans.id, orders.planId))
    .innerJoin(users, eq(users.id, orders.userId))
    .where(eq(orders.id, orderId));
  if (!found) return { kind: "skip", reason: "no_order" };
  const { order, plan } = found;
  const product = options.productName;

  if (template === "admin.new_order") {
    const admins = await tx.select({ email: users.email }).from(users).where(eq(users.isPlatformAdmin, true));
    if (admins.length === 0) return { kind: "skip", reason: "no_admin" };
    const locale = resolveLocale("fr");
    const t = await getTranslator(locale);
    const planName = pickLocalized(plan.name, locale);
    const { html, text } = renderEmail({
      locale,
      brandName: product,
      title: t("notifications.admin.new_order.title"),
      paragraphs: [
        order.paidAt ? t("notifications.admin.new_order.paid") : t("notifications.admin.new_order.review"),
      ],
      details: [
        { label: t("notifications.admin.new_order.business"), value: order.businessName },
        { label: t("notifications.admin.new_order.activity"), value: order.activity },
        { label: t("notifications.admin.new_order.phone"), value: formatPhone(order.phone) || order.phone },
        { label: t("notifications.admin.new_order.email"), value: found.email },
        ...(order.currentWebsite
          ? [{ label: t("notifications.admin.new_order.website"), value: order.currentWebsite }]
          : []),
      ],
      action: {
        label: t("notifications.admin.new_order.open"),
        url: `${options.appUrl}/${locale}/admin/commandes`,
      },
      footer: [product],
    });
    return {
      kind: "email",
      to: admins.map((admin) => admin.email),
      subject: t("notifications.admin.new_order.subject", { business: order.businessName, plan: planName }),
      html,
      text,
      fromName: product,
      replyTo: found.email,
    };
  }

  const locale = resolveLocale(row.locale);
  const t = await getTranslator(locale);
  const planName = pickLocalized(plan.name, locale);
  const space = `${options.appUrl}/${locale}/espace`;
  let subject: string;
  let title: string;
  let paragraphs: string[];
  let action: { label: string; url: string } | null = null;
  if (template === "account.order_received") {
    const days = Number(await getPlatformSetting(tx, "go_live_delay_days"));
    subject = t("notifications.account.order_received.subject", { product });
    title = t("notifications.account.order_received.title");
    paragraphs = [
      order.paidAt
        ? t("notifications.account.order_received.paid", { plan: planName })
        : t("notifications.account.order_received.review", { plan: planName }),
      t("notifications.account.order_received.next", { days }),
    ];
    action = { label: t("notifications.account.order_received.open"), url: space };
  } else if (template === "account.order_rejected") {
    subject = t("notifications.account.order_rejected.subject", { product });
    title = t("notifications.account.order_rejected.title");
    paragraphs = [
      t("notifications.account.order_rejected.intro", { business: order.businessName }),
      ...(order.rejectionReason
        ? [t("notifications.account.order_rejected.reason", { reason: order.rejectionReason })]
        : []),
      ...(order.paidAt ? [t("notifications.account.order_rejected.refund")] : []),
      t("notifications.account.order_rejected.contact"),
    ];
  } else if (template === "account.site_live") {
    const tenant = row.tenantId ? await loadTenant(tx, row.tenantId) : null;
    subject = t("notifications.account.site_live.subject");
    title = t("notifications.account.site_live.title");
    paragraphs = [
      t("notifications.account.site_live.intro", { business: tenant?.name ?? order.businessName }),
      t("notifications.account.site_live.space"),
    ];
    action = tenant?.siteUrl
      ? { label: t("notifications.account.site_live.site"), url: tenant.siteUrl }
      : null;
  } else {
    return { kind: "skip", reason: "unknown_template" };
  }
  const { html, text } = renderEmail({
    locale,
    brandName: product,
    title,
    paragraphs,
    action,
    // Site en ligne : l'espace de gestion en lien cliquable, sous le bouton « Voir mon site ».
    links:
      template === "account.site_live"
        ? [{ label: t("notifications.account.order_received.open"), url: space }]
        : undefined,
    footer: [product],
  });
  return { kind: "email", to: [found.email], subject, html, text, fromName: product, replyTo: null };
}

async function renderQuote(
  tx: Transaction,
  row: MessageRow,
  tenant: TenantInfo,
  options: RenderOptions,
): Promise<Rendered> {
  const data = row.data as { quoteId?: string; shareId?: string };
  if (!data.quoteId || !data.shareId) return { kind: "skip", reason: "no_quote" };
  const [found] = await tx
    .select({ quote: quotes, business: businesses.name, share: documentShares })
    .from(quotes)
    .innerJoin(businesses, eq(businesses.id, quotes.businessId))
    .innerJoin(documentShares, eq(documentShares.id, data.shareId))
    .where(eq(quotes.id, data.quoteId));
  if (!found || !found.quote.customerEmail) return { kind: "skip", reason: "no_quote" };
  if (found.share.revokedAt) return { kind: "skip", reason: "share_revoked" };
  const { quote } = found;
  const locale = resolveLocale(row.locale);
  const t = await getTranslator(locale);
  const fmt = formatters(locale, tenant.timezone);
  const business = found.business || tenant.name;
  const token = shareLinkToken({
    tenantId: tenant.id,
    businessId: quote.businessId,
    shareId: found.share.id,
  });
  const url = `${options.appUrl}/${locale}/partage/${token}`;
  const amount = formatMoney(quote.totalCents, tenant.currency, locale, { cents: true });
  const [year, month, day] = quote.validUntil.split("-").map(Number);
  const validUntil = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month - 1, day, 12)),
  );
  const { html, text } = renderEmail({
    locale,
    brandName: business,
    logoUrl: logoUrlOf(tenant, options),
    color: tenant.color,
    title: t("notifications.quote.title"),
    paragraphs: [
      t("notifications.common.hello", { name: quote.customerName }),
      t("notifications.quote.intro", { business, number: quote.number, amount, date: validUntil }),
      t("notifications.quote.agreement"),
      t("notifications.quote.until", { date: fmt.date(found.share.expiresAt) }),
    ],
    action: { label: t("notifications.quote.open"), url },
    footer: tenantFooter(tenant),
  });
  return {
    kind: "email",
    to: [quote.customerEmail!],
    subject: t("notifications.quote.subject", { business, number: quote.number }),
    html,
    text,
    fromName: business,
    replyTo: tenant.email,
  };
}
