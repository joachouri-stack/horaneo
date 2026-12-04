import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden, TextArea, TextField } from "@/components/admin/fields";
import { CustomerFields } from "@/components/manager/CustomerFields";
import { CustomerTimeline } from "@/components/manager/CustomerTimeline";
import { DASH_ICONS, DashIcon, panel } from "@/components/manager/DashboardWidgets";
import { ui } from "@/components/ui/styles";
import { Link } from "@/i18n/navigation";
import { managerPage } from "@/lib/manager/page";
import { formatBirthday } from "@/modules/customers/birthday";
import { consentHistory } from "@/modules/customers/consent";
import { getCustomer, possibleDuplicates } from "@/modules/customers/customers";
import { customerTimeline } from "@/modules/customers/timeline";
import { customerDocuments } from "@/modules/documents/documents";
import { loyaltyForManager } from "@/modules/loyalty/loyalty";
import { formatPhone } from "@/modules/phone";
import { recentNoShows } from "@/modules/agenda/queries";
import { NoShowWarning } from "@/components/manager/NoShowWarning";
import { capitalize } from "@/lib/text";
import { CUSTOMER_SEGMENTS } from "@/config/customers";
import { TEXT_LIMITS } from "@/config/text-limits";
import { canAccess } from "@/modules/team/access";
import { siteBookingUrl } from "@/modules/site/booking-url";
import {
  adjustLoyaltyAction,
  deleteCustomerAction,
  mergeCustomerAction,
  blockCustomerAction,
  saveCustomerAction,
  saveCustomerNoteAction,
  useLoyaltyRewardAction,
} from "../../actions";

/** Pictogrammes des coordonnées (traits, même style que le reste de l'espace). */
const ICON = {
  phone:
    "M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z",
  mail: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6",
  cake: "M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1M2 21h20M7 8v3M12 8v3M17 8v3M7 4h.01M12 4h.01M17 4h.01",
} as const;

function Icon({ d }: { d: string }) {
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-mist-50 text-ink-soft">
      <DashIcon d={d} className="h-[18px] w-[18px]" />
    </span>
  );
}

/** Couleur de l'état d'un rendez-vous dans l'historique. */
const STATUS_TONE: Record<string, string> = {
  confirmed: "bg-accent-soft text-accent-strong",
  pending_payment: "bg-[#fdf3e2] text-[#8a5212]",
  attended: "bg-success/15 text-success",
  no_show: "bg-danger-soft text-danger",
  cancelled: "bg-mist-50 text-ink/70",
};

/** Étiquettes du client (mêmes groupes que la liste). */
const CHIP_TONE = {
  loyal: "bg-accent-soft text-accent-strong",
  new: "bg-success/15 text-[#1e6b48]",
  inactive: "bg-[#fdf3e2] text-[#8a5212]",
} as const;

const APPOINTMENT_EVENTS = new Set<string>([
  "booked_online",
  "booked_manual",
  "attended",
  "no_show",
  "cancelled",
]);
const DAY_MS = 24 * 60 * 60 * 1000;

/** Fiche client : identité et contact, chiffres, historique, fidélité, modification et suppression. */
export default async function CustomerPage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/clientes/[customerId]">) {
  const page = await managerPage(params, "customers");
  const { customerId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(customerId)) notFound();
  const [t, tManager, tCommon] = await Promise.all([
    getTranslations("manager.customers"),
    getTranslations("manager"),
    getTranslations("common"),
  ]);
  const card = await page.db((tx) => getCustomer(tx, page.tenantId, customerId, page.locale));
  if (!card) notFound();
  const loyalty = await page.db((tx) => loyaltyForManager(tx, page.tenantId, customerId));
  // Suivi sous l'historique : messages envoyés et commandes (les rendez-vous, leurs réservations,
  // venues et annulations sont déjà dans l'historique juste au-dessus).
  const timeline = (await page.db((tx) => customerTimeline(tx, page.tenantId, customerId))).filter(
    (event) => !APPOINTMENT_EVENTS.has(event.kind),
  );
  const consentEvents = await page.db((tx) => consentHistory(tx, page.tenantId, customerId));
  const tLoyalty = await getTranslations("manager.loyalty");
  // Documents rattachés à la fiche : si le pack comprend la rubrique et que la personne y a accès.
  const showDocuments = Boolean(page.tenant.features.documents) && canAccess(page.space, "documents");
  const linkedDocuments = showDocuments
    ? await page.db((tx) => customerDocuments(tx, page.tenantId, customerId))
    : [];
  const tDocuments = await getTranslations("manager.documents");
  const { customer, history, stats } = card;
  // Client souvent absent ces derniers mois : avertissement sous son nom.
  const recentAbsences =
    (await page.db((tx) => recentNoShows(tx, page.tenantId, [customerId]))).get(customerId) ?? 0;
  const name = [customer.firstName, customer.lastName].filter(Boolean).join(" ");
  const tz = page.tenant.timezone;
  const dayOf = new Intl.DateTimeFormat(page.locale, { day: "numeric", timeZone: tz });
  const monthOf = new Intl.DateTimeFormat(page.locale, { month: "short", timeZone: tz });
  const appointmentDate = new Intl.DateTimeFormat(page.locale, {
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
    timeZone: tz,
  });
  const timelineFormat = {
    date: page.fmt.short,
    dateTime: (value: Date) => appointmentDate.format(value),
    money: page.fmt.money,
  };
  const sinceFormat = new Intl.DateTimeFormat(page.locale, { month: "long", year: "numeric", timeZone: tz });
  // Historique : rendez-vous à venir (le plus proche d'abord) et passés (le plus récent d'abord).
  const now = new Date();
  const upcoming = history
    .filter((item) => item.startsAt > now && ["confirmed", "pending_payment"].includes(item.status))
    .reverse();
  const past = history.filter((item) => !upcoming.includes(item));
  const initials = (customer.firstName.charAt(0) + (customer.lastName?.charAt(0) ?? "")).toUpperCase();
  // Suppression : la gérante seulement, et pas une fiche déjà effacée.
  const isOwner = canAccess(page.space, "owner") && !customer.anonymizedAt;
  // Fiches qui ressemblent à celle-ci (même téléphone, e-mail ou nom) : à fusionner.
  const duplicates = isOwner ? await page.db((tx) => possibleDuplicates(tx, page.tenantId, customer.id)) : [];
  // Groupes du client, avec les règles de la liste : fidèle, nouveau, à relancer.
  const { loyalVisits, newDays, inactiveDays } = CUSTOMER_SEGMENTS;
  const sinceLastVisit = stats.lastVisitAt ? now.getTime() - stats.lastVisitAt.getTime() : null;
  const toWinBack =
    stats.visits > 0 && sinceLastVisit !== null && sinceLastVisit > inactiveDays * DAY_MS && !upcoming.length;
  const chips = (Object.keys(CHIP_TONE) as (keyof typeof CHIP_TONE)[]).filter((key) =>
    key === "loyal"
      ? stats.visits >= loyalVisits
      : key === "new"
        ? now.getTime() - customer.createdAt.getTime() < newDays * DAY_MS && stats.visits < loyalVisits
        : toWinBack,
  );
  // À relancer : SMS déjà écrit, avec le lien de réservation (même texte que la liste).
  const bookingUrl =
    toWinBack && page.tenant.status === "active"
      ? await page.db((tx) => siteBookingUrl(tx, page.tenantId))
      : null;
  const winbackSms = t(bookingUrl ? "winback.sms" : "winback.smsNoLink", {
    name: customer.firstName,
    business: page.business.name,
    link: bookingUrl ?? "",
  });
  // Fidélité : compteur et bon en cours, en tête de fiche.
  const loyaltyCard =
    loyalty?.summary && (loyalty.summary.active || loyalty.summary.reward) ? loyalty.summary : null;
  const rewardName =
    loyaltyCard?.rewardLabel || (loyaltyCard?.rewardCents ? page.fmt.money(loyaltyCard.rewardCents) : null);
  /** Une ligne de l'historique (le prochain rendez-vous est mis en avant). */
  const row = (item: (typeof history)[number]) => (
    <li key={item.id}>
      <Link
        href={`${page.base}/rendez-vous/${item.id}`}
        className={`flex items-center gap-3 rounded-xl px-2 py-3 transition hover:bg-mist-50 ${item === upcoming[0] ? "bg-accent-soft/50" : ""}`}
      >
        <span className="flex w-12 shrink-0 flex-col items-center rounded-xl bg-accent-soft py-1.5 text-accent-strong">
          <span className="font-display text-lg font-semibold leading-none">
            {dayOf.format(item.startsAt)}
          </span>
          <span className="text-[0.75rem] uppercase">{monthOf.format(item.startsAt).replace(".", "")}</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-night">{item.services.join(" + ")}</span>
          <span className="block text-sm text-ink/70">
            {page.fmt.time(item.startsAt)} · {item.staffName}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block font-medium text-night tabular-nums">
            {page.fmt.money(item.totalCents, item.currency)}
          </span>
          <span
            className={`mt-0.5 inline-block rounded-full px-2 py-px text-[0.75rem] font-medium ${STATUS_TONE[item.status] ?? STATUS_TONE.cancelled}`}
          >
            {tManager(`status.${item.status}`)}
          </span>
        </span>
      </Link>
    </li>
  );
  const action =
    "inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl px-3 text-[0.95rem] font-semibold transition";
  const contactRow = "flex min-h-11 items-center gap-3 text-[0.95rem] text-night";

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
      {/* Carte du client : identité, contact, actions rapides, chiffres. */}
      <section aria-labelledby="client" className={`${panel} space-y-5 lg:sticky lg:top-6`}>
        <div className="flex items-center gap-4">
          <span
            aria-hidden="true"
            className="flex size-14 shrink-0 items-center justify-center rounded-full bg-[linear-gradient(135deg,var(--color-violet),var(--color-azure-dark))] font-display text-lg font-semibold text-white"
          >
            {initials}
          </span>
          <div className="min-w-0">
            <h1
              id="client"
              className="font-display text-[1.6rem] font-semibold leading-tight tracking-[-0.025em] text-night"
            >
              {customer.civility && (
                <span className="mr-1.5 font-normal text-ink-soft">
                  {t(`civility.short.${customer.civility}`)}
                </span>
              )}
              {name}
            </h1>
            {chips.length > 0 && (
              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                {chips.map((key) => (
                  <li
                    key={key}
                    className={`rounded-full px-2.5 py-0.5 text-[0.8125rem] font-medium ${CHIP_TONE[key]}`}
                  >
                    {t(`badge.${key}`)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        <NoShowWarning count={recentAbsences} />
        {/* Client bloqué : bien visible pour toute l'équipe. */}
        {customer.blockedAt && (
          <div role="status" className={ui.error}>
            <p className="font-semibold">{t("block.banner", { date: page.fmt.short(customer.blockedAt) })}</p>
            {customer.blockedReason && (
              <p className="mt-1">{t("block.bannerReason", { reason: customer.blockedReason })}</p>
            )}
          </div>
        )}
        <ul className="space-y-0.5">
          {customer.phone && (
            <li>
              <a href={`tel:${customer.phone}`} className={`${contactRow} hover:text-accent`}>
                <Icon d={ICON.phone} />
                {formatPhone(customer.phone)}
              </a>
            </li>
          )}
          {customer.email && (
            <li>
              <a href={`mailto:${customer.email}`} className={`${contactRow} min-w-0 hover:text-accent`}>
                <Icon d={ICON.mail} />
                <span className="truncate">{customer.email}</span>
              </a>
            </li>
          )}
          <li className={`${contactRow} text-ink/70`}>
            <Icon d={ICON.cake} />
            {customer.birthMonth && customer.birthDay
              ? t("birthdayOn", { date: formatBirthday(customer.birthMonth, customer.birthDay, page.locale) })
              : t("birthdayUnknown")}
          </li>
        </ul>
        {/* Les gestes du quotidien : appeler, écrire, lui donner rendez-vous. */}
        <div className="flex gap-2">
          {customer.phone ? (
            <>
              <a href={`tel:${customer.phone}`} className={`${action} bg-night text-white hover:bg-navy`}>
                {tManager("appointment.call")}
              </a>
              <a
                href={`sms:${customer.phone}`}
                className={`${action} border border-hairline bg-white text-night hover:border-accent-line hover:text-accent`}
              >
                {tManager("appointment.sms")}
              </a>
            </>
          ) : (
            customer.email && (
              <a
                href={`mailto:${customer.email}`}
                className={`${action} border border-hairline bg-white text-night hover:border-accent-line hover:text-accent`}
              >
                {tManager("appointment.email")}
              </a>
            )
          )}
          <Link
            href={`${page.base}/rendez-vous/nouveau?cliente=${customer.id}`}
            className={`${action} bg-brand text-white`}
          >
            <DashIcon d={DASH_ICONS.plus} className="h-5 w-5" />
            {t("bookShort")}
          </Link>
        </div>
        {/* Prochain rendez-vous, ou client à relancer avec un SMS déjà écrit. */}
        {upcoming[0] ? (
          <Link
            href={`${page.base}/rendez-vous/${upcoming[0].id}`}
            className="flex min-h-12 items-center gap-3 rounded-xl bg-accent-soft/60 px-4 py-2 text-[0.95rem] font-medium text-night transition hover:bg-accent-soft"
          >
            <DashIcon d={DASH_ICONS.calendar} className="h-5 w-5 shrink-0 text-accent" />
            {t("nextAppointment", { date: appointmentDate.format(upcoming[0].startsAt) })}
          </Link>
        ) : (
          toWinBack && (
            <div className="rounded-xl border border-[#f0d9b5] bg-[#fdf3e2]/60 p-4">
              <p className="font-semibold text-[#8a5212]">{t("winbackTitle")}</p>
              <p className="mt-0.5 text-sm text-ink/80">
                {t("winbackHint", { months: Math.max(1, Math.floor((sinceLastVisit ?? 0) / (30 * DAY_MS))) })}
              </p>
              {customer.phone && (
                <a
                  href={`sms:${customer.phone}?&body=${encodeURIComponent(winbackSms)}`}
                  className="mt-3 inline-flex min-h-11 items-center rounded-xl border border-[#f0d9b5] bg-white px-4 text-[0.9375rem] font-medium text-[#8a5212] transition hover:bg-[#fdf3e2]"
                >
                  {t("winbackSms")}
                </a>
              )}
            </div>
          )
        )}
        {/* Note toujours visible, modifiable sur place. */}
        <details className="group rounded-2xl bg-mist-50 p-4">
          <summary className="flex min-h-11 cursor-pointer list-none items-start justify-between gap-3 [&::-webkit-details-marker]:hidden">
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-night">{t("notes")}</span>
              <span
                className={`mt-0.5 block whitespace-pre-line group-open:hidden ${customer.notes ? "text-ink/80" : "text-sm text-ink-soft"}`}
              >
                {customer.notes || t("noteEmpty")}
              </span>
            </span>
            <span className="shrink-0 text-sm font-medium text-accent underline underline-offset-4 group-open:hidden">
              {customer.notes ? t("noteEdit") : t("noteAdd")}
            </span>
          </summary>
          <ActionForm
            action={saveCustomerNoteAction}
            submitLabel={tCommon("save")}
            successMessage={t("noteSaved")}
            className="mt-2 space-y-3"
          >
            <Hidden values={{ tenantId: page.tenantId, id: customer.id }} />
            <TextArea
              name="notes"
              label={t("notesHint")}
              defaultValue={customer.notes}
              rows={3}
              maxLength={TEXT_LIMITS.customerNotes}
            />
          </ActionForm>
        </details>
        <dl className="grid grid-cols-3 divide-x divide-hairline rounded-2xl bg-mist-50 py-3">
          {[
            { label: t("visitsStat", { count: stats.visits }), value: String(stats.visits) },
            { label: t("noShowsStat", { count: stats.noShows }), value: String(stats.noShows) },
            { label: t("spent"), value: page.fmt.money(stats.spentCents) },
          ].map((stat) => (
            <div key={stat.label} className="flex min-w-0 flex-col-reverse items-center px-1 text-center">
              <dt className="text-[0.8125rem] text-ink/70">{stat.label}</dt>
              <dd className="font-display text-lg font-semibold whitespace-nowrap text-night tabular-nums">
                {stat.value}
              </dd>
            </div>
          ))}
        </dl>
        <dl className="-mt-2 space-y-1 text-sm">
          {stats.toCheck > 0 && (
            <div className="flex justify-between gap-3">
              <dt className="text-ink-soft">{t("toCheck")}</dt>
              <dd className="font-medium text-warning-ink">{t("toCheckCount", { count: stats.toCheck })}</dd>
            </div>
          )}
          <div className="flex justify-between gap-3">
            <dt className="text-ink-soft">{t("lastVisit")}</dt>
            <dd className="font-medium text-night">
              {stats.lastVisitAt ? page.fmt.short(stats.lastVisitAt) : t("lastVisitNone")}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-ink-soft">{t("customerSince")}</dt>
            <dd className="font-medium text-night">{capitalize(sinceFormat.format(customer.createdAt))}</dd>
          </div>
        </dl>
        {/* Accord pour les offres (e-mail et SMS) et sa preuve : chaque accord, chaque retrait. */}
        <details className="group rounded-2xl border border-hairline p-4">
          <summary className="flex min-h-11 cursor-pointer list-none items-start justify-between gap-3 [&::-webkit-details-marker]:hidden">
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-night">{t("offers.title")}</span>
              <span className="mt-0.5 block text-sm text-ink/80">
                {customer.emailConsent && !customer.marketingOptOutAt
                  ? customer.consentAt
                    ? t("offers.granted", { date: page.fmt.short(customer.consentAt) })
                    : t("offers.grantedNoDate")
                  : customer.marketingOptOutAt
                    ? t("offers.optedOut", { date: page.fmt.short(customer.marketingOptOutAt) })
                    : t("offers.none")}
              </span>
            </span>
            <span className="shrink-0 text-sm font-medium text-accent underline underline-offset-4 group-open:hidden">
              {t("offers.history")}
            </span>
          </summary>
          <div className="mt-3 border-t border-hairline pt-3">
            <p className="text-[0.8125rem] text-ink-soft">{t("offers.historyHint")}</p>
            {consentEvents.length === 0 ? (
              <p className="mt-2 text-sm text-ink-soft">{t("offers.historyEmpty")}</p>
            ) : (
              <ol className="mt-2 space-y-2 text-sm">
                {consentEvents.map((event) => (
                  <li key={event.id} className="flex gap-2.5">
                    <span
                      aria-hidden="true"
                      className={`mt-1.5 size-2 shrink-0 rounded-full ${event.granted ? "bg-[#2f9e6b]" : "bg-ink-soft"}`}
                    />
                    <span className="min-w-0">
                      <span className="font-medium text-night">
                        {t(event.granted ? "offers.event.granted" : "offers.event.withdrawn")}
                      </span>{" "}
                      <span className="text-ink/80">{t(`offers.source.${event.source}`)}</span>
                      <span className="block text-[0.8125rem] text-ink-soft">
                        {page.fmt.short(event.createdAt)}
                      </span>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </details>
        {/* Fidélité : où en est le client, et son bon quand il l'a gagné. */}
        {loyaltyCard && (
          <section aria-labelledby="fidelite" className="space-y-3 rounded-2xl border border-hairline p-4">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="fidelite" className="font-semibold text-night">
                {tLoyalty("card")}
              </h2>
              {loyaltyCard.active && (
                <span className="text-sm font-medium text-night tabular-nums">
                  {tLoyalty("progress", { points: loyaltyCard.points, required: loyaltyCard.visitsRequired })}
                </span>
              )}
            </div>
            {loyaltyCard.active && (
              <>
                <div className="h-2.5 overflow-hidden rounded-full bg-navy/10">
                  <div
                    className="h-full rounded-full bg-brand"
                    style={{
                      width: `${Math.min(100, (loyaltyCard.points / loyaltyCard.visitsRequired) * 100)}%`,
                    }}
                  />
                </div>
                {!loyaltyCard.reward && loyaltyCard.remaining > 0 && (
                  <p className="text-sm text-ink/80">
                    {tLoyalty("remaining", { count: loyaltyCard.remaining })}
                    {rewardName && (
                      <span className="block text-ink-soft">
                        {tLoyalty("rewardIs", { label: rewardName })}
                      </span>
                    )}
                  </p>
                )}
              </>
            )}
            {loyaltyCard.reward && (
              <div className="space-y-2 rounded-xl border-2 border-dashed border-accent-line bg-accent-soft/40 p-3">
                <p className="font-semibold text-night">
                  {tLoyalty("reward", {
                    label: loyaltyCard.reward.label || page.fmt.money(loyaltyCard.reward.amountCents ?? 0),
                  })}
                </p>
                <p className="text-sm text-ink/70">
                  {tLoyalty("rewardValid", { date: page.fmt.short(loyaltyCard.reward.expiresAt) })}
                </p>
                <ActionForm
                  action={useLoyaltyRewardAction}
                  submitLabel={tLoyalty("useReward")}
                  confirm={tLoyalty("useRewardConfirm")}
                >
                  <Hidden values={{ tenantId: page.tenantId, rewardId: loyaltyCard.reward.id }} />
                </ActionForm>
              </div>
            )}
            {loyalty?.config.included && (
              <details className="group">
                <summary className="inline-flex min-h-11 cursor-pointer list-none items-center text-sm font-medium text-accent underline underline-offset-4 group-open:hidden [&::-webkit-details-marker]:hidden">
                  {tLoyalty("manage")}
                </summary>
                <ActionForm
                  action={adjustLoyaltyAction}
                  submitLabel={tLoyalty("adjustSubmit")}
                  resetOnSuccess
                  className="space-y-3"
                >
                  <Hidden values={{ tenantId: page.tenantId, customerId: customer.id }} />
                  <TextField name="points" type="number" label={tLoyalty("adjustPoints")} required />
                  <TextField name="reason" label={tLoyalty("adjustReason")} required />
                </ActionForm>
                {loyalty.history.length > 0 && (
                  <div className="mt-4">
                    <h3 className="mb-1 text-sm font-semibold text-night">{tLoyalty("history")}</h3>
                    <ul className="divide-y divide-hairline text-sm">
                      {loyalty.history.map((event) => (
                        <li key={event.id} className="flex justify-between gap-3 py-2">
                          <span>
                            {tLoyalty(`kinds.${event.kind}`)}
                            {event.reason && event.reason !== "expired" && ` — ${event.reason}`}
                            <span className="block text-ink/70">{page.fmt.short(event.createdAt)}</span>
                          </span>
                          <span className="font-semibold">
                            {event.points > 0 ? `+${event.points}` : event.points}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </details>
            )}
          </section>
        )}
      </section>

      <div className="min-w-0 space-y-6">
        <section aria-labelledby="historique" className={panel}>
          <h2 id="historique" className="mb-3 font-display text-[1.1rem] font-semibold text-night">
            {t("history")}
          </h2>
          {history.length === 0 ? (
            <p className="text-ink/70">{t("noHistory")}</p>
          ) : (
            <div className="space-y-5">
              {upcoming.length > 0 && (
                <div>
                  <h3 className="mb-1 text-[0.8125rem] font-medium uppercase tracking-[0.08em] text-ink-soft">
                    {t("upcomingTitle", { count: upcoming.length })}
                  </h3>
                  <ul className="-mx-2 divide-y divide-hairline">{upcoming.slice(0, 3).map(row)}</ul>
                  {upcoming.length > 3 && (
                    <details className="group">
                      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center px-1 text-sm font-medium text-accent group-open:hidden [&::-webkit-details-marker]:hidden">
                        {t("showAll", { count: upcoming.length })}
                      </summary>
                      <ul className="-mx-2 divide-y divide-hairline border-t border-hairline">
                        {upcoming.slice(3).map(row)}
                      </ul>
                    </details>
                  )}
                </div>
              )}
              {past.length > 0 && (
                <div>
                  <h3 className="mb-1 text-[0.8125rem] font-medium uppercase tracking-[0.08em] text-ink-soft">
                    {t("pastTitle")}
                  </h3>
                  <ul className="-mx-2 divide-y divide-hairline">{past.slice(0, 5).map(row)}</ul>
                  {past.length > 5 && (
                    <details className="group">
                      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center px-1 text-sm font-medium text-accent group-open:hidden [&::-webkit-details-marker]:hidden">
                        {t("showAll", { count: past.length })}
                      </summary>
                      <ul className="-mx-2 divide-y divide-hairline border-t border-hairline">
                        {past.slice(5).map(row)}
                      </ul>
                    </details>
                  )}
                </div>
              )}
            </div>
          )}
          {/* Tout le suivi (réservations, visites, messages envoyés), replié sous l'historique. */}
          {timeline.length > 0 && (
            <details className="group mt-4 border-t border-hairline pt-2">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 font-medium text-night [&::-webkit-details-marker]:hidden">
                {t("followUp", { count: timeline.length })}
                <span aria-hidden="true" className="text-ink-soft transition group-open:rotate-180">
                  ▾
                </span>
              </summary>
              <p className="mb-3 text-sm text-ink/70">{t("timeline.hint")}</p>
              <CustomerTimeline events={timeline} base={page.base} fmt={timelineFormat} />
            </details>
          )}
        </section>

        {showDocuments && (
          <section aria-labelledby="documents" className={panel}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 id="documents" className="font-display text-[1.1rem] font-semibold text-night">
                {tDocuments("customerSection.title")}
              </h2>
              <span className="flex flex-wrap gap-x-4">
                <Link
                  href={`${page.base}/documents/scanner?cliente=${customer.id}`}
                  className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-accent underline"
                >
                  {tDocuments("customerSection.scan")}
                </Link>
                <Link
                  href={`${page.base}/documents?cliente=${customer.id}#import`}
                  className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-accent underline"
                >
                  {tDocuments("customerSection.add")}
                </Link>
              </span>
            </div>
            {linkedDocuments.length === 0 ? (
              <p className="text-ink-soft">{tDocuments("customerSection.empty")}</p>
            ) : (
              <ul className="divide-y divide-hairline">
                {linkedDocuments.map((item) => (
                  <li key={item.id}>
                    <Link
                      href={`${page.base}/documents/${item.id}`}
                      className="flex min-h-12 items-center justify-between gap-3 py-2 hover:text-accent"
                    >
                      <span className="min-w-0 truncate font-medium text-night">{item.title}</span>
                      <span className="shrink-0 text-sm text-ink-soft">
                        {item.categoryName ? `${item.categoryName} · ` : ""}
                        {page.fmt.short(item.createdAt)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {/* Modifier la fiche : repliée, ouverte à la demande. */}
        <details className={`${panel} group`}>
          <summary className="-m-5 flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 p-5 font-display text-[1.1rem] font-semibold text-night sm:-m-6 sm:p-6 [&::-webkit-details-marker]:hidden">
            {t("edit")}
            <span aria-hidden="true" className="text-ink-soft transition group-open:rotate-180">
              ▾
            </span>
          </summary>
          <div className="mt-8">
            <ActionForm action={saveCustomerAction} submitLabel={tCommon("save")}>
              <Hidden values={{ tenantId: page.tenantId, id: customer.id }} />
              <CustomerFields customer={customer} withNotes={false} />
            </ActionForm>
          </div>
        </details>

        {/* Actions rares (fiche en double, suppression) : rangées sous « Plus d'actions », gérante seulement. */}
        {isOwner && (
          <details className={`${panel} group`}>
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 font-display text-[1.1rem] font-semibold text-night [&::-webkit-details-marker]:hidden">
              {t("moreActions")}
              <span aria-hidden="true" className="text-ink-soft transition group-open:rotate-180">
                ▾
              </span>
            </summary>
            <div className="mt-4 space-y-6">
              {duplicates.length > 0 && (
                <div>
                  <h2 className="font-semibold text-night">{t("merge.title")}</h2>
                  <p className="mt-1 text-sm text-ink/70">{t("merge.hint", { name })}</p>
                  <ActionForm
                    action={mergeCustomerAction}
                    submitLabel={t("merge.submit")}
                    confirm={t("merge.confirm", { name })}
                    successMessage={t("merge.done")}
                    variant="secondary"
                    className="mt-4 space-y-4"
                  >
                    <Hidden values={{ tenantId: page.tenantId, id: customer.id }} />
                    <fieldset className="space-y-2">
                      <legend className="sr-only">{t("merge.choose")}</legend>
                      {duplicates.map((other) => (
                        <label
                          key={other.id}
                          className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border-2 border-hairline px-4 py-3 has-[:checked]:border-night"
                        >
                          <input
                            type="radio"
                            name="removeId"
                            value={other.id}
                            required
                            className="h-5 w-5 shrink-0 accent-navy"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium text-night">
                              {[other.firstName, other.lastName].filter(Boolean).join(" ")}
                            </span>
                            <span className="block truncate text-sm text-ink/70">
                              {[other.phone ? formatPhone(other.phone) : null, other.email]
                                .filter(Boolean)
                                .join(" · ")}
                              {" · "}
                              {t("merge.createdOn", { date: page.fmt.short(other.createdAt) })}
                            </span>
                          </span>
                        </label>
                      ))}
                    </fieldset>
                  </ActionForm>
                </div>
              )}
              {customer.blockedAt ? (
                <div>
                  <h2 className="font-semibold text-night">{t("block.unblock")}</h2>
                  <ActionForm
                    action={blockCustomerAction}
                    submitLabel={t("block.unblock")}
                    successMessage={t("block.unblocked")}
                    variant="secondary"
                    className="mt-3"
                  >
                    <Hidden values={{ tenantId: page.tenantId, id: customer.id, blocked: "0" }} />
                  </ActionForm>
                </div>
              ) : (
                <div>
                  <h2 className="font-semibold text-night">{t("block.title")}</h2>
                  <p className="mb-3 mt-1 text-sm text-ink/70">{t("block.hint")}</p>
                  <ActionForm
                    action={blockCustomerAction}
                    submitLabel={t("block.submit")}
                    confirm={t("block.confirm", { name })}
                    successMessage={t("block.done")}
                    variant="dangerOutline"
                    className="space-y-3"
                  >
                    <Hidden values={{ tenantId: page.tenantId, id: customer.id, blocked: "1" }} />
                    <TextField
                      name="reason"
                      label={t("block.reason")}
                      placeholder={t("block.reasonPlaceholder")}
                    />
                  </ActionForm>
                </div>
              )}
              <div>
                <h2 className="font-semibold text-night">{t("delete")}</h2>
                <p className="mb-4 mt-1 text-sm text-ink/70">{t("deleteHint")}</p>
                <ActionForm
                  action={deleteCustomerAction}
                  submitLabel={t("delete")}
                  confirm={t("deleteConfirm", { name })}
                  variant="dangerOutline"
                >
                  <Hidden values={{ tenantId: page.tenantId, id: customer.id }} />
                </ActionForm>
              </div>
            </div>
          </details>
        )}
      </div>
    </div>
  );
}
