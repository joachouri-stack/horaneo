import { ActionRow } from "@/components/manager/ActionRow";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { CheckboxField, Hidden, SelectField, TextArea, TextField } from "@/components/admin/fields";
import { ui } from "@/components/ui/styles";
import { Link } from "@/i18n/navigation";
import { managerPage } from "@/lib/manager/page";
import { AddToCalendar } from "@/components/manager/AddToCalendar";
import { ConnectPhoneCalendar } from "@/components/manager/ConnectPhoneCalendar";
import { publicAppUrl } from "@/config/env";
import { calendarEventToken } from "@/lib/calendar/feed-token";
import { agendaStaffFilter, canAccess } from "@/modules/team/access";
import { isDeletable } from "@/modules/agenda/actions";
import { getAppointmentDetail, recentNoShows } from "@/modules/agenda/queries";
import { NoShowWarning } from "@/components/manager/NoShowWarning";
import { NO_SHOW_ALERT } from "@/config/customers";
import { loadBookingContext } from "@/modules/booking/availability";
import { utcToLocal } from "@/modules/booking/time";
import { customerMessagesOf } from "@/modules/messages/queue";
import { depositSummary } from "@/modules/payments/refunds";
import { invoiceFor } from "@/modules/documents/invoices";
import { activeTemplates, responsesOf } from "@/modules/documents/forms";
import { AppointmentForms } from "@/components/manager/documents/AppointmentForms";
import { formatPhone } from "@/modules/phone";
import {
  cancelAppointmentAction,
  cancelSeriesAction,
  deleteAppointmentAction,
  moveAppointmentAction,
  setAttendanceAction,
  updateNoteAction,
  updateTotalAction,
} from "../../actions";
import { capitalize } from "@/lib/text";

/** Un rendez-vous : contacter la cliente, venue/absente, déplacer, annuler. */
/** Couleur de l'étiquette de statut en haut de la fiche. */
const STATUS_BADGE: Record<string, string> = {
  confirmed: "bg-navy/10 text-night",
  pending_payment: "bg-[#fdf3e2] text-[#8a5212]",
  attended: "bg-success/15 text-[#1e6b48]",
  no_show: "bg-ink/10 text-ink/80",
  cancelled: "bg-danger-soft text-danger",
};

export default async function AppointmentPage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/rendez-vous/[appointmentId]">) {
  const page = await managerPage(params, "agenda");
  const { appointmentId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(appointmentId)) notFound();
  const [t, tCommon] = await Promise.all([getTranslations("manager"), getTranslations("common")]);
  const invoicing = Boolean(page.tenant.features.documentInvoicing) && canAccess(page.space, "documents");
  const quotes = Boolean(page.tenant.features.documentQuotes) && canAccess(page.space, "documents");
  const formsEnabled = Boolean(page.tenant.features.documentForms) && canAccess(page.space, "documents");
  const { item, staff, messages, invoice, forms } = await page.db(async (tx) => ({
    invoice: invoicing ? await invoiceFor(tx, page.tenantId, { appointmentId }) : null,
    forms: formsEnabled
      ? {
          templates: await activeTemplates(tx, page.tenantId),
          responses: await responsesOf(tx, page.tenantId, { appointmentId }),
        }
      : null,
    messages: await customerMessagesOf(tx, page.tenantId, appointmentId),
    item: await getAppointmentDetail(tx, page.tenantId, appointmentId, page.locale),
    staff: (await loadBookingContext(tx, page.tenantId)).staff,
  }));
  // Collaborateur limité à son agenda : les rendez-vous des autres membres n'existent pas pour lui.
  const ownStaff = agendaStaffFilter(page.space);
  if (!item || (ownStaff && item.staffId !== ownStaff)) notFound();
  // Acompte : réglé sur la première partie d'une réservation à plusieurs membres.
  const deposit = await page.db((tx) =>
    depositSummary(tx, page.tenantId, item.isLead ? item.id : (item.groupId ?? item.id)),
  );
  // Client souvent absent : avertissement à côté de son nom.
  const noShows =
    (await page.db((tx) => recentNoShows(tx, page.tenantId, [item.customerId]))).get(item.customerId) ?? 0;
  const askConfirmation =
    noShows >= NO_SHOW_ALERT.count && item.status === "confirmed" && item.startsAt > new Date();
  const tAlert = await getTranslations("manager.noShowAlert");
  const confirmDate = new Intl.DateTimeFormat(page.locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: page.tenant.timezone,
  });
  const staffChoices = ownStaff ? staff.filter((member) => member.id === ownStaff) : staff;
  const local = utcToLocal(item.startsAt, page.tenant.timezone);
  const active = item.status === "confirmed" || item.status === "pending_payment";
  // Rendez-vous répété : nombre de rendez-vous encore prévus après celui-ci.
  const followingInSeries = item.series.filter(
    (entry) =>
      entry.startsAt > item.startsAt && (entry.status === "confirmed" || entry.status === "pending_payment"),
  ).length;
  const hidden = { tenantId: page.tenantId, id: item.id };
  // « Google Agenda » : l'événement prérempli, à enregistrer en un clic.
  const icsDate = (date: Date) =>
    date
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}/, "");
  const calendarTitle = [item.customerName, item.services.join(" + ")].filter(Boolean).join(" · ");
  const calendarDetails = t("calendarFeed.ics.with", { name: item.staffName });
  const googleCalendarUrl = `https://calendar.google.com/calendar/render?${new URLSearchParams({
    action: "TEMPLATE",
    text: calendarTitle,
    dates: `${icsDate(item.startsAt)}/${icsDate(item.endsAt)}`,
    details: calendarDetails,
  }).toString()}`;
  // Lien signé (sans session) : il s'ouvre aussi hors de l'espace pro installé sur l'écran d'accueil.
  const eventIcsUrl = `${publicAppUrl()}/api/calendar/rdv/${calendarEventToken({
    tenantId: page.tenantId,
    businessId: page.businessId,
    appointmentId: item.id,
  })}.ics`;
  const big =
    "inline-flex min-h-14 flex-1 items-center justify-center rounded-[var(--radius-card)] px-4 font-semibold";

  return (
    <div className="space-y-6">
      <div>
        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink/70">
          {/* Statut bien visible : un rendez-vous annulé ne doit pas passer inaperçu. */}
          <span className={`rounded-full px-3 py-1 ${STATUS_BADGE[item.status] ?? "bg-navy/10 text-night"}`}>
            {t(`status.${item.status}`)}
          </span>
          <span className="font-normal">{t(`source.${item.source}`)}</span>
        </p>
        <h1 className="mt-2 font-display text-[1.75rem] font-semibold leading-tight tracking-[-0.025em] text-night">
          {capitalize(page.fmt.day(item.startsAt))}
        </h1>
        <p className="mt-1 text-lg text-ink/80">
          <span className="font-semibold text-night">
            {t("appointment.hours", { start: page.fmt.time(item.startsAt), end: page.fmt.time(item.endsAt) })}
          </span>
          {" · "}
          {t("appointment.with", { name: item.staffName })}
        </p>
        {/* Réservation à plusieurs collaboratrices : les autres rendez-vous de la même cliente. */}
        {item.linked.length > 0 && (
          <div className="mt-3 rounded-xl bg-mist-50 px-4 py-3 text-[0.9375rem]">
            <p className="font-semibold text-night">{t("appointment.linkedTitle")}</p>
            <ul className="mt-1 space-y-1">
              {item.linked.map((part) => (
                <li key={part.id}>
                  <Link
                    href={`${page.base}/rendez-vous/${part.id}`}
                    className="inline-flex min-h-11 items-center underline"
                  >
                    {t("appointment.linkedPart", {
                      name: part.staffName,
                      start: page.fmt.time(part.startsAt),
                      end: page.fmt.time(part.endsAt),
                    })}
                  </Link>
                </li>
              ))}
            </ul>
            {!item.isLead && <p className="mt-1 text-ink/70">{t("appointment.linkedTotal")}</p>}
          </div>
        )}
        {/* Rendez-vous répété : sa place dans la série, et les autres dates. */}
        {item.series.length > 1 && (
          <div className="mt-3 rounded-xl bg-mist-50 px-4 py-3 text-[0.9375rem]">
            <p className="font-semibold text-night">
              {t("appointment.seriesTitle", {
                position:
                  item.series.findIndex((entry) => entry.id === (item.isLead ? item.id : item.groupId)) + 1,
                total: item.series.length,
              })}
            </p>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {item.series.map((entry) => (
                <li key={entry.id}>
                  <Link
                    href={`${page.base}/rendez-vous/${entry.id}`}
                    aria-current={entry.id === item.id ? "page" : undefined}
                    className={`inline-flex min-h-9 items-center rounded-full border px-3 text-sm aria-[current=page]:border-navy aria-[current=page]:bg-navy aria-[current=page]:text-white ${
                      entry.status === "cancelled"
                        ? "border-hairline text-ink/50 line-through"
                        : "border-navy/15 text-night"
                    }`}
                  >
                    {page.fmt.short(entry.startsAt)}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Agenda du téléphone : ce rendez-vous tout de suite, ou tous automatiquement (lien d'abonnement). */}
      {active && item.endsAt > new Date() && (
        <div className="flex flex-wrap items-center gap-2">
          <AddToCalendar
            icsHref={eventIcsUrl}
            title={calendarTitle}
            description={calendarDetails}
            start={item.startsAt.getTime()}
            end={item.endsAt.getTime()}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-hairline bg-white px-4 text-[0.9375rem] font-medium text-night transition hover:border-accent-line"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="size-[18px] text-accent"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M12 13v5M9.5 15.5h5" />
            </svg>
            {t("appointment.addToCalendar")}
          </AddToCalendar>
          <a
            href={googleCalendarUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center rounded-full border border-hairline bg-white px-4 text-[0.9375rem] font-medium text-night transition hover:border-accent-line"
          >
            {t("appointment.addToGoogle")}
          </a>
          {canAccess(page.space, "owner") && (
            <ConnectPhoneCalendar
              tenantId={page.tenantId}
              settingsHref={`${page.base}/plus/agenda-telephone`}
              className="inline-flex min-h-11 items-center px-2 text-left text-sm font-medium text-ink-soft underline"
            >
              {t("appointment.calendarAuto")}
            </ConnectPhoneCalendar>
          )}
        </div>
      )}

      {/* Venue / absente : seulement une fois le rendez-vous commencé (un point de fidélité en dépend). */}
      {["confirmed", "attended", "no_show"].includes(item.status) && item.startsAt <= new Date() && (
        <div className="flex gap-3">
          {item.status !== "attended" && (
            <ActionForm
              action={setAttendanceAction}
              submitLabel={`✓ ${t("appointment.attended")}`}
              className="flex-1 [&>button]:w-full"
            >
              <Hidden values={{ ...hidden, status: "attended" }} />
            </ActionForm>
          )}
          {item.status !== "no_show" && (
            <ActionForm
              action={setAttendanceAction}
              submitLabel={t("appointment.noShow")}
              confirm={t("appointment.noShowConfirm")}
              variant="secondary"
              className="flex-1 [&>button]:w-full"
            >
              <Hidden values={{ ...hidden, status: "no_show" }} />
            </ActionForm>
          )}
          {(item.status === "attended" || item.status === "no_show") && (
            <ActionForm
              action={setAttendanceAction}
              submitLabel={t("appointment.undo")}
              variant="link"
              className="flex-1"
            >
              <Hidden values={{ ...hidden, status: "confirmed" }} />
            </ActionForm>
          )}
        </div>
      )}

      <section className={ui.card}>
        <h2 className="text-sm font-semibold uppercase text-ink/70">{t("appointment.customer")}</h2>
        <p className="mt-1 text-xl font-semibold text-night">
          {canAccess(page.space, "customers") ? (
            <Link
              href={`${page.base}/clientes/${item.customerId}`}
              className="inline-flex min-h-11 items-center underline decoration-navy/25 underline-offset-4"
            >
              {item.customerName}
            </Link>
          ) : (
            item.customerName
          )}
        </p>
        {item.customerPhone && <p className="text-ink/70">{formatPhone(item.customerPhone)}</p>}
        <NoShowWarning count={noShows} className="mt-3" />
        {/* Client souvent absent, rendez-vous à venir : SMS de confirmation déjà écrit. */}
        {askConfirmation && item.customerPhone && (
          <a
            href={`sms:${item.customerPhone}?&body=${encodeURIComponent(
              tAlert("confirmSms", {
                name: item.customerFirstName,
                date: confirmDate.format(item.startsAt),
                time: page.fmt.time(item.startsAt),
                business: page.business.name,
              }),
            )}`}
            className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#f0d9b5] bg-white px-4 text-[0.9375rem] font-medium text-[#8a5212] transition hover:bg-[#fdf3e2]"
          >
            {tAlert("confirmButton")}
          </a>
        )}
        {(item.customerPhone || item.customerEmail) && (
          <div className="mt-4 flex gap-2">
            {item.customerPhone && (
              <>
                <a
                  href={`tel:${item.customerPhone}`}
                  className={`${big} bg-brand text-white`}
                  aria-label={`${t("appointment.call")} ${formatPhone(item.customerPhone)}`}
                >
                  {t("appointment.call")}
                </a>
                <a
                  href={`sms:${item.customerPhone}`}
                  className={`${big} border border-hairline bg-white text-night`}
                >
                  {t("appointment.sms")}
                </a>
              </>
            )}
            {item.customerEmail && (
              <a
                href={`mailto:${item.customerEmail}`}
                className={`${big} border border-hairline bg-white text-night`}
              >
                {t("appointment.email")}
              </a>
            )}
          </div>
        )}

        <div className="mt-5 border-t border-hairline pt-4">
          <h2 className="text-sm font-semibold uppercase text-ink/70">{t("appointment.services")}</h2>
          <ul className="mt-1">
            {item.services.map((name, index) => (
              <li key={index} className="font-semibold">
                {name}
              </li>
            ))}
          </ul>
          {item.discountCents > 0 && (
            <p className="mt-2 text-ink/70">
              {t("appointment.discount", { amount: page.fmt.money(item.discountCents, item.currency) })}
            </p>
          )}
          <p className="mt-2 flex items-baseline justify-between gap-3">
            <span className="text-ink/70">{t("appointment.total")}</span>
            <strong className="text-xl text-night">{page.fmt.money(item.totalCents, item.currency)}</strong>
          </p>
          {/* Montant réellement réglé (geste commercial, prestation ajoutée…) : compte dans « Dépensé ». */}
          {/* Le montant d'une réservation à plusieurs membres se corrige sur sa première partie. */}
          {item.status !== "expired" && item.isLead && canAccess(page.space, "owner") && (
            <details className="mt-2">
              <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-accent underline underline-offset-4">
                {t("appointment.editTotal")}
              </summary>
              <ActionForm
                action={updateTotalAction}
                submitLabel={tCommon("save")}
                successMessage={t("appointment.totalSaved")}
                className="mt-2 space-y-3"
              >
                <Hidden values={hidden} />
                <TextField
                  name="total"
                  label={`${t("appointment.totalField")} (${page.fmt.currency})`}
                  hint={t("appointment.totalHint")}
                  defaultValue={(item.totalCents / 100).toFixed(2).replace(".", ",")}
                  inputMode="decimal"
                  required
                />
              </ActionForm>
            </details>
          )}
          {deposit && (
            <p className="mt-1">
              {deposit.status === "succeeded"
                ? t("appointment.depositPaid", {
                    amount: page.fmt.money(deposit.amountCents, deposit.currency),
                  })
                : t("appointment.depositWaiting", {
                    amount: page.fmt.money(deposit.amountCents, deposit.currency),
                  })}
              {deposit.refundedCents > 0 &&
                ` · ${t(
                  deposit.refundPending ? "appointment.depositRefundPending" : "appointment.depositRefunded",
                  {
                    amount: page.fmt.money(deposit.refundedCents, deposit.currency),
                  },
                )}`}
            </p>
          )}
          {invoicing && item.isLead && ["confirmed", "attended"].includes(item.status) && (
            <Link
              href={
                invoice
                  ? `${page.base}/documents/factures/${invoice.id}`
                  : `${page.base}/documents/factures/nouvelle?rdv=${item.id}`
              }
              className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-hairline bg-white px-4 font-medium text-night transition hover:border-accent-line hover:text-accent"
            >
              {invoice ? t("appointment.invoiceOpen", { number: invoice.number }) : t("appointment.invoice")}
            </Link>
          )}
          {quotes && item.isLead && item.status === "confirmed" && (
            <Link
              href={`${page.base}/documents/devis/nouveau?rdv=${item.id}`}
              className="mt-3 ml-2 inline-flex min-h-11 items-center gap-2 rounded-xl border border-hairline bg-white px-4 font-medium text-night transition hover:border-accent-line hover:text-accent"
            >
              {t("appointment.quote")}
            </Link>
          )}
          {item.customerNote && (
            <p className="mt-3 rounded bg-mist-50 p-3">
              <span className="block text-sm font-semibold text-ink/70">{t("appointment.customerNote")}</span>
              {item.customerNote}
            </p>
          )}
        </div>
      </section>

      {forms && (forms.responses.length > 0 || forms.templates.length > 0) && item.status !== "expired" && (
        <section className={ui.card} aria-labelledby="appointment-forms">
          <h2 id="appointment-forms" className="text-sm font-semibold uppercase text-ink/70">
            {t("appointment.forms")}
          </h2>
          {forms.responses.length > 0 && (
            <ul className="mt-2 space-y-1">
              {forms.responses.map((response) => (
                <li key={response.id} className="flex flex-wrap items-center justify-between gap-x-3">
                  <span className="font-semibold">{response.title}</span>
                  {response.documentId ? (
                    <Link
                      href={`${page.base}/documents/${response.documentId}`}
                      className="inline-flex min-h-11 items-center text-accent underline"
                    >
                      {t("appointment.formCompleted")}
                    </Link>
                  ) : (
                    <span className="text-ink/70">
                      {t(
                        response.status === "pending"
                          ? "appointment.formPending"
                          : "appointment.formCancelled",
                      )}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {forms.templates.length > 0 &&
            ["confirmed", "attended", "pending_payment"].includes(item.status) && (
              <div className="mt-3">
                <AppointmentForms
                  tenantId={page.tenantId}
                  appointmentId={item.id}
                  customerId={item.customerId}
                  hasEmail={Boolean(item.customerEmail)}
                  templates={forms.templates.map((template) => ({ id: template.id, title: template.title }))}
                />
              </div>
            )}
        </section>
      )}

      {/* Les autres actions, rangées dans une seule liste : une seule s'ouvre à la fois. */}
      <div className={`${ui.card} divide-y divide-hairline !p-0`}>
        <ActionRow
          group="appointment-actions"
          title={t("appointment.internalNoteShort")}
          hint={item.internalNote || t("appointment.internalNoteEmpty")}
        >
          <ActionForm
            action={updateNoteAction}
            submitLabel={tCommon("save")}
            variant="secondary"
            className="space-y-4"
          >
            <Hidden values={hidden} />
            <TextArea
              name="internalNote"
              label={t("appointment.internalNote")}
              defaultValue={item.internalNote}
              rows={2}
            />
          </ActionForm>
        </ActionRow>

        {messages.length > 0 && (
          <ActionRow
            group="appointment-actions"
            title={t("appointment.messagesCount", { count: messages.length })}
          >
            <ul className="divide-y divide-navy/10">
              {messages.map((message) => (
                <li key={message.id} className="flex flex-wrap justify-between gap-x-3 py-2">
                  <span>
                    {t(
                      `appointment.messageTemplate.${message.template.replace(".", "_")}` as "appointment.messages",
                    )}
                  </span>
                  <span className="text-ink/70">
                    {t(`appointment.messageStatus.${message.status}`)}
                    {message.sentAt &&
                      ` · ${page.fmt.short(message.sentAt)} ${page.fmt.time(message.sentAt)}`}
                  </span>
                </li>
              ))}
            </ul>
          </ActionRow>
        )}

        {item.status === "confirmed" && (
          <ActionRow group="appointment-actions" title={t("appointment.move")}>
            <ActionForm
              action={moveAppointmentAction}
              submitLabel={t("appointment.move")}
              className="space-y-4"
            >
              <Hidden values={hidden} />
              <div className="grid grid-cols-2 gap-3">
                <TextField
                  name="date"
                  type="date"
                  label={t("appointment.date")}
                  defaultValue={local.date}
                  required
                />
                <TextField
                  name="time"
                  type="time"
                  label={t("appointment.time")}
                  defaultValue={local.time}
                  required
                />
              </div>
              <SelectField
                name="staffId"
                label={t("appointment.staff")}
                defaultValue={item.staffId}
                // La personne du rendez-vous reste proposée même désactivée : sans elle, le
                // rendez-vous passerait sans le dire à la première personne de la liste.
                options={[
                  ...(staffChoices.some((member) => member.id === item.staffId)
                    ? []
                    : [{ value: item.staffId, label: item.staffName }]),
                  ...staffChoices.map((member) => ({ value: member.id, label: member.name })),
                ]}
              />
            </ActionForm>
          </ActionRow>
        )}

        {/* Rendez-vous déjà commencé : le pointer (venu ou absent), pas l'annuler. */}
        {active && item.startsAt > new Date() && (
          <ActionRow group="appointment-actions" title={t("appointment.cancel")} danger>
            <div className="space-y-6">
              {/* Rendez-vous répété : annuler aussi tous les suivants, d'un coup. */}
              {followingInSeries > 0 && (
                <ActionForm
                  action={cancelSeriesAction}
                  submitLabel={t("appointment.cancelSeries", { count: followingInSeries + 1 })}
                  variant="dangerOutline"
                  confirm={t("appointment.cancelSeriesConfirm", { count: followingInSeries + 1 })}
                  className="space-y-4"
                >
                  <Hidden values={hidden} />
                  <p className="text-sm text-ink/70">{t("appointment.cancelSeriesHint")}</p>
                </ActionForm>
              )}
              <ActionForm
                action={cancelAppointmentAction}
                submitLabel={t(followingInSeries > 0 ? "appointment.cancelOnlyThis" : "appointment.cancel")}
                variant="dangerOutline"
                confirm={t("appointment.cancelConfirm")}
                className="space-y-4"
              >
                <Hidden values={hidden} />
                <TextField name="reason" label={t("appointment.cancelReason")} />
                {deposit?.refundable && (
                  <div>
                    <CheckboxField
                      name="refund"
                      label={t("appointment.refund", {
                        amount: page.fmt.money(deposit.amountCents - deposit.refundedCents, deposit.currency),
                      })}
                    />
                    <p className="text-sm text-ink/70">{t("appointment.refundHint")}</p>
                  </div>
                )}
              </ActionForm>
            </div>
          </ActionRow>
        )}

        {/* Rendez-vous terminé ou passé : suppression définitive (saisie par erreur, essai). */}
        {isDeletable(item) && canAccess(page.space, "owner") && (
          <ActionRow group="appointment-actions" title={t("appointment.delete")} danger>
            <p className="mb-3 text-sm text-ink/70">{t("appointment.deleteHint")}</p>
            <ActionForm
              action={deleteAppointmentAction}
              submitLabel={t("appointment.delete")}
              submitIcon={<TrashIcon />}
              variant="dangerOutline"
              confirm={t("appointment.deleteConfirm")}
              className="space-y-3"
            >
              <Hidden values={hidden} />
            </ActionForm>
          </ActionRow>
        )}
      </div>
    </div>
  );
}

/** Corbeille (bouton de suppression). */
function TrashIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="size-[18px]"
    >
      <path d="M4 7h16M10 11v6M14 11v6M5.5 7l1 12a2 2 0 0 0 2 1.8h7a2 2 0 0 0 2-1.8l1-12M9 7V4.5h6V7" />
    </svg>
  );
}
