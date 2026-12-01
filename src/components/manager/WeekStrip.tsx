import { Link } from "@/i18n/navigation";

/**
 * Accueil : les 7 prochains jours en un coup d'œil (nombre de rendez-vous, barre proportionnelle).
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
              {/* Barre : hauteur selon le nombre de rendez-vous du jour. */}
              <span aria-hidden="true" className="flex h-10 w-full items-end justify-center">
                <span
                  className={`w-3 rounded-full sm:w-4 ${day.count > 0 ? "bg-accent" : "bg-hairline"}`}
                  style={{ height: day.count > 0 ? `${Math.max(18, (day.count / max) * 100)}%` : "4px" }}
                />
              </span>
              <span
                aria-hidden="true"
                className={`text-[0.8125rem] font-medium tabular-nums ${day.count > 0 ? "text-night" : "text-ink-soft/60"}`}
              >
                {day.count > 0 ? countLabel(day.count) : "–"}
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
