import { LiveSearch } from "@/components/manager/LiveSearch";
import { and, eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { DocumentImport } from "@/components/manager/documents/DocumentImport";
import { DriveDragDrop } from "@/components/manager/documents/DriveDragDrop";
import { DocumentIcon } from "@/components/manager/documents/DocumentIcon";
import { ZipDownload } from "@/components/manager/documents/ZipDownload";
import { panel } from "@/components/manager/DashboardWidgets";
import { ui } from "@/components/ui/styles";
import { DOCUMENT_DEFAULT_CATEGORIES } from "@/config/documents";
import { customers } from "@/db/schema";
import { Link } from "@/i18n/navigation";
import { formatBytes } from "@/lib/documents/format";
import { managerPage } from "@/lib/manager/page";
import { ensureDefaultCategories, listCategories, uncategorizedCount } from "@/modules/documents/categories";
import { NewFolder } from "@/components/manager/documents/NewFolder";
import { documentUsage, listDocuments } from "@/modules/documents/documents";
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
  const t = await getTranslations("manager.documents");
  const query = await searchParams;
  const text = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : "");

  if (!page.tenant.features.documents) {
    return (
      <div className="space-y-6">
        <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
          {t("driveTitle")}
        </h1>
        <section className={`${panel} space-y-3`}>
          <p className="font-medium text-night">{t("upsell.title")}</p>
          <p className="text-ink-soft">{t("upsell.text")}</p>
          {canAccess(page.space, "owner") && (
            <Link href={`${page.base}/plus/abonnement`} className={`${ui.primaryButton} sm:w-auto`}>
              {t("upsell.cta")}
            </Link>
          )}
        </section>
      </div>
    );
  }

  const q = text("q").slice(0, 100);
  const category = text("categorie") === "none" || UUID.test(text("categorie")) ? text("categorie") : "";
  const sort: Sort = SORTS.includes(text("tri") as Sort) ? (text("tri") as Sort) : "recent";
  const asList = text("vue") === "liste";
  const pageNumber = Math.min(Math.max(Number(text("page")) || 1, 1), 10_000);
  const customerId = UUID.test(text("cliente")) ? text("cliente") : undefined;

  const defaultNames = DOCUMENT_DEFAULT_CATEGORIES.map((key) => t(`defaultCategories.${key}`));
  const { categories, uncategorized, result, usage, customer } = await page.db(async (tx) => {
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
      result: await listDocuments(tx, page.tenantId, {
        q,
        category: category as "" | "none",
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

  const chip =
    "inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-[0.95rem] font-medium transition";
  const chipOn = "border-accent bg-accent text-white";
  const chipOff = "border-hairline bg-white text-night hover:border-accent-line";
  // Dossier : s'illumine quand on y fait glisser un document (glisser-déposer du Drive).
  const folder =
    "inline-flex min-h-11 items-center gap-2 rounded-xl border px-3.5 text-[0.95rem] font-medium transition data-[drop-target]:scale-105 data-[drop-target]:border-accent data-[drop-target]:bg-accent-soft data-[drop-target]:text-accent";

  const openFolder = categories.find((item) => item.id === category);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
            {t("driveTitle")}
          </h1>
          <p className="mt-1 text-sm text-ink-soft">
            {usage.maxDocuments === null
              ? t("usage.documentsUnlimited", { count: usage.documents })
              : t("usage.documents", { count: usage.documents, max: usage.maxDocuments })}
            {" · "}
            {usage.maxBytes === null
              ? t("usage.storageUnlimited", { used: formatBytes(usage.bytes, page.locale) })
              : t("usage.storage", {
                  used: formatBytes(usage.bytes, page.locale),
                  max: formatBytes(usage.maxBytes, page.locale),
                })}
          </p>
        </div>
        {/* Les deux façons d'ajouter un document, côte à côte. */}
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

      <DriveDragDrop tenantId={page.tenantId} />

      {customer && (
        <p role="status" className={`${ui.warning} flex flex-wrap items-center justify-between gap-2`}>
          <span>{t("filteredCustomer", { name: customerName })}</span>
          <Link href={listHref({ cliente: undefined })} className="font-medium underline">
            {t("showAll")}
          </Link>
        </p>
      )}

      {/* Dossiers : toujours visibles, avec leur nombre de documents. */}
      <nav aria-label={t("categoriesNav")}>
        {/* Téléphone : une ligne qui défile ; ordinateur : sur plusieurs lignes. */}
        <ul className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 [&>li]:shrink-0">
          <li>
            <Link
              href={listHref({ categorie: undefined })}
              aria-current={!category ? "true" : undefined}
              className={`${folder} ${!category ? chipOn : chipOff}`}
            >
              {t("allCategories")}
            </Link>
          </li>
          {categories.map((item) => (
            <li key={item.id}>
              <Link
                href={listHref({ categorie: item.id })}
                data-drive-folder={item.id}
                data-drive-folder-name={item.name}
                aria-current={category === item.id ? "true" : undefined}
                className={`${folder} ${category === item.id ? chipOn : chipOff} ${item.documents === 0 && category !== item.id ? "text-ink-soft" : ""}`}
              >
                <FolderIcon />
                {item.name}
                <span className="tabular-nums opacity-70">{item.documents}</span>
              </Link>
            </li>
          ))}
          {(uncategorized > 0 || category === "none") && (
            <li>
              <Link
                href={listHref({ categorie: "none" })}
                data-drive-folder="none"
                data-drive-folder-name={t("noCategory")}
                aria-current={category === "none" ? "true" : undefined}
                className={`${folder} ${category === "none" ? chipOn : chipOff}`}
              >
                {t("noCategory")}
                <span className="tabular-nums opacity-70">{uncategorized}</span>
              </Link>
            </li>
          )}
          <li>
            <NewFolder
              tenantId={page.tenantId}
              className={`${folder} border-dashed border-accent-line bg-white text-accent hover:border-accent`}
            />
          </li>
        </ul>
        <p className="mt-1 flex flex-wrap items-center gap-x-4">
          <span className="hidden text-sm text-ink-soft sm:inline">{t("drag.hint")}</span>
          <Link
            href={`${page.base}/documents/categories`}
            className="inline-flex min-h-11 items-center text-sm font-medium text-ink-soft underline"
          >
            {t("categoriesLink")}
          </Link>
          <Link
            href={`${page.base}/documents/corbeille`}
            className="inline-flex min-h-11 items-center text-sm font-medium text-ink-soft underline"
          >
            {t("trashLink")}
          </Link>
        </p>
      </nav>

      {/* Recherche, tri et affichage sur une seule ligne. */}
      <div className="flex flex-wrap items-center gap-2">
        <LiveSearch
          defaultValue={q}
          placeholder={t("search")}
          buttonLabel={t("searchButton")}
          pageParam="page"
          className="flex min-w-0 flex-1 basis-72 gap-2"
        />
        <details className="relative">
          <summary
            className={`${chip} ${chipOff} min-h-12 cursor-pointer list-none rounded-xl [&::-webkit-details-marker]:hidden`}
          >
            {t("sortCurrent", { sort: t(`sort.${sort}`) })}
            <span aria-hidden="true">▾</span>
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
          className={`${chip} ${chipOff} min-h-12 w-12 rounded-xl px-0`}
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

      {result.items.length === 0 ? (
        <div className={`${panel} text-center`}>
          <p className="font-medium text-night">{q || category ? t("emptySearch") : t("empty")}</p>
          <p className="mt-1 text-sm text-ink-soft">
            {q || category ? t("emptySearchHint") : t("emptyHint")}
          </p>
          {q && (
            <Link
              href={listHref({ q: undefined })}
              className="mt-3 inline-flex min-h-11 items-center font-medium text-accent underline"
            >
              {t("clearSearch")}
            </Link>
          )}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-4">
            <p className="text-sm text-ink-soft">
              {t("count", { count: result.total })}
              {q && (
                <>
                  {" "}
                  {t("searchActive", { q })} ·{" "}
                  <Link href={listHref({ q: undefined })} className="font-medium text-accent underline">
                    {t("clearSearch")}
                  </Link>
                </>
              )}
            </p>
            <ZipDownload
              tenantId={page.tenantId}
              filter={{ q, category, sort, page: pageNumber, customerId: customer?.id }}
              count={result.items.length}
              zipName={t("driveTitle")}
            />
          </div>
          <ul
            className={
              asList
                ? "divide-y divide-hairline rounded-[1.4rem] border border-hairline bg-white"
                : "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
            }
          >
            {result.items.map((item) => {
              const who = [item.customerFirstName, item.customerLastName].filter(Boolean).join(" ");
              const meta = [
                page.fmt.short(item.createdAt),
                formatBytes(item.bytes, page.locale),
                item.pageCount ? t("pages", { count: item.pageCount }) : null,
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <li key={item.id} className="min-w-0">
                  <Link
                    href={`${page.base}/documents/${item.id}`}
                    data-drive-doc={item.id}
                    className={`cursor-grab active:cursor-grabbing data-[dragging]:opacity-40 ${
                      asList
                        ? "flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-mist-50"
                        : `${panel} flex h-full flex-col gap-3 !p-4 transition hover:border-accent-line`
                    }`}
                  >
                    <DocumentIcon />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-night">{item.title}</span>
                      {(item.categoryName || who) && (
                        <span className="mt-0.5 block truncate text-sm text-ink-soft">
                          {[item.categoryName, who].filter(Boolean).join(" · ")}
                        </span>
                      )}
                      <span className="mt-0.5 block truncate text-[0.8125rem] text-ink-soft">{meta}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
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
        </>
      )}
    </div>
  );
}
