import type { ReactNode } from "react";

/** Une ligne du menu « ⋯ ». */
export const MENU_ITEM =
  "flex min-h-11 items-center rounded-xl px-3 font-medium text-night hover:bg-mist-50 hover:text-accent";

/**
 * Bouton « ⋯ » qui ouvre un petit menu (actions secondaires d'une page), pour laisser
 * une seule action principale bien visible.
 */
export function MoreMenu({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="relative shrink-0">
      <summary
        aria-label={label}
        title={label}
        className="inline-flex size-12 cursor-pointer list-none items-center justify-center rounded-xl border border-hairline bg-white text-night transition hover:border-accent-line hover:text-accent [&::-webkit-details-marker]:hidden"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="currentColor">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </summary>
      <div className="absolute right-0 z-20 mt-2 w-64 rounded-2xl border border-hairline bg-white p-1 shadow-lg">
        {children}
      </div>
    </details>
  );
}
