import { getTranslations } from "next-intl/server";
import { NO_SHOW_ALERT } from "@/config/customers";

/**
 * Pastille « 2 absences » à côté du nom d'un client souvent absent (seuil et période dans la
 * configuration) : la gérante pense à confirmer ou à demander un acompte.
 */
export async function NoShowBadge({ count }: { count: number }) {
  if (count < NO_SHOW_ALERT.count) return null;
  const t = await getTranslations("manager.noShowAlert");
  return (
    <span
      title={t("hint", { count, months: NO_SHOW_ALERT.months })}
      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#fdf3e2] px-2 py-px text-[0.75rem] font-medium text-[#8a5212]"
    >
      <span aria-hidden="true">⚠</span>
      {t("badge", { count })}
    </span>
  );
}
