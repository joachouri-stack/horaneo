import { getTranslations } from "next-intl/server";
import { DashIcon, DASH_ICONS, panel } from "@/components/manager/DashboardWidgets";
import { FeatureLocked } from "@/components/manager/FeatureLocked";
import { Link } from "@/i18n/navigation";
import { managerPage } from "@/lib/manager/page";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden } from "@/components/admin/fields";
import { CampaignStatsRow } from "@/components/manager/campaigns/CampaignStatsRow";
import { listCampaigns } from "@/modules/campaigns/campaigns";
import { tenantAllowance } from "@/modules/campaigns/quota";
import { campaignStats, campaignsSuspension } from "@/modules/campaigns/tracking";
import { emailReach } from "@/modules/customers/consent";
import { canAccess } from "@/modules/team/access";
import { duplicateCampaignAction } from "../../actions";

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
  const now = new Date();
  // L'une après l'autre : elles partagent la connexion de la transaction.
  const { rows, reach, stats, allowance, suspension } = await page.db(async (tx) => {
    const rows = await listCampaigns(tx, page.tenantId);
    return {
      rows,
      reach: await emailReach(tx, page.tenantId),
      stats: await campaignStats(
        tx,
        rows.filter((row) => row.status !== "draft").map((row) => row.id),
      ),
      allowance: await tenantAllowance(tx, page.tenantId, now),
      suspension: await campaignsSuspension(tx, page.tenantId),
    };
  });
  const number = new Intl.NumberFormat(page.locale);
  /** Date utile d'une campagne : départ, date prévue, ou création du brouillon. */
  const dateOf = (campaign: (typeof rows)[number]) =>
    campaign.startedAt
      ? t("startedOn", { date: page.fmt.short(campaign.startedAt) })
      : campaign.status === "scheduled" && campaign.scheduledAt
        ? t("scheduledOn", { date: page.fmt.short(campaign.scheduledAt) })
        : t("createdOn", { date: page.fmt.short(campaign.createdAt) });
  const showsStats = rows.some((row) => stats.has(row.id));

  // Aucune fiche n'a d'e-mail : le lien mène à la liste des clients pour en ajouter.
  const noEmailAtAll = reach.total > 0 && reach.noEmail === reach.total;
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
            href={noEmailAtAll ? `${page.base}/clientes` : `${page.base}/clientes/accord-offres`}
            className="inline-flex min-h-11 items-center text-sm font-medium text-accent underline underline-offset-4"
          >
            {noEmailAtAll ? t("reachLinkNone") : t("reachLink")}
          </Link>
        )}
      </div>

      {suspension && (
        <div role="status" className="rounded-2xl border border-danger-line bg-danger-soft px-4 py-3">
          <p className="font-medium text-night">{t("suspended.title")}</p>
          <p className="mt-1 text-sm text-ink">{t(`suspended.${suspension.reason}`)}</p>
        </div>
      )}

      <p className="text-sm text-ink-soft">
        {t("monthUsage", { used: number.format(allowance.used), cap: number.format(allowance.cap) })}
      </p>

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
                  <span className="block text-sm text-ink-soft">{dateOf(campaign)}</span>
                </span>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-[0.8125rem] font-medium ${STATUS_TONE[campaign.status]}`}
                >
                  {t(`status.${campaign.status}`)}
                </span>
              </Link>
              {(stats.has(campaign.id) || campaign.status !== "draft") && (
                <div className="space-y-2 px-5 pb-4">
                  {stats.get(campaign.id) && campaign.status !== "scheduled" && (
                    <CampaignStatsRow stats={stats.get(campaign.id)!} locale={page.locale} />
                  )}
                  <ActionForm action={duplicateCampaignAction} submitLabel={t("duplicate")} variant="link">
                    <Hidden values={{ tenantId: page.tenantId, id: campaign.id }} />
                  </ActionForm>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {showsStats && <p className="text-sm text-ink-soft">{t("stats.openedNote")}</p>}
    </div>
  );
}
