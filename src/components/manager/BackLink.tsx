import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";

/**
 * Lien de retour vers la page parente, le même partout dans l'espace (« ‹ Factures ») :
 * celui posé automatiquement en haut des pages (ManagerMain) et celui des pages qui ont
 * leur propre retour, plus précis.
 */
export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="-ml-2 inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-[0.95rem] font-medium text-accent hover:bg-white"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="size-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="m15 18-6-6 6-6" />
      </svg>
      {children}
    </Link>
  );
}
