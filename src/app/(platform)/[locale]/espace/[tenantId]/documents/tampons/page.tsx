import { DocumentsTabs } from "@/components/manager/documents/DocumentsTabs";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { panel } from "@/components/manager/DashboardWidgets";
import { AssetCreator } from "@/components/manager/documents/AssetCreator";
import { ui } from "@/components/ui/styles";
import { Link } from "@/i18n/navigation";
import { documentStorage } from "@/lib/storage";
import { managerPage } from "@/lib/manager/page";
import { assetPreviews } from "@/modules/documents/assets";
import { canAccess } from "@/modules/team/access";
import { AssetList } from "../AssetList";

/** Tampons de l'entreprise (tampon électronique, selon le pack) : la gérante les ajoute, l'équipe les pose. */
export default async function StampsPage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/documents/tampons">) {
  const page = await managerPage(params, "documents");
  if (!page.tenant.features.documents) notFound();
  const t = await getTranslations("manager.documents.assets");
  const isOwner = canAccess(page.space, "owner");
  const heading = (
    <>
      <DocumentsTabs
        base={page.base}
        current="stamps"
        stamps={Boolean(page.tenant.features.documentStamps)}
      />
      <div>
        <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
          {t("stampsTitle")}
        </h1>
        <p className="mt-1 text-ink-soft">{t("stampsSubtitle")}</p>
      </div>
    </>
  );
  if (!page.tenant.features.documentStamps) {
    return (
      <div className="space-y-6">
        {heading}
        <section className={`${panel} space-y-3`}>
          <p className="font-medium text-night">{t("stampsUpsell")}</p>
          {isOwner && (
            <Link href={`${page.base}/plus/abonnement`} className={`${ui.primaryButton} sm:w-auto`}>
              {t("stampsUpsellCta")}
            </Link>
          )}
        </section>
      </div>
    );
  }
  const previews = await page.db((tx) => assetPreviews(tx, documentStorage(), page.tenantId, page.userId));
  return (
    <div className="space-y-6">
      {heading}
      <AssetList
        tenantId={page.tenantId}
        kind="stamp"
        items={previews.filter((item) => item.kind === "stamp")}
        canDelete={isOwner}
      />
      {isOwner ? (
        <AssetCreator tenantId={page.tenantId} kind="stamp" />
      ) : (
        <p className="text-sm text-ink-soft">{t("stampsOwnerOnly")}</p>
      )}
    </div>
  );
}
