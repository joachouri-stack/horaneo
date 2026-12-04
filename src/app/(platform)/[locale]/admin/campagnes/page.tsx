import { getTranslations, setRequestLocale } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { AdminSubNav } from "@/components/admin/AdminSubNav";
import { Hidden } from "@/components/admin/fields";
import { ui } from "@/components/ui/styles";
import { CAMPAIGN_SAFETY } from "@/config/campaigns";
import { Link } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/translator";
import { adminQuery } from "@/lib/admin/mutation";
import { requireAdmin } from "@/lib/auth/session";
import { formatDate } from "@/lib/format";
import { adminCampaigns, rate, suspendedTenants } from "@/modules/campaigns/tracking";
import { resumeCampaignsAction, stopCampaignAction, suspendCampaignsAction } from "./actions";

const STATUS_TONE = {
  draft: "bg-mist-50 text-ink/80",
  scheduled: "bg-[#fdf3e2] text-[#8a5212]",
  sending: "bg-accent-soft text-accent-strong",
  sent: "bg-success/15 text-[#1e6b48]",
  cancelled: "bg-mist-50 text-ink/60",
} as const;

/**
 * Campagnes e-mail de tous les clients : résultats, plaintes et adresses invalides, clients
 * suspendus. L'administratrice peut suspendre les campagnes d'un client ou arrêter une campagne.
 */
export default async function AdminCampaignsPage({ params }: PageProps<"/[locale]/admin/campagnes">) {
  const locale = resolveLocale((await params).locale);
  setRequestLocale(locale);
  await requireAdmin(locale);
  const [t, tStatus, tIntro, { rows, suspended }] = await Promise.all([
    getTranslations("admin.campaigns"),
    getTranslations("manager.campaigns.status"),
    getTranslations("admin.intro"),
    adminQuery(async (tx) => ({ rows: await adminCampaigns(tx), suspended: await suspendedTenants(tx) })),
  ]);
  const number = new Intl.NumberFormat(locale);

  return (
    <main id="contenu" className="mx-auto max-w-5xl space-y-6 px-4 py-8 lg:mx-0 lg:px-8">
      <h1 className="text-3xl font-extrabold">{t("title")}</h1>
      <AdminSubNav group="clients" current="/admin/campagnes" intro={tIntro("campaigns")} />
      <p className="text-sm text-ink/70">
        {t("safety", {
          complaints: number.format(CAMPAIGN_SAFETY.maxComplaintPercent),
          bounces: number.format(CAMPAIGN_SAFETY.maxBouncePercent),
          min: CAMPAIGN_SAFETY.minSent,
        })}
      </p>

      <section className={ui.card} aria-labelledby="suspended-title">
        <h2 id="suspended-title" className="text-xl font-bold">
          {t("suspendedTitle", { count: suspended.length })}
        </h2>
        {suspended.length === 0 ? (
          <p className="mt-2 text-ink/70">{t("suspendedNone")}</p>
        ) : (
          <ul className="mt-3 divide-y divide-hairline">
            {suspended.map((tenant) => (
              <li key={tenant.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <Link href={`/admin/clients/${tenant.id}`} className="font-bold text-night underline">
                    {tenant.name}
                  </Link>
                  <p className="text-sm text-ink/70">
                    {t(`reason.${tenant.reason ?? "admin"}`)} ·{" "}
                    {t("since", { date: tenant.at ? formatDate(tenant.at, locale) : "—" })}
                  </p>
                </div>
                <ActionForm
                  action={resumeCampaignsAction}
                  submitLabel={t("resume")}
                  variant="secondary"
                  confirm={t("resumeConfirm", { name: tenant.name })}
                  className="flex flex-wrap items-center gap-3"
                >
                  <Hidden values={{ tenantId: tenant.id }} />
                </ActionForm>
              </li>
            ))}
          </ul>
        )}
      </section>

      {rows.length === 0 ? (
        <p className={ui.card}>{t("empty")}</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => {
            const date = row.startedAt ?? row.scheduledAt;
            const complaints = rate(row.stats.complained, row.stats.sent);
            const bounces = rate(row.stats.bounced, row.stats.sent);
            const figures: {
              key:
                | "recipients"
                | "sent"
                | "delivered"
                | "opened"
                | "clicked"
                | "unsubscribed"
                | "bounces"
                | "complaints";
              value: string;
              alert?: boolean;
            }[] = [
              { key: "recipients", value: number.format(row.stats.recipients || row.recipientsCount) },
              { key: "sent", value: number.format(row.stats.sent) },
              { key: "delivered", value: number.format(row.stats.delivered) },
              { key: "opened", value: number.format(row.stats.opened) },
              { key: "clicked", value: number.format(row.stats.clicked) },
              { key: "unsubscribed", value: number.format(row.stats.unsubscribed) },
              {
                key: "bounces",
                value: t("percent", { value: number.format(bounces) }),
                alert: bounces > CAMPAIGN_SAFETY.maxBouncePercent,
              },
              {
                key: "complaints",
                value: t("percent", { value: number.format(complaints) }),
                alert: complaints > CAMPAIGN_SAFETY.maxComplaintPercent,
              },
            ];
            return (
              <li key={row.id} className={`${ui.card} space-y-3`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link href={`/admin/clients/${row.tenantId}`} className="font-bold text-night underline">
                      {row.tenantName}
                    </Link>
                    <p className="truncate font-semibold">{row.subject}</p>
                    <p className="text-sm text-ink/70">{date ? formatDate(date, locale) : "—"}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {row.flaggedAt && (
                      <span className="rounded-full bg-danger-soft px-2.5 py-0.5 text-[0.8125rem] font-semibold text-danger">
                        {t("flagged")}
                      </span>
                    )}
                    {row.suspendedAt && (
                      <span className="rounded-full bg-danger-soft px-2.5 py-0.5 text-[0.8125rem] font-semibold text-danger">
                        {t("tenantSuspended")}
                      </span>
                    )}
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[0.8125rem] font-medium ${STATUS_TONE[row.status]}`}
                    >
                      {tStatus(row.status)}
                    </span>
                  </div>
                </div>
                <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
                  {figures.map((figure) => (
                    <div
                      key={figure.key}
                      className={`rounded-xl px-3 py-2 ${figure.alert ? "bg-danger-soft" : "bg-mist-50"}`}
                    >
                      <dt className="text-[0.8125rem] text-ink/70">{t(`figures.${figure.key}`)}</dt>
                      <dd className={`font-bold tabular-nums ${figure.alert ? "text-danger" : "text-night"}`}>
                        {figure.value}
                      </dd>
                    </div>
                  ))}
                </dl>
                <div className="flex flex-wrap gap-x-6 gap-y-2">
                  {(row.status === "sending" || row.status === "scheduled") && (
                    <ActionForm
                      action={stopCampaignAction}
                      submitLabel={t("stop")}
                      variant="danger"
                      confirm={t("stopConfirm")}
                      className="flex flex-wrap items-center gap-3"
                    >
                      <Hidden values={{ tenantId: row.tenantId, id: row.id }} />
                    </ActionForm>
                  )}
                  {row.suspendedAt ? (
                    <ActionForm
                      action={resumeCampaignsAction}
                      submitLabel={t("resume")}
                      variant="link"
                      confirm={t("resumeConfirm", { name: row.tenantName })}
                      className="flex flex-wrap items-center gap-3"
                    >
                      <Hidden values={{ tenantId: row.tenantId }} />
                    </ActionForm>
                  ) : (
                    <ActionForm
                      action={suspendCampaignsAction}
                      submitLabel={t("suspend")}
                      variant="link"
                      confirm={t("suspendConfirm", { name: row.tenantName })}
                      className="flex flex-wrap items-center gap-3"
                    >
                      <Hidden values={{ tenantId: row.tenantId }} />
                    </ActionForm>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-sm text-ink/70">{t("openedNote")}</p>
    </main>
  );
}
