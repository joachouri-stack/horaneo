"use client";

import { dateFormatter } from "@/lib/format";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { ActionForm } from "@/components/admin/ActionForm";
import { ui } from "@/components/ui/styles";
import { scheduleCampaignAction } from "@/app/(platform)/[locale]/espace/[tenantId]/actions";

/** Comment partira la campagne (plafond du mois du client, plafond de la journée). */
export type SendPlan = {
  thisMonth: number;
  nextMonth: number;
  days: number;
  cap: number;
  remaining: number;
  /** Premier jour du mois suivant (AAAA-MM-JJ). */
  nextPeriodStart: string;
  needsSpread: boolean;
};

/**
 * Envoi d'un brouillon : tout de suite ou à une date choisie, après la confirmation
 * « Envoyer à 412 clientes ? ». Le nombre affiché est vérifié de nouveau au moment de confirmer.
 */
export function CampaignSend({
  tenantId,
  campaignId,
  count,
  today,
  plans,
}: {
  tenantId: string;
  campaignId: string;
  count: number;
  /** Étalement éventuel : envoi tout de suite, ou programmé. */
  plans: { now: SendPlan; later: SendPlan };
  /** Date du jour chez l'établissement (AAAA-MM-JJ). */
  today: string;
}) {
  const t = useTranslations("manager.campaigns.send");
  const locale = useLocale();
  const [when, setWhen] = useState<"now" | "later">("now");
  const [date, setDate] = useState(today);
  const [time, setTime] = useState("10:00");
  const day = date
    ? dateFormatter(locale, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })(
        new Date(`${date}T12:00:00Z`),
      )
    : "";
  const plan = plans[when];
  const number = new Intl.NumberFormat(locale);
  // « 1er janvier » : le mois suivant commence toujours le premier.
  const nextStart = dateFormatter(locale, { day: "numeric", month: "long", timeZone: "UTC" })(
    new Date(`${plan.nextPeriodStart}T12:00:00Z`),
  );
  const choice =
    "flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-hairline px-4 py-2 transition has-[:checked]:border-accent has-[:checked]:bg-accent-soft/40";

  if (count === 0) return <p className="text-sm text-ink-soft">{t("nobody")}</p>;

  return (
    <ActionForm
      action={scheduleCampaignAction}
      submitLabel={when === "now" ? t("submitNow", { count }) : t("submitLater")}
      confirm={when === "now" ? t("confirmNow", { count }) : t("confirmLater", { count, day, time })}
      successMessage={when === "now" ? t("doneNow") : t("doneLater")}
      className="space-y-4"
    >
      <input type="hidden" name="tenantId" value={tenantId} />
      <input type="hidden" name="id" value={campaignId} />
      <input type="hidden" name="expected" value={count} />
      <fieldset className="space-y-2">
        <legend className="sr-only">{t("when")}</legend>
        {(["now", "later"] as const).map((key) => (
          <label key={key} className={choice}>
            <input
              type="radio"
              name="when"
              value={key}
              checked={when === key}
              onChange={() => setWhen(key)}
              className="h-5 w-5 accent-navy"
            />
            <span>{t(key)}</span>
          </label>
        ))}
      </fieldset>
      {when === "later" && (
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="campaign-date" className={ui.label}>
              {t("date")}
            </label>
            <input
              id="campaign-date"
              name="date"
              type="date"
              required
              min={today}
              value={date}
              onChange={(event) => setDate(event.target.value)}
              className={ui.input}
            />
          </div>
          <div>
            <label htmlFor="campaign-time" className={ui.label}>
              {t("time")}
            </label>
            <input
              id="campaign-time"
              name="time"
              type="time"
              required
              step={900}
              value={time}
              onChange={(event) => setTime(event.target.value)}
              className={ui.input}
            />
          </div>
        </div>
      )}
      {plan.needsSpread && (
        <div className="space-y-3 rounded-xl bg-[#fdf3e2] p-4 text-[#6b3f0c]">
          {plan.nextMonth > 0 && (
            <p>
              {t("overMonth", {
                cap: number.format(plan.cap),
                remaining: number.format(plan.remaining),
                thisMonth: plan.thisMonth,
                nextMonth: plan.nextMonth,
                date: nextStart,
              })}
            </p>
          )}
          {plan.days > 1 && <p>{t("overDay", { days: plan.days })}</p>}
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              name="spread"
              value="yes"
              required
              data-error-label={t("spreadShort")}
              className="mt-0.5 h-6 w-6 shrink-0 accent-navy"
            />
            <span className="font-medium">{t("spread")}</span>
          </label>
        </div>
      )}
      <p className="text-sm text-ink-soft">{t("hint")}</p>
    </ActionForm>
  );
}
