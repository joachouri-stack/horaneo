"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { freeSlotsAction, moveAppointmentAction } from "@/app/(platform)/[locale]/espace/[tenantId]/actions";
import { ActionForm } from "@/components/admin/ActionForm";
import { DayStrip } from "@/components/manager/DayStrip";
import { FreeSlotPicker } from "@/components/manager/FreeSlotPicker";
import { ui } from "@/components/ui/styles";
import { isoWeekday } from "@/modules/booking/time";

/**
 * « Déplacer » un rendez-vous : le jour au doigt, puis un créneau libre à toucher (son créneau
 * actuel compte comme libre), comme pour un nouveau rendez-vous. Une heure à la main reste
 * possible (hors créneaux, jour fermé…).
 */
export function MoveAppointmentForm({
  tenantId,
  appointmentId,
  serviceIds,
  staff,
  defaults,
}: {
  tenantId: string;
  appointmentId: string;
  /** Prestations du rendez-vous (vide : prestations supprimées, heure à la main seulement). */
  serviceIds: string[];
  staff: { id: string; name: string }[];
  defaults: { staffId: string; date: string; time: string; today: string; closedWeekdays: number[] };
}) {
  const t = useTranslations("manager");
  const tManual = useTranslations("manager.manual");
  const [staffId, setStaffId] = useState(defaults.staffId);
  const [date, setDate] = useState(defaults.date);
  const [time, setTime] = useState(defaults.time);
  const [manualTime, setManualTime] = useState(false);
  const [free, setFree] = useState<string[] | null>(null);

  useEffect(() => {
    if (serviceIds.length === 0 || !date) return;
    let cancelled = false;
    void freeSlotsAction(tenantId, serviceIds, staffId, date, undefined, appointmentId).then((times) => {
      if (cancelled) return;
      setFree(times);
      // L'heure touchée n'est plus libre (autre jour, autre membre) : à choisir de nouveau.
      if (!manualTime) setTime((current) => (times.includes(current) ? current : ""));
    });
    return () => {
      cancelled = true;
    };
  }, [tenantId, appointmentId, serviceIds, staffId, date, manualTime]);

  return (
    <ActionForm action={moveAppointmentAction} submitLabel={t("appointment.move")} className="space-y-4">
      <input type="hidden" name="tenantId" value={tenantId} />
      <input type="hidden" name="id" value={appointmentId} />
      <input type="hidden" name="time" value={time} />
      {staff.length > 1 ? (
        <div>
          <label htmlFor="move-staff" className={ui.label}>
            {t("appointment.staff")}
          </label>
          <select
            id="move-staff"
            name="staffId"
            value={staffId}
            onChange={(event) => setStaffId(event.target.value)}
            className={ui.input}
          >
            {staff.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <input type="hidden" name="staffId" value={staffId} />
      )}
      <DayStrip
        name="date"
        id="move-date"
        label={t("appointment.date")}
        from={defaults.today}
        today={defaults.today}
        value={date}
        onChange={setDate}
        closedWeekdays={defaults.closedWeekdays}
      />
      {free !== null && (
        <div>
          <p className="mb-2 text-sm font-semibold text-night">{tManual("freeSlots")}</p>
          {free.length === 0 ? (
            <p className="text-sm text-ink/70">
              {defaults.closedWeekdays.includes(isoWeekday(date))
                ? tManual("closedDayHint")
                : tManual("noFreeSlots")}
            </p>
          ) : (
            <FreeSlotPicker
              free={free}
              time={time}
              onPick={(slot) => {
                setTime(slot);
                setManualTime(false);
              }}
            />
          )}
        </div>
      )}
      <div className="max-w-56">
        <label htmlFor="move-time" className={ui.label}>
          {free !== null && free.length > 0 ? tManual("otherTime") : t("appointment.time")}
        </label>
        <input
          id="move-time"
          type="time"
          step={300}
          value={manualTime || free === null ? time : ""}
          onChange={(event) => {
            setTime(event.target.value);
            setManualTime(Boolean(event.target.value));
          }}
          className={ui.input}
        />
      </div>
    </ActionForm>
  );
}
