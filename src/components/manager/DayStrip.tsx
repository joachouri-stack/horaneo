"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { ui } from "@/components/ui/styles";
import { isoWeekday } from "@/modules/booking/time";

/** Jour suivant d'une date AAAA-MM-JJ. */
export const addDays = (day: string, count: number) => {
  const value = new Date(`${day}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0, 10);
};

/**
 * Choix d'un jour au doigt : une bande des 14 jours à partir de `from` qui défile,
 * plus « Autre date » qui ouvre le calendrier. La date choisie est envoyée sous `name`.
 */
export function DayStrip({
  name,
  id,
  label,
  from,
  today,
  value,
  onChange,
  closedWeekdays = [],
}: {
  name: string;
  id: string;
  label: string;
  /** Premier jour de la bande (aujourd'hui, ou la date de début pour une date de fin). */
  from: string;
  /** Aujourd'hui dans le fuseau de l'établissement : marqué « Auj. ». */
  today: string;
  value: string;
  onChange: (day: string) => void;
  /** Jours de fermeture habituels (1 = lundi … 7 = dimanche) : marqués « Fermé », toujours choisissables. */
  closedWeekdays?: number[];
}) {
  const t = useTranslations("manager.manual");
  const locale = useLocale();
  const days = Array.from({ length: 14 }, (_, index) => addDays(from, index));
  const [other, setOther] = useState(!days.includes(value));
  const showCalendar = other || !days.includes(value);
  const format = (day: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

  return (
    <div>
      <p className={ui.label}>{label}</p>
      <div className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-2 [scrollbar-width:thin]">
        {days.map((day, index) => {
          const closed = closedWeekdays.includes(isoWeekday(day));
          return (
            <button
              key={day}
              type="button"
              onClick={() => {
                onChange(day);
                setOther(false);
              }}
              aria-pressed={!showCalendar && value === day}
              aria-label={`${format(day, { weekday: "long", day: "numeric", month: "long" })}${closed ? ` · ${t("closedDay")}` : ""}`}
              className={`flex min-h-16 w-14 flex-none snap-start flex-col items-center justify-center rounded-2xl border-2 aria-pressed:border-navy aria-pressed:bg-navy aria-pressed:text-white ${closed ? "border-dashed border-navy/15 bg-mist-50 text-ink-soft" : "border-navy/15 text-night"}`}
            >
              <span className="text-xs font-medium uppercase opacity-80">
                {day === today ? t("todayShort") : format(day, { weekday: "short" })}
              </span>
              <span className="text-lg leading-tight font-semibold tabular-nums">
                {format(day, { day: "numeric" })}
              </span>
              {closed ? (
                <span className="text-[0.75rem] opacity-80">{t("closedDay")}</span>
              ) : (
                (index === 0 || day.endsWith("-01")) && (
                  <span className="text-[0.75rem] opacity-70">{format(day, { month: "short" })}</span>
                )
              )}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setOther(true)}
          aria-pressed={showCalendar}
          className="flex min-h-16 flex-none snap-start flex-col items-center justify-center rounded-2xl border-2 border-dashed border-navy/25 px-3 text-sm font-semibold text-night aria-pressed:border-solid aria-pressed:border-navy aria-pressed:bg-navy aria-pressed:text-white"
        >
          <span aria-hidden="true">📅</span>
          {t("otherDate")}
        </button>
      </div>
      <input type="hidden" name={name} value={value} />
      {showCalendar && (
        <div className="mt-2 max-w-64">
          <label htmlFor={id} className="sr-only">
            {label}
          </label>
          <input
            id={id}
            type="date"
            value={value}
            min={from}
            onChange={(event) => onChange(event.target.value)}
            className={ui.input}
            required
          />
        </div>
      )}
    </div>
  );
}
