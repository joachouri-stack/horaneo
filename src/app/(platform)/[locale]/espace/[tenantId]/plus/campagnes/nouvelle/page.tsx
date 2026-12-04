import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { CampaignEditor } from "@/components/manager/campaigns/CampaignEditor";
import { editorChoices } from "@/lib/manager/campaigns";
import { managerPage } from "@/lib/manager/page";

/** Nouvelle campagne : l'éditeur ; une fois enregistrée, sa page ouvre l'aperçu et le test. */
export default async function NewCampaignPage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/plus/campagnes/nouvelle">) {
  const page = await managerPage(params, "marketing");
  if (!page.tenant.features.emailCampaigns) notFound();
  const t = await getTranslations("manager.campaigns");
  const choices = await page.db((tx) =>
    editorChoices(
      tx,
      page.tenantId,
      page.businessId,
      page.locale,
      page.tenant.timezone,
      Boolean(page.tenant.features.giftCards),
    ),
  );
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
        {t("newTitle")}
      </h1>
      <CampaignEditor tenantId={page.tenantId} draft={null} choices={choices} />
    </div>
  );
}
