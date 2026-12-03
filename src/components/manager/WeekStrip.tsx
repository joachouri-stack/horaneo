import { Link } from "@/i18n/navigation";

/**
 * Accueil : les 7 prochains jours en un coup d'œil (pastille avec le nombre de rendez-vous).
 * Un toucher ouvre l'agenda à ce jour.
 */
export function WeekStrip({
  days,
  base,
  title,
  dayLabel,
  countLabel,
}: {
  days: { date: string; count: number; weekday: string; day: string; today: boolean }[];
  base: string;
  title: string;
  /** Nom accessible d'un jour : « mercredi 2 décembre, 4 rendez-vous ». */
  dayLabel: (index: number) => string;
  /** Mot sous le nombre : « rdv ». */
  countLabel: (count: number) => string;
}) {
  const max = Math.max(1, ...days.map((day) => day.count));
  return (
    <section aria-labelledby="semaine" className="min-w-0">
      <h2
        id="semaine"
        className="mb-2 px-1 text-[0.8125rem] font-medium uppercase tracking-[0.08em] text-ink-soft"
      >
        {title}
      </h2>
      <ol className="grid grid-cols-7 gap-1.5 rounded-[1.25rem] border border-hairline bg-white p-2 sm:gap-2 sm:p-3">
        {days.map((day, index) => (
          <li key={day.date} className="min-w-0">
            <Link
              href={`${base}/agenda?date=${day.date}`}
              aria-label={dayLabel(index)}
              aria-current={day.today ? "date" : undefined}
              className="group flex h-full flex-col items-center gap-1 rounded-xl px-0.5 py-2 transition hover:bg-mist-50 aria-[current=date]:bg-accent-soft"
            >
              <span className="text-[0.75rem] font-medium uppercase text-ink-soft group-aria-[current=date]:text-accent-strong">
                {day.weekday}
              </span>
              <span className="text-[0.9375rem] font-semibold tabular-nums text-night">{day.day}</span>
              {/* Pastille : nombre de rendez-vous du jour, plus foncée les jours chargés. */}
              <span aria-hidden="true" className="mt-1 flex h-12 flex-col items-center justify-center gap-0.5">
                {day.count > 0 ? (
                  <>
                    <span
                      className={`grid size-8 place-items-center rounded-full text-[0.875rem] font-semibold tabular-nums transition group-hover:scale-105 ${
                        day.count === max ? "bg-accent text-white shadow-sm" : "bg-accent-soft text-accent-strong group-aria-[current=date]:bg-white"
                      }`}
                    >
                      {day.count}
                    </span>
                    <span className="text-[0.6875rem] font-medium text-ink-soft">{countLabel(day.count)}</span>
                  </>
                ) : (
                  <span className="size-1.5 rounded-full bg-hairline" />
                )}
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
