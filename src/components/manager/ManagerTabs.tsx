"use client";

import { useRef } from "react";
import { useTranslations } from "next-intl";
import { Link, usePathname } from "@/i18n/navigation";
import { useFitSidebar } from "@/components/layout/useFitSidebar";
import type { ManagerArea } from "@/modules/team/access";
import type { VisibleToolGroups } from "@/lib/manager/tools";
import { TOOL_ICONS } from "@/components/manager/tool-icons";

const ICONS = {
  today: "M3 10.5 12 4l9 6.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z",
  agenda: "M8 3v4M16 3v4M3 10h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2",
  customers:
    "M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 19v-1a4 4 0 0 0-3-3.87M16 2.13a4 4 0 0 1 0 7.75",
  site: "M3 5h18v12H3zM8 21h8M12 17v4",
  services: "M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8M7.5 7.5h.01",
  more: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
} as const;

/** `area` : partie de l'espace ; un onglet que la gérante n'a pas ouvert au collaborateur est masqué. */
const MAIN = [
  { key: "today", path: "", area: "agenda" },
  { key: "agenda", path: "/agenda", area: "agenda" },
  { key: "customers", path: "/clientes", area: "customers" },
  // Prestations et prix : ouvertes souvent, en accès direct (barre latérale seulement).
  { key: "services", path: "/site/prestations", area: "site" },
  { key: "site", path: "/site", area: "site" },
  { key: "more", path: "/plus", area: "agenda" },
] as const satisfies readonly { key: string; path: string; area: ManagerArea }[];

/** Grille des onglets du bas selon leur nombre (classes écrites en entier pour Tailwind). */
const COLUMNS = ["", "grid-cols-1", "grid-cols-2", "grid-cols-3", "grid-cols-4", "grid-cols-5"] as const;

function Icon({ d, className }: { d: string; className: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={d} />
    </svg>
  );
}

/**
 * Navigation de l'espace gérante : barre fixe en bas sur téléphone (à portée
 * de pouce), barre latérale sur ordinateur avec les mêmes rubriques que « Plus »
 * (mêmes groupes, même ordre) et le lien vers le site.
 */
export function ManagerTabs({
  tenantId,
  siteUrl,
  siteLabel,
  areas,
  tools,
}: {
  tenantId: string;
  siteUrl: string | null;
  siteLabel: string;
  /** Parties de l'espace ouvertes à la personne connectée. */
  areas: ManagerArea[];
  /** Rubriques de « Plus » ouvertes à cette personne, rangées par thème. */
  tools: VisibleToolGroups;
}) {
  const main = MAIN.filter((tab) => areas.includes(tab.area));
  // Téléphone : cinq onglets au plus (les prestations s'ouvrent depuis « Mon site »).
  const bottom = main.filter((tab) => tab.key !== "services");
  const t = useTranslations("manager.tabs");
  const tMore = useTranslations("manager.more");
  const sideNav = useRef<HTMLElement>(null);
  useFitSidebar(sideNav);
  const pathname = usePathname();
  const base = `/espace/${tenantId}`;
  // Les pages de /documents forment quatre rubriques du menu : Devis & factures, Formulaires,
  // PDF Pro (avec signatures et tampons) et le Drive (tout le reste).
  const documentsSection = (() => {
    if (!pathname.startsWith(`${base}/documents`)) return null;
    const segment = pathname.slice(`${base}/documents/`.length).split("/")[0];
    if (segment === "factures" || segment === "devis") return "/documents/factures";
    if (segment === "formulaires") return "/documents/formulaires";
    if (segment === "pdf" || segment === "signatures" || segment === "tampons") return "/documents/pdf";
    return "/documents";
  })();
  const isActive = (path: string) =>
    path === ""
      ? pathname === base
      : path === "/plus"
        ? pathname === `${base}/plus`
        : path.startsWith("/documents")
          ? documentsSection === path
          : path === "/site"
            ? pathname.startsWith(`${base}/site`) && !pathname.startsWith(`${base}/site/prestations`)
            : pathname.startsWith(`${base}${path}`);
  const sideLink =
    "flex min-h-11 items-center gap-3 rounded-xl px-3 text-[0.95rem] font-medium text-ink-soft transition hover:bg-white hover:text-night aria-[current=page]:bg-white aria-[current=page]:text-accent aria-[current=page]:shadow-[0_1px_2px_rgba(15,24,48,.06)]";

  return (
    <>
      {/* Téléphone et tablette : 5 onglets en bas. */}
      <nav
        aria-label={t("nav")}
        className="fixed inset-x-0 bottom-0 z-40 border-t border-hairline bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
      >
        <ul className={`mx-auto grid max-w-3xl ${COLUMNS[bottom.length]}`}>
          {bottom.map((tab) => (
            <li key={tab.key}>
              <Link
                href={`${base}${tab.path}`}
                aria-current={isActive(tab.path) ? "page" : undefined}
                className="group flex min-h-16 flex-col items-center justify-center gap-1 text-[0.8125rem] font-medium text-ink-soft aria-[current=page]:text-accent"
              >
                <span className="flex h-7 w-12 items-center justify-center rounded-full transition group-aria-[current=page]:bg-accent-soft">
                  <Icon d={ICONS[tab.key]} className="h-[22px] w-[22px]" />
                </span>
                {t(tab.key)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {/* Ordinateur : barre latérale. */}
      <nav
        ref={sideNav}
        aria-label={t("nav")}
        className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col gap-6 border-r border-hairline bg-mist-50 px-4 py-6 lg:flex"
      >
        <ul className="space-y-1">
          {main
            .filter((tab) => tab.key !== "more")
            .map((tab) => (
              <li key={tab.key}>
                <Link
                  href={`${base}${tab.path}`}
                  aria-current={isActive(tab.path) ? "page" : undefined}
                  className={sideLink}
                >
                  <Icon d={ICONS[tab.key]} className="h-5 w-5 shrink-0" />
                  {t(tab.key)}
                </Link>
              </li>
            ))}
        </ul>
        <div className="-mr-2 min-h-0 flex-1 space-y-1 overflow-y-auto pr-2">
          {/* Groupes repliés : seul celui de la page ouverte est déplié (menu court, rien de perdu). */}
          {tools.map((group) => (
            <details
              key={`${group.key}-${group.items.some((item) => isActive(item.href))}`}
              open={group.items.some((item) => isActive(item.href))}
              className="group/section"
            >
              <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between rounded-xl px-3 text-[0.75rem] font-medium uppercase tracking-[0.08em] text-ink-soft transition hover:bg-white hover:text-night [&::-webkit-details-marker]:hidden">
                {tMore(`groups.${group.key}`)}
                <Icon
                  d="m6 9 6 6 6-6"
                  className="h-4 w-4 shrink-0 transition group-open/section:rotate-180"
                />
              </summary>
              <ul className="space-y-px pt-1">
                {group.items.map((item) => (
                  <li key={item.key}>
                    <Link
                      href={`${base}${item.href}`}
                      aria-current={isActive(item.href) ? "page" : undefined}
                      className={sideLink.replace("min-h-11", "min-h-10")}
                    >
                      <Icon d={TOOL_ICONS[item.key]} className="h-[18px] w-[18px] shrink-0" />
                      {tMore(item.key)}
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          ))}
          <Link
            href={`${base}/plus`}
            aria-current={isActive("/plus") ? "page" : undefined}
            className={sideLink}
          >
            <Icon d={ICONS.more} className="h-5 w-5 shrink-0" />
            {t("allTools")}
          </Link>
        </div>
        {siteUrl && (
          <a
            href={siteUrl}
            target="_blank"
            rel="noopener"
            className="mt-auto flex items-center justify-between gap-2 rounded-2xl border border-hairline bg-white px-4 py-3 text-sm font-medium text-night transition hover:border-accent-line hover:text-accent"
          >
            {siteLabel}
            <Icon d="M7 17 17 7M9 7h8v8" className="h-4 w-4 shrink-0" />
          </a>
        )}
      </nav>
    </>
  );
}
