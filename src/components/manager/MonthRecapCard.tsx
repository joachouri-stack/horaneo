import { getTranslations } from "next-intl/server";
import { DASH_ICONS, DashIcon, panel } from "@/components/manager/DashboardWidgets";
import { Link } from "@/i18n/navigation";
import type { monthStats } from "@/modules/stats/month";

type MonthStats = Awaited<ReturnType<typeof monthStats>>;

/**
 * Bilan du mois en une phrase (« 24 rendez-vous pris, dont 22 en ligne (92 %) ») avec la part
 * prise en ligne en barre, puis le chiffre d'affaires du mois, les nouveaux clients et le
 * nombre de rendez-vous du mois précédent. Mêmes chiffres que la page Statistiques.
 */
export async function MonthRecapCard({
  current,
  previous,
  locale,
  money,
  href,
}: {
  current: MonthStats;
  previous: MonthStats;
  locale: string;
  money: (cents: number) => string;
  /** Lien vers les statistiques détaillées. */
  href?: string;
}) {
  const t = await getTranslations("manager.today");
  const monthName = (period: string) =>
    new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(
      new Date(`${period}-15T12:00:00Z`),
    );
  const onlinePercent =
    current.appointments > 0 ? Math.round((current.online / current.appointments) * 100) : null;
  const figures = [
    { label: t("month.revenue"), value: money(current.revenueCents) },
    { label: t("month.newCustomers"), value: String(current.newCustomers) },
  ];
  return (
    <section className={`${panel} min-w-0 !p-4 sm:!p-5`}>
      <div className="flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-strong">
          <DashIcon d={DASH_ICONS.calendar} className="h-[22px] w-[22px]" />
        </span>
        <h2 className="text-sm font-medium uppercase tracking-[0.08em] text-ink-soft">
          {t("month.title", { month: monthName(current.period) })}
        </h2>
      </div>
      <p className="mt-3 font-display text-[1.35rem] font-semibold leading-tight tracking-[-0.02em] text-night sm:text-[1.5rem]">
        {t("month.booked", { count: current.appointments })}
      </p>
      {onlinePercent !== null && (
        <>
          <p className="mt-0.5 text-[0.9375rem] text-ink-soft">
            {t("month.online", { count: current.online, percent: onlinePercent })}
          </p>
          <span aria-hidden="true" className="mt-3 block h-2 overflow-hidden rounded-full bg-mist">
            <span className="block h-full rounded-full bg-brand" style={{ width: `${onlinePercent}%` }} />
          </span>
        </>
      )}
      <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-hairline pt-3">
        {figures.map((figure) => (
          <div key={figure.label} className="min-w-0">
            <dt className="text-[0.8125rem] leading-snug text-ink-soft">{figure.label}</dt>
            <dd className="font-display text-[1.125rem] font-semibold tabular-nums text-night">
              {figure.value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-[0.8125rem] text-ink-soft">
        {t("month.previous", { month: monthName(previous.period), count: previous.appointments })}
      </p>
      {href && (
        <Link
          href={href}
          className="mt-2 inline-flex min-h-10 items-center gap-1 rounded-xl text-[0.9375rem] font-medium text-accent hover:underline"
        >
          {t("statsLink")}
          <DashIcon d={DASH_ICONS.arrow} className="h-4 w-4" />
        </Link>
      )}
    </section>
  );
}
