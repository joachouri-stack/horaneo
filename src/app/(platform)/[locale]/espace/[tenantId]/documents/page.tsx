import { FeatureLocked } from "@/components/manager/FeatureLocked";
import { LiveSearch } from "@/components/manager/LiveSearch";
import { and, eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { DocumentImport } from "@/components/manager/documents/DocumentImport";
import { DriveDragDrop } from "@/components/manager/documents/DriveDragDrop";
import { DocumentIcon } from "@/components/manager/documents/DocumentIcon";
import { ZipDownload } from "@/components/manager/documents/ZipDownload";
import { ui } from "@/components/ui/styles";
import {
  DOCUMENT_DEFAULT_CATEGORIES,
  DOCUMENT_FOLDER_COLORS,
  DOCUMENT_QUICK_SHARE_DAYS,
  DOCUMENT_TRASH_DAYS,
} from "@/config/documents";
import { DriveFileMenu } from "@/components/manager/documents/DriveFileMenu";
import { documentFileUrl } from "@/lib/documents/link";
import { DriveFolderMenu } from "@/components/manager/documents/DriveFolderMenu";
import { customers } from "@/db/schema";
import { Link } from "@/i18n/navigation";
import { TOOL_ICONS } from "@/components/manager/tool-icons";
import { formatBytes } from "@/lib/documents/format";
import { managerPage } from "@/lib/manager/page";
import { ensureDefaultCategories, listCategories, uncategorizedCount } from "@/modules/documents/categories";
import { NewFolder } from "@/components/manager/documents/NewFolder";
import { documentUsage, listDocuments, starredCount } from "@/modules/documents/documents";
import { canAccess } from "@/modules/team/access";

const UUID = /^[0-9a-f-]{36}$/i;

/** Pictogramme au trait d'un outil. */
function ToolIcon({ path }: { path: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-[18px] shrink-0 text-accent"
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

/** Pictogramme de dossier. */
function FolderIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-[18px] shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinejoin="round"
    >
      <path d="M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z" />
    </svg>
  );
}
/** Étoile des favoris. */
function StarIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-[18px] shrink-0"
      fill="currentColor"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinejoin="round"
    >
      <path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" />
    </svg>
  );
}

/** Petite étoile à côté du nom d'un document en favori. */
function StarBadge({ label }: { label: string }) {
  return (
    <span title={label} className="shrink-0 text-[#f5b301]">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="currentColor">
        <path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" />
      </svg>
      <span className="sr-only">{label}</span>
    </span>
  );
}

const SORTS = ["recent", "oldest", "title"] as const;
type Sort = (typeof SORTS)[number];

/**
 * Rubrique Documents : import (photos converties en PDF), recherche, filtre par
 * catégorie, grille ou liste. Les fichiers ne s'ouvrent que par un lien signé.
 */
export default async function DocumentsPage({
  params,
  searchParams,
}: PageProps<"/[locale]/espace/[tenantId]/documents">) {
  const page = await managerPage(params, "documents");
  const [t, tBilling, tMore] = await Promise.all([
    getTranslations("manager.documents"),
    getTranslations("manager.documents.billingTabs"),
    getTranslations("manager.more"),
  ]);
  const query = await searchParams;
  const text = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : "");

  if (!page.tenant.features.documents)
    return (
      <FeatureLocked
        area="documents"
        feature="documents"
        page={{ ...page, canSeePlans: canAccess(page.space, "owner") }}
      />
    );

  const q = text("q").slice(0, 100);
  const category =
    text("categorie") === "none" || text("categorie") === "starred" || UUID.test(text("categorie"))
      ? text("categorie")
      : "";
  const sort: Sort = SORTS.includes(text("tri") as Sort) ? (text("tri") as Sort) : "recent";
  const asList = text("vue") === "liste";
  const pageNumber = Math.min(Math.max(Number(text("page")) || 1, 1), 10_000);
  const customerId = UUID.test(text("cliente")) ? text("cliente") : undefined;

  const defaultNames = DOCUMENT_DEFAULT_CATEGORIES.map((key) => t(`defaultCategories.${key}`));
  const { categories, uncategorized, starred, result, usage, customer } = await page.db(async (tx) => {
    await ensureDefaultCategories(tx, page.tenantId, defaultNames);
    const [found] = customerId
      ? await tx
          .select({ id: customers.id, firstName: customers.firstName, lastName: customers.lastName })
          .from(customers)
          .where(and(eq(customers.id, customerId), eq(customers.tenantId, page.tenantId)))
      : [];
    return {
      categories: await listCategories(tx, page.tenantId),
      uncategorized: await uncategorizedCount(tx, page.tenantId),
      starred: await starredCount(tx, page.tenantId),
      result: await listDocuments(tx, page.tenantId, {
        q,
        category: category as "" | "none" | "starred",
        sort,
        page: pageNumber,
        customerId: found?.id,
      }),
      usage: await documentUsage(tx, page.tenantId),
      customer: found ?? null,
    };
  });
  const customerName = customer ? [customer.firstName, customer.lastName].filter(Boolean).join(" ") : "";

  /** Lien de la liste : filtres gardés sauf ceux changés (retour à la première page). */
  const listHref = (changes: Record<string, string | number | undefined>) => {
    const next: Record<string, string | number | undefined> = {
      q,
      categorie: category,
      tri: sort === "recent" ? undefined : sort,
      vue: asList ? "liste" : undefined,
      cliente: customer?.id,
      ...changes,
    };
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(next)) if (value) search.set(key, String(value));
    const string = search.toString();
    return `${page.base}/documents${string ? `?${string}` : ""}`;
  };

  const openFolder = categories.find((item) => item.id === category);
  const folderTitle =
    category === "none" ? t("noCategory") : category === "starred" ? t("starredFolder") : openFolder?.name;
  // Dossiers proposés par « Déplacer » dans le menu d'un document.
  const moveTargets = categories.map((item) => ({ id: item.id, name: item.name, color: item.color }));
  /** Fond et pictogramme d'un dossier : sa couleur, ou l'accent (gris s'il est vide). */
  const folderLook = (color: string | null, filled: boolean) =>
    color
      ? { className: "", style: { backgroundColor: `${color}1f`, color } }
      : { className: filled ? "bg-accent-soft text-accent" : "bg-mist-50 text-ink-soft", style: undefined };
  const storageShare =
    usage.maxBytes === null || usage.maxBytes === 0 ? null : Math.min(1, usage.bytes / usage.maxBytes);
  // Petit bouton à pictogramme (tri, affichage).
  const iconButton =
    "inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-hairline bg-white px-4 text-[0.9375rem] font-medium text-night transition hover:border-accent-line";
  // Dossier : s'illumine quand on y fait glisser un document (glisser-déposer du Drive).
  const folderTile =
    "flex min-h-[4.25rem] items-center gap-2.5 rounded-2xl border border-hairline bg-white px-3 py-3 sm:gap-3 sm:px-3.5 transition hover:border-accent-line hover:shadow-[0_8px_20px_-14px_rgba(15,24,48,.35)] data-[drop-target]:scale-[1.03] data-[drop-target]:border-accent data-[drop-target]:bg-accent-soft";

  /** Menu « ⋮ » d'un document (carte ou ligne). */
  const fileMenu = (item: (typeof result.items)[number], className?: string) => (
    <DriveFileMenu
      tenantId={page.tenantId}
      documentId={item.id}
      title={item.title}
      starred={Boolean(item.starredAt)}
      canTrash={item.lockedReason !== "issued_invoice"}
      folders={moveTargets}
      noFolderLabel={t("noCategory")}
      currentFolderId={item.categoryId}
      editHref={`${page.base}/documents/${item.id}/modifier`}
      // Le fichier lui-même : partagé seul depuis un téléphone (sans lien dessous).
      fileUrl={
        item.currentVersionId
          ? documentFileUrl({
              tenantId: page.tenantId,
              businessId: item.businessId,
              versionId: item.currentVersionId,
              disposition: "attachment",
              userId: page.userId,
            })
          : null
      }
      trashDays={DOCUMENT_TRASH_DAYS}
      shareDays={DOCUMENT_QUICK_SHARE_DAYS}
      className={className}
    />
  );

  return (
    <div className="flex flex-col gap-6">
      {/* En-tête : titre, espace utilisé, puis les deux façons d'ajouter un document. */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
            {t("driveTitle")}
          </h1>
          <div className="mt-2 flex items-center gap-3">
            {storageShare !== null && (
              <span
                role="meter"
                aria-label={t("storageLabel")}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(storageShare * 100)}
                className="h-1.5 w-28 overflow-hidden rounded-full bg-navy/10 sm:w-40"
              >
                <span
                  className="block h-full rounded-full bg-brand"
                  style={{ width: `${Math.max(storageShare * 100, 2)}%` }}
                />
              </span>
            )}
            <p className="text-sm text-ink-soft">
              {usage.maxBytes === null
                ? t("usage.storageUnlimited", { used: formatBytes(usage.bytes, page.locale) })
                : t("usage.storage", {
                    used: formatBytes(usage.bytes, page.locale),
                    max: formatBytes(usage.maxBytes, page.locale),
                  })}
              {usage.maxDocuments !== null && (
                <> · {t("usage.documents", { count: usage.documents, max: usage.maxDocuments })}</>
              )}
            </p>
          </div>
        </div>
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
          <DocumentImport
            tenantId={page.tenantId}
            categoryId={openFolder?.id ?? ""}
            folderName={openFolder?.name}
            customerId={customer?.id}
            customerName={customerName || undefined}
            aiSort={Boolean(page.tenant.features.documentAiSort)}
          />
          <Link
            href={`${page.base}/documents/scanner${customer ? `?cliente=${customer.id}` : ""}`}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-hairline bg-white px-5 text-[0.95rem] font-medium text-night transition hover:border-accent-line hover:text-accent"
          >
            <ToolIcon path="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M4 12h16" />
            {t("scanShort")}
          </Link>
        </div>
      </div>

      {/* Accès rapides : factures, devis, formulaires et PDF, à un toucher du Drive. */}
      {!category && !customer && !q && (
        <nav aria-label={t("shortcuts")}>
          <ul className="grid grid-cols-4 gap-2 sm:flex sm:flex-wrap">
            {(
              [
                { href: "/documents/factures", label: tBilling("invoices"), icon: TOOL_ICONS.billing },
                { href: "/documents/devis", label: tBilling("quotes"), icon: TOOL_ICONS.subscription },
                { href: "/documents/formulaires", label: tMore("forms"), icon: TOOL_ICONS.forms },
                { href: "/documents/pdf", label: tMore("pdf"), icon: TOOL_ICONS.pdf },
              ] as const
            ).map((item) => (
              <li key={item.href}>
                <Link
                  href={`${page.base}${item.href}`}
                  className="flex min-h-[4.5rem] flex-col items-center justify-center gap-1.5 rounded-2xl border border-hairline bg-white px-1 py-2 text-center text-[0.8125rem] font-medium text-night transition hover:border-accent-line hover:text-accent sm:min-h-12 sm:flex-row sm:gap-2 sm:rounded-full sm:px-4 sm:text-[0.9375rem]"
                >
                  <span className="flex size-8 items-center justify-center rounded-xl bg-accent-soft text-accent sm:size-auto sm:bg-transparent">
                    <ToolIcon path={item.icon} />
                  </span>
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}

      <DriveDragDrop tenantId={page.tenantId} />

      {/* Recherche en tête, puis le tri et l'affichage en pastilles compactes. */}
      <div className="flex items-center gap-2">
        <LiveSearch
          defaultValue={q}
          placeholder={t("search")}
          buttonLabel={t("searchButton")}
          pageParam="page"
          className="flex min-w-0 flex-1 gap-2"
        />
        <details className="relative shrink-0">
          <summary
            className={`${iconButton} cursor-pointer list-none max-sm:w-12 max-sm:px-0 [&::-webkit-details-marker]:hidden`}
            title={t("sortCurrent", { sort: t(`sort.${sort}`) })}
          >
            <ToolIcon path="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4" />
            <span className="max-sm:sr-only">{t(`sort.${sort}`)}</span>
          </summary>
          <ul className="absolute right-0 z-20 mt-2 w-48 rounded-2xl border border-hairline bg-white p-1 shadow-lg">
            {SORTS.map((key) => (
              <li key={key}>
                <Link
                  href={listHref({ tri: key === "recent" ? undefined : key })}
                  aria-current={sort === key ? "true" : undefined}
                  className="flex min-h-11 items-center rounded-xl px-3 font-medium text-night hover:bg-mist-50 aria-[current=true]:text-accent"
                >
                  {t(`sort.${key}`)}
                </Link>
              </li>
            ))}
          </ul>
        </details>
        <Link
          href={listHref({
            vue: asList ? undefined : "liste",
            page: pageNumber > 1 ? pageNumber : undefined,
          })}
          aria-label={asList ? t("view.grid") : t("view.list")}
          title={asList ? t("view.grid") : t("view.list")}
          className={`${iconButton} w-12 shrink-0 px-0`}
        >
          <ToolIcon
            path={
              asList
                ? "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"
                : "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"
            }
          />
        </Link>
      </div>

      {customer && (
        <p role="status" className={`${ui.warning} flex flex-wrap items-center justify-between gap-2`}>
          <span>{t("filteredCustomer", { name: customerName })}</span>
          <Link href={listHref({ cliente: undefined })} className="font-medium underline">
            {t("showAll")}
          </Link>
        </p>
      )}

      {category ? (
        // Dans un dossier : le chemin, pour revenir au Drive en un clic.
        <nav aria-label={t("categoriesNav")} className="flex min-w-0 items-center gap-1.5 text-lg">
          <Link
            href={listHref({ categorie: undefined })}
            className="rounded-lg px-1 font-medium text-ink-soft transition hover:text-accent"
          >
            {t("driveTitle")}
          </Link>
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="size-4 shrink-0 text-ink-soft"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m9 6 6 6-6 6" />
          </svg>
          <span aria-current="page" className="flex min-w-0 items-center gap-2 font-semibold text-night">
            <span style={openFolder?.color ? { color: openFolder.color } : undefined}>
              {category === "starred" ? <StarIcon /> : <FolderIcon />}
            </span>
            <span className="truncate">{folderTitle}</span>
          </span>
        </nav>
      ) : (
        // Dossiers en tuiles, comme dans un Drive : un clic l'ouvre, on y dépose un document.
        <section aria-labelledby="drive-folders" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <h2 id="drive-folders" className="font-semibold text-night">
              {t("categoriesNav")}
            </h2>
            <div className="flex flex-wrap items-center gap-x-1 text-sm">
              <NewFolder
                tenantId={page.tenantId}
                className="inline-flex min-h-10 items-center rounded-full px-3 font-medium text-accent transition hover:bg-accent-soft"
              />
              <Link
                href={`${page.base}/documents/categories`}
                className="inline-flex min-h-10 items-center rounded-full px-3 font-medium text-ink-soft transition hover:bg-mist-50 hover:text-night"
              >
                {t("manageFolders")}
              </Link>
              <Link
                href={`${page.base}/documents/corbeille`}
                className="inline-flex min-h-10 items-center rounded-full px-3 font-medium text-ink-soft transition hover:bg-mist-50 hover:text-night"
              >
                {t("trashLink")}
              </Link>
            </div>
          </div>
          <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {starred > 0 && (
              <li className="min-w-0">
                <Link href={listHref({ categorie: "starred" })} className={folderTile}>
                  <span
                    aria-hidden="true"
                    className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#fff6dc] text-[#d99a00]"
                  >
                    <StarIcon />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-night">{t("starredFolder")}</span>
                    <span className="block truncate text-[0.8125rem] text-ink-soft">
                      {t("folderCount", { count: starred })}
                    </span>
                  </span>
                </Link>
              </li>
            )}
            {[
              ...categories.map((item) => ({
                id: item.id,
                name: item.name,
                documents: item.documents,
                color: item.color,
                own: true,
              })),
              ...(uncategorized > 0
                ? [{ id: "none", name: t("noCategory"), documents: uncategorized, color: null, own: false }]
                : []),
            ].map((item) => {
              const look = folderLook(item.color, item.documents > 0);
              return (
                <li key={item.id} className="relative min-w-0">
                  <Link
                    href={listHref({ categorie: item.id })}
                    data-drive-folder={item.id}
                    data-drive-folder-name={item.name}
                    className={`${folderTile} ${item.own ? "pr-9" : ""}`}
                  >
                    <span
                      aria-hidden="true"
                      className={`flex size-9 shrink-0 items-center justify-center rounded-xl sm:size-10 ${look.className}`}
                      style={look.style}
                    >
                      <FolderIcon />
                    </span>
                    <span className="min-w-0">
                      <span className="line-clamp-2 break-words font-medium leading-snug text-night">
                        {item.name}
                      </span>
                      <span className="block truncate text-[0.8125rem] text-ink-soft">
                        {t("folderCount", { count: item.documents })}
                      </span>
                    </span>
                  </Link>
                  {item.own && (
                    <DriveFolderMenu
                      tenantId={page.tenantId}
                      categoryId={item.id}
                      name={item.name}
                      color={item.color}
                      colors={DOCUMENT_FOLDER_COLORS}
                      manageHref={`${page.base}/documents/categories`}
                    />
                  )}
                </li>
              );
            })}
          </ul>
          <p className="text-sm text-ink-soft">{t("drag.hint")}</p>
        </section>
      )}

      <section aria-labelledby="drive-files" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <h2 id="drive-files" className="font-semibold text-night">
            {t("filesTitle")}{" "}
            <span className="font-normal text-ink-soft">· {t("count", { count: result.total })}</span>
          </h2>
          {result.items.length > 0 && (
            <ZipDownload
              tenantId={page.tenantId}
              filter={{ q, category, sort, page: pageNumber, customerId: customer?.id }}
              count={result.items.length}
              zipName={t("driveTitle")}
            />
          )}
        </div>
        {q && (
          <p className="text-sm text-ink-soft">
            {t("searchActive", { q })} ·{" "}
            <Link href={listHref({ q: undefined })} className="font-medium text-accent underline">
              {t("clearSearch")}
            </Link>
          </p>
        )}

        {result.items.length === 0 ? (
          <div className="rounded-[1.4rem] border border-dashed border-hairline bg-white px-6 py-10 text-center">
            <DocumentIcon size="size-12 mx-auto" />
            <p className="mt-3 font-medium text-night">{q || category ? t("emptySearch") : t("empty")}</p>
            <p className="mt-1 text-sm text-ink-soft">
              {q || category ? t("emptySearchHint") : t("emptyHint")}
            </p>
          </div>
        ) : asList ? (
          // Liste : une ligne par document, colonnes sur ordinateur.
          <div className="overflow-hidden rounded-[1.4rem] border border-hairline bg-white">
            <div
              aria-hidden="true"
              className="hidden grid-cols-[minmax(0,2.4fr)_minmax(0,1.2fr)_0.8fr_0.6fr] gap-4 border-b border-hairline px-5 py-2.5 text-[0.8125rem] font-medium text-ink-soft lg:grid"
            >
              <span>{t("colName")}</span>
              <span>{t("colFolder")}</span>
              <span>{t("colDate")}</span>
              <span>{t("colSize")}</span>
            </div>
            <ul className="divide-y divide-hairline">
              {result.items.map((item) => {
                const who = [item.customerFirstName, item.customerLastName].filter(Boolean).join(" ");
                const where = [item.categoryName, who].filter(Boolean).join(" · ");
                return (
                  <li key={item.id} className="relative">
                    <Link
                      href={`${page.base}/documents/${item.id}`}
                      data-drive-doc={item.id}
                      data-drive-title={item.title}
                      className="grid cursor-grab grid-cols-[auto_minmax(0,1fr)] items-center gap-3 py-3 pl-4 pr-14 transition-colors [-webkit-touch-callout:none] hover:bg-mist-50 active:cursor-grabbing data-[dragging]:opacity-40 sm:pl-5 lg:grid-cols-[minmax(0,2.4fr)_minmax(0,1.2fr)_0.8fr_0.6fr] lg:gap-4"
                    >
                      <span className="flex min-w-0 items-center gap-3 max-lg:contents">
                        <DocumentIcon size="size-9" />
                        <span className="min-w-0">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate font-medium text-night">{item.title}</span>
                            {item.starredAt && <StarBadge label={t("starredFolder")} />}
                          </span>
                          <span className="block truncate text-[0.8125rem] text-ink-soft lg:hidden">
                            {[where, page.fmt.short(item.createdAt), formatBytes(item.bytes, page.locale)]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </span>
                      </span>
                      <span className="hidden truncate text-[0.9375rem] text-ink-soft lg:block">
                        {where || "—"}
                      </span>
                      <span className="hidden text-[0.9375rem] text-ink-soft lg:block">
                        {page.fmt.short(item.createdAt)}
                      </span>
                      <span className="hidden text-[0.9375rem] text-ink-soft tabular-nums lg:block">
                        {formatBytes(item.bytes, page.locale)}
                      </span>
                    </Link>
                    {fileMenu(item, "absolute right-2 top-1/2 z-20 -translate-y-1/2")}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : (
          // Grille : une carte par document, avec un aperçu comme dans un Drive.
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {result.items.map((item) => {
              const who = [item.customerFirstName, item.customerLastName].filter(Boolean).join(" ");
              const meta = [
                page.fmt.short(item.createdAt),
                item.pageCount ? t("pages", { count: item.pageCount }) : formatBytes(item.bytes, page.locale),
              ]
                .filter(Boolean)
                .join(" · ");
              const format = (item.mimeType.split("/")[1] ?? "").split(/[.+-]/)[0].toUpperCase();
              return (
                <li key={item.id} className="relative min-w-0">
                  <Link
                    href={`${page.base}/documents/${item.id}`}
                    data-drive-doc={item.id}
                    data-drive-title={item.title}
                    className="group flex h-full cursor-grab flex-col overflow-hidden rounded-2xl border border-hairline bg-white transition [-webkit-touch-callout:none] hover:border-accent-line hover:shadow-[0_10px_24px_-16px_rgba(15,24,48,.4)] active:cursor-grabbing data-[dragging]:opacity-40"
                  >
                    {/* Aperçu : une page stylisée, le format du fichier en pastille. */}
                    <span
                      aria-hidden="true"
                      className="relative flex h-28 items-end justify-center bg-mist-50 px-6 pt-4 sm:h-32"
                    >
                      <span className="flex h-full w-[68%] max-w-28 flex-col gap-1.5 rounded-t-lg border border-b-0 border-hairline bg-white px-3 pt-3 shadow-[0_4px_12px_-8px_rgba(15,24,48,.3)] transition group-hover:-translate-y-0.5">
                        <span className="h-1.5 w-3/4 rounded-full bg-navy/15" />
                        <span className="h-1.5 w-full rounded-full bg-navy/[0.07]" />
                        <span className="h-1.5 w-5/6 rounded-full bg-navy/[0.07]" />
                        <span className="h-1.5 w-2/3 rounded-full bg-navy/[0.07]" />
                      </span>
                      {format && (
                        <span className="absolute left-3 top-3 rounded-md bg-white px-1.5 py-0.5 text-[0.75rem] font-semibold tracking-wide text-accent shadow-sm">
                          {format}
                        </span>
                      )}
                    </span>
                    <span className="min-w-0 border-t border-hairline px-3.5 py-3">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-medium text-night">{item.title}</span>
                        {item.starredAt && <StarBadge label={t("starredFolder")} />}
                      </span>
                      {(item.categoryName || who) && (
                        <span className="mt-0.5 block truncate text-[0.8125rem] text-ink-soft">
                          {[item.categoryName, who].filter(Boolean).join(" · ")}
                        </span>
                      )}
                      <span className="mt-0.5 block truncate text-[0.8125rem] text-ink-soft">{meta}</span>
                    </span>
                  </Link>
                  {fileMenu(item)}
                </li>
              );
            })}
          </ul>
        )}

        {(pageNumber > 1 || result.hasMore) && (
          <nav aria-label={t("pagination")} className="flex justify-between gap-3">
            {pageNumber > 1 ? (
              <Link href={listHref({ page: pageNumber - 1 })} className={`${ui.secondaryButton} sm:w-auto`}>
                {t("previous")}
              </Link>
            ) : (
              <span />
            )}
            {result.hasMore && (
              <Link href={listHref({ page: pageNumber + 1 })} className={`${ui.secondaryButton} sm:w-auto`}>
                {t("next")}
              </Link>
            )}
          </nav>
        )}
      </section>
    </div>
  );
}
