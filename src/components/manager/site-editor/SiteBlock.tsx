"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import { useShowInPreview } from "./preview-context";

/** Un bloc qui s'ouvre ferme les autres : un seul formulaire (et un seul « Enregistrer ») à la fois. */
const OPEN_EVENT = "site-block-open";

const CARD = "rounded-[1.4rem] border border-hairline bg-white transition";
const HEAD = "flex w-full min-h-16 items-center gap-3 px-4 py-3 text-left";

function Icon({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-10 flex-none items-center justify-center rounded-xl bg-accent-soft text-accent"
    >
      {children}
    </span>
  );
}

function Heading({ title, summary }: { title: string; summary?: ReactNode }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block font-semibold text-night">{title}</span>
      {summary && <span className="mt-0.5 block truncate text-sm text-ink/70">{summary}</span>}
    </span>
  );
}

/**
 * Un bloc du site (Accueil, Photos…) : fermé, il montre un résumé ; ouvert, il se modifie sur place.
 * L'état ouvert est gardé après un enregistrement (la page se met à jour sans se recharger).
 * Un seul bloc ouvert à la fois : en ouvrir un ferme les autres (ce qui y a été tapé reste,
 * le formulaire est seulement masqué).
 */
export function SiteBlock({
  title,
  summary,
  icon,
  defaultOpen = false,
  previewPath,
  anchorId,
  children,
}: {
  title: string;
  summary?: ReactNode;
  icon: ReactNode;
  defaultOpen?: boolean;
  /** Ancre du bloc : un lien « #ancre » (ex. depuis le menu) l'ouvre et l'amène à l'écran. */
  anchorId?: string;
  /** Page du site à montrer dans l'aperçu quand le bloc s'ouvre (ex. « /galerie »). */
  previewPath?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const showInPreview = useShowInPreview();
  const panelId = useId();
  const section = useRef<HTMLElement>(null);

  useEffect(() => {
    const close = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== panelId) setOpen(false);
    };
    window.addEventListener(OPEN_EVENT, close);
    return () => window.removeEventListener(OPEN_EVENT, close);
  }, [panelId]);

  /** Ouvre ce bloc, ferme les autres et le garde à l'écran (un bloc fermé au-dessus le ferait remonter). */
  const openBlock = () => {
    setOpen(true);
    window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: panelId }));
    requestAnimationFrame(() => {
      const box = section.current;
      if (box && box.getBoundingClientRect().top < 0) box.scrollIntoView({ block: "start" });
    });
  };

  useEffect(() => {
    if (!anchorId) return;
    const reveal = () => {
      if (window.location.hash !== `#${anchorId}`) return;
      setOpen(true);
      window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: panelId }));
      if (previewPath) showInPreview(previewPath);
      document.getElementById(anchorId)?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    reveal();
    window.addEventListener("hashchange", reveal);
    return () => window.removeEventListener("hashchange", reveal);
  }, [anchorId, panelId, previewPath, showInPreview]);

  return (
    <section
      ref={section}
      id={anchorId}
      className={`scroll-mt-4 ${CARD} ${open ? "border-accent/30 shadow-[0_10px_28px_-18px_rgba(59,91,246,.55)]" : ""}`}
    >
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => {
            if (open) return setOpen(false);
            if (previewPath) showInPreview(previewPath);
            openBlock();
          }}
          className={`${HEAD} rounded-[1.4rem] hover:bg-mist-50`}
        >
          <Icon>{icon}</Icon>
          <Heading title={title} summary={open ? undefined : summary} />
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className={`size-5 flex-none text-ink/50 transition ${open ? "rotate-180" : ""}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
      </h2>
      <div id={panelId} hidden={!open} className="space-y-4 border-t border-hairline px-4 pb-5 pt-4">
        {children}
      </div>
    </section>
  );
}

/** Bloc qui mène à une page à part (prestations, horaires détaillés…), avec son résumé. */
export function SiteBlockLink({
  title,
  summary,
  icon,
  href,
  actionLabel,
}: {
  title: string;
  summary?: ReactNode;
  icon: ReactNode;
  href: string;
  /** « Gérer » : distingue une page à part d'un bloc qui s'ouvre sur place. */
  actionLabel?: string;
}) {
  return (
    <section className={CARD}>
      <h2>
        <Link href={href} className={`${HEAD} rounded-[1.4rem] hover:bg-mist-50`}>
          <Icon>{icon}</Icon>
          <Heading title={title} summary={summary} />
          {actionLabel && (
            <span className="flex-none rounded-full bg-accent-soft px-3 py-1 text-sm font-semibold text-accent-strong">
              {actionLabel}
            </span>
          )}
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="-ml-1 size-5 flex-none text-ink/50"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m9 6 6 6-6 6" />
          </svg>
        </Link>
      </h2>
    </section>
  );
}
