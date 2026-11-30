import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { ActionRow } from "@/components/manager/ActionRow";
import { Hidden, SelectField, TextField } from "@/components/admin/fields";
import { panel } from "@/components/manager/DashboardWidgets";
import { CustomerPicker } from "@/components/manager/documents/CustomerPicker";
import { PdfWorkspace } from "@/components/manager/documents/PdfWorkspace";
import { ShareFileButton } from "@/components/manager/documents/ShareFileButton";
import { ui } from "@/components/ui/styles";
import { DOCUMENT_TRASH_DAYS } from "@/config/documents";
import { Link } from "@/i18n/navigation";
import { formatBytes } from "@/lib/documents/format";
import { documentFileUrl } from "@/lib/documents/link";
import { managerPage } from "@/lib/manager/page";
import { listCategories } from "@/modules/documents/categories";
import { signatureRequestsOf } from "@/modules/documents/signatures";
import {
  documentActorNames,
  getDocument,
  recordDocumentView,
  type DocumentAction,
} from "@/modules/documents/documents";
import { withPlatform } from "@/db/access";
import {
  deleteDocumentForeverAction,
  restoreDocumentAction,
  restoreVersionAction,
  cancelSignatureRequestAction,
  remindSignersAction,
  trashDocumentAction,
  unlockDocumentAction,
  updateDocumentAction,
} from "../actions";

/** Pictogramme au trait des boutons d'action. */
function Icon({ path }: { path: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-[18px] shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );
}

/** Fiche d'un document : aperçu, téléchargement, classement, versions et journal. */
export default async function DocumentPage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/documents/[documentId]">) {
  const page = await managerPage(params, "documents");
  const { documentId } = await params;
  if (!page.tenant.features.documents) notFound();
  const t = await getTranslations("manager.documents");
  const data = await page.db(async (tx) => {
    let found = await getDocument(tx, page.tenantId, documentId);
    if (!found) return null;
    // Consultation notée au journal (qui a ouvert quoi, et quand).
    const recorded = await recordDocumentView(tx, page.tenantId, {
      documentId: found.document.id,
      title: found.document.title,
      userId: page.userId,
    });
    // Journal relu : la consultation qui vient d'être notée y figure.
    if (recorded) found = (await getDocument(tx, page.tenantId, documentId)) ?? found;
    return {
      found,
      categories: await listCategories(tx, page.tenantId),
      requests: await signatureRequestsOf(tx, page.tenantId, found.document.id),
    };
  });
  if (!data) notFound();
  const { found, categories, requests } = data;
  const signing = requests.some((request) => request.status === "pending");
  const actors = await withPlatform((tx) =>
    documentActorNames(
      tx,
      found.events.flatMap((event) => (event.actorUserId ? [event.actorUserId] : [])),
    ),
  );
  const { document } = found;
  const versionId = document.currentVersionId;
  const link = (disposition: "inline" | "attachment", id = versionId) =>
    id
      ? documentFileUrl({
          tenantId: page.tenantId,
          businessId: document.businessId,
          versionId: id,
          disposition,
          userId: page.userId,
        })
      : null;
  const viewUrl = link("inline");
  const downloadUrl = link("attachment");
  const customerLabel = [found.customerFirstName, found.customerLastName].filter(Boolean).join(" ");
  const trashed = document.deletedAt !== null;
  const purgeOn = trashed
    ? new Date(document.deletedAt!.getTime() + DOCUMENT_TRASH_DAYS * 24 * 60 * 60 * 1000)
    : null;
  const button =
    "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 text-[0.95rem] font-medium transition";
  const tile =
    "flex min-h-16 flex-col items-center justify-center gap-1 rounded-xl border border-hairline bg-white px-1 py-2 text-center text-[0.8125rem] font-medium leading-tight text-night transition hover:border-accent-line hover:text-accent sm:flex-row sm:gap-2 sm:text-[0.95rem]";
  const menuItem =
    "flex min-h-11 items-center gap-3 rounded-xl px-3 text-[0.95rem] font-medium text-night hover:bg-mist-50";
  // Contenu modifiable : ni corbeille, ni verrouillé (facture, signé), ni protégé, ni signature en cours.
  const editable = !trashed && !document.lockedAt && !document.encrypted && !signing && Boolean(versionId);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
      <div className="min-w-0 space-y-4">
        <div>
          <h1 className="break-words font-display text-[1.6rem] font-semibold leading-tight tracking-[-0.025em] text-night">
            {document.title}
          </h1>
          <p className="mt-1 text-sm text-ink-soft">
            {[
              found.categoryName ?? t("noCategory"),
              page.fmt.short(document.createdAt),
              formatBytes(document.bytes, page.locale),
              document.pageCount ? t("pages", { count: document.pageCount }) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        {signing && !trashed && (
          <p role="status" className={ui.warning}>
            {t("signingBanner")}
          </p>
        )}
        {trashed && purgeOn && (
          <p role="status" className={ui.warning}>
            {t("trash.banner", { date: page.fmt.short(purgeOn) })}
          </p>
        )}
        {/* « Modifier » d'abord, bien visible ; trois actions courantes en dessous, le reste dans « Plus ». */}
        <div className="space-y-2">
          {editable && (
            <Link
              href={`${page.base}/documents/${document.id}/modifier`}
              className={`${button} min-h-14 w-full bg-brand px-7 text-[1.0625rem] text-white shadow-[0_10px_24px_-12px_rgba(79,70,229,0.7)]`}
            >
              <Icon path="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-4-4L4 16v4zM13.5 6.5l4 4" />
              {t("edit.modify")}
            </Link>
          )}
          {!trashed && versionId && (
            <div
              className="grid gap-2"
              style={{
                gridTemplateColumns: `repeat(${2 + Number(editable) + Number(Boolean(downloadUrl))}, minmax(0, 1fr))`,
              }}
            >
              {editable ? (
                <Link href={`${page.base}/documents/${document.id}/signature`} className={tile}>
                  <Icon path="M3 17c3-1 4-9 7-9s1 9 4 9 3-4 4-4 1 2 3 2M3 21h18" />
                  {t("actions.sign")}
                </Link>
              ) : null}
              {downloadUrl ? (
                <ShareFileButton
                  fileUrl={downloadUrl}
                  title={document.title}
                  fallbackHref={`${page.base}/documents/${document.id}/exporter`}
                  className={tile}
                >
                  <Icon path="M12 3v12M7 8l5-5 5 5M5 14v6h14v-6" />
                  {t("actions.share")}
                </ShareFileButton>
              ) : (
                <Link href={`${page.base}/documents/${document.id}/exporter`} className={tile}>
                  <Icon path="M12 3v12M7 8l5-5 5 5M5 14v6h14v-6" />
                  {t("actions.share")}
                </Link>
              )}
              {downloadUrl && (
                <a href={downloadUrl} className={tile}>
                  <Icon path="M12 3v12M7 10l5 5 5-5M5 20h14" />
                  {t("download")}
                </a>
              )}
              <details className="group relative">
                <summary className={`${tile} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
                  <Icon path="M5 12h.01M12 12h.01M19 12h.01" />
                  {t("actions.more")}
                </summary>
                <div className="absolute right-0 z-20 mt-2 w-60 rounded-2xl border border-hairline bg-white p-1 shadow-lg">
                  <Link href={`${page.base}/documents/${document.id}/exporter`} className={menuItem}>
                    <Icon path="M7 11V7a5 5 0 0 1 10 0v4M5 11h14v10H5z" />
                    {t("actions.export")}
                  </Link>
                  <Link href={`${page.base}/documents/${document.id}/pages`} className={menuItem}>
                    <Icon path="M8 3h11v14H8zM5 7v14h11" />
                    {t("organize.link")}
                  </Link>
                  {viewUrl && (
                    <a href={viewUrl} target="_blank" rel="noopener" className={menuItem}>
                      <Icon path="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6" />
                      {t("openTab")}
                    </a>
                  )}
                </div>
              </details>
            </div>
          )}
        </div>
        {document.lockedAt && (
          <p role="status" className={ui.warning}>
            {t("editor.lockedBanner", { date: page.fmt.short(document.lockedAt) })}
          </p>
        )}
        {/* Visionneuse : toutes les pages, zoom, miniatures (ordinateur). */}
        {viewUrl && <PdfWorkspace url={viewUrl} />}
      </div>

      <div className="min-w-0 space-y-6">
        {!trashed && document.encrypted && !document.lockedAt && !signing && (
          <section aria-labelledby="unlock" className={panel}>
            <h2 id="unlock" className="mb-2 font-display text-[1.1rem] font-semibold text-night">
              {t("unlock.title")}
            </h2>
            <p className="mb-4 text-sm text-ink-soft">{t("unlock.intro")}</p>
            <ActionForm
              action={unlockDocumentAction}
              submitLabel={t("unlock.submit")}
              successMessage={t("unlock.done")}
              className="space-y-4"
            >
              <Hidden values={{ tenantId: page.tenantId, documentId: document.id }} />
              <TextField
                name="password"
                type="password"
                label={t("unlock.password")}
                autoComplete="off"
                hint={t("unlock.passwordHint")}
              />
            </ActionForm>
          </section>
        )}
        {/* Document dans la corbeille : restaurer ou supprimer, bien en vue. */}
        {trashed && (
          <section className={`${panel} space-y-3`}>
            <>
              <ActionForm action={restoreDocumentAction} submitLabel={t("trash.restore")} variant="secondary">
                <Hidden values={{ tenantId: page.tenantId, documentId: document.id }} />
              </ActionForm>
              <ActionForm
                action={deleteDocumentForeverAction}
                submitLabel={t("trash.deleteForever")}
                variant="danger"
                confirm={t("trash.deleteForeverConfirm")}
              >
                <Hidden values={{ tenantId: page.tenantId, documentId: document.id }} />
              </ActionForm>
            </>
          </section>
        )}

        {/* Le reste, rangé dans une seule liste : une ligne s'ouvre à la fois. */}
        <div className={`${panel} divide-y divide-hairline !p-0`}>
          {!trashed && (
            <ActionRow
              group="document"
              title={t("edit.title")}
              hint={[found.categoryName ?? t("noCategory"), customerLabel].filter(Boolean).join(" · ")}
            >
              <ActionForm
                action={updateDocumentAction}
                submitLabel={t("edit.save")}
                successMessage={t("edit.saved")}
                className="space-y-4"
              >
                <Hidden values={{ tenantId: page.tenantId, documentId: document.id }} />
                <TextField name="title" label={t("edit.name")} defaultValue={document.title} required />
                <SelectField
                  name="categoryId"
                  label={t("edit.category")}
                  defaultValue={document.categoryId ?? ""}
                  options={[
                    { value: "", label: t("noCategory") },
                    ...categories.map((item) => ({ value: item.id, label: item.name })),
                  ]}
                />
                <CustomerPicker
                  tenantId={page.tenantId}
                  name="customerId"
                  initial={document.customerId ? { id: document.customerId, label: customerLabel } : null}
                />
              </ActionForm>
              {document.customerId && (
                <Link
                  href={`${page.base}/clientes/${document.customerId}`}
                  className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-accent underline"
                >
                  {t("edit.openCustomer", { name: customerLabel })}
                </Link>
              )}
            </ActionRow>
          )}

          {requests.length > 0 && (
            <ActionRow
              group="document"
              title={t("signature.sectionTitle")}
              hint={t(`signature.status.${requests[0].status}`)}
              open={signing}
            >
              <ul className="space-y-4">
                {requests.map((request) => (
                  <li key={request.id} className="space-y-2 text-sm">
                    <p className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-ink-soft">{page.fmt.short(request.createdAt)}</span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[0.8125rem] font-medium ${
                          request.status === "completed"
                            ? "bg-success-soft text-success-ink"
                            : request.status === "pending"
                              ? "bg-accent-soft text-accent"
                              : "bg-mist-50 text-ink-soft"
                        }`}
                      >
                        {t(`signature.status.${request.status}`)}
                      </span>
                    </p>
                    <ul className="space-y-1">
                      {request.signers.map((signer) => (
                        <li key={signer.id} className="flex flex-wrap justify-between gap-x-3">
                          <span className="text-night">{signer.name}</span>
                          <span className="text-ink-soft">
                            {signer.status === "signed" && signer.signedAt
                              ? t("signature.signedOn", { date: page.fmt.short(signer.signedAt) })
                              : t(`signature.signerStatus.${signer.status}`)}
                          </span>
                        </li>
                      ))}
                    </ul>
                    {request.status === "pending" && (
                      <div className="flex flex-wrap gap-x-4">
                        <ActionForm
                          action={remindSignersAction}
                          submitLabel={t("signature.remind")}
                          variant="link"
                          successMessage={t("signature.reminded")}
                        >
                          <Hidden values={{ tenantId: page.tenantId, requestId: request.id }} />
                        </ActionForm>
                        <ActionForm
                          action={cancelSignatureRequestAction}
                          submitLabel={t("signature.cancel")}
                          variant="link"
                          confirm={t("signature.cancelConfirm")}
                        >
                          <Hidden values={{ tenantId: page.tenantId, requestId: request.id }} />
                        </ActionForm>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </ActionRow>
          )}

          <ActionRow
            group="document"
            title={t("versions.title")}
            hint={t("versions.count", { count: found.versions.length })}
          >
            <ul className="space-y-2">
              {found.versions.map((version) => (
                <li
                  key={version.id}
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm"
                >
                  <span className="whitespace-nowrap text-night">
                    {t("versions.item", { number: version.number })}
                    <span className="text-ink-soft">
                      {" · "}
                      {page.fmt.short(version.createdAt)} · {formatBytes(version.bytes, page.locale)}
                    </span>
                  </span>
                  {version.id !== versionId ? (
                    <span className="flex shrink-0 items-center gap-3">
                      <a href={link("attachment", version.id)!} className="font-medium text-accent underline">
                        {t("download")}
                      </a>
                      {!trashed && !document.lockedAt && (
                        <ActionForm
                          action={restoreVersionAction}
                          submitLabel={t("versions.restore")}
                          variant="link"
                          confirm={t("versions.restoreConfirm", { number: version.number })}
                        >
                          <Hidden
                            values={{
                              tenantId: page.tenantId,
                              documentId: document.id,
                              versionId: version.id,
                            }}
                          />
                        </ActionForm>
                      )}
                    </span>
                  ) : (
                    <span className="shrink-0 rounded-full bg-accent-soft px-2.5 py-0.5 text-[0.8125rem] font-medium text-accent">
                      {t("versions.current")}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {found.versions[0] && (
              <details className="mt-3 text-[0.8125rem] text-ink-soft">
                <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium">
                  {t("versions.technical")}
                </summary>
                <p className="break-all">{t("versions.fingerprint", { value: found.versions[0].sha256 })}</p>
              </details>
            )}
          </ActionRow>

          <ActionRow
            group="document"
            title={t("events.title")}
            hint={
              found.events[0]
                ? `${t(`events.${found.events[0].action as DocumentAction}`)} · ${page.fmt.short(found.events[0].createdAt)}`
                : undefined
            }
          >
            {(() => {
              const row = (event: (typeof found.events)[number]) => (
                <li key={event.id} className="flex flex-wrap justify-between gap-x-3">
                  <span className="text-night">
                    {t(`events.${event.action as DocumentAction}`)}
                    {event.actorUserId && actors.get(event.actorUserId) && (
                      <span className="text-ink-soft"> · {actors.get(event.actorUserId)}</span>
                    )}
                  </span>
                  <span className="text-ink-soft">
                    {page.fmt.short(event.createdAt)} {page.fmt.time(event.createdAt)}
                  </span>
                </li>
              );
              const recent = found.events.slice(0, 5);
              const older = found.events.slice(5);
              return (
                <>
                  <ol className="space-y-2 text-sm">{recent.map(row)}</ol>
                  {older.length > 0 && (
                    <details className="mt-2 text-sm">
                      <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-accent">
                        {t("events.more", { count: older.length })}
                      </summary>
                      <ol className="space-y-2">{older.map(row)}</ol>
                    </details>
                  )}
                </>
              );
            })()}
          </ActionRow>

          {!trashed && (
            <ActionRow group="document" title={t("trash.move")} danger>
              <p className="mb-3 text-sm text-ink-soft">
                {t("trash.moveHint", { days: DOCUMENT_TRASH_DAYS })}
              </p>
              <ActionForm
                action={trashDocumentAction}
                submitLabel={t("trash.move")}
                variant="dangerOutline"
                confirm={t("trash.moveConfirm", { days: DOCUMENT_TRASH_DAYS })}
                successMessage={t("trash.moved")}
              >
                <Hidden values={{ tenantId: page.tenantId, documentId: document.id }} />
              </ActionForm>
            </ActionRow>
          )}
        </div>
      </div>
    </div>
  );
}
