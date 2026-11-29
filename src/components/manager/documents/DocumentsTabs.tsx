import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";

export type DocumentsTab = "documents" | "forms" | "signatures" | "stamps";
export type BillingTab = "invoices" | "quotes";

/** Devis et factures ont leur propre rubrique (« Devis & factures ») : pas d'onglet ici. */
const TABS: { key: DocumentsTab; path: string }[] = [
  { key: "documents", path: "" },
  { key: "forms", path: "/formulaires" },
  { key: "signatures", path: "/signatures" },
  { key: "stamps", path: "/tampons" },
];

/**
 * Onglets de la rubrique Documents, les mêmes sur chaque page : on sait
 * toujours où l'on est et où trouver formulaires, signatures et tampons.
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

const BILLING_TABS: { key: BillingTab; path: string }[] = [
  { key: "invoices", path: "/factures" },
  { key: "quotes", path: "/devis" },
];

/** Onglets de la rubrique « Devis & factures » : deux gros boutons, on passe de l'un à l'autre d'un toucher. */
export async function BillingTabs({ base, current }: { base: string; current: BillingTab }) {
  const t = await getTranslations("manager.documents.billingTabs");
  return (
    <nav aria-label={t("label")}>
      <ul className="grid grid-cols-2 gap-1 rounded-2xl bg-navy/[0.06] p-1 sm:inline-grid sm:min-w-[20rem]">
        {BILLING_TABS.map((tab) => (
          <li key={tab.key}>
            <Link
              href={`${base}/documents${tab.path}`}
              aria-current={tab.key === current ? "page" : undefined}
              className="flex min-h-11 items-center justify-center rounded-xl px-4 font-medium text-ink-soft transition hover:text-night aria-[current=page]:bg-white aria-[current=page]:font-semibold aria-[current=page]:text-night aria-[current=page]:shadow-[0_1px_2px_rgba(15,24,48,.08)]"
            >
              {t(tab.key)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
