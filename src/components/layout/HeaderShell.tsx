"use client";

import { type ReactNode, useEffect, useState } from "react";
import { Link } from "@/i18n/navigation";
import type { NavHref } from "./PlatformHeader";

/**
 * Bandeau d'en-tête du site commercial (bleu nuit du logo) : reste en haut de l'écran pendant le
 * défilement (fine ombre dès qu'on a quitté le haut de page) et, sur téléphone
 * et tablette, ouvre un menu avec les sections de l'accueil.
 */
export function HeaderShell({
  children,
  menu,
}: {
  children: ReactNode;
  menu?: {
    items: { key: string; href: NavHref; label: string }[];
    cta: string;
    open: string;
    close: string;
  };
}) {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const update = () => setScrolled(window.scrollY > 8);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);

  return (
    <div
      data-scrolled={scrolled}
      data-app-header
      className={`group/hdr sticky top-0 z-40 text-mk-body bg-deep text-white transition-shadow duration-300 ${
        scrolled || open ? "shadow-[0_1px_0_rgba(255,255,255,.08),0_10px_30px_rgba(5,8,30,.35)]" : ""
      }`}
    >
      <div className="relative">
        {children}
        {menu && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls="menu-accueil"
            aria-label={open ? menu.close : menu.open}
            onClick={() => setOpen((value) => !value)}
            className="absolute right-3 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full border-[1.5px] border-white/20 bg-white/[0.06] text-white lg:hidden"
          >
            <span aria-hidden="true" className="relative block h-3 w-4">
              <span
                className={`absolute left-0 h-0.5 w-4 rounded bg-current transition-transform duration-300 ${open ? "top-[5px] rotate-45" : "top-0"}`}
              />
              <span
                className={`absolute left-0 top-[5px] h-0.5 w-4 rounded bg-current transition-opacity ${open ? "opacity-0" : ""}`}
              />
              <span
                className={`absolute left-0 h-0.5 w-4 rounded bg-current transition-transform duration-300 ${open ? "top-[5px] -rotate-45" : "top-[10px]"}`}
              />
            </span>
          </button>
        )}
      </div>
      {menu && (
        <nav
          id="menu-accueil"
          aria-label={menu.open}
          // Menu fermé : ni lu par les lecteurs d'écran, ni atteint au clavier.
          inert={!open}
          className={`grid overflow-hidden transition-[grid-template-rows] duration-300 ease-out lg:hidden ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
        >
          <div className="min-h-0">
            <ul className="mx-auto flex max-w-[75rem] 2xl:max-w-[88rem] flex-col gap-1 px-4 pb-5 sm:px-6">
              {menu.items.map((item) => (
                <li key={item.key}>
                  <Link
                    href={item.href}
                    onClick={() => setOpen(false)}
                    tabIndex={open ? undefined : -1}
                    className="flex min-h-12 items-center rounded-2xl px-3 text-[1.1875rem] font-medium text-white hover:bg-white/10"
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
              <li className="pt-2">
                <Link
                  href="/commander"
                  onClick={() => setOpen(false)}
                  tabIndex={open ? undefined : -1}
                  className="flex min-h-12 items-center justify-center rounded-xl bg-[linear-gradient(120deg,var(--color-violet),var(--color-azure-dark))] px-6 font-medium text-white"
                >
                  {menu.cta}
                </Link>
              </li>
            </ul>
          </div>
        </nav>
      )}
    </div>
  );
}
