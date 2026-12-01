"use client";

import { useEffect } from "react";

/**
 * Téléphone et tablette (pas de survol possible) : l'élément `[data-spot]` qui passe au milieu
 * de l'écran pendant le défilement reçoit `data-spotlight="true"`, et ressort comme au survol
 * sur ordinateur (même effet que les cartes de l'accueil).
 */
export function ScrollSpotlight() {
  useEffect(() => {
    if (!window.matchMedia("(hover: none)").matches) return;
    const items = Array.from(document.querySelectorAll<HTMLElement>("[data-spot]"));
    if (items.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const centered = entries.find((entry) => entry.isIntersecting);
        if (!centered) return;
        for (const item of items) {
          if (item === centered.target) item.dataset.spotlight = "true";
          else delete item.dataset.spotlight;
        }
      },
      { rootMargin: "-45% 0px -45% 0px" },
    );
    items.forEach((item) => observer.observe(item));
    return () => observer.disconnect();
  }, []);
  return null;
}
