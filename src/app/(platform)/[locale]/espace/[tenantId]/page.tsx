import { getTranslations } from "next-intl/server";
import { siteSetupView } from "@/modules/setup/site-setup";
import { DASH_ICONS, DashIcon, panel, StatCard } from "@/components/manager/DashboardWidgets";
import { MonthRecapCard } from "@/components/manager/MonthRecapCard";
import { DayTimeline, UpcomingList } from "@/components/manager/DayTimeline";
import { InstallAppCard } from "@/components/manager/InstallAppCard";
import { NextAppointmentCard } from "@/components/manager/NextAppointmentCard";
import { WeekStrip } from "@/components/manager/WeekStrip";
import { PushReminder } from "@/components/manager/PushReminder";
import { SmsOptionReminder } from "@/components/manager/SmsOptionReminder";
import { Link } from "@/i18n/navigation";
import { managerPage } from "@/lib/manager/page";
import { appointmentsToMark, todaySummary, upcomingAppointments, weekCounts } from "@/modules/agenda/queries";
import { toolsOverview } from "@/modules/stats/tools";
import { smsOptionState } from "@/modules/billing/sms-option";
import { smsUsage } from "@/modules/messages/sms-usage";
import { getPlatformSetting } from "@/modules/settings";
import { monthStats } from "@/modules/stats/month";
import { openShopOrdersCount } from "@/modules/shop/orders";
import { agendaStaffFilter, canAccess } from "@/modules/team/access";
import { capitalize } from "@/lib/text";
import { supportWhatsappHref } from "@/lib/support/whatsapp";
import { WhatsAppButton } from "@/components/manager/WhatsAppButton";
import { addDays, addMonths, utcToLocal } from "@/modules/booking/time";

/**
 * Accueil de l'espace gérante : salutation et actions, rappels utiles, agenda du jour
 * (ou prochains rendez-vous), chiffres du jour et bilan du mois, accès rapides. Les graphiques détaillés sont
 * sur la page Statistiques, pour que l'accueil reste centré sur la journée.
 */
export default async function TodayPage({ params }: PageProps<"/[locale]/espace/[tenantId]">) {
  const page = await managerPage(params, "agenda");
  const t = await getTranslations("manager.today");
  const now = new Date();
  const tz = page.tenant.timezone;
  const thisMonth = utcToLocal(now, tz).date.slice(0, 7);
  const lastMonth = addMonths(`${thisMonth}-01`, -1).slice(0, 7);
  // Collaborateur : ses rendez-vous seulement (si la gérante l'a choisi), chiffres s'ils lui sont ouverts.
  const staffId = agendaStaffFilter(page.space);
  const showStats = canAccess(page.space, "stats");
  const isOwner = canAccess(page.space, "owner");
  const [summary, sms, warningPercent, recap, previousRecap, smsOption] = await page.db(
    async (tx) =>
      [
        await todaySummary(tx, page.tenantId, tz, page.locale, now, staffId),
        await smsUsage(tx, page.tenantId),
        await getPlatformSetting(tx, "sms_warning_percent"),
        // Bilan du mois en cours, comparé au mois précédent.
        showStats ? await monthStats(tx, page.tenantId, thisMonth, tz, page.locale, now) : null,
        showStats ? await monthStats(tx, page.tenantId, lastMonth, tz, page.locale, now) : null,
        // Option « Rappels par SMS » : réglée par la gérante de l'entreprise principale.
        isOwner && page.business.isPrimary ? await smsOptionState(tx, page.tenantId) : null,
      ] as const,
  );
  // « Besoin d'aide ? » : demande à l'équipe (pour qui a accès au site) et WhatsApp.
  const tHelp = await getTranslations("manager.requests");
  const canAsk = canAccess(page.space, "site");
  const whatsappHref = await page.db((tx) =>
    supportWhatsappHref(tx, tHelp("whatsappMessage", { name: page.tenant.name })),
  );
  // Aucun SMS (ni inclus, ni option, ni recharge) : invitation à activer l'option.
  const offerSmsOption =
    smsOption?.orderable && !smsOption.active && sms?.limit === 0 && sms.packsRemaining === 0;
  // Site créé pour la gérante, pas encore en ligne : où en est la mise en route.
  const setup = isOwner
    ? await page.db((tx) =>
        siteSetupView(tx, page.tenantId, {
          customDomain: Boolean(page.tenant.features.customDomain),
          status: page.tenant.status,
        }),
      )
    : null;
  const setupCurrent =
    setup && !setup.complete ? setup.steps.findIndex((step) => step.state === "current") : -1;
  const tSetup = await getTranslations("manager.setup");
  // Commandes de la boutique à traiter : rappel en haut de l'accueil.
  const openOrders =
    page.tenant.features.commerce && canAccess(page.space, "shop")
      ? await page.db((tx) => openShopOrdersCount(tx, page.tenantId))
      : 0;
  // Journée vide : on montre les prochains rendez-vous plutôt qu'un écran vide.
  const upcoming =
    summary.appointments.length === 0
      ? await page.db((tx) =>
          upcomingAppointments(tx, page.tenantId, {
            timezone: page.tenant.timezone,
            locale: page.locale,
            staffId,
          }),
        )
      : [];
  const today = utcToLocal(now, tz).date;
  // « À faire » : rendez-vous passés à pointer, demandes des clients sur leurs données.
  const toMark = await page.db((tx) => appointmentsToMark(tx, page.tenantId, tz, now, staffId));
  const dataRequests =
    isOwner && page.tenant.features.customerSpace
      ? (await page.db((tx) => toolsOverview(tx, page.tenantId, tz, now))).customerData
      : 0;
  // La semaine en un coup d'œil : rendez-vous des 7 prochains jours.
  const week = await page.db((tx) => weekCounts(tx, page.tenantId, tz, now, staffId));
  const weekdayFormat = new Intl.DateTimeFormat(page.locale, { weekday: "short", timeZone: "UTC" });
  const fullDayFormat = new Intl.DateTimeFormat(page.locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
  const weekDays = week.map((day) => {
    const utc = new Date(`${day.date}T12:00:00Z`);
    return {
      ...day,
      weekday: weekdayFormat.format(utc).replace(".", ""),
      day: String(Number(day.date.slice(8))),
      today: day.date === today,
      full: fullDayFormat.format(utc),
    };
  });
  // Prochain rendez-vous du jour : mis en avant en haut de l'accueil.
  const next = summary.appointments.find((item) => item.id === summary.nextId) ?? null;
  const nextWhen = (() => {
    if (!next) return "";
    const minutes = Math.round((next.startsAt.getTime() - now.getTime()) / 60000);
    if (minutes <= 0) return t("nextCard.now");
    if (minutes < 120) return t("nextCard.in", { minutes });
    return t("nextCard.at", { time: page.fmt.time(next.startsAt) });
  })();
  const shortDay = new Intl.DateTimeFormat(page.locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: tz,
  });
  const firstName = page.session.user.name?.trim().split(/\s+/)[0] ?? "";
  const online = summary.appointments.filter((item) => item.source === "online").length;
  // Alerte SMS : à partir du seuil du quota du mois, sauf si des SMS achetés prennent le relais.
  const smsAlert =
    isOwner && sms && sms.limit !== null && sms.limit > 0 && sms.packsRemaining === 0
      ? sms.used >= sms.limit
        ? t("smsReached")
        : sms.used >= Math.ceil((sms.limit * Number(warningPercent)) / 100)
          ? t("smsAlmost", { used: sms.used, limit: sms.limit })
          : null
      : null;

  // Chiffres clés : en haut sur téléphone, à côté de l'agenda du jour sur ordinateur.
  const keyFigures = (
    <>
      <StatCard
        icon={DASH_ICONS.euro}
        tone="green"
        label={t("revenue")}
        value={page.fmt.money(summary.revenueCents)}
        sub={summary.appointments.length === 0 ? t("todayNone") : t("todayOnline", { count: online })}
      />
      {recap && previousRecap && (
        <MonthRecapCard
          current={recap}
          previous={previousRecap}
          locale={page.locale}
          money={(cents) => page.fmt.money(cents)}
          href={`${page.base}/plus/statistiques`}
        />
      )}
    </>
  );

  const todos = [
    ...(toMark.count > 0
      ? [
          {
            key: "mark",
            text: t("todo.mark", { count: toMark.count }),
            href: `${page.base}/agenda?date=${toMark.oldestDate}`,
            urgent: false,
          },
        ]
      : []),
    ...(openOrders > 0
      ? [
          {
            key: "orders",
            text: t("ordersOpen", { count: openOrders }),
            href: `${page.base}/plus/commandes`,
            urgent: true,
          },
        ]
      : []),
    ...(dataRequests > 0
      ? [
          {
            key: "data",
            text: t("todo.data", { count: dataRequests }),
            href: `${page.base}/plus/donnees-clientes`,
            urgent: true,
          },
        ]
      : []),
    ...(smsAlert
      ? [{ key: "sms", text: smsAlert, href: `${page.base}/plus/abonnement#sms`, urgent: true }]
      : []),
    // Avis Google compris dans le pack, fiche pas encore reliée : ni avis affichés, ni demandes envoyées.
    ...(isOwner &&
    page.tenant.features.googleReviews &&
    !page.business.googlePlaceId &&
    canAccess(page.space, "site")
      ? [
          {
            key: "google",
            text: t("todo.google"),
            href: `${page.base}/plus/demandes?sujet=google`,
            urgent: false,
          },
        ]
      : []),
  ];

  const shortcuts = [
    ...(canAccess(page.space, "customers")
      ? [{ key: "customer" as const, href: `${page.base}/clientes/nouvelle`, icon: DASH_ICONS.users }]
      : []),
    ...(canAccess(page.space, "site")
      ? [
          { key: "services" as const, href: `${page.base}/site/prestations`, icon: DASH_ICONS.tag },
          { key: "hours" as const, href: `${page.base}/site/horaires`, icon: DASH_ICONS.clock },
          { key: "site" as const, href: `${page.base}/site`, icon: DASH_ICONS.globe },
        ]
      : []),
  ];

  return (
    <div className="flex flex-col gap-6">
      {/* Salutation et actions principales. */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night sm:text-[2rem]">
            {firstName ? t("hello", { name: firstName }) : t("helloNoName")}
          </h1>
          <p className="mt-1 text-ink-soft">{capitalize(t("subtitle", { date: page.fmt.day(now) }))}</p>
        </div>
        {/* Téléphone : les deux boutons côte à côte ; l'un sous l'autre sur les plus petits écrans. */}
        <div className="grid w-full grid-cols-1 gap-2 min-[360px]:grid-cols-2 sm:flex sm:w-auto sm:flex-row-reverse">
          <Link
            href={`${page.base}/rendez-vous/nouveau`}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand px-3 text-center text-[0.95rem] font-medium leading-tight text-white shadow-[0_1px_2px_rgba(15,24,48,.08)] transition sm:px-5"
          >
            <DashIcon d={DASH_ICONS.plus} className="hidden h-5 w-5 shrink-0 sm:block" />
            {t("add")}
          </Link>
          <Link
            href={`${page.base}/indisponibilites`}
            className="inline-flex min-h-12 items-center justify-center rounded-xl border border-hairline bg-white px-3 text-center text-[0.95rem] font-medium leading-tight text-night transition hover:border-accent-line hover:text-accent sm:px-4"
          >
            {t("unavailable")}
          </Link>
        </div>
      </div>

      {/* Mise en route du site : une fine barre de progression, toute la carte ouvre la page. */}
      {setup && setupCurrent >= 0 && (
        <Link
          href={`${page.base}/mise-en-route`}
          className="group flex items-center gap-4 rounded-2xl border border-accent-line bg-accent-soft/60 px-4 py-3 transition hover:bg-accent-soft"
        >
          <span className="min-w-0 flex-1">
            <span className="block font-medium text-night">{tSetup("card.title")}</span>
            <span className="block truncate text-sm text-ink-soft">
              {tSetup("card.step", {
                current: setupCurrent + 1,
                total: setup.steps.length,
                label: tSetup(`steps.${setup.steps[setupCurrent].key}.title`),
              })}
            </span>
            <span aria-hidden="true" className="mt-2 block h-1.5 overflow-hidden rounded-full bg-white">
              <span
                className="block h-full rounded-full bg-accent"
                style={{ width: `${Math.round((setupCurrent / setup.steps.length) * 100)}%` }}
              />
            </span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-[0.9375rem] font-medium text-accent">
            {tSetup("card.continue")}
            <DashIcon d={DASH_ICONS.arrow} className="h-4 w-4 transition group-hover:translate-x-0.5" />
          </span>
        </Link>
      )}

      {next && (
        <NextAppointmentCard
          when={nextWhen}
          time={`${page.fmt.time(next.startsAt)} – ${page.fmt.time(next.endsAt)}`}
          name={[next.customerFirstName, next.customerLastName].filter(Boolean).join(" ")}
          services={next.services.join(" + ")}
          staff={next.staffName}
          phone={next.customerPhone}
          href={`${page.base}/rendez-vous/${next.id}`}
          labels={{
            title: t("nextCard.title"),
            call: t("nextCard.call"),
            sms: t("nextCard.sms"),
            open: t("nextCard.open"),
          }}
        />
      )}

      {/* À faire : tout ce qui attend une action, au même endroit. */}
      {todos.length > 0 && (
        <section aria-labelledby="a-faire">
          <h2
            id="a-faire"
            className="mb-2 flex items-center gap-2 px-1 text-[0.8125rem] font-medium uppercase tracking-[0.08em] text-ink-soft"
          >
            {t("todo.title")}
            <span className="rounded-full bg-[#fdf3e2] px-2 py-0.5 tracking-normal text-[#8a5212]">
              {todos.length}
            </span>
          </h2>
          <ul className="divide-y divide-hairline overflow-hidden rounded-[1.25rem] border border-hairline bg-white">
            {todos.map((todo) => (
              <li key={todo.key}>
                <Link
                  href={todo.href}
                  className="group flex min-h-14 items-center gap-3 px-4 py-3 transition hover:bg-mist-50"
                >
                  <span
                    aria-hidden="true"
                    className={`size-2.5 shrink-0 rounded-full ${todo.urgent ? "bg-[#e08a1e]" : "bg-accent"}`}
                  />
                  <span className="min-w-0 flex-1 text-[0.9375rem] text-night">{todo.text}</span>
                  <DashIcon
                    d={DASH_ICONS.arrow}
                    className="h-4 w-4 shrink-0 text-ink-soft/60 transition group-hover:translate-x-0.5 group-hover:text-accent"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <WeekStrip
        days={weekDays}
        base={page.base}
        title={t("weekStrip.title")}
        dayLabel={(index) => t("weekStrip.day", { day: weekDays[index].full, count: weekDays[index].count })}
        countLabel={(count) => t("weekStrip.count", { count })}
      />

      <div className={`grid gap-6 ${showStats ? "lg:grid-cols-3" : ""}`}>
        {/* Agenda du jour : le cœur de l'accueil. */}
        <section
          aria-labelledby="rdv-du-jour"
          className={`${panel} min-w-0 ${showStats ? "lg:col-span-2" : ""}`}
        >
          {/* Le lien « Ouvrir l'agenda » passe dessous si la place manque : le titre reste sur une ligne. */}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <h2
              id="rdv-du-jour"
              className="flex items-center gap-2.5 whitespace-nowrap font-display text-[1.2rem] font-semibold text-night"
            >
              {t("title")}
              {/* Le nombre seulement s'il y a des rendez-vous (sinon la phrase dessous le dit). */}
              {summary.count > 0 && (
                <span className="rounded-full bg-accent-soft px-2.5 py-0.5 font-sans text-sm font-medium text-accent-strong">
                  {summary.count}
                </span>
              )}
            </h2>
            <Link
              href={`${page.base}/agenda`}
              className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-xl px-2 text-[0.9375rem] font-medium text-accent hover:bg-accent-soft"
            >
              {t("openAgenda")}
              <DashIcon d={DASH_ICONS.arrow} className="h-4 w-4" />
            </Link>
          </div>
          {summary.appointments.length === 0 ? (
            <div className="space-y-5">
              <p className="text-ink-soft">{t("empty")}</p>
              {upcoming.length > 0 && (
                <div className="space-y-3 border-t border-hairline pt-4">
                  <h3 className="text-sm font-medium uppercase tracking-[0.08em] text-ink-soft">
                    {t("upcoming")}
                  </h3>
                  <UpcomingList
                    items={upcoming}
                    base={page.base}
                    time={page.fmt.time}
                    dayOf={(date) => {
                      const day = utcToLocal(date, tz).date;
                      return day === addDays(today, 1) ? t("tomorrow") : capitalize(shortDay.format(date));
                    }}
                  />
                </div>
              )}
            </div>
          ) : (
            <DayTimeline
              items={summary.appointments}
              tenantId={page.tenantId}
              base={page.base}
              time={page.fmt.time}
              nextId={summary.nextId}
              now={now}
            />
          )}
        </section>

        {/* Deux chiffres clés, sans graphique (le nombre de rendez-vous est déjà dans l'agenda). */}
        {showStats && (
          <aside aria-label={t("keyFigures")} className="hidden min-w-0 space-y-3 lg:block">
            <div className="grid gap-3">{keyFigures}</div>
          </aside>
        )}
      </div>

      {/* Téléphone : les chiffres clés sous l'agenda du jour (sur ordinateur : à côté). */}
      {showStats && (
        <section aria-label={t("keyFigures")} className="grid gap-3 sm:grid-cols-2 lg:hidden">
          {keyFigures}
        </section>
      )}

      {/* Accès rapide : ce que la gérante cherche le plus souvent, en un toucher. */}
      {shortcuts.length > 0 && (
        <section aria-labelledby="acces-rapide">
          <h2
            id="acces-rapide"
            className="mb-2 px-1 text-[0.8125rem] font-medium uppercase tracking-[0.08em] text-ink-soft"
          >
            {t("shortcuts.title")}
          </h2>
          <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {shortcuts.map((shortcut) => (
              <li key={shortcut.key}>
                <Link
                  href={shortcut.href}
                  className="group flex h-full min-h-24 flex-col gap-2 rounded-[1.25rem] border border-hairline bg-white p-4 transition hover:border-accent-line hover:shadow-[0_8px_24px_-16px_rgba(15,24,48,.35)]"
                >
                  <span className="flex size-10 items-center justify-center rounded-xl bg-accent-soft text-accent-strong">
                    <DashIcon d={shortcut.icon} className="h-5 w-5" />
                  </span>
                  <span className="font-medium leading-snug text-night group-hover:text-accent">
                    {t(`shortcuts.${shortcut.key}.label`)}
                  </span>
                  <span className="text-[0.8125rem] leading-snug text-ink-soft">
                    {t(`shortcuts.${shortcut.key}.hint`)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Besoin d'aide ? Une ligne discrète, toujours en bas de l'accueil. */}
      {(canAsk || whatsappHref) && (
        <section
          aria-labelledby="aide"
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border border-hairline bg-white px-4 py-3"
        >
          <h2 id="aide" className="font-medium text-night">
            {tHelp("title")}
          </h2>
          <div className="flex items-center gap-2">
            {canAsk && (
              <Link
                href={`${page.base}/plus/demandes`}
                className="inline-flex min-h-10 items-center justify-center rounded-xl border border-hairline bg-white px-4 text-[0.9375rem] font-medium text-night transition hover:border-accent-line hover:text-accent"
              >
                {tHelp("homeAsk")}
              </Link>
            )}
            {whatsappHref && (
              <WhatsAppButton
                href={whatsappHref}
                label={tHelp("whatsappShort")}
                className="!min-h-10 !px-4"
              />
            )}
          </div>
        </section>
      )}

      {/* Rappels tant que l'application ou les notifications ne sont pas activées (gérante seulement). */}
      {page.role !== "admin" && (
        // Un seul rappel à la fois (le premier encore affiché) : l'accueil reste court.
        <div className="empty:hidden [&>*+*]:hidden">
          <InstallAppCard
            iconUrl="/api/app/icon/192"
            labels={{
              title: t("install.title"),
              text: t("install.text"),
              install: t("install.install"),
              later: t("install.later"),
              iosHowTo: t("install.iosHowTo"),
            }}
          />
          {offerSmsOption && (
            <SmsOptionReminder
              href={`${page.base}/plus/abonnement#sms`}
              labels={{
                title: t("smsOption.title"),
                text: t("smsOption.text", { count: smsOption?.smsPerMonth ?? 0 }),
                action: t("smsOption.action"),
                later: t("smsOption.later"),
              }}
            />
          )}
          {isOwner && (
            <PushReminder
              href={`${page.base}/notifications`}
              labels={{
                title: t("pushReminder.title"),
                text: t("pushReminder.text"),
                action: t("pushReminder.action"),
                later: t("pushReminder.later"),
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
