"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { ActionForm } from "@/components/admin/ActionForm";
import { ui } from "@/components/ui/styles";
import { scheduleCampaignAction } from "@/app/(platform)/[locale]/espace/[tenantId]/actions";

/**
 * Envoi d'un brouillon : tout de suite ou à une date choisie, après la confirmation
 * « Envoyer à 412 clientes ? ». Le nombre affiché est vérifié de nouveau au moment de confirmer.
 */
export function CampaignSend({
  tenantId,
  campaignId,
  count,
  today,
}: {
  tenantId: string;
  campaignId: string;
  count: number;
  /** Date du jour chez l'établissement (AAAA-MM-JJ). */
  today: string;
}) {
  const t = useTranslations("manager.campaigns.send");
  const locale = useLocale();
  const [when, setWhen] = useState<"now" | "later">("now");
  const [date, setDate] = useState(today);
  const [time, setTime] = useState("10:00");
  const day = date
    ? new Intl.DateTimeFormat(locale, {
        weekday: "long",
        day: "numeric",
        month: "long",
        timeZone: "UTC",
      }).format(new Date(`${date}T12:00:00Z`))
    : "";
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
      <p className="text-sm text-ink-soft">{t("hint")}</p>
    </ActionForm>
  );
}
