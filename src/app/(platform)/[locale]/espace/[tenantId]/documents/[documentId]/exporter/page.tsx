import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden, SelectField } from "@/components/admin/fields";
import { panel } from "@/components/manager/DashboardWidgets";
import { CopyLink } from "@/components/manager/CopyLink";
import { DocumentExport } from "@/components/manager/documents/DocumentExport";
import { SendPdf } from "@/components/manager/documents/SendPdf";
import { SharePasswordFields } from "@/components/manager/documents/SharePasswordFields";
import { ui } from "@/components/ui/styles";
import { DOCUMENT_SHARE_DAYS } from "@/config/documents";
import { publicAppUrl } from "@/config/env";
import { Link } from "@/i18n/navigation";
import { documentFileUrl } from "@/lib/documents/link";
import { shareLinkToken } from "@/lib/documents/share-link";
import { managerPage } from "@/lib/manager/page";
import { getDocument } from "@/modules/documents/documents";
import { sharesOf } from "@/modules/documents/sharing";
import { createShareAction, revokeShareAction } from "../../actions";

/**
 * « Envoyer » un document : le PDF tel quel (partage du téléphone ou
 * téléchargement), un lien de partage (mot de passe facultatif), et les autres
 * formats repliés (images, PDF/A, PDF protégé).
 */
export default async function ExportDocumentPage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/documents/[documentId]/exporter">) {
  const page = await managerPage(params, "documents");
  const { documentId } = await params;
  if (!page.tenant.features.documents) notFound();
  const t = await getTranslations("manager.documents.export");
  const data = await page.db(async (tx) => {
    const found = await getDocument(tx, page.tenantId, documentId);
    if (!found || found.document.deletedAt || !found.document.currentVersionId) return null;
    return { document: found.document, shares: await sharesOf(tx, page.tenantId, found.document.id) };
  });
  if (!data) notFound();
  const { document, shares } = data;
  const canProtect = Boolean(page.tenant.features.documentProtection);
  const link = (disposition: "inline" | "attachment") =>
    documentFileUrl({
      tenantId: page.tenantId,
      businessId: document.businessId,
      versionId: document.currentVersionId!,
      disposition,
      userId: page.userId,
    });
  const now = new Date();
  const shareUrl = (share: (typeof shares)[number]) =>
    `${publicAppUrl()}/${page.locale}/partage/${shareLinkToken({
      tenantId: page.tenantId,
      businessId: share.businessId,
      shareId: share.id,
    })}`;
  const active = shares.filter((share) => !share.revokedAt && share.expiresAt > now);
  const closed = shares.filter((share) => share.revokedAt || share.expiresAt <= now).slice(0, 5);

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={`${page.base}/documents/${document.id}`}
          className="inline-flex min-h-11 items-center text-sm font-medium text-accent underline"
        >
          {t("back")}
        </Link>
        <h1 className="break-words font-display text-[1.6rem] font-semibold leading-tight tracking-[-0.025em] text-night">
          {t("title", { title: document.title })}
        </h1>
        <p className="mt-1 text-sm text-ink-soft">{t("subtitle")}</p>
      </div>
      {document.encrypted && <p className={ui.warning}>{t("encrypted")}</p>}

      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <div className="space-y-4">
          {/* 1. Le plus courant : envoyer le PDF tel quel. */}
          <section aria-labelledby="send-pdf" className={`${panel} space-y-3`}>
            <h2 id="send-pdf" className="font-display text-[1.1rem] font-semibold text-night">
              {t("send.title")}
            </h2>
            <SendPdf fileUrl={link("attachment")} title={document.title} />
          </section>

          {/* 3. Les autres formats, repliés. */}
          <details className={`${panel} group`}>
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
              <span>
                <span className="block font-display text-[1.1rem] font-semibold text-night">
                  {t("more.title")}
                </span>
                <span className="block text-sm text-ink-soft">{t("more.hint")}</span>
              </span>
              <span aria-hidden="true" className="text-ink-soft transition group-open:rotate-180">
                ▾
              </span>
            </summary>
            <div className="mt-4">
              <DocumentExport
                title={document.title}
                viewUrl={link("inline")}
                fileUrl={link("attachment")}
                canProtect={canProtect}
                encrypted={document.encrypted}
              />
            </div>
          </details>
        </div>

        <div className="space-y-4">
          {/* 2. Un lien à coller dans un message ; mot de passe seulement si on le demande. */}
          <section aria-labelledby="share-new" className={panel}>
            <h2 id="share-new" className="mb-1 font-display text-[1.1rem] font-semibold text-night">
              {t("share.title")}
            </h2>
            <p className="mb-4 text-sm text-ink-soft">{t("share.intro")}</p>
            <ActionForm
              action={createShareAction}
              submitLabel={t("share.create")}
              successMessage={t("share.created")}
              resetOnSuccess
              className="space-y-4"
            >
              <Hidden values={{ tenantId: page.tenantId, documentId: document.id }} />
              <SelectField
                name="days"
                label={t("share.duration")}
                defaultValue="7"
                options={DOCUMENT_SHARE_DAYS.map((days) => ({
                  value: String(days),
                  label: t("share.days", { count: days }),
                }))}
              />
              {canProtect && !document.encrypted ? (
                <SharePasswordFields />
              ) : (
                !canProtect && <p className="text-sm text-ink-soft">{t("share.passwordUpgrade")}</p>
              )}
            </ActionForm>
          </section>

          <section aria-labelledby="share-list" className={panel}>
            <h2 id="share-list" className="mb-3 font-display text-[1.1rem] font-semibold text-night">
              {t("share.activeTitle")}
            </h2>
            {active.length === 0 ? (
              <p className="text-sm text-ink-soft">{t("share.none")}</p>
            ) : (
              <ul className="space-y-5">
                {active.map((share, index) => (
                  <li key={share.id} className="space-y-2">
                    <CopyLink
                      id={`share-${share.id}`}
                      value={shareUrl(share)}
                      label={t("share.linkLabel", { number: index + 1 })}
                      copyLabel={t("share.copy")}
                      copiedLabel={t("share.copied")}
                    />
                    <p className="text-sm text-ink-soft">
                      {[
                        t("share.until", { date: page.fmt.short(share.expiresAt) }),
                        share.protected ? t("share.withPassword") : t("share.withoutPassword"),
                        t("share.stats", { views: share.views, downloads: share.downloads }),
                      ].join(" · ")}
                    </p>
                    <ActionForm
                      action={revokeShareAction}
                      submitLabel={t("share.revoke")}
                      variant="link"
                      confirm={t("share.revokeConfirm")}
                      successMessage={t("share.revoked")}
                    >
                      <Hidden values={{ tenantId: page.tenantId, shareId: share.id }} />
                    </ActionForm>
                  </li>
                ))}
              </ul>
            )}
            {closed.length > 0 && (
              <>
                <h3 className="mb-2 mt-5 text-sm font-semibold text-night">{t("share.closedTitle")}</h3>
                <ul className="space-y-1 text-sm text-ink-soft">
                  {closed.map((share) => (
                    <li key={share.id}>
                      {[
                        page.fmt.short(share.createdAt),
                        share.revokedAt ? t("share.isRevoked") : t("share.isExpired"),
                        t("share.stats", { views: share.views, downloads: share.downloads }),
                      ].join(" · ")}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
