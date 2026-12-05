import { Link } from "@/i18n/navigation";
import { addDays, addMonths, isoWeekday } from "@/modules/booking/time";

/**
 * Petit calendrier du mois, à côté de l'agenda (ordinateur) : un clic sur un jour l'ouvre,
 * un point sous les jours qui ont des rendez-vous, la période affichée surlignée.
 */
export function MiniMonth({
  month,
  today,
  from,
  to,
  busy,
  hrefOf,
  previousHref,
  nextHref,
  title,
  weekdays,
  labels,
  dayLabel,
}: {
  /** Premier jour du mois affiché (AAAA-MM-01). */
  month: string;
  today: string;
  /** Période affichée dans l'agenda (surlignée), bornes comprises. */
  from: string;
  to: string;
  /** Jours qui ont au moins un rendez-vous. */
  busy: Set<string>;
  hrefOf: (day: string) => string;
  previousHref: string;
  nextHref: string;
  title: string;
  /** Initiales des jours, du lundi au dimanche. */
  weekdays: string[];
  labels: { region: string; previous: string; next: string; busy: string };
  /** Nom complet d'un jour, pour les lecteurs d'écran. */
  dayLabel: (day: string) => string;
}) {
  const first = addDays(month, 1 - isoWeekday(month));
  const weeks = Math.ceil((isoWeekday(month) - 1 + Number(addDays(addMonths(month, 1), -1).slice(8))) / 7);
  const days = Array.from({ length: weeks * 7 }, (_, index) => addDays(first, index));
  const arrow =
    "flex size-9 items-center justify-center rounded-full text-ink-soft transition hover:bg-accent-soft hover:text-accent";

  return (
    <nav aria-label={labels.region} className="rounded-[1.25rem] border border-hairline bg-white p-3">
      <div className="flex items-center justify-between gap-1 pb-2 pl-2">
        <p className="font-display text-[1.0625rem] font-semibold capitalize text-night">{title}</p>
        <div className="flex">
          <Link href={previousHref} aria-label={labels.previous} className={arrow}>
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="h-4 w-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </Link>
          <Link href={nextHref} aria-label={labels.next} className={arrow}>
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="h-4 w-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M9 6l6 6-6 6" />
            </svg>
          </Link>
        </div>
      </div>
      <div className="grid grid-cols-7 text-center" aria-hidden="true">
        {weekdays.map((name, index) => (
          <span key={index} className="pb-1 text-[0.75rem] font-semibold uppercase text-ink-soft">
            {name}
          </span>
        ))}
      </div>
      <ul className="grid grid-cols-7 gap-y-0.5">
        {days.map((day) => {
          const outside = day.slice(0, 7) !== month.slice(0, 7);
          const inRange = day >= from && day <= to;
          const isToday = day === today;
          const hasAppointments = busy.has(day);
          return (
            <li
              key={day}
              className={
                inRange && from !== to
                  ? `bg-accent-soft ${day === from || isoWeekday(day) === 1 ? "rounded-l-full" : ""} ${day === to || isoWeekday(day) === 7 ? "rounded-r-full" : ""}`
                  : ""
              }
            >
              <Link
                href={hrefOf(day)}
                aria-current={inRange && from === to ? "date" : undefined}
                aria-label={`${dayLabel(day)}${hasAppointments ? ` · ${labels.busy}` : ""}`}
                className={`relative mx-auto flex size-9 flex-col items-center justify-center rounded-full text-[0.875rem] tabular-nums transition ${
                  isToday
                    ? "bg-brand font-semibold text-white"
                    : inRange
                      ? `font-semibold text-accent-strong hover:bg-white ${from === to ? "ring-2 ring-accent" : ""}`
                      : outside
                        ? "text-ink/40 hover:bg-mist-50"
                        : "text-night hover:bg-mist-50"
                }`}
              >
                {Number(day.slice(8))}
                {hasAppointments && (
                  <span
                    aria-hidden="true"
                    className={`absolute bottom-1 size-1 rounded-full ${isToday ? "bg-white" : "bg-accent"}`}
                  />
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
