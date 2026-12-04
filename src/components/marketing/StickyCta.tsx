"use client";

import { useEffect, useState } from "react";
import { Link } from "@/i18n/navigation";
import { ArrowLine } from "./line-icons";

type Href = Parameters<typeof Link>[0]["href"];

/**
 * Téléphone : le bouton d'essai reste en bas de l'écran dès que celui de l'accroche (`watchId`)
 * est passé. Il s'efface quand un bloc marqué `data-sticky-hide` (packs, bandeau final) est à
 * l'écran (ces blocs ont déjà leurs boutons), ainsi qu'au pied de page. La bulle WhatsApp remonte au-dessus (globals.css).
 */
export function StickyCta({ href, label, watchId }: { href: Href; label: string; watchId: string }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const source = document.getElementById(watchId);
    if (!source) return;
    let passed = false;
    const covering = new Set<Element>();
    const update = () => setShown(passed && covering.size === 0);
    const hero = new IntersectionObserver(([entry]) => {
      // Passé seulement s'il est sorti par le haut (pas encore atteint au chargement).
      passed = !entry.isIntersecting && entry.boundingClientRect.top < 0;
      update();
    });
    hero.observe(source);
    const blocks = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) covering.add(entry.target);
        else covering.delete(entry.target);
      }
      update();
    });
    // Le pied de page aussi : le bouton ne cache jamais ses liens.
    document.querySelectorAll("[data-sticky-hide], footer").forEach((block) => blocks.observe(block));
    return () => {
      hero.disconnect();
      blocks.disconnect();
    };
  }, [watchId]);
  return (
    <div
      data-sticky-cta={shown ? "" : undefined}
      aria-hidden={!shown || undefined}
      className={`fixed inset-x-0 bottom-0 z-30 border-t border-hairline bg-white/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-12px_30px_-20px_rgba(15,24,48,.45)] backdrop-blur transition duration-300 motion-reduce:transition-none sm:hidden ${
        shown ? "" : "pointer-events-none translate-y-full opacity-0"
      }`}
    >
      <Link
        href={href}
        tabIndex={shown ? undefined : -1}
        className="hn-shine group flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[linear-gradient(120deg,var(--color-violet),var(--color-azure-dark))] px-5 text-[1.0625rem] font-medium text-white shadow-[0_12px_24px_-14px_rgba(91,90,255,.85)]"
      >
        {label}
        <ArrowLine className="size-[18px]" />
      </Link>
    </div>
  );
}
