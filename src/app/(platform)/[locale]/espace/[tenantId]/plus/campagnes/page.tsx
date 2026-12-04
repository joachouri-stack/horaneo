import { getTranslations } from "next-intl/server";
import { DashIcon, DASH_ICONS, panel } from "@/components/manager/DashboardWidgets";
import { FeatureLocked } from "@/components/manager/FeatureLocked";
import { Link } from "@/i18n/navigation";
import { managerPage } from "@/lib/manager/page";
import { listCampaigns } from "@/modules/campaigns/campaigns";
import { emailReach } from "@/modules/customers/consent";
import { canAccess } from "@/modules/team/access";

const STATUS_TONE = {
  draft: "bg-mist-50 text-ink/80",
  scheduled: "bg-[#fdf3e2] text-[#8a5212]",
  sending: "bg-accent-soft text-accent-strong",
  sent: "bg-success/15 text-[#1e6b48]",
  cancelled: "bg-mist-50 text-ink/60",
} as const;

/** Campagnes e-mail : la liste, et combien de clientes elles peuvent joindre. */
export default async function CampaignsPage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/plus/campagnes">) {
  const page = await managerPage(params, "marketing");
  // Pack sans campagnes e-mail : ce qu'elles apportent et le pack qui les comprend.
  if (!page.tenant.features.emailCampaigns)
    return (
      <FeatureLocked
        area="campaigns"
        feature="emailCampaigns"
        page={{ ...page, canSeePlans: canAccess(page.space, "owner") }}
      />
    );
  const t = await getTranslations("manager.campaigns");
  const [rows, reach] = await page.db((tx) =>
    Promise.all([listCampaigns(tx, page.tenantId), emailReach(tx, page.tenantId)]),
  );

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
            {t("title")}
          </h1>
          <p className="mt-1 text-ink-soft">{t("intro")}</p>
        </div>
        <Link
          href={`${page.base}/plus/campagnes/nouvelle`}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand px-5 text-[0.95rem] font-medium text-white"
        >
          <DashIcon d={DASH_ICONS.plus} className="h-5 w-5" />
          {t("new")}
        </Link>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-2xl bg-accent-soft/50 px-4 py-3">
        <p className="font-medium text-night">{t("reach", { count: reach.reachable })}</p>
        {canAccess(page.space, "owner") && (
          <Link
            href={`${page.base}/clientes/accord-offres`}
            className="inline-flex min-h-11 items-center text-sm font-medium text-accent underline underline-offset-4"
          >
            {t("reachLink")}
          </Link>
        )}
      </div>

      {rows.length === 0 ? (
        <p className={`${panel} text-ink-soft`}>{t("empty")}</p>
      ) : (
        <ul className={`${panel} divide-y divide-hairline !p-0`}>
          {rows.map((campaign) => (
            <li key={campaign.id}>
              <Link
                href={`${page.base}/plus/campagnes/${campaign.id}`}
                className="flex min-h-16 items-center justify-between gap-3 px-5 py-3 transition hover:bg-mist-50"
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium text-night">
                    {campaign.subject || t("untitled")}
                  </span>
                  <span className="block text-sm text-ink-soft">
                    {t("createdOn", { date: page.fmt.short(campaign.createdAt) })}
                  </span>
                </span>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-[0.8125rem] font-medium ${STATUS_TONE[campaign.status]}`}
                >
                  {t(`status.${campaign.status}`)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
