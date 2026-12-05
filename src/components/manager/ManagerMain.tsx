"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Link, usePathname } from "@/i18n/navigation";

/**
 * Page parente d'une page de détail (lien « ‹ Agenda », « ‹ Clientes »…) : indispensable
 * dans l'application installée, qui n'a pas de bouton retour sur iPhone.
 */
function parentOf(segments: string[]): {
  path: string;
  label: "today" | "agenda" | "customers" | "site" | "more" | "team" | "documents" | "forms";
} | null {
  const [first] = segments;
  if (first === "rendez-vous") return { path: "/agenda", label: "agenda" };
  if (first === "notifications") return { path: "", label: "today" };
  // Indisponibilités : ouvertes depuis l'agenda. La fiche d'une indisponibilité a déjà son lien
  // vers l'agenda du bon jour (pas de second lien empilé).
  if (first === "indisponibilites") return segments.length > 1 ? null : { path: "/agenda", label: "agenda" };
  if (first === "plus" && segments[1] === "equipe" && segments.length > 2)
    return { path: "/plus/equipe", label: "team" };
  if (segments.length < 2) return null;
  if (first === "clientes") return { path: "/clientes", label: "customers" };
  if (first === "documents") {
    // Devis & factures, Formulaires et PDF Pro : rubriques à part, ouvertes depuis « Plus ».
    if (
      segments.length === 2 &&
      ["factures", "devis", "formulaires", "pdf", "signatures", "tampons"].includes(segments[1])
    )
      return { path: "/plus", label: "more" };
    // Un formulaire (nouveau ou existant) : retour à la liste des formulaires.
    if (segments[1] === "formulaires") return { path: "/documents/formulaires", label: "forms" };
    // Factures, devis, formulaires, signatures, tampons (onglets), dossiers, et les pages d'un document (modifier, exporter, signer) ont
    // leur propre lien de retour, plus précis : pas de second lien empilé.
    const own = ["factures", "devis", "formulaires", "categories", "signatures", "tampons"].includes(
      segments[1],
    );
    const deep = segments.length > 2 && segments[2] !== "pages";
    return own || deep ? null : { path: "/documents", label: "documents" };
  }
  if (first === "site") return { path: "/site", label: "site" };
  if (first === "plus") return { path: "/plus", label: "more" };
  return null;
}

/**
 * Zone de contenu de l'espace gérante : l'accueil, l'agenda, la liste des clientes, « Mon site », les outils,
 * l'équipe et les statistiques prennent toute la largeur sur ordinateur ; les autres pages (formulaires,
 * listes) restent étroites.
 */
export function ManagerMain({ tenantId, children }: { tenantId: string; children: ReactNode }) {
  const t = useTranslations("manager");
  const pathname = usePathname();
  const base = `/espace/${tenantId}`;
  const parent = parentOf(pathname.slice(base.length).split("/").filter(Boolean));
  const parentLabel = parent
    ? parent.label === "team" || parent.label === "documents" || parent.label === "forms"
      ? t(`more.${parent.label}`)
      : t(`tabs.${parent.label}`)
    : "";
  const wide =
    pathname === base ||
    pathname.startsWith(`${base}/agenda`) ||
    pathname === `${base}/clientes` ||
    // Fiche d'une cliente : sa carte et son historique côte à côte.
    /^\/clientes\/[0-9a-f-]{36}$/i.test(pathname.slice(base.length)) ||
    // Documents : la liste, et la fiche (aperçu du PDF à côté du classement).
    (pathname.startsWith(`${base}/documents`) &&
      !["/categories", "/corbeille", "/signatures", "/tampons"].some((end) => pathname.endsWith(end))) ||
    // « Mon site » : les blocs à modifier et l'aperçu côte à côte.
    pathname === `${base}/site` ||
    pathname === `${base}/plus` ||
    // Nouveau rendez-vous : la fiche et son résumé côte à côte.
    pathname === `${base}/rendez-vous/nouveau` ||
    pathname === `${base}/plus/equipe` ||
    pathname.startsWith(`${base}/plus/statistiques`);
  return (
    <main id="contenu" className="mx-auto max-w-6xl px-4 pb-28 pt-4 sm:px-6 lg:px-8 lg:pb-12">
      {parent && (
        <Link
          href={`${base}${parent.path}`}
          aria-label={t("back", { page: parentLabel })}
          className="-ml-2 mb-2 inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-[0.95rem] font-medium text-accent hover:bg-white"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="size-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
          {parent.label === "more" ? (
            <>
              {/* Sur ordinateur, la page « Plus » s'appelle « Tous les outils » dans le menu. */}
              <span className="lg:hidden">{parentLabel}</span>
              <span className="hidden lg:inline">{t("tabs.allTools")}</span>
            </>
          ) : (
            parentLabel
          )}
        </Link>
      )}
      {/* Pages étroites : alignées sur l'en-tête, à gauche. */}
      {wide ? children : <div className="max-w-3xl">{children}</div>}
    </main>
  );
}
