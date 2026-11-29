import { DocumentsTabs } from "@/components/manager/documents/DocumentsTabs";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AssetCreator } from "@/components/manager/documents/AssetCreator";
import { documentStorage } from "@/lib/storage";
import { managerPage } from "@/lib/manager/page";
import { assetPreviews } from "@/modules/documents/assets";
import { AssetList } from "../AssetList";

/** Mes signatures : dessinées, tapées ou photographiées ; seule leur propriétaire peut les poser. */
export default async function SignaturesPage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/documents/signatures">) {
  const page = await managerPage(params, "documents");
  if (!page.tenant.features.documents) notFound();
  const t = await getTranslations("manager.documents.assets");
  const previews = await page.db((tx) => assetPreviews(tx, documentStorage(), page.tenantId, page.userId));
  return (
    <div className="space-y-6">
      <DocumentsTabs
        base={page.base}
        current="signatures"
        stamps={Boolean(page.tenant.features.documentStamps)}
      />
      <div>
        <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
          {t("signaturesTitle")}
        </h1>
        <p className="mt-1 text-ink-soft">{t("signaturesSubtitle")}</p>
      </div>
      <AssetList
        tenantId={page.tenantId}
        kind="signature"
        items={previews.filter((item) => item.kind === "signature")}
        canDelete
      />
      <AssetCreator tenantId={page.tenantId} kind="signature" />
    </div>
  );
}
