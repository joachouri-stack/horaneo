import { AppointmentLabel, ServiceLabel } from "@/components/manager/ServiceLabel";
import { Fragment, type ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { cookies } from "next/headers";
import { RememberAgendaMembers } from "@/components/manager/RememberAgendaMembers";
import { agendaMembersCookie } from "@/lib/manager/agenda-members";
import { AGENDA_ZOOM_COOKIE, AGENDA_ZOOMS, parseAgendaZoom } from "@/lib/manager/agenda-zoom";
import { AgendaZoom } from "@/components/manager/AgendaZoom";
import { MiniMonth } from "@/components/manager/MiniMonth";
import { and, eq, inArray } from "drizzle-orm";
import { DASH_ICONS, DashIcon } from "@/components/manager/DashboardWidgets";
import { DayTimeline, initials } from "@/components/manager/DayTimeline";
import { ScrollToHour } from "@/components/manager/ScrollToHour";
import { assets, openingHours, staffMembers, staffSchedules } from "@/db/schema";
import { storage } from "@/lib/storage";
import { Link } from "@/i18n/navigation";
import { NoShowBadge } from "@/components/manager/NoShowBadge";
import { NO_SHOW_ALERT } from "@/config/customers";
import { managerPage } from "@/lib/manager/page";
import { agendaStaffFilter, canAccess } from "@/modules/team/access";
import { layoutLanes } from "@/modules/agenda/lanes";
import {
  agendaBusyDays,
  dayRange,
  listAgenda,
  listTimeOff,
  searchAppointments,
  type AgendaAppointment,
} from "@/modules/agenda/queries";
import { loadBookingContext } from "@/modules/booking/availability";
import {
  addDays,
  addMonths,
  DATE_PATTERN,
  isoWeekday,
  timeToMinutes,
  utcToLocal,
} from "@/modules/booking/time";
import { clientTints } from "@/lib/agenda-tints";
import { AgendaDrag } from "@/components/manager/AgendaDrag";
import { AddToCalendar } from "@/components/manager/AddToCalendar";
import { ConnectPhoneCalendar } from "@/components/manager/ConnectPhoneCalendar";
import { publicAppUrl } from "@/config/env";
import { calendarEventToken } from "@/lib/calendar/feed-token";
import { capitalize } from "@/lib/text";
import { agendaReminders } from "@/modules/notes/notes";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden } from "@/components/admin/fields";
import { setNoteDoneAction } from "../plus/notes/actions";
import { calendarFeedState } from "@/modules/agenda/calendar-feed";

/** Initiales d'une prestation pour les cases étroites : « Massage relaxant » → « MR ». */
const SMALL_WORDS = new Set([
  "de",
  "du",
  "des",
  "la",
  "le",
  "les",
  "aux",
  "au",
  "et",
  "en",
  "sur",
  "à",
  "d",
  "l",
]);
function serviceInitials(name: string) {
  const words = name.split(/[\s'’-]+/).filter((word) => word && !SMALL_WORDS.has(word.toLowerCase()));
  return (words.length > 0 ? words : [name])
    .slice(0, 3)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");
}

/** Décalage (en % de la colonne) de chaque rendez-vous en cascade dans une colonne partagée. */
const CASCADE = 35;
const VIEW_PARAM = { day: "jour", week: "semaine", month: "mois" } as const;
const MONTH_PREVIEW = 3; // rendez-vous écrits dans une case du mois (écran large)
const DEFAULT_COLOR = "#3a4bb8";
/** Valeur du lien et du choix gardé : toute l'équipe. */
const ALL_MEMBERS = "tous";

/** Nombre de jours entre deux dates AAAA-MM-JJ. */
function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

type GridColumn = {
  key: string;
  header: ReactNode;
  appointments: AgendaAppointment[];
  timeOff: { id: string; kind: string; from: number; to: number; staffName: string | null }[];
  /** Plages fermées (minutes depuis minuit), grisées. */
  closed: { from: number; to: number }[];
  /** Créneaux vides cliquables : nouveau rendez-vous ce jour-là (et pour ce membre). */
  slot?: { date: string; staffId: string | null; staffName?: string };
  /**
   * Colonne partagée par plusieurs membres (semaine, toute l'équipe) : chaque rendez-vous dit
   * avec qui, et une absence est un fond hachuré derrière les rendez-vous (les autres membres
   * travaillent), pas une carte qui les recouvre.
   */
  shared?: boolean;
};

/** Coche (client venu). */
const CHECK_ICON = "M5 12l5 5L20 7";
const CROSS_ICON = "M6 6l12 12M18 6 6 18";
/** Triangle d'avertissement : client souvent absent. */
const WARNING_ICON = "M12 3 2 20h20zM12 10v4M12 17h.01";
/** Cliente absente : couleur adoucie (grisée), nom barré et croix rouge. */
const NO_SHOW_CLASS = "opacity-60 saturate-[.35] text-ink-soft!";
/** Icônes des indisponibilités (congé, créneau bloqué, fermeture). */
const TIME_OFF_ICONS: Record<string, string> = {
  leave: "M3 18h18M5 18c0-4 3-7 7-7s7 3 7 7M12 4v3M5.6 7.6l1.4 1.4M18.4 7.6 17 9",
  block: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM5.6 5.6l12.8 12.8",
  closure: "M4 21V8l8-5 8 5v13M9 21v-6h6v6",
};
/** Pause (tasse). */
const BREAK_ICON = "M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9ZM17 11h1.5a2.5 2.5 0 0 1 0 5H17M8 3v3M12 3v3";

/** Pas des créneaux cliquables de la frise (minutes). */

/**
 * Agenda : vue jour (une colonne par membre), semaine (sept colonnes sur
 * ordinateur, liste par jour sur téléphone) ou mois, filtrable par membre.
 */
export default async function AgendaPage({
  params,
  searchParams,
}: PageProps<"/[locale]/espace/[tenantId]/agenda">) {
  const page = await managerPage(params, "agenda");
  const query = await searchParams;
  const t = await getTranslations("manager.agenda");
  const tUnavailability = await getTranslations("manager.unavailability");
  const tz = page.tenant.timezone;
  const now = new Date();
  const today = utcToLocal(now, tz).date;
  const date = typeof query.date === "string" && DATE_PATTERN.test(query.date) ? query.date : today;
  const view = query.vue === "semaine" ? "week" : query.vue === "mois" ? "month" : "day";
  const searchText = typeof query.q === "string" ? query.q.trim().slice(0, 80) : "";
  // Téléphone : champ de recherche replié derrière une loupe (l'agenda arrive plus haut).
  const searchOpen = Boolean(searchText) || query.recherche === "1";
  // Collaborateur limité à son agenda : toujours son membre, quel que soit le lien.
  const ownStaff = agendaStaffFilter(page.space);
  // Membres affichés, choisis par la gérante (boutons à allumer ou éteindre) : lien
  // « ?membres=a,b », sinon le dernier choix gardé sur l'appareil, sinon toute l'équipe.
  // « ?membre=a » (un seul membre) reste accepté pour les anciens liens.
  const UUID = /^[0-9a-f-]{36}$/i;
  const cookieStore = await cookies();
  const savedMembers = cookieStore.get(agendaMembersCookie(page.tenantId))?.value;
  // Zoom des vues jour et semaine : taille d'un créneau cliquable et hauteur d'une heure.
  const zoom = parseAgendaZoom(cookieStore.get(AGENDA_ZOOM_COOKIE)?.value);
  const HOUR_HEIGHT = AGENDA_ZOOMS[zoom];
  const SLOT_MINUTES = zoom;
  const rawMembers =
    typeof query.membres === "string"
      ? query.membres
      : typeof query.membre === "string"
        ? query.membre
        : (savedMembers ?? "");
  const requested = [...new Set(rawMembers.split(",").filter((id) => UUID.test(id)))];
  // Collaborateur limité : la base ne renvoie que ses rendez-vous. Sinon tout, trié ensuite.
  const memberFilter = ownStaff;
  // La semaine commence le lundi. Le mois : semaines entières, du lundi avant le 1er au dimanche après le dernier jour.
  const monthFirst = addMonths(date, 0);
  const monthWeeks = Math.ceil(
    (isoWeekday(monthFirst) - 1 + daysBetween(monthFirst, addMonths(date, 1))) / 7,
  );
  const start =
    view === "week"
      ? addDays(date, 1 - isoWeekday(date))
      : view === "month"
        ? addDays(monthFirst, 1 - isoWeekday(monthFirst))
        : date;
  const days = view === "week" ? 7 : view === "month" ? monthWeeks * 7 : 1;
  const range = dayRange(start, tz, days);
  // Rappels de « Notes et rappels » sur la période affichée (le mois : ses seuls jours).
  const remindFrom = view === "month" ? monthFirst : start;
  const remindTo = view === "month" ? addDays(addMonths(date, 1), -1) : addDays(start, days - 1);
  // Petit calendrier du mois (ordinateur) : semaines entières du mois de la date affichée.
  const miniMonth = addMonths(date, 0);
  const miniStart = addDays(miniMonth, 1 - isoWeekday(miniMonth));

  const {
    appointments: loadedAppointments,
    timeOffList: loadedTimeOff,
    staff,
    hours,
    schedules,
    colors,
    photos,
    found,
    phoneCalendar,
    reminders,
    busyDays,
  } = await page.db(async (tx) => ({
    busyDays: await agendaBusyDays(tx, page.tenantId, {
      ...(({ start: from, end: to }) => ({ from, to }))(dayRange(miniStart, tz, 42)),
      timezone: tz,
      staffIds: memberFilter ? [memberFilter] : null,
    }),
    // Notes et rappels de la personne connectée (chacun ne voit que les siens).
    reminders: await agendaReminders(tx, page.tenantId, page.userId, {
      from: remindFrom,
      to: remindTo,
      today,
    }),
    // Agenda du téléphone pas encore relié : on le propose (gérante seulement).
    phoneCalendar: canAccess(page.space, "owner")
      ? (await calendarFeedState(tx, page.tenantId)).version > 0
      : true,
    appointments: await listAgenda(tx, page.tenantId, {
      from: range.start,
      to: range.end,
      staffId: memberFilter,
      locale: page.locale,
    }),
    timeOffList: await listTimeOff(tx, page.tenantId, range.start, range.end, memberFilter),
    staff: (await loadBookingContext(tx, page.tenantId)).staff,
    hours: await tx.select().from(openingHours).where(eq(openingHours.tenantId, page.tenantId)),
    // Horaires de travail de chaque membre (en-têtes et plages grisées de la vue Jour).
    schedules: await tx.select().from(staffSchedules).where(eq(staffSchedules.tenantId, page.tenantId)),
    // Couleur de chaque membre (en-têtes de colonnes et filtres).
    colors: new Map(
      (
        await tx
          .select({ id: staffMembers.id, color: staffMembers.color })
          .from(staffMembers)
          .where(eq(staffMembers.tenantId, page.tenantId))
      ).map((row) => [row.id, row.color]),
    ),
    // Photo de chaque membre (en-têtes de colonnes) : clé de stockage, s'il en a une.
    photos: await (async () => {
      const rows = await tx
        .select({ id: staffMembers.id, photoAssetId: staffMembers.photoAssetId })
        .from(staffMembers)
        .where(eq(staffMembers.tenantId, page.tenantId));
      const ids = rows.map((row) => row.photoAssetId).filter((id) => id !== null);
      const keys = ids.length
        ? await tx
            .select({ id: assets.id, storageKey: assets.storageKey })
            .from(assets)
            .where(
              and(eq(assets.tenantId, page.tenantId), eq(assets.status, "active"), inArray(assets.id, ids)),
            )
        : [];
      return new Map(
        rows.map((row) => [row.id, keys.find((key) => key.id === row.photoAssetId)?.storageKey ?? null]),
      );
    })(),
    // Barre « Trouver un rendez-vous » : résultats de la recherche.
    found: searchText
      ? await searchAppointments(tx, page.tenantId, {
          query: searchText,
          locale: page.locale,
          staffId: memberFilter,
          now,
        })
      : null,
  }));
  const store = storage();
  const photoOf = (id: string) => {
    const key = photos.get(id);
    return key ? store.publicUrl(key) : null;
  };
  /** Photo du membre (cerclée de sa couleur), ou ses initiales sur sa couleur. */
  const avatar = (member: { id: string; name: string; color: string | null }, size: string, dim = false) => {
    const url = photoOf(member.id);
    const color = member.color ?? DEFAULT_COLOR;
    return url ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt=""
        className={`${size} shrink-0 rounded-full object-cover ring-2 ${dim ? "opacity-40" : ""}`}
        style={{ ["--tw-ring-color" as string]: color }}
      />
    ) : (
      <span
        aria-hidden="true"
        className={`flex ${size} shrink-0 items-center justify-center rounded-full text-[0.8125rem] font-semibold text-white ${dim ? "opacity-40" : ""}`}
        style={{ backgroundColor: color }}
      >
        {initials(member.name)}
      </span>
    );
  };
  // Rendez-vous qui vient d'être ajouté (retour du formulaire) : confirmé en haut, et son membre
  // affiché même s'il ne fait pas partie des membres choisis.
  const added =
    typeof query.ajoute === "string"
      ? loadedAppointments.find((item) => item.id === query.ajoute)
      : undefined;
  // Série de rendez-vous répétés : combien ont été ajoutés, et les dates déjà prises.
  const seriesCount = typeof query.serie === "string" ? Number(query.serie) || 0 : 0;
  const skippedDates =
    typeof query.pris === "string"
      ? query.pris
          .split(",")
          .filter((day) => DATE_PATTERN.test(day))
          .slice(0, 26)
      : [];
  // Rendez-vous à plusieurs membres : chacun de ses membres est affiché.
  const addedStaff = added
    ? loadedAppointments
        .filter((item) => item.id === added.id || (added.groupId !== null && item.groupId === added.groupId))
        .map((item) => item.staffId)
    : [];
  // Membres choisis (parmi l'équipe active) ; aucun ou tous : toute l'équipe.
  const chosen = ownStaff
    ? []
    : [...requested, ...(requested.length > 0 ? addedStaff : [])].filter((id) =>
        staff.some((member) => member.id === id),
      );
  const selected = chosen.length > 0 && chosen.length < staff.length ? new Set(chosen) : null;
  const appointments = selected
    ? loadedAppointments.filter((item) => selected.has(item.staffId))
    : loadedAppointments;
  // Fond de chaque rendez-vous : une couleur par client (deux clients qui se suivent ne se confondent pas).
  const tints = clientTints(appointments);
  // Fermetures de l'établissement (sans membre) : toujours affichées.
  const timeOffList = selected
    ? loadedTimeOff.filter((off) => off.staffId === null || selected.has(off.staffId))
    : loadedTimeOff;
  const membersParam = selected ? [...selected].join(",") : ALL_MEMBERS;
  // Membres désactivés qui ont encore des rendez-vous sur la période : une colonne
  // pour eux aussi, sinon leurs rendez-vous disparaîtraient de la vue Jour.
  const inactive = [
    ...new Map(
      appointments
        .filter((item) => !staff.some((member) => member.id === item.staffId))
        .map((item) => [
          item.staffId,
          { id: item.staffId, name: item.staffName, color: item.staffColor, inactive: true },
        ]),
    ).values(),
  ];
  const allColumns = [
    ...staff.map((member) => ({
      id: member.id,
      name: member.name,
      color: colors.get(member.id) ?? null,
      inactive: false,
    })),
    ...inactive,
  ];
  const members = memberFilter
    ? allColumns.filter((member) => member.id === memberFilter)
    : selected
      ? allColumns.filter((member) => selected.has(member.id))
      : allColumns;

  const link = (changes: Record<string, string | null>) => {
    const next = { date, vue: VIEW_PARAM[view], membres: ownStaff ? null : membersParam, ...changes };
    const search = new URLSearchParams(
      Object.entries(next).filter((entry): entry is [string, string] => Boolean(entry[1])),
    );
    return `${page.base}/agenda?${search.toString()}`;
  };
  const step = view === "week" ? 7 : 1;
  const shift = (direction: 1 | -1) =>
    view === "month" ? addMonths(date, direction) : addDays(date, direction * step);
  const instant = (day: string) => dayRange(day, tz).start;
  const fmt = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(page.locale, { ...options, timeZone: tz });
  const weekEnd = addDays(start, 6);
  const title =
    view === "month"
      ? fmt({ month: "long", year: "numeric" }).format(instant(monthFirst))
      : view === "week"
        ? fmt({ day: "numeric", month: "long" }).formatRange(instant(start), instant(weekEnd))
        : page.fmt.day(instant(date));

  // Période affichée contient-elle aujourd'hui ? (sinon : bouton pour y revenir)
  const isCurrent =
    view === "month"
      ? today.slice(0, 7) === monthFirst.slice(0, 7)
      : view === "week"
        ? start <= today && today <= weekEnd
        : date === today;

  const iconButton =
    "flex size-11 items-center justify-center rounded-xl border border-hairline bg-white text-night transition hover:border-accent-line hover:text-accent";
  const segment =
    "flex min-h-11 items-center justify-center rounded-xl px-3.5 text-[0.9375rem] font-medium text-ink-soft transition hover:text-night aria-[current=page]:bg-white aria-[current=page]:text-night aria-[current=page]:shadow-[0_1px_3px_rgba(15,24,48,.12)]";

  // Agenda du téléphone pas encore relié : proposé discrètement, sous le calendrier (la journée d'abord).
  const phoneBanner = (
    <>
      {!phoneCalendar && (
        <ConnectPhoneCalendar
          tenantId={page.tenantId}
          settingsHref={`${page.base}/plus/agenda-telephone`}
          className="order-last flex w-full items-center gap-3 rounded-xl border border-hairline bg-white px-4 py-3 text-left text-[0.9375rem] transition hover:border-accent-line disabled:opacity-60"
        >
          <DashIcon
            d="M7 3h10a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2"
            className="h-5 w-5 shrink-0 text-accent"
          />
          <span className="min-w-0 flex-1">
            <span className="font-medium text-night">{t("phoneCalendar.title")}</span>{" "}
            <span className="text-ink-soft max-sm:hidden">{t("phoneCalendar.text")}</span>
          </span>
          <span className="shrink-0 rounded-full bg-brand px-4 py-2 text-sm font-semibold text-white">
            {t("phoneCalendar.connect")}
          </span>
        </ConnectPhoneCalendar>
      )}
    </>
  );

  // Jour, semaine ou mois : dans la ligne du haut sur téléphone, dans le bandeau sur ordinateur.
  const viewSwitch = (className: string) => (
    <div className={`rounded-2xl bg-[#eceff5] p-1 ${className}`}>
      {(["day", "week", "month"] as const).map((value) => (
        <Link
          key={value}
          href={link({ vue: VIEW_PARAM[value] })}
          aria-current={view === value ? "page" : undefined}
          className={segment}
        >
          {t(value)}
        </Link>
      ))}
    </div>
  );

  const header = (
    <div className="space-y-4">
      {added && (
        <p
          role="status"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-[#e8f6ef] px-4 py-3 font-medium text-success"
        >
          ✓ {seriesCount > 1 ? t("addedSeries", { count: seriesCount }) : t("added")}
          <Link href={`${page.base}/rendez-vous/${added.id}`} className="font-semibold underline">
            {t("addedView")}
          </Link>
          {/* Sur le téléphone : l'ajouter tout de suite à son agenda. */}
          <AddToCalendar
            icsHref={`${publicAppUrl()}/api/calendar/rdv/${calendarEventToken({
              tenantId: page.tenantId,
              businessId: page.businessId,
              appointmentId: added.id,
            })}.ics`}
            title={[added.customerName, added.services.join(" + ")].filter(Boolean).join(" · ")}
            description={added.staffName}
            start={added.startsAt.getTime()}
            end={added.endsAt.getTime()}
            className="font-semibold underline"
          >
            {t("addedToCalendar")}
          </AddToCalendar>
          {skippedDates.length > 0 && (
            <span className="block w-full text-[0.9375rem] font-normal text-ink">
              {t("addedSkipped", {
                dates: skippedDates
                  .map((day) =>
                    fmt({ weekday: "short", day: "numeric", month: "short" }).format(instant(day)),
                  )
                  .join(", "),
              })}
            </span>
          )}
        </p>
      )}
      {/* Téléphone : pas de ligne de titre (l'onglet du bas dit déjà « Agenda ») ; la recherche y
          apparaît seulement quand elle est ouverte. */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 ${searchOpen ? "" : "max-md:contents"}`}
      >
        <div className="min-w-0">
          <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night max-md:sr-only">
            {t("title")}
          </h1>
        </div>
        {/* Trouver un rendez-vous : par nom, téléphone ou e-mail du client. */}
        <form
          method="get"
          role="search"
          className={`order-last w-full gap-2 md:order-none md:ml-auto md:flex md:w-80 ${searchOpen ? "flex" : "hidden"}`}
        >
          <input type="hidden" name="date" value={date} />
          <input type="hidden" name="vue" value={VIEW_PARAM[view]} />
          {!ownStaff && <input type="hidden" name="membres" value={membersParam} />}
          <label htmlFor="agenda-search" className="sr-only">
            {t("searchLabel")}
          </label>
          <input
            id="agenda-search"
            name="q"
            type="search"
            defaultValue={searchText}
            placeholder={t("searchPlaceholder")}
            autoFocus={query.recherche === "1"}
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-hairline bg-white px-3.5 text-[0.9375rem] text-night placeholder:text-ink/60 focus:border-accent focus:outline-none"
          />
          <button type="submit" aria-label={t("searchLabel")} className={iconButton}>
            <DashIcon d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14M20 20l-4-4" className="h-5 w-5" />
          </button>
        </form>
        <Link
          href={`${page.base}/rendez-vous/nouveau?date=${date}`}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand px-4 text-[0.95rem] font-medium text-white shadow-[0_1px_2px_rgba(15,24,48,.08)] transition max-md:hidden sm:px-5"
        >
          <DashIcon d={DASH_ICONS.plus} className="h-5 w-5" />
          <span>{t("newAppointment")}</span>
        </Link>
      </div>
      {/* Notes et rappels : ceux de la période affichée (et en retard), bien en vue au-dessus de l'agenda. */}
      {reminders.length > 0 && (
        <section
          aria-labelledby="rappels-agenda"
          className="rounded-[var(--radius-card)] border border-[#f1d9b5] bg-[#fdf6ea] p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="rappels-agenda" className="flex items-center gap-2 font-semibold text-[#8a5212]">
              <DashIcon
                d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0"
                className="h-5 w-5"
              />
              {t("reminders.title", { count: reminders.length, view })}
            </h2>
            <Link
              href={`${page.base}/plus/notes`}
              className="inline-flex min-h-11 items-center text-sm font-medium text-[#8a5212] underline underline-offset-4"
            >
              {t("reminders.all")}
            </Link>
          </div>
          <ul className="mt-2 divide-y divide-[#f1d9b5]">
            {reminders.map((note) => {
              const late = note.remindOn! < today;
              const when = fmt({ weekday: "short", day: "numeric", month: "short" }).format(
                instant(note.remindOn!),
              );
              return (
                <li key={note.id} className="flex items-start gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-3 whitespace-pre-line break-words text-[0.9375rem] text-night">
                      {note.body}
                    </p>
                    {(late || note.remindOn !== today) && (
                      <p
                        className={`mt-0.5 text-xs font-semibold ${late ? "text-danger" : "text-[#8a5212]"}`}
                      >
                        {late ? t("reminders.late", { date: when }) : when}
                      </p>
                    )}
                  </div>
                  <ActionForm
                    action={setNoteDoneAction}
                    submitLabel={t("reminders.done")}
                    variant="secondary"
                    className=""
                  >
                    <Hidden values={{ tenantId: page.tenantId, noteId: note.id, done: "1" }} />
                  </ActionForm>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <div className="flex items-center gap-2 lg:hidden">
        {/* Téléphone : la loupe ouvre la recherche, à côté du choix de la vue. */}
        {!searchOpen && (
          <Link
            href={link({ recherche: "1" })}
            aria-label={t("searchLabel")}
            className={`${iconButton} shrink-0 md:hidden`}
          >
            <DashIcon d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14M20 20l-4-4" className="h-5 w-5" />
          </Link>
        )}
        {viewSwitch("grid min-w-0 flex-1 grid-cols-3 sm:ml-auto sm:flex sm:flex-none")}
      </div>
      {found && (
        <section
          aria-labelledby="agenda-results"
          className="rounded-2xl border border-hairline bg-white p-4 shadow-[0_1px_2px_rgba(15,24,48,.04)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="agenda-results" className="font-medium text-night">
              {t("searchResults", { count: found.length, query: searchText })}
            </h2>
            <Link href={link({})} className="text-sm font-medium text-accent underline">
              {t("searchClear")}
            </Link>
          </div>
          {found.length > 0 && (
            <ul className="mt-2 divide-y divide-hairline">
              {found.map((item) => (
                <li key={item.id}>
                  <Link
                    href={`${page.base}/rendez-vous/${item.id}`}
                    className="flex items-center gap-3 rounded-xl px-1 py-2.5 transition hover:bg-mist-50"
                  >
                    <span
                      aria-hidden="true"
                      className="h-9 w-1 shrink-0 rounded-full"
                      style={{ backgroundColor: item.staffColor ?? DEFAULT_COLOR }}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-medium text-night">{item.customerName}</span>
                        <NoShowBadge count={item.customerNoShows} />
                      </span>
                      <span className="block truncate text-sm text-ink-soft">
                        {item.services.join(" + ")} · {item.staffName}
                      </span>
                    </span>
                    <span className="shrink-0 text-right text-sm">
                      <span className="block text-night">{capitalize(page.fmt.day(item.startsAt))}</span>
                      <span className="block text-ink-soft tabular-nums">
                        {page.fmt.time(item.startsAt)} ·{" "}
                        {item.startsAt >= now ? t("searchUpcoming") : t("searchPast")}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {staff.length > 1 && !ownStaff && (
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
          {/* Dernier choix gardé sur cet appareil. */}
          <RememberAgendaMembers tenantId={page.tenantId} value={membersParam} />
          <Link
            href={link({ membres: ALL_MEMBERS })}
            aria-current={!selected ? "true" : undefined}
            className="flex min-h-11 shrink-0 items-center rounded-full border border-hairline bg-white px-4 text-[0.9375rem] font-medium text-night aria-[current=true]:border-night aria-[current=true]:bg-night aria-[current=true]:text-white"
          >
            {t("allStaff")}
          </Link>
          {/* Chaque membre s'allume ou s'éteint ; au moins un reste affiché. */}
          {staff.map((member) => {
            const shown = !selected || selected.has(member.id);
            const current = selected ? [...selected] : staff.map((item) => item.id);
            const next = shown ? current.filter((id) => id !== member.id) : [...current, member.id];
            const href =
              next.length === 0
                ? null
                : link({ membres: next.length === staff.length ? ALL_MEMBERS : next.join(",") });
            const chip = (
              <>
                {avatar(
                  { id: member.id, name: member.name, color: colors.get(member.id) ?? null },
                  "size-7",
                  !shown,
                )}
                {member.name}
                {/* État annoncé aux lecteurs d'écran (affiché ou masqué). */}
                <span className="sr-only"> · {shown ? t("memberShown") : t("memberHidden")}</span>
              </>
            );
            const chipClass = `flex min-h-11 shrink-0 items-center gap-2 rounded-full border py-1 pl-1.5 pr-4 text-[0.9375rem] font-medium ${
              shown
                ? "border-night bg-white text-night"
                : "border-hairline bg-white/60 text-ink/70 line-through"
            }`;
            return href ? (
              <Link key={member.id} href={href} className={chipClass}>
                {chip}
              </Link>
            ) : (
              <span key={member.id} aria-disabled="true" className={chipClass}>
                {chip}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );

  const dayOffOf = (day: string) =>
    timeOffList.filter(
      (off) =>
        utcToLocal(off.startsAt, tz).date <= day &&
        utcToLocal(new Date(off.endsAt.getTime() - 1), tz).date >= day,
    );
  const onDay = (day: string) => appointments.filter((item) => utcToLocal(item.startsAt, tz).date === day);

  /**
   * Bandeau clair en tête du calendrier (jour, semaine, mois) : période en grand, flèches
   * rondes au dégradé du logo, retour à aujourd'hui, nombre de rendez-vous.
   */
  const banner = (
    heading: ReactNode,
    count: number,
    rest: "rest" | "restDay" | "restWeek",
    extra?: ReactNode,
  ) => (
    <div className="relative px-4 pb-3 pt-4 text-night sm:px-6 sm:pt-5">
      {/* Très petit écran (moins de 360 px) : les boutons passent sous le titre au lieu de dépasser. */}
      <div className="relative flex flex-wrap items-center justify-between gap-x-3 gap-y-2 min-[360px]:flex-nowrap">
        <h2
          aria-live="polite"
          className="min-w-0 font-display text-[1.35rem] font-semibold leading-tight tracking-[-0.025em] text-night sm:text-[1.6rem] lg:text-[1.4rem]"
        >
          {heading}
        </h2>
        <div className="flex shrink-0 items-center gap-2">
          {/* Ordinateur : tout sur une ligne (vue, zoom, aujourd'hui, flèches). */}
          <div className="mr-2 hidden items-center gap-2 lg:flex">
            {viewSwitch("flex")}
            {view !== "month" && (
              <AgendaZoom
                value={zoom}
                label={t("zoom.label")}
                options={{ 15: t("zoom.m15"), 30: t("zoom.m30"), 60: t("zoom.m60") }}
              />
            )}
          </div>
          {!isCurrent && (
            <Link
              href={link({ date: today })}
              className="flex min-h-11 items-center rounded-full border border-accent-line bg-white px-3 text-sm font-medium text-accent transition hover:bg-accent-soft"
            >
              {t("isToday")}
            </Link>
          )}
          <Link
            href={link({ date: shift(-1) })}
            aria-label={t("previous")}
            className="flex size-11 items-center justify-center rounded-full bg-brand text-white shadow-[0_6px_14px_-8px_rgba(80,70,229,.8)]"
          >
            <DashIcon d="M15 6l-6 6 6 6" className="h-5 w-5" />
          </Link>
          <Link
            href={link({ date: shift(1) })}
            aria-label={t("next")}
            className="flex size-11 items-center justify-center rounded-full bg-brand text-white shadow-[0_6px_14px_-8px_rgba(80,70,229,.8)]"
          >
            <DashIcon d="M9 6l6 6-6 6" className="h-5 w-5" />
          </Link>
        </div>
      </div>
      <p className="relative mt-1 text-sm text-ink-soft">
        <strong className="font-semibold text-night">{t("monthStats.count", { count })}</strong>{" "}
        {t(`monthStats.${rest}`)}
      </p>
      {extra}
    </div>
  );
  const bannerCard =
    "hn-brand-frame overflow-hidden rounded-[1.6rem] shadow-[0_1px_2px_rgba(15,24,48,.05),0_14px_32px_-22px_rgba(80,70,229,.45)]";

  // Période surlignée dans le petit calendrier : le jour, la semaine ou le mois affiché.
  const shownFrom = view === "month" ? monthFirst : start;
  const shownTo = view === "month" ? addDays(addMonths(date, 1), -1) : addDays(start, days - 1);
  const weekdayInitial = fmt({ weekday: "narrow" });
  /**
   * Mise en page commune : petit calendrier du mois à gauche (grand écran), l'agenda à droite,
   * et un bouton rond « + » toujours à portée pour ajouter un rendez-vous.
   */
  const shell = (content: ReactNode) => (
    <div className="xl:grid xl:grid-cols-[16rem_minmax(0,1fr)] xl:items-start xl:gap-6">
      <aside className="hidden xl:sticky xl:top-6 xl:block">
        <MiniMonth
          month={miniMonth}
          today={today}
          from={shownFrom}
          to={shownTo}
          busy={busyDays}
          hrefOf={(day) => link({ date: day })}
          previousHref={link({ date: addMonths(date, -1) })}
          nextHref={link({ date: addMonths(date, 1) })}
          title={fmt({ month: "long", year: "numeric" }).format(instant(miniMonth))}
          weekdays={Array.from({ length: 7 }, (_, index) =>
            weekdayInitial.format(instant(addDays(miniStart, index))),
          )}
          labels={{
            region: t("miniCalendar.label"),
            previous: t("miniCalendar.previous"),
            next: t("miniCalendar.next"),
            busy: t("miniCalendar.busy"),
          }}
          dayLabel={(day) => page.fmt.day(instant(day))}
        />
      </aside>
      {content}
      <Link
        href={`${page.base}/rendez-vous/nouveau?date=${date}${ownStaff ? `&membre=${ownStaff}` : ""}`}
        aria-label={t("newAppointment")}
        title={t("newAppointment")}
        className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] right-4 z-30 flex size-14 items-center justify-center rounded-full bg-brand text-white shadow-[0_12px_28px_-10px_rgba(80,70,229,.85)] transition hover:brightness-110 active:scale-95 lg:bottom-8 lg:right-8"
      >
        <DashIcon d={DASH_ICONS.plus} className="h-7 w-7" />
      </Link>
    </div>
  );

  // ─── Mois : calendrier, une case par jour (le détail s'ouvre en vue jour) ──
  if (view === "month") {
    const gridDays = Array.from({ length: days }, (_, index) => addDays(start, index));
    const month = monthFirst.slice(0, 7);
    const openWeekdays = new Set(hours.map((range) => range.weekday));
    const weekdayName = fmt({ weekday: "short" });
    const weekdayNarrow = fmt({ weekday: "narrow" });
    const monthName = fmt({ month: "long" }).format(instant(monthFirst));
    const monthYear = fmt({ year: "numeric" }).format(instant(monthFirst));
    // Chiffres du mois affiché (rendez-vous du mois seulement, pas des jours voisins).
    const monthDays = gridDays.filter((day) => day.slice(0, 7) === month);
    const monthCount = monthDays.reduce((sum, day) => sum + onDay(day).length, 0);
    return shell(
      <div className="flex flex-col gap-5">
        {header}
        {phoneBanner}
        {/* Calendrier du mois : bandeau clair au cadre du dégradé du logo, cases arrondies. */}
        <div className={bannerCard}>
          {banner(
            <>
              <span>{capitalize(monthName)}</span> <span className="text-accent">{monthYear}</span>
            </>,
            monthCount,
            "rest",
            <div className="relative mt-4 grid grid-cols-7" aria-hidden="true">
              {gridDays.slice(0, 7).map((day) => (
                <p
                  key={day}
                  className="text-center text-[0.75rem] font-semibold uppercase tracking-[0.1em] text-ink-soft"
                >
                  <span className="sm:hidden">{weekdayNarrow.format(instant(day))}</span>
                  <span className="max-sm:hidden">{weekdayName.format(instant(day)).replace(".", "")}</span>
                </p>
              ))}
            </div>,
          )}
          <ul className="grid grid-cols-7 gap-1.5 p-2.5 sm:gap-2 sm:p-3">
            {gridDays.map((day) => {
              const dayAppointments = onDay(day);
              const dayOff = dayOffOf(day);
              const outside = day.slice(0, 7) !== month;
              const closed =
                dayAppointments.length === 0 &&
                (!openWeekdays.has(isoWeekday(day)) ||
                  dayOff.some((off) => off.staffId === null && off.kind === "closure"));
              const isToday = day === today;
              const label = `${page.fmt.day(instant(day))} · ${closed ? t("closedDay.short") : t("dayCount", { count: dayAppointments.length })}`;
              return (
                <li key={day} className={outside ? "opacity-25" : ""}>
                  <Link
                    href={link({ date: day, vue: "jour" })}
                    aria-label={label}
                    className={`flex h-full min-h-14 flex-col items-center justify-center gap-1 rounded-2xl p-1 transition sm:min-h-28 sm:items-stretch sm:justify-start sm:p-2 ${
                      isToday
                        ? "bg-[linear-gradient(135deg,var(--color-violet),var(--color-azure))] text-white shadow-[0_10px_20px_-8px_rgba(91,63,228,.7)]"
                        : dayAppointments.length > 0
                          ? "bg-accent-soft hover:brightness-[.97]"
                          : "hover:bg-mist-50"
                    }`}
                  >
                    <span
                      className={`text-center text-base tabular-nums sm:text-left ${
                        isToday
                          ? "font-semibold"
                          : closed
                            ? "font-medium text-[#b3b9c8]"
                            : "font-semibold text-night"
                      }`}
                    >
                      {Number(day.slice(8))}
                    </span>
                    {/* Téléphone : le nombre de rendez-vous dans une pastille au dégradé. */}
                    {dayAppointments.length > 0 && (
                      <span
                        aria-hidden="true"
                        className={`flex h-4 min-w-[1.125rem] items-center justify-center rounded-full px-1 text-[10px] font-semibold leading-none sm:hidden ${
                          isToday
                            ? "bg-white text-[#5b3fe4]"
                            : "bg-[linear-gradient(135deg,var(--color-violet),var(--color-azure))] text-white"
                        }`}
                      >
                        {dayAppointments.length}
                      </span>
                    )}
                    {/* Écran large : les premiers rendez-vous écrits, puis « +N autres ». */}
                    <span className="hidden space-y-1 sm:block" aria-hidden="true">
                      {/* Jour fermé (horaires ou fermeture) : écrit, pas seulement grisé. */}
                      {closed && !outside && dayOff.length === 0 && (
                        <span className="block text-[11px] text-[#b3b9c8]">{t("closedDay.short")}</span>
                      )}
                      {dayOff.slice(0, 1).map((off) => (
                        <span
                          key={off.id}
                          className="block truncate rounded-md bg-[#eceef4] px-1.5 py-0.5 text-[11px] text-ink-soft"
                        >
                          {t(`timeOff.${off.kind}`)}
                        </span>
                      ))}
                      {dayAppointments.slice(0, MONTH_PREVIEW).map((item) => (
                        <span
                          key={item.id}
                          className={`block truncate rounded-md border-l-[3px] px-1.5 py-0.5 text-[11px] leading-tight text-night shadow-[0_1px_2px_rgba(15,24,48,.06)] ${
                            item.status === "no_show" ? `${NO_SHOW_CLASS} line-through` : ""
                          }`}
                          style={{
                            borderLeftColor: item.staffColor ?? DEFAULT_COLOR,
                            backgroundColor: tints.get(item.id),
                          }}
                        >
                          <span className="font-semibold tabular-nums">{page.fmt.time(item.startsAt)}</span>{" "}
                          {item.customerName}
                        </span>
                      ))}
                      {dayAppointments.length > MONTH_PREVIEW && (
                        <span
                          className={`block px-1.5 text-[11px] font-medium ${isToday ? "text-white" : "text-accent"}`}
                        >
                          {t("more", { count: dayAppointments.length - MONTH_PREVIEW })}
                        </span>
                      )}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      </div>,
    );
  }

  // ─── Frise horaire commune aux vues jour et semaine ────────────────────────
  const minutesOf = (date: Date) => utcToLocal(date, tz).minutes;
  const hoursOf = (day: string) => hours.filter((range) => range.weekday === isoWeekday(day));
  const visibleDays = Array.from({ length: days }, (_, index) => addDays(start, index));
  const relevantHours = visibleDays.flatMap(hoursOf);
  const startMinute = Math.min(
    8 * 60,
    ...relevantHours.map((range) => timeToMinutes(range.opensAt)),
    ...appointments.map((item) => minutesOf(item.startsAt)),
  );
  const endMinute = Math.max(
    19 * 60,
    ...relevantHours.map((range) => timeToMinutes(range.closesAt)),
    ...appointments.map((item) => minutesOf(item.endsAt)),
  );
  const firstHour = Math.floor(startMinute / 60);
  const lastHour = Math.ceil(endMinute / 60);
  const top = (minutes: number) => ((minutes - firstHour * 60) / 60) * HOUR_HEIGHT;
  const height = (lastHour - firstHour) * HOUR_HEIGHT;
  const nowMinute = minutesOf(now);

  /** Plages de la frise en dehors de ces plages ouvertes, en minutes. */
  const gapsOutside = (ranges: { from: number; to: number }[]) => {
    const open = [...ranges].sort((a, b) => a.from - b.from);
    if (open.length === 0) return [{ from: firstHour * 60, to: lastHour * 60 }];
    const gaps: { from: number; to: number }[] = [];
    let cursor = firstHour * 60;
    for (const range of open) {
      if (range.from > cursor) gaps.push({ from: cursor, to: range.from });
      cursor = Math.max(cursor, range.to);
    }
    if (cursor < lastHour * 60) gaps.push({ from: cursor, to: lastHour * 60 });
    return gaps;
  };
  /** Plages hors horaires d'ouverture d'un jour (grisées), en minutes. */
  const closedOf = (day: string) =>
    gapsOutside(
      hoursOf(day).map((range) => ({
        from: timeToMinutes(range.opensAt),
        to: timeToMinutes(range.closesAt),
      })),
    );
  /**
   * Horaires de travail d'un membre ce jour-là (minutes), ou null s'il n'a aucun horaire
   * enregistré (rien n'est alors grisé ni affiché pour lui).
   */
  const workOf = (memberId: string, day: string) => {
    const own = schedules.filter((row) => row.staffId === memberId);
    if (own.length === 0) return null;
    return own
      .filter(
        (row) =>
          row.weekday === isoWeekday(day) &&
          (!row.validFrom || row.validFrom <= day) &&
          (!row.validUntil || day <= row.validUntil),
      )
      .map((row) => ({ from: timeToMinutes(row.startsAt), to: timeToMinutes(row.endsAt) }))
      .sort((a, b) => a.from - b.from);
  };
  /** Heure courte des en-têtes (colonnes étroites sur téléphone) : « 10h », « 10h30 ». */
  const clock = (minutes: number) =>
    `${Math.floor(minutes / 60)}h${minutes % 60 ? String(minutes % 60).padStart(2, "0") : ""}`;
  const timeOffOf = (day: string, memberId: string | null) => {
    const { start: dayStart, end: dayEnd } = dayRange(day, tz);
    return dayOffOf(day)
      .filter((off) => memberId === null || off.staffId === null || off.staffId === memberId)
      .map((off) => ({
        id: off.id,
        kind: off.kind,
        staffName: off.staffName ?? null,
        // Limitée aux heures affichées : une absence jusqu'à minuit ne dépasse pas de la grille.
        from: Math.max(firstHour * 60, off.startsAt <= dayStart ? firstHour * 60 : minutesOf(off.startsAt)),
        to: Math.min(lastHour * 60, off.endsAt >= dayEnd ? lastHour * 60 : minutesOf(off.endsAt)),
      }))
      .filter((off) => off.to > off.from);
  };

  /** Petites icônes d'état : acompte payé, client venu, paiement en attente, réservé en ligne. */
  const stateIcons = (item: AgendaAppointment) =>
    [
      item.status === "attended" && { key: "attended", d: CHECK_ICON, className: "text-success" },
      item.status === "no_show" && { key: "noShow", d: CROSS_ICON, className: "text-danger" },
      // Client souvent absent ces derniers mois (seuil dans la configuration).
      item.status === "confirmed" &&
        item.customerNoShows >= NO_SHOW_ALERT.count && {
          key: "oftenAbsent",
          d: WARNING_ICON,
          className: "text-[#b86a0e]",
        },
      item.status === "pending_payment" && {
        key: "pending",
        d: DASH_ICONS.clock,
        className: "text-warning",
      },
      item.depositCents > 0 &&
        (item.status === "confirmed" || item.status === "attended") && {
          key: "deposit",
          d: DASH_ICONS.euro,
          className: "text-success",
        },
      item.source === "online" && { key: "online", d: DASH_ICONS.globe, className: "text-ink-soft" },
    ].filter(
      (
        icon,
      ): icon is {
        key: "attended" | "noShow" | "oftenAbsent" | "pending" | "deposit" | "online";
        d: string;
        className: string;
      } => Boolean(icon),
    );

  /** Heure des repères de la frise (« 10 h » en français), selon la langue. */
  const hourLabel = (hour: number) =>
    new Intl.DateTimeFormat(page.locale, { hour: "numeric", timeZone: "UTC" })
      .format(Date.UTC(2000, 0, 1, hour))
      // « 8 h » plutôt que « 08 h ».
      .replace(/^0(?=\d)/, "");

  const grid = (
    columns: GridColumn[],
    options: {
      nowColumn: string | null;
      wide: boolean;
      /** Minute à montrer à l'arrivée (heure actuelle ou ouverture), si elle est hors de l'écran. */
      scrollTo?: number;
    },
  ) => (
    // Glisser un rendez-vous vers une autre heure ou un autre membre (souris, ou appui long au doigt).
    <AgendaDrag tenantId={page.tenantId} firstMinute={firstHour * 60} hourHeight={HOUR_HEIGHT}>
      <div className="overflow-clip rounded-[1.4rem] border border-hairline bg-white">
        {/*
        Seules les grilles larges (plusieurs membres, semaine) défilent, et seulement de côté :
        jamais un second défilement vertical dans la page.
      */}
        <div
          className={
            // « clip » (et non « hidden ») : les en-têtes des colonnes restent collés en haut de l'écran.
            // « relative » : les textes pour lecteurs d'écran restent dans la grille (page fixe sur téléphone).
            options.wide
              ? "relative overflow-x-auto overflow-y-hidden overscroll-x-contain"
              : "relative overflow-clip"
          }
        >
          <div className={`flex ${options.wide ? "min-w-fit" : "w-full"}`}>
            {/* Heures. */}
            <div
              className="sticky left-0 z-20 w-12 shrink-0 border-r border-hairline bg-white sm:w-14"
              aria-hidden="true"
            >
              <div
                className={`h-14 border-b border-hairline bg-white ${options.wide ? "" : "sticky top-0 z-30"}`}
              />
              <div className="relative" style={{ height }}>
                {Array.from({ length: lastHour - firstHour }, (_, index) => (
                  <Fragment key={index}>
                    <span
                      className="absolute right-2 -translate-y-1/2 text-[0.75rem] font-semibold text-ink-soft tabular-nums"
                      style={{ top: index * HOUR_HEIGHT + (index === 0 ? 8 : 0) }}
                    >
                      {hourLabel(firstHour + index)}
                    </span>
                    {/* Demi-heure, plus discrète : on situe un rendez-vous sans lire d'heure dedans. */}
                    <span
                      className="absolute right-2 -translate-y-1/2 text-[0.75rem] text-ink-soft/70 tabular-nums"
                      style={{ top: index * HOUR_HEIGHT + HOUR_HEIGHT / 2 }}
                    >
                      {clock((firstHour + index) * 60 + 30)}
                    </span>
                  </Fragment>
                ))}
              </div>
            </div>
            {columns.map((column) => {
              // Rendez-vous qui se chevauchent : côte à côte.
              const lanes = layoutLanes(column.appointments);
              return (
                <div
                  key={column.key}
                  className={`border-r border-hairline last:border-r-0 ${options.wide ? "w-44 shrink-0 sm:w-52 lg:min-w-40 lg:flex-1" : "min-w-0 flex-1"}`}
                >
                  <div
                    className={`flex h-14 items-center justify-center border-b border-hairline bg-white px-2 ${options.wide ? "" : "sticky top-0 z-30"}`}
                  >
                    {column.header}
                  </div>
                  <div
                    className="relative"
                    style={{ height }}
                    // Zone où l'on peut lâcher un rendez-vous déplacé.
                    data-drop-date={column.slot?.date}
                    data-drop-staff={column.slot?.staffId ?? ""}
                    data-drop-staff-name={column.slot?.staffName ?? ""}
                  >
                    {/* Pas pendant une recherche : les résultats sont en haut de la page. */}
                    {options.scrollTo !== undefined && !searchText && column.key === columns[0].key && (
                      <ScrollToHour top={Math.max(0, top(options.scrollTo))} />
                    )}
                    {/* Lignes des heures et demi-heures. */}
                    {Array.from({ length: lastHour - firstHour }, (_, index) => (
                      <div key={index} aria-hidden="true">
                        <div
                          className="absolute inset-x-0 border-t border-hairline"
                          style={{ top: index * HOUR_HEIGHT }}
                        />
                        <div
                          className="absolute inset-x-0 border-t border-dashed border-hairline/70"
                          style={{ top: index * HOUR_HEIGHT + HOUR_HEIGHT / 2 }}
                        />
                      </div>
                    ))}
                    {/*
                    Créneau vide : un clic ouvre un nouveau rendez-vous déjà rempli (jour, heure,
                    membre). Hors du parcours au clavier : le bouton « + » de la colonne suffit.
                  */}
                    {column.slot &&
                      Array.from({ length: ((lastHour - firstHour) * 60) / SLOT_MINUTES }, (_, index) => {
                        const from = firstHour * 60 + index * SLOT_MINUTES;
                        const to = from + SLOT_MINUTES;
                        const blocked = [...column.closed, ...column.timeOff].some(
                          (gap) => gap.from < to && gap.to > from,
                        );
                        // Déjà passé : pas de « + » (un rendez-vous dans le passé par un clic involontaire).
                        const past =
                          column.slot!.date < today || (column.slot!.date === today && to <= nowMinute);
                        if (blocked || past) return null;
                        const time = `${String(Math.floor(from / 60)).padStart(2, "0")}:${String(from % 60).padStart(2, "0")}`;
                        const search = new URLSearchParams({ date: column.slot!.date, heure: time });
                        if (column.slot!.staffId) search.set("membre", column.slot!.staffId);
                        return (
                          <Link
                            key={time}
                            href={`${page.base}/rendez-vous/nouveau?${search.toString()}`}
                            tabIndex={-1}
                            aria-label={t("addAt", { time })}
                            className="group absolute inset-x-0 flex items-start px-2 pt-0.5 text-[0.75rem] font-medium text-accent hover:bg-accent-soft/60"
                            style={{ top: top(from), height: top(to) - top(from) }}
                          >
                            <span aria-hidden="true" className="opacity-0 group-hover:opacity-100">
                              + {time}
                            </span>
                          </Link>
                        );
                      })}
                    {/* Hors horaires d'ouverture : grisé. */}
                    {column.closed.map((gap, index) => {
                      // Coupure au milieu de la journée (déjeuner…) : affichée comme une pause.
                      const isBreak =
                        gap.from > firstHour * 60 &&
                        gap.to < lastHour * 60 &&
                        top(gap.to) - top(gap.from) >= 22;
                      return (
                        <div
                          key={`${index}-${gap.from}-${gap.to}`}
                          className="absolute inset-x-0 overflow-hidden bg-gradient-to-b from-accent-soft/80 to-accent-soft/50"
                          style={{ top: top(gap.from), height: top(gap.to) - top(gap.from) }}
                        >
                          {isBreak && (
                            <span className="m-1.5 inline-flex max-w-[calc(100%-0.75rem)] items-center gap-1.5 rounded-full border border-accent-line bg-white px-2.5 py-0.5 text-[0.8125rem] font-semibold whitespace-nowrap text-accent-strong shadow-[0_1px_3px_rgba(15,24,48,.08)]">
                              <svg
                                aria-hidden="true"
                                viewBox="0 0 24 24"
                                className="size-3.5 shrink-0"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth={2}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                <path d={BREAK_ICON} />
                              </svg>
                              <span className="truncate">
                                {t("break")} · {clock(gap.from)}–{clock(gap.to)}
                              </span>
                            </span>
                          )}
                        </div>
                      );
                    })}
                    {column.shared &&
                      column.timeOff.map((off) => (
                        <Link
                          key={off.id}
                          href={`${page.base}/indisponibilites/${off.id}`}
                          title={`${t(`timeOff.${off.kind}` as "timeOff.leave")}${off.staffName ? ` · ${off.staffName}` : ""} · ${clock(off.from)}–${clock(off.to)}`}
                          className="absolute inset-x-0 z-[5] overflow-hidden border-y border-accent-line/60 bg-[repeating-linear-gradient(135deg,rgba(91,63,228,.07)_0_6px,transparent_6px_12px)] px-1.5 pt-0.5 text-[0.6875rem] leading-tight font-medium text-accent-strong hover:bg-accent-soft/60"
                          style={{
                            top: top(off.from),
                            height: Math.max(top(off.to) - top(off.from), 16),
                          }}
                        >
                          <span className="block truncate">
                            {t(`timeOff.${off.kind}` as "timeOff.leave")}
                            {off.staffName ? ` · ${off.staffName}` : ""}
                          </span>
                          {(off.from > firstHour * 60 || off.to < lastHour * 60) && (
                            <span className="block truncate tabular-nums">
                              {clock(off.from)}–{clock(off.to)}
                            </span>
                          )}
                        </Link>
                      ))}
                    {!column.shared &&
                      column.timeOff.map((off) => (
                        <Link
                          key={off.id}
                          href={`${page.base}/indisponibilites/${off.id}`}
                          className="absolute inset-x-1 z-[5] flex items-start gap-2 overflow-hidden rounded-xl border border-accent-line bg-gradient-to-br from-accent-soft via-accent-soft/70 to-white py-2 pr-2.5 pl-3.5 leading-tight shadow-[0_2px_8px_-2px_rgba(15,24,48,.12)] transition before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-gradient-to-b before:from-violet before:to-azure hover:shadow-[0_4px_14px_-4px_rgba(15,24,48,.2)]"
                          style={{
                            top: top(off.from) + 1,
                            height: Math.max(top(off.to) - top(off.from) - 2, 20),
                          }}
                        >
                          <span
                            aria-hidden="true"
                            className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-violet to-azure text-white shadow-[0_2px_6px_-1px_rgba(91,52,201,.45)]"
                          >
                            <svg
                              viewBox="0 0 24 24"
                              className="size-3.5"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth={2}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <path d={TIME_OFF_ICONS[off.kind] ?? TIME_OFF_ICONS.block} />
                            </svg>
                          </span>
                          <span className="min-w-0">
                            <span className="block truncate text-[0.8125rem] font-semibold text-night">
                              {t(`timeOff.${off.kind}` as "timeOff.leave")}
                            </span>
                            {/* Heures de l'absence, sauf si elle couvre toute la journée affichée. */}
                            {(off.from > firstHour * 60 || off.to < lastHour * 60) && (
                              <span className="block truncate text-[0.75rem] font-medium tabular-nums text-accent-strong">
                                {clock(off.from)}–{clock(off.to)}
                              </span>
                            )}
                          </span>
                        </Link>
                      ))}
                    {column.appointments.map((item) => {
                      const place = lanes.get(item.id) ?? { lane: 0, lanes: 1 };
                      const from = top(minutesOf(item.startsAt));
                      const size = Math.max(top(minutesOf(item.endsAt)) - from, 30);
                      // Case assez haute : la prestation passe en entier sur une deuxième ligne.
                      const tall = size >= 52;
                      const nameClass = `font-semibold ${place.lanes > 2 ? "text-[0.75rem]" : "text-[0.875rem]"} ${item.status === "no_show" ? `text-ink-soft ${place.lanes > 1 ? "" : "line-through"}` : "text-night"}`;
                      return (
                        <Link
                          key={item.id}
                          href={`${page.base}/rendez-vous/${item.id}`}
                          draggable={false}
                          title={
                            column.shared
                              ? [
                                  `${page.fmt.time(item.startsAt)}–${page.fmt.time(item.endsAt)}`,
                                  item.customerName,
                                  item.services.join(" + "),
                                  item.staffName,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")
                              : undefined
                          }
                          // Rendez-vous confirmé : on peut le faire glisser (heure, membre).
                          {...(item.status === "confirmed"
                            ? {
                                "data-drag-id": item.id,
                                "data-drag-staff": item.staffId,
                                "data-drag-name": item.customerName,
                                "data-drag-date": utcToLocal(item.startsAt, tz).date,
                                "data-drag-start": minutesOf(item.startsAt),
                                "data-drag-end": minutesOf(item.endsAt),
                              }
                            : {})}
                          className={`group/appt @container absolute z-10 overflow-hidden rounded-lg border-l-4 [-webkit-touch-callout:none] ${item.status === "confirmed" ? "cursor-grab active:cursor-grabbing" : ""} ${place.lanes > 2 && !column.shared ? "px-1" : "px-2"} ${column.shared && place.lane > 0 ? "z-[11] ring-1 ring-white" : ""} ${place.nested ? "z-[12] ring-2 ring-white" : ""} py-1 text-[0.8125rem] leading-tight shadow-[0_1px_2px_rgba(15,24,48,.06)] transition hover:z-20 hover:shadow-[0_8px_20px_-10px_rgba(15,24,48,.35)] ${
                            item.status === "no_show" ? NO_SHOW_CLASS : ""
                          }`}
                          style={{
                            top: from + 1,
                            height: size - 2,
                            // Colonne partagée : rendez-vous en cascade (le suivant décalé et par-dessus)
                            // plutôt qu'en bandes étroites : le nom du premier reste lisible en haut.
                            ...(column.shared
                              ? {
                                  left: `calc(${place.lane * CASCADE}% + 3px)`,
                                  width: `calc(${100 - place.lane * CASCADE}% - 6px)`,
                                }
                              : place.nested
                                ? // Pris pendant la pose d'un autre : décalé, par-dessus la pose.
                                  {
                                    left: `calc(${(place.lane / place.lanes) * 100}% + 16px)`,
                                    // 72 % : la bande « Pose » reste visible à droite.
                                    width: `calc(${(100 / place.lanes) * 0.72}% - 16px)`,
                                  }
                                : {
                                    left: `calc(${(place.lane / place.lanes) * 100}% + 3px)`,
                                    width: `calc(${100 / place.lanes}% - 6px)`,
                                  }),
                            borderLeftColor: item.staffColor ?? DEFAULT_COLOR,
                            backgroundColor: tints.get(item.id),
                          }}
                        >
                          {/* L'heure se lit dans la colonne de gauche : ici, le prénom d'abord. */}
                          <span className="sr-only">
                            {page.fmt.time(item.startsAt)} – {page.fmt.time(item.endsAt)} ·{" "}
                          </span>
                          {/* État du rendez-vous en un coup d'œil (lu aussi par les lecteurs d'écran) ;
                              colonne étroite (rendez-vous côte à côte) : seulement le prénom. */}
                          {place.lanes === 1 && stateIcons(item).length > 0 && (
                            <span className="float-right ml-1 flex shrink-0 items-center gap-0.5 pt-px">
                              {stateIcons(item).map((icon) => (
                                <span
                                  key={icon.key}
                                  title={t(`icons.${icon.key}`)}
                                  className={icon.className}
                                >
                                  <DashIcon d={icon.d} className="h-3.5 w-3.5" />
                                  <span className="sr-only">{t(`icons.${icon.key}`)}</span>
                                </span>
                              ))}
                            </span>
                          )}
                          {/* Prénom, puis la prestation : en entier dès qu'elle tient dans la place
                              restante, sinon en initiales (« MR » pour « Massage relaxant »). */}
                          {column.shared ? (
                            // Semaine, toute l'équipe : prénom en entier sur sa ligne, puis avec qui
                            // et la prestation écrite (jamais en sigles) ; le détail au survol.
                            <>
                              <span className={`block truncate ${nameClass}`}>
                                {place.lane > 0 ? item.customerName.split(/\s+/)[0] : item.customerName}
                              </span>
                              {size >= 34 && (
                                <span className="block truncate text-[0.75rem] text-ink-soft">
                                  <span className="font-semibold text-night/80">
                                    {item.staffName.split(/\s+/)[0]}
                                  </span>
                                  {item.services.length > 0 && ` · ${item.services.join(" + ")}`}
                                </span>
                              )}
                            </>
                          ) : item.services.length > 0 && !tall ? (
                            <AppointmentLabel
                              name={place.lanes > 1 ? item.customerName.split(/\s+/)[0] : item.customerName}
                              firstName={item.customerName.split(/\s+/)[0]}
                              service={item.services.join(" + ")}
                              initials={item.services.map(serviceInitials).join("+")}
                              nameClassName={nameClass}
                              serviceClassName="text-[0.8125rem] text-ink-soft"
                            />
                          ) : (
                            <span className={`block truncate ${nameClass}`}>
                              {place.lanes > 1 ? item.customerName.split(/\s+/)[0] : item.customerName}
                            </span>
                          )}
                          {!column.shared && item.services.length > 0 && tall && (
                            <ServiceLabel
                              full={item.services.join(" + ")}
                              initials={item.services.map(serviceInitials).join("+")}
                              className="text-[0.8125rem] text-ink-soft"
                            />
                          )}
                          {/* Temps de pose : bande hachurée, le membre est libre (une autre cliente peut
                              y être placée, par-dessus). */}
                          {item.gapStartsAt && item.gapEndsAt && (
                            <span
                              className="pointer-events-none absolute inset-x-0 flex items-start justify-end border-y border-dashed border-night/20 bg-[repeating-linear-gradient(135deg,rgba(255,255,255,.8)_0_6px,transparent_6px_12px)] pr-2 pt-0.5 text-[0.6875rem] font-semibold uppercase tracking-[0.06em] text-ink-soft"
                              style={{
                                top: top(minutesOf(item.gapStartsAt)) - from - 1,
                                height: top(minutesOf(item.gapEndsAt)) - top(minutesOf(item.gapStartsAt)),
                              }}
                            >
                              <span aria-hidden="true">{t("pose")}</span>
                              <span className="sr-only">
                                {t("poseFull", {
                                  from: page.fmt.time(item.gapStartsAt),
                                  to: page.fmt.time(item.gapEndsAt),
                                })}
                              </span>
                            </span>
                          )}
                          {/* Bas du rendez-vous : à tirer pour changer sa durée (poignée visible au
                              survol, toujours visible sur écran tactile). */}
                          {item.status === "confirmed" && (
                            <span
                              data-resize-handle
                              aria-hidden="true"
                              className="absolute inset-x-0 bottom-0 flex h-3 cursor-ns-resize items-end justify-center pb-0.5"
                            >
                              <span className="h-1 w-7 rounded-full bg-night/30 opacity-0 transition group-hover/appt:opacity-100 [@media(hover:none)]:opacity-60" />
                            </span>
                          )}
                        </Link>
                      );
                    })}
                    {/* Maintenant. */}
                    {(options.nowColumn === "*" || options.nowColumn === column.key) &&
                      nowMinute >= firstHour * 60 &&
                      nowMinute <= lastHour * 60 && (
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-0 z-30 border-t-2 border-[#6d3ae0]"
                          style={{ top: top(nowMinute) }}
                        >
                          <span className="absolute -left-1 -top-[5px] size-2 rounded-full bg-[#6d3ae0]" />
                        </div>
                      )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </AgendaDrag>
  );

  // ─── Semaine : sept colonnes sur ordinateur, liste par jour sur téléphone ──
  if (view === "week") {
    const weekdayShort = fmt({ weekday: "short" });
    const columns: GridColumn[] = visibleDays.map((day) => ({
      key: day,
      header: (
        <Link
          href={link({ date: day, vue: "jour" })}
          className="flex flex-col items-center leading-tight"
          aria-label={page.fmt.day(instant(day))}
        >
          <span className="text-[0.8125rem] uppercase tracking-[0.06em] text-ink-soft">
            {weekdayShort.format(instant(day)).replace(".", "")}
          </span>
          <span
            className={`mt-0.5 flex size-7 items-center justify-center rounded-full text-[0.9375rem] font-medium tabular-nums ${
              day === today ? "bg-accent text-white" : "text-night"
            }`}
          >
            {Number(day.slice(8))}
          </span>
        </Link>
      ),
      appointments: onDay(day),
      timeOff: timeOffOf(day, memberFilter),
      closed: closedOf(day),
      // Un seul membre affiché : le nouveau rendez-vous est pour lui.
      slot: { date: day, staffId: ownStaff ?? (selected?.size === 1 ? [...selected][0] : null) },
      shared: !ownStaff && selected?.size !== 1 && staff.length > 1,
    }));
    return shell(
      <div className="flex flex-col gap-5">
        {header}
        {phoneBanner}
        <div className={bannerCard}>
          {banner(
            <span>{capitalize(title)}</span>,
            visibleDays.reduce((sum, day) => sum + onDay(day).length, 0),
            "restWeek",
          )}
        </div>
        <div className="hidden lg:block">{grid(columns, { nowColumn: today, wide: false })}</div>
        {/*
          Téléphone et tablette : la semaine en liste, jour par jour (comme la vue « Planning »
          d'un agenda de téléphone) : lisible sans zoomer, un toucher ouvre le rendez-vous.
        */}
        <div className="space-y-3 lg:hidden">
          {visibleDays.map((day) => {
            const dayAppointments = onDay(day);
            const dayOff = dayOffOf(day);
            const closed = dayAppointments.length === 0 && hoursOf(day).length === 0;
            return (
              <section
                key={day}
                aria-label={page.fmt.day(instant(day))}
                className={`overflow-hidden rounded-[1.25rem] border bg-white ${
                  day === today ? "border-accent/40 ring-1 ring-accent/15" : "border-hairline"
                }`}
              >
                <Link
                  href={link({ date: day, vue: "jour" })}
                  className={`flex min-h-12 items-center justify-between gap-3 px-4 py-2 ${
                    day === today ? "bg-accent-soft/60" : "bg-mist-50"
                  }`}
                >
                  <span
                    className={`font-semibold first-letter:uppercase ${day === today ? "text-accent-strong" : "text-night"}`}
                  >
                    {fmt({ weekday: "long", day: "numeric", month: "long" }).format(instant(day))}
                  </span>
                  <span className="shrink-0 text-sm text-ink-soft">
                    {closed ? t("closed") : t("dayCount", { count: dayAppointments.length })}
                  </span>
                </Link>
                {(dayAppointments.length > 0 || dayOff.length > 0) && (
                  <ul className="divide-y divide-hairline">
                    {dayOff.map((off) => (
                      <li key={off.id}>
                        <Link
                          href={`${page.base}/indisponibilites/${off.id}`}
                          className="flex min-h-11 items-center gap-3 px-4 py-2 text-[0.9375rem] text-ink-soft hover:bg-mist-50"
                        >
                          <span aria-hidden="true" className="h-6 w-1 shrink-0 rounded-full bg-[#d5d9e2]" />
                          <span className="min-w-0 flex-1 truncate">
                            {t(`timeOff.${off.kind}`)}
                            {off.staffName ? ` · ${off.staffName}` : ""}
                          </span>
                          {/* Heures de l'absence ce jour-là (rien si elle couvre toute la journée). */}
                          {(utcToLocal(off.startsAt, tz).date === day ||
                            utcToLocal(new Date(off.endsAt.getTime() - 1), tz).date === day) && (
                            <span className="shrink-0 text-sm tabular-nums">
                              {utcToLocal(off.startsAt, tz).date === day ? page.fmt.time(off.startsAt) : ""}–
                              {utcToLocal(new Date(off.endsAt.getTime() - 1), tz).date === day
                                ? page.fmt.time(off.endsAt)
                                : ""}
                            </span>
                          )}
                        </Link>
                      </li>
                    ))}
                    {dayAppointments.map((item) => (
                      <li key={item.id}>
                        <Link
                          href={`${page.base}/rendez-vous/${item.id}`}
                          className={`flex min-h-14 items-center gap-3 px-4 py-2 transition hover:bg-mist-50 ${
                            item.status === "no_show" || item.status === "cancelled" ? "opacity-60" : ""
                          }`}
                        >
                          <span className="w-12 shrink-0 font-display font-semibold tabular-nums text-night">
                            {page.fmt.time(item.startsAt)}
                          </span>
                          <span
                            aria-hidden="true"
                            className="h-9 w-1 shrink-0 rounded-full"
                            style={{ backgroundColor: item.staffColor ?? DEFAULT_COLOR }}
                          />
                          <span className="min-w-0 flex-1">
                            <span
                              className={`flex min-w-0 items-center gap-2 font-medium text-night ${
                                item.status === "no_show" ? "line-through" : ""
                              }`}
                            >
                              <span className="truncate">{item.customerName}</span>
                              <NoShowBadge count={item.customerNoShows} />
                            </span>
                            <span className="block truncate text-sm text-ink-soft">
                              {[item.services.join(" + "), staff.length > 1 ? item.staffName : null]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      </div>,
    );
  }

  // ─── Jour : frise horaire, une colonne par membre ──────────────────────────
  const columns: GridColumn[] = members.map((member) => {
    const memberAppointments = appointments.filter((item) => item.staffId === member.id);
    // Horaires du membre ce jour-là : sous son prénom, et grisés en dehors.
    const work = member.inactive ? null : workOf(member.id, date);
    const workLabel =
      work === null
        ? null
        : work.length === 0
          ? t("notWorking")
          : work.map((range) => `${clock(range.from)}–${clock(range.to)}`).join(", ");
    return {
      key: member.id,
      header: (
        <span className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
          {avatar(member, "size-9")}
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-[0.9375rem] font-medium text-night">
              {member.name}
              {member.inactive && <span className="font-normal text-ink-soft"> ({t("inactiveStaff")})</span>}
            </span>
            {/* Horaires du jour ; le nombre de rendez-vous à partir de la tablette. */}
            <span className="block truncate text-[0.8125rem] text-ink-soft">
              {workLabel}
              <span className="max-sm:hidden">
                {workLabel && " · "}
                {t("dayCount", { count: memberAppointments.length })}
              </span>
            </span>
          </span>
          {!member.inactive && (
            <Link
              href={`${page.base}/rendez-vous/nouveau?date=${date}&membre=${member.id}`}
              aria-label={`${t("add")} · ${member.name}`}
              className="-my-2 -mr-1.5 ml-auto flex size-11 shrink-0 items-center justify-center rounded-lg text-ink-soft hover:bg-accent-soft hover:text-accent sm:ml-1"
            >
              <DashIcon d={DASH_ICONS.plus} className="h-4 w-4" />
            </Link>
          )}
        </span>
      ),
      appointments: memberAppointments,
      timeOff: timeOffOf(date, member.id),
      closed: work === null ? closedOf(date) : [...closedOf(date), ...gapsOutside(work)],
      slot: member.inactive ? undefined : { date, staffId: member.id, staffName: member.name },
    };
  });

  const addHref = `${page.base}/rendez-vous/nouveau?date=${date}${ownStaff ? `&membre=${ownStaff}` : ""}`;
  // Établissement fermé et aucun rendez-vous : pas de grande grille hachurée vide.
  const closedAllDay = hoursOf(date).length === 0 && appointments.length === 0;
  // Aujourd'hui : la page descend jusqu'à l'heure actuelle si elle est hors de l'écran (pas sur
  // les autres jours, pour garder les flèches « jour précédent / suivant » sous le doigt).
  const scrollTo = date === today ? nowMinute - 30 : undefined;
  const emptyDayCard = (
    // Journée vide : toute la carte ajoute un rendez-vous ce jour.
    <Link
      href={addHref}
      className="flex flex-col items-start gap-3 rounded-2xl border border-hairline bg-white px-5 py-4 transition hover:border-accent hover:bg-accent-soft/40"
    >
      <span className="text-ink-soft">{t("emptyDay.title")}</span>
      <span className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-brand px-4 font-medium text-white">
        <DashIcon d={DASH_ICONS.plus} className="h-5 w-5" />
        {t("emptyDay.action")}
      </span>
    </Link>
  );
  const dayOffList = dayOffOf(date).map((off) => (
    <Link
      key={off.id}
      href={`${page.base}/indisponibilites/${off.id}`}
      className="flex min-h-11 items-center justify-between gap-2 rounded-xl bg-[#f1f2f5] px-4 py-2 text-sm text-ink-soft transition hover:bg-[#e8ebf1]"
    >
      <span>
        {t(`timeOff.${off.kind}`)} · {off.staffName ?? ""} {off.reason ? `· ${off.reason}` : ""}
      </span>
      <span className="shrink-0 font-medium text-accent underline">{tUnavailability("edit")}</span>
    </Link>
  ));

  return shell(
    <div className="flex flex-col gap-5">
      {header}
      {phoneBanner}
      <div className={bannerCard}>
        {banner(<span>{capitalize(title)}</span>, onDay(date).length, "restDay")}
      </div>
      {/* Jour sans horaires d'ouverture : explication, et lien vers les horaires si permis. */}
      {closedAllDay && (
        <ClosedDayCard
          title={t("closedDay.title", { weekday: fmt({ weekday: "long" }).format(instant(date)) })}
          hint={t("closedDay.hint")}
          action={t("closedDay.editHours")}
          href={canAccess(page.space, "site") ? `${page.base}/site/horaires` : null}
        />
      )}
      {/*
        Plusieurs membres : une colonne par membre, côte à côte, aussi sur téléphone
        (au-delà de deux, la frise défile de côté). Un seul membre sur téléphone : liste lisible.
      */}
      {closedAllDay ? (
        // Fermé : les absences du jour et l'ajout d'un rendez-vous, sans grille vide.
        <div className="space-y-2">
          {dayOffList}
          {emptyDayCard}
        </div>
      ) : (
        <>
          <div className={columns.length > 1 ? "" : "hidden sm:block"}>
            {grid(columns, { nowColumn: date === today ? "*" : null, wide: columns.length > 2, scrollTo })}
          </div>
          <div className={columns.length > 1 ? "hidden" : "space-y-2 sm:hidden"}>
            {dayOffList}
            {onDay(date).length === 0 ? (
              emptyDayCard
            ) : (
              <DayTimeline
                items={onDay(date)}
                tenantId={page.tenantId}
                base={page.base}
                time={page.fmt.time}
                now={now}
              />
            )}
          </div>
        </>
      )}
    </div>,
  );
}

/** Jour sans horaires d'ouverture : ce que cela veut dire, et où le changer. */
function ClosedDayCard({
  title,
  hint,
  action,
  href,
}: {
  title: string;
  hint: string;
  action: string;
  href: string | null;
}) {
  const body = (
    <>
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#eceef4] text-ink-soft">
        <DashIcon d="M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0" className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-night">{capitalize(title)}</span>
        <span className="mt-0.5 block text-sm text-ink-soft">{hint}</span>
        {href && <span className="mt-2 block text-sm font-medium text-accent underline">{action}</span>}
      </span>
    </>
  );
  const className = "flex items-start gap-3 rounded-2xl border border-hairline bg-[#f6f7fa] px-4 py-4";
  return href ? (
    <Link href={href} className={`${className} transition hover:border-accent`}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}
