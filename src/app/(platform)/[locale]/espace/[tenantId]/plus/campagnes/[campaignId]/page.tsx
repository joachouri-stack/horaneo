import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden } from "@/components/admin/fields";
import { CampaignEditor } from "@/components/manager/campaigns/CampaignEditor";
import { CampaignPreview } from "@/components/manager/campaigns/CampaignPreview";
import { panel } from "@/components/manager/DashboardWidgets";
import { draftOf, editorChoices, previewCampaign } from "@/lib/manager/campaigns";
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
  const [t, tPreview] = await Promise.all([
    getTranslations("manager.campaigns"),
    getTranslations("manager.campaigns.preview"),
  ]);
  const campaign = await page.db((tx) => getCampaign(tx, page.tenantId, campaignId));
  if (!campaign) notFound();
  const sampleName = page.session.user.name?.trim().split(/\s+/)[0] || tPreview("sampleName");
  const [choices, preview] = await page.db((tx) =>
    Promise.all([
      editorChoices(
        tx,
        page.tenantId,
        page.locale,
        page.tenant.timezone,
        Boolean(page.tenant.features.giftCards),
      ),
      previewCampaign(tx, page.tenantId, campaign, sampleName),
    ]),
  );
  const draft = campaign.status === "draft";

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

      {/* Aperçu et test : à côté de l'éditeur sur ordinateur, en dessous sur téléphone. */}
      <section aria-labelledby="campaign-preview" className={`${panel} space-y-4 lg:sticky lg:top-6`}>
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
          <p className="text-sm text-ink-soft">{tPreview("testHint", { email: page.session.user.email })}</p>
        </ActionForm>
      </section>
    </div>
  );
}
