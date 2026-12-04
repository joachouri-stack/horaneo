"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { ui } from "@/components/ui/styles";
import type { ActionResult } from "@/lib/actions/result";
import { ActionForm } from "./ActionForm";
import { Hidden } from "./fields";

type Range = { weekday: number; opensAt: string; closesAt: string };

/** Horaires d'ouverture : une ou plusieurs plages par jour, ou fermé. */
export function OpeningHoursEditor({
  tenantId,
  initial,
  action,
  extra,
  staff = false,
  manager = false,
}: {
  tenantId: string;
  initial: Range[];
  action: (previous: ActionResult<unknown> | null, data: FormData) => Promise<ActionResult<unknown>>;
  /** Champs cachés supplémentaires (ex. identifiant du membre). */
  extra?: Record<string, string>;
  /** Horaires d'un membre de l'équipe : « Travaille / Repos » au lieu de « Ouvert / Fermé ». */
  staff?: boolean;
  /** Espace gérante : bouton collé au-dessus des onglets, alerte si on quitte sans enregistrer. */
  manager?: boolean;
}) {
  const tBusiness = useTranslations("admin.tenant.hours");
  const tStaff = useTranslations("admin.tenant.staffHours");
  const t = staff ? tStaff : tBusiness;
  const tDays = useTranslations("weekdays");
  const tCommon = useTranslations("common");
  const [ranges, setRanges] = useState<(Range & { key: number })[]>(
    initial.map((range, key) => ({ ...range, key })),
  );
  const [nextKey, setNextKey] = useState(initial.length);

  const update = (key: number, patch: Partial<Range>) =>
    setRanges((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  return (
    <ActionForm
      action={action}
      submitLabel={tCommon("save")}
      stickySubmit={manager}
      stickyBottomClass={
        manager ? "bottom-[calc(4rem+1px+env(safe-area-inset-bottom))] lg:bottom-0" : undefined
      }
      warnUnsaved={manager ? tCommon("unsavedLeave") : undefined}
    >
      <Hidden values={{ tenantId, ...extra }} />
      <p className="text-sm text-ink/70">{t("hint")}</p>
      <ul className="divide-y divide-navy/10">
        {[1, 2, 3, 4, 5, 6, 7].map((day) => {
          const dayRanges = ranges.filter((range) => range.weekday === day);
          const open = dayRanges.length > 0;
          const dayName = tDays(String(day) as "1");
          return (
            <li key={day} className="py-2">
              {/* Le jour et son interrupteur Ouvert / Fermé. */}
              <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
                <span className="font-semibold text-night">
                  {dayName}
                  <span className={`ml-2 text-sm font-normal ${open ? "text-success" : "text-ink/60"}`}>
                    {open ? t("open") : t("closed")}
                  </span>
                </span>
                <span className="relative inline-flex shrink-0">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label={`${dayName} — ${t("open")}`}
                    checked={open}
                    onChange={(event) => {
                      if (!event.target.checked) {
                        setRanges((all) => all.filter((r) => r.weekday !== day));
                        return;
                      }
                      // Ouverture d'un jour : mêmes horaires que le jour ouvert le plus proche
                      // (la veille de préférence, sinon le lendemain).
                      const model = [...ranges].sort(
                        (x, y) =>
                          Math.abs(x.weekday - day) - Math.abs(y.weekday - day) || x.weekday - y.weekday,
                      )[0]?.weekday;
                      const source = model
                        ? ranges.filter((r) => r.weekday === model)
                        : [{ opensAt: "09:00", closesAt: "18:00" }];
                      setRanges((all) => [
                        ...all,
                        ...source.map((r, index) => ({
                          key: nextKey + index,
                          weekday: day,
                          opensAt: r.opensAt,
                          closesAt: r.closesAt,
                        })),
                      ]);
                      setNextKey(nextKey + source.length);
                    }}
                    className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
                  />
                  <span
                    aria-hidden="true"
                    className="h-7 w-12 rounded-full bg-navy/20 transition peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2"
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-0.5 top-0.5 size-6 rounded-full bg-white shadow transition peer-checked:translate-x-5"
                  />
                </span>
              </label>
              {open && (
                <div className="space-y-2 pb-1">
                  {dayRanges.map((range) => (
                    <div
                      key={range.key}
                      className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] items-center gap-1 sm:max-w-md sm:gap-2"
                    >
                      <input type="hidden" name="range" value={`${day}|${range.opensAt}|${range.closesAt}`} />
                      {/* Sur téléphone, l'icône d'horloge du navigateur est masquée : toucher le champ ouvre
                          le choix de l'heure, et l'heure reste entière même au format « 07:00 PM ». */}
                      <input
                        type="time"
                        aria-label={`${dayName} — ${t("opens")}`}
                        value={range.opensAt}
                        onChange={(e) => update(range.key, { opensAt: e.target.value })}
                        className={`${ui.input} w-full min-w-0 px-2 text-base max-sm:[&::-webkit-calendar-picker-indicator]:hidden`}
                      />
                      <span aria-hidden="true">–</span>
                      <input
                        type="time"
                        aria-label={`${dayName} — ${t("closes")}`}
                        value={range.closesAt}
                        onChange={(e) => update(range.key, { closesAt: e.target.value })}
                        className={`${ui.input} w-full min-w-0 px-2 text-base max-sm:[&::-webkit-calendar-picker-indicator]:hidden`}
                      />
                      <button
                        type="button"
                        onClick={() => setRanges((all) => all.filter((r) => r.key !== range.key))}
                        aria-label={t("removeRange")}
                        title={t("removeRange")}
                        className="flex h-12 w-10 items-center justify-center rounded-full text-xl font-bold text-coral-dark hover:bg-coral/10"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  <div className="flex flex-wrap gap-x-5">
                    <button
                      type="button"
                      onClick={() => {
                        const last = dayRanges.at(-1)!;
                        if (last.closesAt > "13:00" && last.opensAt < "12:00") {
                          // Deuxième plage = pause déjeuner : 9:00-12:00 puis 14:00-(ancienne fin).
                          setRanges((all) => [
                            ...all.map((r) => (r.key === last.key ? { ...r, closesAt: "12:00" } : r)),
                            { key: nextKey, weekday: day, opensAt: "14:00", closesAt: last.closesAt },
                          ]);
                        } else {
                          const start = last.closesAt < "22:00" ? last.closesAt : "22:00";
                          setRanges((all) => [
                            ...all,
                            { key: nextKey, weekday: day, opensAt: start, closesAt: "23:00" },
                          ]);
                        }
                        setNextKey(nextKey + 1);
                      }}
                      className="inline-flex min-h-11 items-center text-sm font-semibold text-accent"
                    >
                      + {t("addRange")}
                    </button>
                    {/* Mêmes horaires sur tous les jours ouverts, en un geste. */}
                    {day === Math.min(...ranges.map((r) => r.weekday)) &&
                      ranges.some((r) => r.weekday !== day) && (
                        <button
                          type="button"
                          onClick={() => {
                            const openDays = [...new Set(ranges.map((r) => r.weekday))].filter(
                              (d) => d !== day,
                            );
                            let key = nextKey;
                            setRanges((all) => [
                              ...all.filter((r) => !openDays.includes(r.weekday)),
                              ...openDays.flatMap((d) =>
                                dayRanges.map((r) => ({ ...r, weekday: d, key: key++ })),
                              ),
                            ]);
                            setNextKey(nextKey + openDays.length * dayRanges.length);
                          }}
                          className="inline-flex min-h-11 items-center text-sm font-semibold text-ink/70 hover:text-night"
                        >
                          {t("copyToOpenDays")}
                        </button>
                      )}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </ActionForm>
  );
}
