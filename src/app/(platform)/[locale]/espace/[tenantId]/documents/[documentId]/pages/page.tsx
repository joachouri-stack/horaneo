import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageOrganizer } from "@/components/manager/documents/PageOrganizer";
import { documentFileUrl } from "@/lib/documents/link";
import { managerPage } from "@/lib/manager/page";
import { getDocument, mergeCandidates } from "@/modules/documents/documents";

/** Organiser les pages d'un document (ordre, rotation, copies, retraits, fusion, extraction). */
export default async function DocumentPagesPage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/documents/[documentId]/pages">) {
  const page = await managerPage(params, "documents");
  const { documentId } = await params;
  if (!page.tenant.features.documents) notFound();
  const t = await getTranslations("manager.documents.organize");
  const data = await page.db(async (tx) => {
    const found = await getDocument(tx, page.tenantId, documentId);
    if (!found || found.document.deletedAt || !found.document.currentVersionId) return null;
    return { found, candidates: await mergeCandidates(tx, page.tenantId, found.document.id) };
  });
  if (!data) notFound();
  const { document } = data.found;
  const url = documentFileUrl({
    tenantId: page.tenantId,
    businessId: document.businessId,
    versionId: document.currentVersionId!,
    disposition: "inline",
    userId: page.userId,
  });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="break-words font-display text-[1.6rem] font-semibold leading-tight tracking-[-0.025em] text-night">
          {t("title", { title: document.title })}
        </h1>
        <p className="mt-1 text-sm text-ink-soft">{t("subtitle")}</p>
      </div>
      <PageOrganizer
        tenantId={page.tenantId}
        documentId={document.id}
        title={document.title}
        url={url}
        candidates={data.candidates}
        locked={Boolean(document.lockedAt)}
      />
    </div>
  );
}
