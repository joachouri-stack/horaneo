import { getTranslations } from "next-intl/server";
import { panel } from "@/components/manager/DashboardWidgets";
import { ui } from "@/components/ui/styles";
import type { PlanFeatures } from "@/db/schema";
import type { Transaction } from "@/db/client";
import type { Locale } from "@/i18n/locales";
import { Link } from "@/i18n/navigation";
import { firstPlanWith } from "@/modules/billing/plans";

export type LockedArea = "documents" | "invoices" | "quotes" | "forms" | "pdf" | "assistant" | "campaigns";

/**
 * Rubrique que le pack ne comprend pas (lien direct, favori, ancien lien) : au lieu d'une page
 * introuvable, ce qu'elle apporte, le premier pack qui la comprend (configuration des packs) et,
 * pour la gérante, le lien vers les packs.
 */
export async function FeatureLocked({
  area,
  feature,
  page,
}: {
  area: LockedArea;
  feature: keyof PlanFeatures;
  page: {
    base: string;
    locale: Locale;
    canSeePlans: boolean;
    db: <T>(fn: (tx: Transaction) => Promise<T>) => Promise<T>;
  };
}) {
  const t = await getTranslations("manager.locked");
  const plan = (await page.db((tx) => firstPlanWith(tx, feature, page.locale))) ?? "none";
  return (
    <div className="space-y-6">
      <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
        {t(`titles.${area}`)}
      </h1>
      <section className={`${panel} space-y-3`}>
        <p className="font-medium text-night">{t(`included.${area}`, { plan })}</p>
        <p className="text-ink-soft">{t(`texts.${area}`)}</p>
        {page.canSeePlans && (
          <Link href={`${page.base}/plus/abonnement`} className={`${ui.primaryButton} sm:w-auto`}>
            {t("cta")}
          </Link>
        )}
      </section>
    </div>
  );
}
