"use client";

import { useRef } from "react";
import { useTranslations } from "next-intl";
import { Link, usePathname } from "@/i18n/navigation";
import { useFitSidebar } from "@/components/layout/useFitSidebar";

/** Tracés des pictogrammes (traits fins, comme dans l'espace gérante). */
const ICONS = {
  home: "M3 10.5 12 4l9 6.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z",
  todo: "M9 3h6v3H9zM7 4.5H5V21h14V4.5h-2M8.5 12.5l2 2 4-4M8.5 17.5h7",
  clients:
    "M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 19v-1a4 4 0 0 0-3-3.87M16 2.13a4 4 0 0 1 0 7.75",
  billing: "M3 6h18v12H3zM3 10h18M7 15h3",
  plans: "M12 3 3 7.5l9 4.5 9-4.5zM3 12l9 4.5 9-4.5M3 16.5 12 21l9-4.5",
  settings: "M4 7h10M18 7h2M4 17h2M10 17h10M14 5v4M6 15v4",
  add: "M12 5v14M5 12h14",
  external: "M7 17 17 7M9 7h8v8",
} as const;

/**
 * Six entrées : chaque entrée couvre une ou plusieurs pages (`paths`), reliées
 * entre elles par des sous-onglets (voir AdminSubNav).
 */
const ITEMS = [
  { href: "/admin", key: "home", paths: [] },
  { href: "/admin/commandes", key: "todo", paths: ["/admin/commandes", "/admin/demandes"] },
  { href: "/admin/clients", key: "clients", paths: ["/admin/clients", "/admin/campagnes"] },
  { href: "/admin/paiements", key: "billing", paths: ["/admin/paiements"] },
  {
    href: "/admin/packs",
    key: "plans",
    paths: ["/admin/packs", "/admin/offres", "/admin/parrainages"],
  },
  {
    href: "/admin/reglages",
    key: "settings",
    paths: ["/admin/reglages", "/admin/options", "/admin/documents"],
  },
] as const;

type ItemKey = (typeof ITEMS)[number]["key"];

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
 * Navigation de l'espace admin, comme celle de l'espace gérante : barre fixe en bas
 * sur téléphone et tablette (à portée de pouce, les six entrées visibles), barre
 * latérale sur ordinateur avec le raccourci « Nouveau client » et le site commercial.
 */
export function AdminNav({
  badges = {},
  siteUrl,
}: {
  badges?: Partial<Record<ItemKey, number>>;
  /** Adresse du site commercial (lien en bas de la barre latérale). */
  siteUrl: string;
}) {
  const t = useTranslations("admin.nav");
  const sideNav = useRef<HTMLElement>(null);
  useFitSidebar(sideNav);
  const pathname = usePathname();
  const isActive = (item: (typeof ITEMS)[number]) =>
    item.paths.length === 0 ? pathname === item.href : item.paths.some((path) => pathname.startsWith(path));
  const badge = (key: ItemKey, className: string) =>
    (badges[key] ?? 0) > 0 && (
      <span
        className={`inline-flex min-w-5 items-center justify-center rounded-full bg-coral px-1.5 text-xs font-bold leading-5 text-white ${className}`}
      >
        <span aria-hidden="true">{badges[key]}</span>
        <span className="sr-only">{t("waiting", { count: badges[key] ?? 0 })}</span>
      </span>
    );
  const sideLink =
    "flex min-h-11 items-center gap-3 rounded-xl px-3 text-[0.95rem] font-medium text-ink-soft transition hover:bg-white hover:text-night aria-[current=page]:bg-white aria-[current=page]:text-accent aria-[current=page]:shadow-[0_1px_2px_rgba(15,24,48,.06)]";

  return (
    <>
      {/* Téléphone et tablette : les six entrées en bas, pictogramme et nom. */}
      <nav
        aria-label={t("label")}
        className="fixed inset-x-0 bottom-0 z-40 border-t border-hairline bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
      >
        <ul className="mx-auto grid max-w-3xl grid-cols-6">
          {ITEMS.map((item) => (
            <li key={item.key}>
              <Link
                href={item.href}
                aria-current={isActive(item) ? "page" : undefined}
                className="group relative flex min-h-16 flex-col items-center justify-center gap-1 px-0.5 text-[0.75rem] font-medium text-ink-soft aria-[current=page]:text-accent min-[400px]:text-[0.8125rem]"
              >
                <span className="flex h-7 w-11 items-center justify-center rounded-full transition group-aria-[current=page]:bg-accent-soft">
                  <Icon d={ICONS[item.key]} className="h-[22px] w-[22px]" />
                </span>
                <span className="max-w-full truncate">{t(item.key)}</span>
                {badge(item.key, "absolute right-1 top-1.5")}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {/* Ordinateur : barre latérale. */}
      <nav
        ref={sideNav}
        aria-label={t("label")}
        className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col gap-6 border-r border-hairline bg-mist-50 px-4 py-6 lg:flex"
      >
        <Link
          href="/admin/clients/nouveau"
          className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand px-4 font-semibold text-white shadow-sm transition hover:brightness-110"
        >
          <Icon d={ICONS.add} className="h-5 w-5" />
          {t("newClient")}
        </Link>
        <ul className="space-y-1">
          {ITEMS.map((item) => (
            <li key={item.key}>
              <Link href={item.href} aria-current={isActive(item) ? "page" : undefined} className={sideLink}>
                <Icon d={ICONS[item.key]} className="h-5 w-5 shrink-0" />
                <span className="flex-1">{t(item.key)}</span>
                {badge(item.key, "")}
              </Link>
            </li>
          ))}
        </ul>
        <a
          href={siteUrl}
          target="_blank"
          rel="noopener"
          className="flex items-center justify-between gap-2 rounded-2xl border border-hairline bg-white px-4 py-3 text-sm font-medium text-night transition hover:border-accent-line hover:text-accent"
        >
          {t("viewSite")}
          <Icon d={ICONS.external} className="h-4 w-4 shrink-0" />
        </a>
      </nav>
    </>
  );
}
