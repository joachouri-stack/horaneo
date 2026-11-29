import { and, eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { DocumentImport } from "@/components/manager/documents/DocumentImport";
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
          {t("title")}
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
  const tool =
    "inline-flex min-h-11 items-center gap-2 rounded-xl border border-hairline bg-white px-4 text-[0.95rem] font-medium text-night transition hover:border-accent-line";
  const folder =
    "inline-flex min-h-11 items-center gap-2 rounded-xl border px-3.5 text-[0.95rem] font-medium transition";

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
            {t("title")}
          </h1>
          <p className="mt-1 text-ink-soft">{t("subtitle")}</p>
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
        <div className="flex flex-wrap gap-2">
          <Link
            href={`${page.base}/documents/scanner${customer ? `?cliente=${customer.id}` : ""}`}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-accent px-5 text-[0.95rem] font-medium text-white shadow-[0_1px_2px_rgba(15,24,48,.08)] transition hover:bg-accent-strong"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="size-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M4 12h16" />
            </svg>
            {t("scanLink")}
          </Link>
        </div>
      </div>

      {/* Outils de la rubrique : boutons avec pictogramme ; la corbeille en simple lien. */}
      <nav aria-label={t("toolsNav")} className="flex flex-wrap items-center gap-2">
        <Link href={`${page.base}/documents/factures`} className={tool}>
          <ToolIcon path="M7 3h10v18l-2.5-1.5L12 21l-2.5-1.5L7 21zM9.5 8h5M9.5 12h5M9.5 16h3" />
          {t("invoicesLink")}
        </Link>
        <Link href={`${page.base}/documents/formulaires`} className={tool}>
          <ToolIcon path="M8 4h8v3H8zM6 5.5H4.5V21h15V5.5H18M8 12l2 2 4-4M8 17h8" />
          {t("formsLink")}
        </Link>
        <Link href={`${page.base}/documents/signatures`} className={tool}>
          <ToolIcon path="M3 17c3-1 4-9 7-9s1 9 4 9 3-4 4-4 1 2 3 2M3 21h18" />
          {t("signaturesLink")}
        </Link>
        {page.tenant.features.documentStamps && (
          <Link href={`${page.base}/documents/tampons`} className={tool}>
            <ToolIcon path="M9 3h6v5l3 4H6l3-4zM4 15h16v3H4zM6 21h12" />
            {t("stampsLink")}
          </Link>
        )}
        <Link
          href={`${page.base}/documents/corbeille`}
          className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-ink-soft underline"
        >
          {t("trashLink")}
        </Link>
      </nav>

      <div id="import">
        <DocumentImport
          tenantId={page.tenantId}
          categories={categories.map(({ id, name }) => ({ id, name }))}
          customerId={customer?.id}
          customerName={customerName || undefined}
        />
      </div>

      {customer && (
        <p role="status" className={`${ui.warning} flex flex-wrap items-center justify-between gap-2`}>
          <span>{t("filteredCustomer", { name: customerName })}</span>
          <Link href={listHref({ cliente: undefined })} className="font-medium underline">
            {t("showAll")}
          </Link>
        </p>
      )}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <form method="get" role="search" className="flex gap-2 lg:w-96">
          {category && <input type="hidden" name="categorie" value={category} />}
          {sort !== "recent" && <input type="hidden" name="tri" value={sort} />}
          {asList && <input type="hidden" name="vue" value="liste" />}
          {customer && <input type="hidden" name="cliente" value={customer.id} />}
          <label htmlFor="q" className="sr-only">
            {t("search")}
          </label>
          <input
            id="q"
            name="q"
            type="search"
            defaultValue={q}
            placeholder={t("search")}
            className={`${ui.input} min-w-0 flex-1`}
          />
          <button
            type="submit"
            className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-xl bg-accent px-5 font-medium text-white transition hover:bg-accent-strong"
          >
            {t("searchButton")}
          </button>
        </form>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-ink-soft">{t("sortLabel")}</span>
          {SORTS.map((key) => (
            <Link
              key={key}
              href={listHref({ tri: key === "recent" ? undefined : key })}
              aria-current={sort === key ? "true" : undefined}
              className={`${chip} ${sort === key ? chipOn : chipOff}`}
            >
              {t(`sort.${key}`)}
            </Link>
          ))}
          <Link
            href={listHref({
              vue: asList ? undefined : "liste",
              page: pageNumber > 1 ? pageNumber : undefined,
            })}
            className={`${chip} ${chipOff}`}
          >
            {asList ? t("view.grid") : t("view.list")}
          </Link>
        </div>
      </div>

      {/* Dossiers : toujours visibles (pas de défilement caché), avec leur nombre de documents. */}
      <nav aria-label={t("categoriesNav")}>
        <ul className="flex flex-wrap gap-2">
          <li>
            <Link
              href={listHref({ categorie: undefined })}
              className={`${folder} ${!category ? chipOn : chipOff}`}
            >
              {t("allCategories")}
            </Link>
          </li>
          {categories.map((item) => (
            <li key={item.id}>
              <Link
                href={listHref({ categorie: item.id })}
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
          <li>
            <Link
              href={`${page.base}/documents/categories`}
              className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-ink-soft underline"
            >
              {t("categoriesLink")}
            </Link>
          </li>
        </ul>
      </nav>

      {result.items.length === 0 ? (
        <div className={`${panel} text-center`}>
          <p className="font-medium text-night">{q || category ? t("emptySearch") : t("empty")}</p>
          <p className="mt-1 text-sm text-ink-soft">
            {q || category ? t("emptySearchHint") : t("emptyHint")}
          </p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-4">
            <p className="text-sm text-ink-soft">{t("count", { count: result.total })}</p>
            <ZipDownload
              tenantId={page.tenantId}
              filter={{ q, category, sort, page: pageNumber, customerId: customer?.id }}
              count={result.items.length}
              zipName={t("title")}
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
                    className={
                      asList
                        ? "flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-mist-50"
                        : `${panel} flex h-full flex-col gap-3 !p-4 transition hover:border-accent-line`
                    }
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
