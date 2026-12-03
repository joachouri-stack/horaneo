import { canAccess } from "@/modules/team/access";
import { FeatureLocked } from "@/components/manager/FeatureLocked";
import { getTranslations } from "next-intl/server";
import { DocumentIcon } from "@/components/manager/documents/DocumentIcon";
import { DocumentImport } from "@/components/manager/documents/DocumentImport";
import { PdfProTabs } from "@/components/manager/documents/DocumentsTabs";
import { LiveSearch } from "@/components/manager/LiveSearch";
import { panel } from "@/components/manager/DashboardWidgets";
import { Link } from "@/i18n/navigation";
import { formatBytes } from "@/lib/documents/format";
import { documentStorage } from "@/lib/storage";
import { managerPage } from "@/lib/manager/page";
import { assetPreviews } from "@/modules/documents/assets";
import { listDocuments } from "@/modules/documents/documents";

/** Outils de PDF Pro, dans l'ordre affiché, avec leur pictogramme. */
const TOOLS = {
  edit: "M4 20h4l10.5-10.5a2.1 2.1 0 0 0-4-4L4 16v4zM13.5 6.5l4 4",
  sign: "M3 17c3-1 4-9 7-9s1 9 4 9 3-4 4-4 1 2 3 2M3 21h18",
  stamp: "M9 4h6v5l3 3v3H6v-3l3-3zM5 19h14",
  request: "M4 6h16v12H4zM4 7l8 6 8-6",
  pages: "M8 3h11v14H8zM5 7v14h11",
  export: "M12 3v12M7 8l5-5 5 5M5 14v6h14v-6",
} as const;
type Tool = keyof typeof TOOLS;

/** Page de l'outil choisi pour un document. */
function toolHref(base: string, tool: Tool, id: string) {
  const doc = `${base}/documents/${id}`;
  if (tool === "edit") return `${doc}/modifier`;
  if (tool === "sign" || tool === "stamp") return `${doc}/modifier?outil=signer`;
  if (tool === "request") return `${doc}/signature`;
  if (tool === "pages") return `${doc}/pages`;
  return `${doc}/exporter`;
}

function Icon({ path, className }: { path: string; className: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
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

/**
 * PDF Pro : 1. choisir ce que l'on veut faire (modifier, signer, tamponner, faire signer,
 * organiser, exporter), 2. choisir le PDF dans le Drive (ou en importer un). On arrive
 * directement dans le bon outil.
 */
export default async function PdfProPage({
  params,
  searchParams,
}: PageProps<"/[locale]/espace/[tenantId]/documents/pdf">) {
  const page = await managerPage(params, "documents");
  // Rubrique hors du pack : ce qu'elle apporte et le pack qui la comprend.
  if (!page.tenant.features.documents)
    return (
      <FeatureLocked
        area="pdf"
        feature="documents"
        page={{ ...page, canSeePlans: canAccess(page.space, "owner") }}
      />
    );
  const t = await getTranslations("manager.documents");
  const query = await searchParams;
  const stamps = Boolean(page.tenant.features.documentStamps);
  const tools = Object.keys(TOOLS) as Tool[];
  // Tampon hors du pack : l'outil reste visible et mène à la page qui explique comment l'avoir.
  const locked = (key: Tool) => key === "stamp" && !stamps;
  const chosen = tools.find((key) => key === query.outil && !locked(key)) ?? null;
  const q = typeof query.q === "string" ? query.q.slice(0, 100) : "";

  const { list, assets } = chosen
    ? await page.db(async (tx) => ({
        list: await listDocuments(tx, page.tenantId, { q, sort: "recent", page: 1 }),
        assets:
          chosen === "sign" || chosen === "stamp"
            ? await assetPreviews(tx, documentStorage(), page.tenantId, page.userId)
            : [],
      }))
    : { list: null, assets: [] };
  // Signer ou tamponner sans signature ni tampon enregistré : on l'indique tout de suite.
  const missing =
    chosen === "sign" && !assets.some((asset) => asset.kind === "signature")
      ? { text: t("pdfPro.noSignature"), href: `${page.base}/documents/signatures` }
      : chosen === "stamp" && !assets.some((asset) => asset.kind === "stamp")
        ? { text: t("pdfPro.noStamp"), href: `${page.base}/documents/tampons` }
        : null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
          {t("pdfPro.title")}
        </h1>
        <p className="mt-1 text-ink-soft">{t("pdfPro.subtitle")}</p>
      </div>
      <PdfProTabs base={page.base} current="tools" stamps={stamps} />

      <section aria-labelledby="pdf-step-1" className="space-y-3">
        <h2 id="pdf-step-1" className="font-display text-[1.15rem] font-semibold text-night">
          {/* Numéro d'étape seulement quand la deuxième apparaît (outil choisi). */}
          {chosen && list && (
            <span className="mr-2 inline-flex size-7 items-center justify-center rounded-full bg-brand text-sm text-white">
              1
            </span>
          )}
          {t("pdfPro.step1")}
        </h2>
        <ul className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {tools.map((key) => (
            <li key={key}>
              <Link
                href={
                  locked(key)
                    ? `${page.base}/documents/tampons`
                    : `${page.base}/documents/pdf?outil=${key}#choisir`
                }
                aria-current={chosen === key ? "true" : undefined}
                className={`${panel} flex h-full flex-col gap-2 !p-4 transition hover:border-accent-line aria-[current=true]:border-accent aria-[current=true]:ring-2 aria-[current=true]:ring-accent/25`}
              >
                <span className="flex size-10 items-center justify-center rounded-xl bg-accent-soft text-accent">
                  <Icon path={TOOLS[key]} className="size-5" />
                </span>
                <span className="font-semibold text-night">{t(`pdfPro.tool.${key}.title`)}</span>
                <span className="text-sm text-ink-soft">
                  {locked(key) ? t("pdfPro.upsell") : t(`pdfPro.tool.${key}.desc`)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {chosen && list && (
        <section id="choisir" aria-labelledby="pdf-step-2" className="scroll-mt-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="pdf-step-2" className="font-display text-[1.15rem] font-semibold text-night">
              <span className="mr-2 inline-flex size-7 items-center justify-center rounded-full bg-brand text-sm text-white">
                2
              </span>
              {t("pdfPro.step2")}
              <span className="ml-2 font-sans text-base font-medium text-accent">
                · {t(`pdfPro.tool.${chosen}.title`)}
              </span>
            </h2>
            <DocumentImport
              tenantId={page.tenantId}
              categoryId=""
              aiSort={Boolean(page.tenant.features.documentAiSort)}
            />
          </div>
          <p className="text-sm text-ink-soft">{t("pdfPro.importHint")}</p>
          {missing && (
            <p className="rounded-xl bg-[#fdf3e2] px-4 py-3 text-[#8a5212]">
              {missing.text}{" "}
              <Link href={missing.href} className="font-semibold underline">
                {t(chosen === "stamp" ? "pdfPro.createStamp" : "pdfPro.createSignature")}
              </Link>
            </p>
          )}
          <LiveSearch
            defaultValue={q}
            placeholder={t("pdfPro.search")}
            buttonLabel={t("pdfPro.searchButton")}
            className="flex min-w-0 gap-2"
          />
          {list.items.length === 0 ? (
            <p className={`${panel} text-center text-ink-soft`}>
              {q ? t("pdfPro.emptySearch") : t("pdfPro.empty")}
            </p>
          ) : (
            <ul className="divide-y divide-hairline rounded-[1.4rem] border border-hairline bg-white">
              {list.items.map((item) => {
                const who = [item.customerFirstName, item.customerLastName].filter(Boolean).join(" ");
                const meta = [
                  item.categoryName,
                  who,
                  page.fmt.short(item.createdAt),
                  formatBytes(item.bytes, page.locale),
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <li key={item.id}>
                    <Link
                      href={toolHref(page.base, chosen, item.id)}
                      className="flex min-h-16 items-center gap-3 px-4 py-3 transition first:rounded-t-[1.4rem] last:rounded-b-[1.4rem] hover:bg-mist-50"
                    >
                      <DocumentIcon />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-night">{item.title}</span>
                        <span className="mt-0.5 block truncate text-sm text-ink-soft">{meta}</span>
                      </span>
                      <span aria-hidden="true" className="shrink-0 text-xl text-accent">
                        ›
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
