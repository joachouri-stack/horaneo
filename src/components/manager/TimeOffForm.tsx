"use client";

import { useLocale, useTranslations } from "next-intl";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { createTimeOffAction } from "@/app/(platform)/[locale]/espace/[tenantId]/actions";
import { DayStrip } from "@/components/manager/DayStrip";
import { ui } from "@/components/ui/styles";
import { Link } from "@/i18n/navigation";
import type { ActionResult } from "@/lib/actions/result";

type Props = {
  tenantId: string;
  kind: "block" | "leave" | "closure";
  staff: { id: string; name: string }[];
  today: string;
  timeZone: string;
  /** Modification d'une indisponibilité existante : ses valeurs actuelles. */
  initial?: {
    id: string;
    staffId: string | null;
    date: string;
    from: string;
    to: string;
    startDate: string;
    endDate: string;
    reason: string;
  };
};

/** Bloquer un créneau, poser un congé ou fermer l'établissement ; signale les rendez-vous déjà pris. */
export function TimeOffForm({ tenantId, kind, staff, today, timeZone, initial }: Props) {
  const t = useTranslations("manager.unavailability");
  const tErrors = useTranslations("errors");
  const tCommon = useTranslations("common");
  const [state, action, pending] = useActionState(createTimeOffAction, null as ActionResult<unknown> | null);
  const formRef = useRef<HTMLFormElement>(null);
  // Jours choisis au doigt (bande des jours) : gardés ici pour l'envoi.
  const [date, setDate] = useState(initial?.date ?? today);
  const [startDate, setStartDate] = useState(initial?.startDate ?? today);
  const [endDate, setEndDate] = useState(initial?.endDate ?? today);
  const [staffId, setStaffId] = useState(initial?.staffId ?? staff[0]?.id ?? "");
  useEffect(() => {
    // Création : le formulaire est vidé ; modification : les nouvelles valeurs restent affichées.
    if (state?.ok && !initial) formRef.current?.reset();
  }, [state, initial]);
  const conflictList = state?.ok
    ? ((state.data as { conflicts: { id: string; startsAt: Date | string }[] } | undefined)?.conflicts ?? [])
    : [];
  const conflicts = conflictList.length;
  const when = new Intl.DateTimeFormat(useLocale(), {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  const pill =
    "min-h-11 rounded-full border-2 border-navy/15 px-4 font-semibold text-night aria-pressed:border-navy aria-pressed:bg-navy aria-pressed:text-white";
  const field = (name: string, label: string, type: string, defaultValue?: string) => (
    <div>
      <label htmlFor={`to-${name}`} className={ui.label}>
        {label}
      </label>
      <input
        id={`to-${name}`}
        name={name}
        type={type}
        defaultValue={defaultValue}
        required
        className={ui.input}
      />
    </div>
  );

  return (
    <form
      ref={formRef}
      // Envoi manuel : la saisie reste en place si le serveur signale une erreur
      // (l'envoi natif de React viderait le formulaire).
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => action(data));
      }}
      className="space-y-4"
    >
      <input type="hidden" name="tenantId" value={tenantId} />
      <input type="hidden" name="kind" value={kind} />
      {initial && <input type="hidden" name="id" value={initial.id} />}
      {/* Une seule personne dans l'équipe : pas de choix à faire. */}
      {kind !== "closure" && staff.length === 1 && <input type="hidden" name="staffId" value={staff[0].id} />}
      {/* Qui : une pastille par membre. */}
      {kind !== "closure" && staff.length > 1 && (
        <div>
          <p className={ui.label}>{t("staff")}</p>
          <div className="flex flex-wrap gap-2">
            {staff.map((member) => (
              <button
                key={member.id}
                type="button"
                onClick={() => setStaffId(member.id)}
                aria-pressed={staffId === member.id}
                className={pill}
              >
                {member.name}
              </button>
            ))}
          </div>
          <input type="hidden" name="staffId" value={staffId} />
        </div>
      )}
      {kind === "block" ? (
        <>
          <DayStrip
            name="date"
            id="to-date"
            label={t("date")}
            from={today}
            today={today}
            value={date}
            onChange={setDate}
          />
          <div className="grid max-w-sm grid-cols-2 gap-3">
            {field("from", t("from"), "time", initial?.from ?? "12:00")}
            {field("to", t("to"), "time", initial?.to ?? "13:00")}
          </div>
        </>
      ) : (
        <>
          <DayStrip
            name="startDate"
            id="to-start"
            label={t("startDate")}
            from={today}
            today={today}
            value={startDate}
            onChange={(day) => {
              setStartDate(day);
              // La fin ne peut pas précéder le début : elle le suit.
              if (endDate < day) setEndDate(day);
            }}
          />
          <DayStrip
            name="endDate"
            id="to-end"
            label={t("endDate")}
            from={startDate}
            today={today}
            value={endDate < startDate ? startDate : endDate}
            onChange={setEndDate}
          />
        </>
      )}
      {/* Motif facultatif : replié, ouvert s'il y en a déjà un. */}
      <details open={Boolean(initial?.reason)}>
        <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-night underline">
          {t("addReason")}
        </summary>
        <div className="mt-2">
          <label htmlFor="to-reason" className={ui.label}>
            {t("reason")}
          </label>
          <input id="to-reason" name="reason" defaultValue={initial?.reason} className={ui.input} />
        </div>
      </details>
      {state && !state.ok && (
        <p role="alert" className={ui.error}>
          {tErrors(state.error)}
        </p>
      )}
      {state?.ok && (
        <div role="status" className={conflicts > 0 ? ui.warning : ui.success}>
          <p>{conflicts > 0 ? t("conflicts", { count: conflicts }) : tCommon("saved")}</p>
          {conflicts > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {conflictList.map((item) => (
                <li key={item.id}>
                  <Link
                    href={`/espace/${tenantId}/rendez-vous/${item.id}`}
                    className="font-semibold underline"
                  >
                    {when.format(new Date(item.startsAt))}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <button type="submit" disabled={pending} className={`${ui.primaryButton} sm:w-auto`}>
        {t("save")}
      </button>
    </form>
  );
}
