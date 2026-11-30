import type { ReactNode } from "react";

/**
 * Une ligne d'une liste d'actions repliées (fiche rendez-vous, fiche document…) : titre,
 * aperçu sur une ligne, et le contenu qui se déplie au toucher. Les lignes d'un même `group`
 * s'ouvrent une à la fois.
 */
export function ActionRow({
  group,
  title,
  hint,
  danger,
  open,
  children,
}: {
  group: string;
  title: string;
  hint?: string;
  danger?: boolean;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details name={group} open={open} className="group">
      <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-3 px-5 py-3 sm:px-6 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className={`block font-semibold ${danger ? "text-danger" : "text-night"}`}>{title}</span>
          {hint && <span className="block truncate text-sm text-ink/70 group-open:hidden">{hint}</span>}
        </span>
        <span aria-hidden="true" className="shrink-0 text-ink-soft transition group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="px-5 pb-5 sm:px-6 sm:pb-6">{children}</div>
    </details>
  );
}
