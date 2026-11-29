"use client";

import { useEffect, useRef } from "react";

/**
 * Repère invisible placé dans la frise de l'agenda (heure actuelle, ou ouverture) : à
 * l'arrivée sur la journée, la page descend jusqu'à lui s'il est hors de l'écran, pour
 * ne pas commencer sur des heures vides. Rien ne bouge s'il est déjà visible.
 */
export function ScrollToHour({ top }: { top: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const { top: offset } = element.getBoundingClientRect();
    if (offset > 0 && offset < window.innerHeight * 0.75) return;
    window.scrollTo({ top: window.scrollY + offset - window.innerHeight * 0.3, behavior: "instant" });
  }, []);
  return (
    <div ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-x-0" style={{ top }} />
  );
}
