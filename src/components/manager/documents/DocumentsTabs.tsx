import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";

export type DocumentsTab = "documents" | "invoices" | "quotes" | "forms" | "signatures" | "stamps";

const TABS: { key: DocumentsTab; path: string }[] = [
  { key: "documents", path: "" },
  { key: "invoices", path: "/factures" },
  { key: "quotes", path: "/devis" },
  { key: "forms", path: "/formulaires" },
  { key: "signatures", path: "/signatures" },
  { key: "stamps", path: "/tampons" },
];

/**
 * Onglets de la rubrique Documents, les mêmes sur chaque page : on sait
 * toujours où l'on est et où trouver factures, devis, formulaires et signatures.
 */
export async function DocumentsTabs({
  base,
  current,
  stamps,
}: {
  base: string;
  current: DocumentsTab;
  /** Tampons : seulement si le pack les inclut. */
  stamps: boolean;
}) {
  const t = await getTranslations("manager.documents.tabs");
  return (
    <nav aria-label={t("label")} className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ul className="flex min-w-max gap-1 border-b border-hairline">
        {TABS.filter((tab) => tab.key !== "stamps" || stamps).map((tab) => (
          <li key={tab.key}>
            <Link
              href={`${base}/documents${tab.path}`}
              aria-current={tab.key === current ? "page" : undefined}
              className="-mb-px inline-flex min-h-12 items-center border-b-2 border-transparent px-3 text-[0.95rem] font-medium text-ink-soft transition hover:text-night aria-[current=page]:border-accent aria-[current=page]:text-accent"
            >
              {t(tab.key)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
