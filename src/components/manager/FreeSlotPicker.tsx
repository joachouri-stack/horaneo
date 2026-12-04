"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

const PERIODS = [
  { key: "morning", test: (hour: number) => hour < 12 },
  { key: "afternoon", test: (hour: number) => hour >= 12 && hour < 17 },
  { key: "evening", test: (hour: number) => hour >= 17 },
] as const;

/**
 * Créneaux libres d'un jour, à toucher : un moment de la journée à la fois (matin, après-midi,
 * soir), celui de l'heure choisie par défaut. Nouveau rendez-vous et « Déplacer ».
 */
export function FreeSlotPicker({
  free,
  time,
  onPick,
}: {
  free: string[];
  time: string;
  onPick: (slot: string) => void;
}) {
  const t = useTranslations("manager.manual");
  const [period, setPeriod] = useState<(typeof PERIODS)[number]["key"] | null>(null);
  const periodOf = (slot: string) =>
    PERIODS.find((item) => item.test(Number(slot.split(":")[0])))?.key ?? "morning";
  const periodsWithSlots = PERIODS.map((item) => item.key).filter((key) =>
    free.some((slot) => periodOf(slot) === key),
  );
  const shownPeriod =
    period && periodsWithSlots.includes(period)
      ? period
      : free.includes(time)
        ? periodOf(time)
        : (periodsWithSlots[0] ?? "morning");

  return (
    <div className="space-y-3">
      {/* Un moment de la journée à la fois : moins de boutons à l'écran. */}
      {periodsWithSlots.length > 1 && (
        <div className="flex rounded-xl bg-[#eceff5] p-1">
          {periodsWithSlots.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setPeriod(key)}
              aria-pressed={shownPeriod === key}
              className="flex min-h-10 flex-1 items-center justify-center rounded-lg px-2 text-[0.9375rem] font-medium text-ink-soft transition aria-pressed:bg-white aria-pressed:text-night aria-pressed:shadow-[0_1px_3px_rgba(15,24,48,.12)]"
            >
              {t(`periods.${key}`)}
            </button>
          ))}
        </div>
      )}
      <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
        {free
          .filter((slot) => periodOf(slot) === shownPeriod)
          .map((slot) => (
            <button
              key={slot}
              type="button"
              onClick={() => onPick(slot)}
              aria-pressed={time === slot}
              className="min-h-11 rounded-full border-2 border-navy/15 px-1 font-semibold text-night tabular-nums aria-pressed:border-navy aria-pressed:bg-navy aria-pressed:text-white"
            >
              {slot}
            </button>
          ))}
      </div>
    </div>
  );
}
