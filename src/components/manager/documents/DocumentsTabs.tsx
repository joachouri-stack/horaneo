import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";

export type PdfProTab = "tools" | "signatures" | "stamps";
export type BillingTab = "invoices" | "quotes";

/** Onglets en « segments » : deux ou trois gros boutons, on passe de l'un à l'autre d'un toucher. */
const segments = "grid gap-1 rounded-2xl bg-navy/[0.06] p-1 sm:inline-grid";
const segment =
  "flex min-h-11 items-center justify-center rounded-xl px-4 text-center font-medium text-ink-soft transition hover:text-night aria-[current=page]:bg-white aria-[current=page]:font-semibold aria-[current=page]:text-night aria-[current=page]:shadow-[0_1px_2px_rgba(15,24,48,.08)]";

const PDF_TABS: { key: PdfProTab; path: string }[] = [
  { key: "tools", path: "/pdf" },
  { key: "signatures", path: "/signatures" },
  { key: "stamps", path: "/tampons" },
];

/**
 * Onglets de « PDF Pro » : les outils, puis les signatures et tampons à poser sur les PDF.
 * Les mêmes sur chaque page : on sait toujours où l'on est.
 */
export async function PdfProTabs({
  base,
  current,
  stamps,
}: {
  base: string;
  current: PdfProTab;
  /** Tampons : seulement si le pack les inclut. */
  stamps: boolean;
}) {
  const t = await getTranslations("manager.documents.pdfPro.tabs");
  const tabs = PDF_TABS.filter((tab) => tab.key !== "stamps" || stamps);
  return (
    <nav aria-label={t("label")}>
      <ul
        className={`${segments} ${tabs.length === 3 ? "grid-cols-3 sm:min-w-[30rem]" : "grid-cols-2 sm:min-w-[20rem]"}`}
      >
        {tabs.map((tab) => (
          <li key={tab.key}>
            <Link
              href={`${base}/documents${tab.path}`}
              aria-current={tab.key === current ? "page" : undefined}
              className={segment}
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
      <ul className={`${segments} grid-cols-2 sm:min-w-[20rem]`}>
        {BILLING_TABS.map((tab) => (
          <li key={tab.key}>
            <Link
              href={`${base}/documents${tab.path}`}
              aria-current={tab.key === current ? "page" : undefined}
              className={segment}
            >
              {t(tab.key)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
