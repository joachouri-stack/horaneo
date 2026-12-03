import { getTranslations } from "next-intl/server";
import { AttendanceButtons } from "@/components/manager/AttendanceButtons";
import { Link } from "@/i18n/navigation";
import { NoShowBadge } from "./NoShowBadge";
import type { AgendaAppointment } from "@/modules/agenda/queries";
import { capitalize } from "@/lib/text";

const STATUS_STYLE: Record<string, string> = {
  confirmed: "bg-[#eef0fb] text-[#2b3990]",
  pending_payment: "bg-[#fdf3e2] text-[#8a5212]",
  attended: "bg-success-soft text-[#1e7a4c]",
  no_show: "bg-[#f1f2f5] text-ink-soft",
  cancelled: "bg-[#f1f2f5] text-ink-soft line-through",
};

/** Initiales d'un nom (avatar sans photo). */
export function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "?"
  );
}

/**
 * Rendez-vous d'une journée en frise : heure, trait de la couleur du membre,
 * cliente, prestations, statut. Le prochain est mis en avant ; ceux qui sont
 * passés s'estompent, sauf ceux qui restent à pointer (venue ou absente).
 */
export async function DayTimeline({
  items,
  tenantId,
  base,
  time,
  nextId,
  now,
  day,
}: {
  items: AgendaAppointment[];
  tenantId: string;
  base: string;
  time: (date: Date) => string;
  nextId?: string | null;
  now: Date;
  /** Jour affiché au-dessus de l'heure (listes sur plusieurs jours). */
  day?: (date: Date) => string;
}) {
  const t = await getTranslations("manager");
  return (
    <ol className="space-y-2">
      {items.map((item) => {
        const next = item.id === nextId;
        const past = item.endsAt <= now;
        // Commencé et encore « confirmé » : la gérante peut le pointer d'ici.
        const toCheck = item.status === "confirmed" && item.startsAt <= now;
        const color = item.staffColor ?? "#3a4bb8";
        return (
          <li
            key={item.id}
            className={`overflow-hidden rounded-2xl border transition hover:border-accent-line ${
              next ? "border-accent/40 bg-[#f7f8ff] ring-1 ring-accent/20" : "border-hairline bg-white"
            } ${past && !next && !toCheck ? "opacity-60" : ""}`}
          >
            <Link
              href={`${base}/rendez-vous/${item.id}`}
              className="group flex items-stretch gap-3 p-3 transition hover:bg-[#fafbff] sm:gap-4 sm:p-3.5"
            >
              <div className="w-14 shrink-0 pt-0.5 text-right">
                {day && (
                  <span className="block text-[0.8125rem] text-ink-soft">
                    {capitalize(day(item.startsAt))}
                  </span>
                )}
                <span className="block font-display text-[1.05rem] font-semibold text-night tabular-nums">
                  {time(item.startsAt)}
                </span>
                <span className="block text-[0.8125rem] text-ink-soft tabular-nums">{time(item.endsAt)}</span>
              </div>
              <span
                aria-hidden="true"
                className="w-1 shrink-0 rounded-full"
                style={{ backgroundColor: color }}
              />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-medium text-night">{item.customerName}</span>
                  <NoShowBadge count={item.customerNoShows} />
                  {next && (
                    <span className="rounded-full bg-accent px-2 py-px text-[0.8125rem] font-medium text-white">
                      {t("today.next")}
                    </span>
                  )}
                  {/* Petits téléphones : le statut passe sous le nom (toute la largeur au texte). Pas d'étiquette
                      pour un rendez-vous simplement confirmé (cas habituel) : seuls les autres états se voient. */}
                  {item.status !== "confirmed" && (
                    <span
                      className={`rounded-full px-2 py-px text-[0.8125rem] font-medium min-[400px]:hidden ${STATUS_STYLE[item.status] ?? ""}`}
                    >
                      {t(`status.${item.status}`)}
                    </span>
                  )}
                </p>
                <p className="truncate text-[0.9375rem] text-ink-soft">{item.services.join(" + ")}</p>
                <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-soft">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="flex size-5 items-center justify-center rounded-full text-[0.8125rem] font-semibold text-white"
                      style={{ backgroundColor: color }}
                    >
                      {initials(item.staffName)}
                    </span>
                    {item.staffName}
                  </span>
                  {item.source === "online" && <span>· {t("source.online")}</span>}
                </p>
              </div>
              {item.status !== "confirmed" && (
                <span
                  className={`h-fit shrink-0 rounded-full px-2.5 py-1 text-[0.8125rem] font-medium max-[399px]:hidden ${STATUS_STYLE[item.status] ?? ""}`}
                >
                  {t(`status.${item.status}`)}
                </span>
              )}
            </Link>
            {toCheck && (
              <div className="border-t border-hairline bg-mist-50/60 px-3 py-1.5 sm:px-3.5 sm:pl-[6rem]">
                <AttendanceButtons tenantId={tenantId} appointmentId={item.id} />
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Prochains rendez-vous (accueil, journée vide) : une ligne compacte par rendez-vous
 * (heure, cliente et prestation, membre), regroupés sous le jour (« Demain », « Mar. 1 déc. »).
 */
export async function UpcomingList({
  items,
  base,
  time,
  dayOf,
}: {
  items: AgendaAppointment[];
  base: string;
  time: (date: Date) => string;
  /** Libellé du jour d'un rendez-vous (« Demain », « Mar. 1 déc. »). */
  dayOf: (date: Date) => string;
}) {
  const t = await getTranslations("manager");
  const groups: { label: string; items: AgendaAppointment[] }[] = [];
  for (const item of items) {
    const label = dayOf(item.startsAt);
    const group = groups.find((entry) => entry.label === label);
    if (group) group.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <section key={group.label}>
          <h4 className="mb-1.5 text-sm font-semibold text-night first-letter:uppercase">{group.label}</h4>
          <ul className="divide-y divide-hairline overflow-hidden rounded-2xl border border-hairline bg-white">
            {group.items.map((item) => {
              const color = item.staffColor ?? "#3a4bb8";
              return (
                <li key={item.id}>
                  <Link
                    href={`${base}/rendez-vous/${item.id}`}
                    className="flex min-h-14 items-center gap-3 px-3.5 py-2.5 transition hover:bg-[#fafbff]"
                  >
                    <span className="w-12 shrink-0 font-display text-[1rem] font-semibold text-night tabular-nums">
                      {time(item.startsAt)}
                    </span>
                    <span
                      aria-hidden="true"
                      className="h-8 w-1 shrink-0 rounded-full"
                      style={{ backgroundColor: color }}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-medium text-night">{item.customerName}</span>
                        <NoShowBadge count={item.customerNoShows} />
                      </span>
                      <span className="block truncate text-sm text-ink-soft">
                        {item.services.join(" + ")}
                      </span>
                    </span>
                    {item.status !== "confirmed" && (
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[0.75rem] font-medium ${STATUS_STYLE[item.status] ?? ""}`}
                      >
                        {t(`status.${item.status}`)}
                      </span>
                    )}
                    <span
                      title={item.staffName}
                      className="flex size-7 shrink-0 items-center justify-center rounded-full text-[0.75rem] font-semibold text-white"
                      style={{ backgroundColor: color }}
                    >
                      <span aria-hidden="true">{initials(item.staffName)}</span>
                      <span className="sr-only">{item.staffName}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
