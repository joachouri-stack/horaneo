import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden } from "@/components/admin/fields";
import { panel } from "@/components/manager/DashboardWidgets";
import { DocumentIcon } from "@/components/manager/documents/DocumentIcon";
import { DOCUMENT_TRASH_DAYS } from "@/config/documents";
import { Link } from "@/i18n/navigation";
import { managerPage } from "@/lib/manager/page";
import { listDocuments } from "@/modules/documents/documents";
import { deleteDocumentForeverAction, restoreDocumentAction } from "../actions";

const DAY = 24 * 60 * 60 * 1000;

/** Corbeille : documents supprimés, restaurables pendant DOCUMENT_TRASH_DAYS jours. */
export default async function DocumentTrashPage({
  params,
  searchParams,
}: PageProps<"/[locale]/espace/[tenantId]/documents/corbeille">) {
  const page = await managerPage(params, "documents");
  if (!page.tenant.features.documents) notFound();
  const t = await getTranslations("manager.documents.trash");
  const pageNumber = Math.min(Math.max(Number((await searchParams).page) || 1, 1), 10_000);
  const result = await page.db((tx) => listDocuments(tx, page.tenantId, { trashed: true, page: pageNumber }));
  const now = new Date().getTime();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
          {t("title")}
        </h1>
        <p className="mt-1 text-ink-soft">{t("subtitle", { days: DOCUMENT_TRASH_DAYS })}</p>
      </div>
      {result.items.length === 0 ? (
        <p className={`${panel} text-ink-soft`}>{t("empty")}</p>
      ) : (
        <ul className="space-y-3">
          {result.items.map((item) => {
            const left = Math.max(
              0,
              Math.ceil((item.deletedAt!.getTime() + DOCUMENT_TRASH_DAYS * DAY - now) / DAY),
            );
            return (
              <li key={item.id} className={`${panel} flex flex-col gap-3 sm:flex-row sm:items-center`}>
                <Link
                  href={`${page.base}/documents/${item.id}`}
                  className="flex min-w-0 flex-1 items-center gap-3"
                >
                  <DocumentIcon />
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-night">{item.title}</span>
                    <span className="block text-sm text-ink-soft">{t("daysLeft", { count: left })}</span>
                  </span>
                </Link>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <ActionForm action={restoreDocumentAction} submitLabel={t("restore")} variant="secondary">
                    <Hidden values={{ tenantId: page.tenantId, documentId: item.id }} />
                  </ActionForm>
                  <ActionForm
                    action={deleteDocumentForeverAction}
                    submitLabel={t("deleteForever")}
                    variant="dangerOutline"
                    confirm={t("deleteForeverConfirm")}
                  >
                    <Hidden values={{ tenantId: page.tenantId, documentId: item.id }} />
                  </ActionForm>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {result.hasMore && (
        <Link
          href={`${page.base}/documents/corbeille?page=${pageNumber + 1}`}
          className="font-medium text-accent underline"
        >
          {t("next")}
        </Link>
      )}
    </div>
  );
}
