import { getTranslations } from "next-intl/server";
import { rate, type CampaignStats } from "@/modules/campaigns/tracking";

/**
 * Résultats d'une campagne en une ligne de chiffres : destinataires, livrés, ouvertures
 * (estimation, signalée par un astérisque), clics, désinscriptions.
 */
export async function CampaignStatsRow({ stats, locale }: { stats: CampaignStats; locale: string }) {
  const t = await getTranslations("manager.campaigns.stats");
  const number = new Intl.NumberFormat(locale);
  const items = [
    { key: "recipients", value: stats.recipients, share: null },
    { key: "delivered", value: stats.delivered, share: rate(stats.delivered, stats.sent) },
    { key: "opened", value: stats.opened, share: rate(stats.opened, stats.delivered) },
    { key: "clicked", value: stats.clicked, share: rate(stats.clicked, stats.delivered) },
    { key: "unsubscribed", value: stats.unsubscribed, share: null },
  ] as const;
  return (
    <dl className="grid grid-cols-3 gap-2 sm:grid-cols-5">
      {items.map((item) => (
        <div key={item.key} className="rounded-xl bg-mist-50 px-3 py-2">
          <dt className="text-[0.8125rem] text-ink-soft">{t(item.key)}</dt>
          <dd className="font-display text-[1.1rem] font-semibold text-night tabular-nums">
            {number.format(item.value)}
            {item.share !== null && item.value > 0 && (
              <span className="ml-1 text-[0.8125rem] font-normal text-ink-soft">
                {t("share", { percent: number.format(item.share) })}
              </span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
