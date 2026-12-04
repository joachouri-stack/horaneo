import { Link } from "@/i18n/navigation";

/**
 * Accueil : les 7 prochains jours en un coup d'œil (pastille avec le nombre de rendez-vous).
 * Un toucher ouvre l'agenda à ce jour.
 */
/** Teintes des pastilles, de la plus claire (peu de rendez-vous) au bleu nuit (jour le plus chargé). */
const LEVELS = [
  "bg-[#8a84ee]",
  "bg-accent",
  "bg-accent-strong",
  "bg-night shadow-[0_4px_12px_-4px_rgba(14,18,48,0.6)]",
];

/** Niveau de 0 à 3 selon la charge du jour comparée au jour le plus chargé. */
function level(count: number, max: number) {
  if (count >= max) return 3;
  const ratio = count / max;
  return ratio > 2 / 3 ? 2 : ratio > 1 / 3 ? 1 : 0;
}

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
              className="group flex h-full flex-col items-center gap-1 rounded-xl px-0.5 py-2 transition hover:bg-mist-50 aria-[current=date]:ring-1 aria-[current=date]:ring-accent/35 aria-[current=date]:ring-inset"
            >
              <span className="text-[0.75rem] font-medium uppercase text-ink-soft group-aria-[current=date]:text-accent-strong">
                {day.weekday}
              </span>
              <span className="text-[0.9375rem] font-semibold tabular-nums text-night group-aria-[current=date]:text-accent-strong">
                {day.day}
              </span>
              {/* Pastille : nombre de rendez-vous du jour, d'autant plus foncée que le jour est chargé. */}
              <span
                aria-hidden="true"
                className="mt-1.5 flex h-[3.25rem] flex-col items-center justify-start gap-1"
              >
                {day.count > 0 ? (
                  <>
                    <span
                      className={`grid size-9 place-items-center rounded-full text-[0.9375rem] font-semibold tabular-nums text-white transition group-hover:-translate-y-0.5 ${LEVELS[level(day.count, max)]}`}
                    >
                      {day.count}
                    </span>
                    <span className="text-[0.6875rem] font-medium leading-none text-ink-soft">
                      {countLabel(day.count)}
                    </span>
                  </>
                ) : (
                  <span className="size-9 rounded-full border border-dashed border-hairline" />
                )}
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
