import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden } from "@/components/admin/fields";
import { CampaignEditor } from "@/components/manager/campaigns/CampaignEditor";
import { CampaignPreview } from "@/components/manager/campaigns/CampaignPreview";
import { panel } from "@/components/manager/DashboardWidgets";
import { draftOf, editorChoices, previewCampaign, recipientsPreview } from "@/lib/manager/campaigns";
import { Link } from "@/i18n/navigation";
import { canAccess } from "@/modules/team/access";
import { managerPage } from "@/lib/manager/page";
import { getCampaign } from "@/modules/campaigns/campaigns";
import { deleteCampaignAction, sendCampaignTestAction } from "../../../actions";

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
  const [t, tPreview, tRecipients] = await Promise.all([
    getTranslations("manager.campaigns"),
    getTranslations("manager.campaigns.preview"),
    getTranslations("manager.campaigns.recipients"),
  ]);
  const campaign = await page.db((tx) => getCampaign(tx, page.tenantId, campaignId));
  if (!campaign) notFound();
  const sampleName = page.session.user.name?.trim().split(/\s+/)[0] || tPreview("sampleName");
  const draft = campaign.status === "draft";
  // L'une après l'autre : elles partagent la connexion de la transaction.
  const { choices, preview, recipients } = await page.db(async (tx) => ({
    choices: await editorChoices(
      tx,
      page.tenantId,
      page.businessId,
      page.locale,
      page.tenant.timezone,
      Boolean(page.tenant.features.giftCards),
    ),
    preview: await previewCampaign(tx, page.tenantId, campaign, sampleName),
    recipients: draft ? await recipientsPreview(tx, campaign) : null,
  }));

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
          <p className={`${panel} text-ink-soft`}>{t("readOnly")}</p>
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
      <div className="space-y-4 lg:sticky lg:top-6">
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
      </div>
    </div>
  );
}
