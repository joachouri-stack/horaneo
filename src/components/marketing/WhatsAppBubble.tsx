"use client";

import { useEffect, useState } from "react";

/**
 * Bulle WhatsApp du site commercial, en bas à droite. Sur ordinateur, visible dès l'arrivée
 * sur la page ; sur téléphone, elle apparaît dès que le visiteur descend un peu (sinon elle
 * cache la fin du texte d'accueil).
 * Avec un numéro (Admin → Réglages → WhatsApp) : conversation WhatsApp avec le message
 * de départ ; sans numéro : demande de rappel. Plus petite et plus au bord sur téléphone :
 * elle cache moins le texte des cartes. Sur téléphone, elle s'efface pendant qu'un bloc
 * marqué `data-whatsapp-avoid` (tableau du comparatif, packs) passe derrière elle, et remonte
 * au-dessus du bouton d'essai collé en bas de l'écran (globals.css).
 */
export function WhatsAppBubble({
  href,
  external,
  label,
}: {
  href: string;
  external: boolean;
  label: string;
}) {
  const [hidden, setHidden] = useState(false);
  const [atTop, setAtTop] = useState(true);
  useEffect(() => {
    const phone = window.matchMedia("(max-width: 639px)");
    // Seuil : un tiers d'écran descendu, assez pour que le texte d'accueil soit passé.
    const update = () => setAtTop(phone.matches && window.scrollY < window.innerHeight / 3);
    update();
    window.addEventListener("scroll", update, { passive: true });
    phone.addEventListener("change", update);
    return () => {
      window.removeEventListener("scroll", update);
      phone.removeEventListener("change", update);
    };
  }, []);
  useEffect(() => {
    const targets = document.querySelectorAll("[data-whatsapp-avoid]");
    if (targets.length === 0 || !window.matchMedia("(max-width: 639px)").matches) return;
    // Bande observée : les 96 derniers pixels de l'écran, là où se trouve la bulle.
    const observer = new IntersectionObserver(
      (entries) => setHidden(entries.some((entry) => entry.isIntersecting)),
      { rootMargin: `-${Math.max(0, window.innerHeight - 96)}px 0px 0px 0px` },
    );
    targets.forEach((target) => observer.observe(target));
    return () => observer.disconnect();
  }, []);
  return (
    <a
      href={href}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      data-whatsapp-bubble
      aria-label={label}
      title={label}
      aria-hidden={hidden || atTop || undefined}
      tabIndex={hidden || atTop ? -1 : undefined}
      className={`${hidden || atTop ? "pointer-events-none translate-y-4 opacity-0" : ""} fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] right-3 z-40 flex size-12 sm:size-14 items-center justify-center rounded-full bg-[#25d366] text-white shadow-[0_12px_28px_-10px_rgba(18,140,74,.7)] transition duration-200 hover:scale-105 hover:bg-[#1ebe5a] motion-reduce:transition-none sm:right-6 sm:bottom-6`}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6 sm:size-7" fill="currentColor">
        <path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.4-1.48-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.14.3-.35.45-.52.15-.18.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.61-.92-2.2-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.7.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2-1.41.25-.7.25-1.29.18-1.41-.07-.13-.27-.2-.57-.35M12.05 21.5h-.01a9.4 9.4 0 0 1-4.8-1.32l-.34-.2-3.57.94.95-3.48-.22-.36a9.43 9.43 0 0 1-1.45-5.03c0-5.2 4.24-9.44 9.45-9.44 2.52 0 4.9.99 6.68 2.77a9.38 9.38 0 0 1 2.76 6.68c0 5.21-4.24 9.44-9.45 9.44m8.04-17.48A11.3 11.3 0 0 0 12.04.67C5.78.67.68 5.77.68 12.04c0 2 .52 3.96 1.52 5.68L.58 23.33l5.74-1.5a11.33 11.33 0 0 0 5.43 1.38h.01c6.26 0 11.36-5.1 11.36-11.37 0-3.03-1.18-5.89-3.33-8.03" />
      </svg>
    </a>
  );
}
