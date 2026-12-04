"use client";

import { type RefObject, useEffect } from "react";

/**
 * Barre latérale (ordinateur) toujours entière à l'écran : elle commence sous le bandeau du
 * haut tant qu'il est visible (collant dans l'admin, qui défile dans l'espace gérante) et
 * occupe juste la hauteur restante. Sans cela, son bas (Réglages, Aide, « Voir mon site »…)
 * restait sous le bord de l'écran.
 */
export function useFitSidebar(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const nav = ref.current;
    if (!nav) return;
    const update = () => {
      if (getComputedStyle(nav).display === "none") return;
      const header = document.querySelector("[data-app-header]");
      const offset = header ? Math.max(0, header.getBoundingClientRect().bottom) : 0;
      nav.style.top = `${offset}px`;
      const top = Math.max(offset, nav.getBoundingClientRect().top);
      nav.style.height = `${window.innerHeight - top}px`;
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [ref]);
}
