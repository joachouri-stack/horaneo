import { getTranslations } from "next-intl/server";
import { NO_SHOW_ALERT } from "@/config/customers";

/** Encadré sur la fiche du client et du rendez-vous : client souvent absent ces derniers mois. */
export async function NoShowWarning({ count, className = "" }: { count: number; className?: string }) {
  if (count < NO_SHOW_ALERT.count) return null;
  const t = await getTranslations("manager.noShowAlert");
  return (
    <p
      role="status"
      className={`rounded-xl bg-[#fdf3e2] px-3.5 py-2.5 text-sm font-medium text-[#8a5212] ${className}`}
    >
      <span aria-hidden="true">⚠ </span>
      {t("warning", { count, months: NO_SHOW_ALERT.months })}
    </p>
  );
}
