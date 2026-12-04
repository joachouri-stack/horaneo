import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden } from "@/components/admin/fields";
import { CampaignEditor } from "@/components/manager/campaigns/CampaignEditor";
import { CampaignPreview } from "@/components/manager/campaigns/CampaignPreview";
import { CampaignSend } from "@/components/manager/campaigns/CampaignSend";
import { panel } from "@/components/manager/DashboardWidgets";
import { draftOf, editorChoices, previewCampaign, recipientsPreview } from "@/lib/manager/campaigns";
import { dateFormatter } from "@/lib/format";
import { Link } from "@/i18n/navigation";
import { canAccess } from "@/modules/team/access";
import { managerPage } from "@/lib/manager/page";
import { utcToLocal } from "@/modules/booking/time";
import { getCampaign } from "@/modules/campaigns/campaigns";
import { campaignSendPlan, platformDailyAllowance, tenantAllowance } from "@/modules/campaigns/quota";
import { campaignProgress } from "@/modules/campaigns/sending";
import { cancelCampaignAction, deleteCampaignAction, sendCampaignTestAction } from "../../../actions";

/**
 * Une campagne : l'éditeur (brouillon), l'aperçu sur téléphone et sur ordinateur, et
 * « M'envoyer un test ». Une campagne partie s'affiche sans pouvoir être modifiée.
 */
export default async function CampaignPage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/plus/campagnes/[campaignId]">) {
  const page = await managerPage(params, "marketing");
  if (!page.tenant.features.emailCampaigns) notFound();
  const { campaignId } = await params;
  const [t, tPreview, tRecipients, tSend] = await Promise.all([
    getTranslations("manager.campaigns"),
    getTranslations("manager.campaigns.preview"),
    getTranslations("manager.campaigns.recipients"),
    getTranslations("manager.campaigns.send"),
  ]);
  const campaign = await page.db((tx) => getCampaign(tx, page.tenantId, campaignId));
  if (!campaign) notFound();
  const sampleName = page.session.user.name?.trim().split(/\s+/)[0] || tPreview("sampleName");
  const draft = campaign.status === "draft";
  const now = new Date();
  // L'une après l'autre : elles partagent la connexion de la transaction.
  const { choices, preview, recipients, progress, plans, waiting } = await page.db(async (tx) => {
    const recipients = draft ? await recipientsPreview(tx, campaign) : null;
    return {
      choices: await editorChoices(
        tx,
        page.tenantId,
        page.businessId,
        page.locale,
        page.tenant.timezone,
        Boolean(page.tenant.features.giftCards),
      ),
      preview: await previewCampaign(tx, page.tenantId, campaign, sampleName),
      recipients,
      progress: draft ? null : await campaignProgress(tx, page.tenantId, campaign.id),
      // Plafonds : la gérante voit avant d'envoyer si la campagne devra être étalée.
      plans: recipients
        ? {
            now: await campaignSendPlan(tx, page.tenantId, recipients.count, true, now),
            later: await campaignSendPlan(tx, page.tenantId, recipients.count, false, now),
          }
        : null,
      waiting:
        campaign.status === "sending"
          ? {
              tenant: await tenantAllowance(tx, page.tenantId, now),
              daily: await platformDailyAllowance(tx, now),
            }
          : null,
    };
  });
  const today = utcToLocal(now, page.tenant.timezone).date;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:items-start">
      <div className="min-w-0 space-y-4">
        <div>
          <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
            {campaign.subject || t("untitled")}
          </h1>
          <p className="mt-1 text-sm text-ink-soft">{t(`status.${campaign.status}`)}</p>
        </div>
        {draft ? (
          <CampaignEditor tenantId={page.tenantId} draft={draftOf(campaign)} choices={choices} />
        ) : (
          <section aria-labelledby="campaign-status" className={`${panel} space-y-4`}>
            <h2 id="campaign-status" className="font-display text-[1.1rem] font-semibold text-night">
              {tSend("title")}
            </h2>
            {campaign.status === "scheduled" && campaign.scheduledAt && (
              <>
                <p className="text-[1.05rem] font-medium text-night">
                  {/* « Tout de suite » : part au prochain passage de la tâche planifiée. */}
                  {campaign.scheduledAt <= now
                    ? tSend("startingSoon", { count: campaign.recipientsCount })
                    : tSend("scheduledFor", {
                        count: campaign.recipientsCount,
                        day: page.fmt.day(campaign.scheduledAt),
                        time: page.fmt.time(campaign.scheduledAt),
                      })}
                </p>
                <p className="text-sm text-ink-soft">{tSend("scheduledHint")}</p>
                <ActionForm
                  action={cancelCampaignAction}
                  submitLabel={tSend("cancel")}
                  variant="dangerOutline"
                  confirm={tSend("cancelConfirm")}
                  successMessage={tSend("cancelled")}
                >
                  <Hidden values={{ tenantId: page.tenantId, id: campaign.id }} />
                </ActionForm>
              </>
            )}
            {campaign.status === "sending" && progress && (
              <>
                <p className="text-[1.05rem] font-medium text-night">
                  {progress.total > 0
                    ? tSend("sending", { done: progress.done, total: progress.total })
                    : tSend("starting")}
                </p>
                <div
                  className="h-2.5 overflow-hidden rounded-full bg-mist-50"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={progress.total}
                  aria-valuenow={progress.done}
                >
                  <div
                    className="h-full rounded-full bg-brand"
                    style={{
                      width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%`,
                    }}
                  />
                </div>
                <p className="text-sm text-ink-soft">{tSend("sendingHint")}</p>
                {waiting && waiting.tenant.remainingToSend === 0 ? (
                  <p className="rounded-xl bg-mist-50 px-3 py-2 text-sm text-night">
                    {tSend("waitingMonth", {
                      date: dateFormatter(page.locale, { day: "numeric", month: "long", timeZone: "UTC" })(
                        new Date(`${waiting.tenant.nextPeriodStart}T12:00:00Z`),
                      ),
                    })}
                  </p>
                ) : (
                  waiting &&
                  waiting.daily.remaining === 0 && (
                    <p className="rounded-xl bg-mist-50 px-3 py-2 text-sm text-night">
                      {tSend("waitingDay")}
                    </p>
                  )
                )}
              </>
            )}
            {campaign.status === "sent" && (
              <p className="text-[1.05rem] font-medium text-night">
                {tSend("sentOn", {
                  count: campaign.recipientsCount,
                  day: page.fmt.short(campaign.sentAt ?? campaign.updatedAt),
                })}
              </p>
            )}
            {progress && progress.total > 0 && campaign.status !== "scheduled" && (
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {(["sent", "skipped", "failed", "bounced", "complained", "unsubscribed"] as const)
                  .filter((key) => key === "sent" || (progress[key] ?? 0) > 0)
                  .map((key) => (
                    <div key={key} className="rounded-xl bg-mist-50 px-3 py-2">
                      <dt className="text-[0.8125rem] text-ink-soft">{tSend(`results.${key}`)}</dt>
                      <dd className="font-display text-[1.25rem] font-semibold text-night tabular-nums">
                        {progress[key] ?? 0}
                      </dd>
                    </div>
                  ))}
              </dl>
            )}
            <p className="text-sm text-ink-soft">
              {campaign.status === "scheduled" ? t("readOnlyScheduled") : t("readOnly")}
            </p>
          </section>
        )}
        {draft && (
          <ActionForm
            action={deleteCampaignAction}
            submitLabel={t("delete")}
            variant="dangerOutline"
            confirm={t("deleteConfirm")}
          >
            <Hidden values={{ tenantId: page.tenantId, id: campaign.id }} />
          </ActionForm>
        )}
      </div>

      {/* Destinataires, aperçu et test : à côté de l'éditeur sur ordinateur, en dessous sur téléphone. */}
      <div className="space-y-4">
        {recipients && (
          <section aria-labelledby="campaign-recipients" className={`${panel} space-y-3`}>
            <h2 id="campaign-recipients" className="font-display text-[1.1rem] font-semibold text-night">
              {tRecipients("title")}
            </h2>
            <p className="text-[1.05rem] font-medium text-night">
              {recipients.count > 0 ? tRecipients("count", { count: recipients.count }) : tRecipients("none")}
            </p>
            <p className="text-sm text-ink-soft">
              {tRecipients(`segment.${campaign.audience.segment}`, {
                months: campaign.audience.inactiveMonths ?? 0,
              })}{" "}
              {tRecipients("exact")}
            </p>
            {recipients.count > 0 && (
              <details className="group rounded-xl border border-hairline">
                <summary className="flex min-h-12 cursor-pointer items-center px-4 font-medium text-accent">
                  {tRecipients("show")}
                </summary>
                <ul className="max-h-80 divide-y divide-hairline overflow-y-auto border-t border-hairline">
                  {recipients.rows.map((row) => (
                    <li key={row.email} className="px-4 py-2">
                      <span className="block font-medium text-night">
                        {[row.firstName, row.lastName].filter(Boolean).join(" ")}
                      </span>
                      <span className="block truncate text-sm text-ink-soft">{row.email}</span>
                    </li>
                  ))}
                </ul>
                {recipients.count > recipients.rows.length && (
                  <p className="border-t border-hairline px-4 py-2 text-sm text-ink-soft">
                    {tRecipients("more", { count: recipients.count - recipients.rows.length })}
                  </p>
                )}
              </details>
            )}
            {canAccess(page.space, "owner") && (
              <Link
                href={`${page.base}/clientes/accord-offres`}
                className="inline-flex min-h-11 items-center text-sm font-medium text-accent underline underline-offset-4"
              >
                {tRecipients("why")}
              </Link>
            )}
          </section>
        )}
        <section aria-labelledby="campaign-preview" className={`${panel} space-y-4`}>
          <h2 id="campaign-preview" className="font-display text-[1.1rem] font-semibold text-night">
            {tPreview("title")}
          </h2>
          {preview && (
            <CampaignPreview html={preview.html} subject={preview.subject} from={preview.tenant.name} />
          )}
          <p className="text-sm text-ink-soft">{tPreview("sample", { firstName: sampleName })}</p>
          <ActionForm
            action={sendCampaignTestAction}
            submitLabel={tPreview("test")}
            variant="secondary"
            successMessage={tPreview("testDone")}
          >
            <Hidden values={{ tenantId: page.tenantId, id: campaign.id }} />
            <p className="text-sm text-ink-soft">
              {tPreview("testHint", { email: page.session.user.email })}
            </p>
          </ActionForm>
        </section>
        {draft && recipients && plans && (
          <section aria-labelledby="campaign-send" className={`${panel} space-y-4`}>
            <h2 id="campaign-send" className="font-display text-[1.1rem] font-semibold text-night">
              {tSend("title")}
            </h2>
            <CampaignSend
              tenantId={page.tenantId}
              campaignId={campaign.id}
              count={recipients.count}
              plans={plans}
              today={today}
            />
          </section>
        )}
      </div>
    </div>
  );
}
