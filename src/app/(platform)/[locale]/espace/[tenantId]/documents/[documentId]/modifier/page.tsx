import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PdfWorkspace } from "@/components/manager/documents/PdfWorkspace";
import { ui } from "@/components/ui/styles";
import { DOCUMENT_DEFAULT_CATEGORIES } from "@/config/documents";
import { Link } from "@/i18n/navigation";
import { documentFileUrl } from "@/lib/documents/link";
import { foldText } from "@/lib/documents/suggest";
import { managerPage } from "@/lib/manager/page";
import { getDocument } from "@/modules/documents/documents";
import { assetPreviews } from "@/modules/documents/assets";
import { documentStorage } from "@/lib/storage";

/** « Modifier » un document : remplacer un texte, en ajouter, masquer une zone (nouvelle version). */
export default async function EditDocumentPage({
  params,
  searchParams,
}: PageProps<"/[locale]/espace/[tenantId]/documents/[documentId]/modifier">) {
  const page = await managerPage(params, "documents");
  const { documentId } = await params;
  // Ouvert depuis PDF Pro (« Signer », « Tamponner ») : l'outil de signature est déjà choisi.
  const { outil } = await searchParams;
  if (!page.tenant.features.documents) notFound();
  const t = await getTranslations("manager.documents");
  const found = await page.db((tx) => getDocument(tx, page.tenantId, documentId));
  // Signatures de la personne connectée et tampons de l'entreprise (selon le pack).
  const assets = found
    ? await page.db((tx) => assetPreviews(tx, documentStorage(), page.tenantId, page.userId))
    : [];
  if (!found || found.document.deletedAt || !found.document.currentVersionId) notFound();
  const { document } = found;
  const back = `${page.base}/documents/${document.id}`;
  if (document.lockedAt) {
    return (
      <div className="space-y-4">
        <h1 className="font-display text-[1.6rem] font-semibold tracking-[-0.025em] text-night">
          {document.title}
        </h1>
        <p className={ui.warning}>{t("editor.locked")}</p>
        <Link href={back} className="font-medium text-accent underline">
          {t("editor.back")}
        </Link>
      </div>
    );
  }
  // Rappel de la règle des factures : document classé dans la catégorie de départ « Factures ».
  const invoices = foldText(t(`defaultCategories.${DOCUMENT_DEFAULT_CATEGORIES[0]}`));
  const invoiceWarning = Boolean(found.categoryName && foldText(found.categoryName) === invoices);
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
          {t("editor.title", { title: document.title })}
        </h1>
        <p className="mt-1 text-sm text-ink-soft">{t("editor.subtitle")}</p>
      </div>
      <PdfWorkspace
        url={url}
        editable
        tenantId={page.tenantId}
        documentId={document.id}
        invoiceWarning={invoiceWarning}
        assets={assets}
        signaturesHref={`${page.base}/documents/signatures`}
        initialTool={outil === "signer" ? "sign" : "replace"}
      />
    </div>
  );
}
