import { getTranslations } from "next-intl/server";
import { Logo } from "@/components/brand/Logo";
import { LanguageSwitcher } from "@/components/ui/LanguageSwitcher";
import { env } from "@/config/env";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { HeaderShell } from "./HeaderShell";

/** Liens du menu : sections de l'accueil (le tableau complet s'ouvre depuis « Fonctionnalités »). */
export const NAV = [
  { key: "solutions", href: { pathname: "/", hash: "solutions" } },
  { key: "features", href: { pathname: "/", hash: "fonctionnalites" } },
  { key: "pricing", href: { pathname: "/", hash: "tarifs" } },
] as const;

export type NavHref = (typeof NAV)[number]["href"];

const LINK = "inline-flex min-h-11 items-center transition-colors hover:text-white";

/**
 * En-tête du site commercial (maquette validée) : logo à gauche ; à droite,
 * les liens vers les sections de l'accueil (masqués sur téléphone), la langue
 * et la connexion. Un contenu fourni à droite remplace la connexion.
 */
export async function PlatformHeader({
  children,
  wide = false,
}: {
  children?: React.ReactNode;
  /** Toute la largeur de l'écran (espace admin avec barre latérale) : logo à gauche, contenu au bord droit. */
  wide?: boolean;
}) {
  const t = await getTranslations();
  const product = env().PRODUCT_NAME;
  return (
    <>
      <a
        href="#contenu"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2"
      >
        {t("common.skipToContent")}
      </a>
      <HeaderShell
        menu={
          children
            ? undefined
            : {
                items: NAV.map((item) => ({
                  key: item.key,
                  href: item.href,
                  label: t(`home.nav.${item.key}`),
                })),
                cta: t("home.cta"),
                open: t("home.nav.menu"),
                close: t("home.nav.closeMenu"),
              }
        }
      >
        <header
          className={`mx-auto flex ${wide ? "max-w-none lg:px-8" : "max-w-[75rem] 2xl:max-w-[88rem]"} flex-wrap items-center justify-between gap-3 py-3 pl-4 min-[400px]:gap-4 sm:pl-6 lg:py-4 ${children ? "pr-4 sm:pr-6" : "pr-16 lg:pr-6"}`}
        >
          <Link
            href="/"
            aria-label={t("common.homeLink", { product })}
            className="inline-flex min-h-11 items-center"
          >
            {/* Un peu plus petit sur les très petits téléphones : logo et boutons tiennent sur une ligne. */}
            <Logo productName={product} light className="text-[1.5rem] min-[400px]:text-[1.8rem]" />
          </Link>
          <nav className="flex flex-wrap items-center gap-x-3 text-[1.0625rem] text-white/75 min-[400px]:gap-x-6 xl:gap-x-8">
            {!children &&
              NAV.map((item) => (
                <Link key={item.key} href={item.href} className={`${LINK} max-lg:hidden`}>
                  {t(`home.nav.${item.key}`)}
                </Link>
              ))}
            {/* Une seule langue ouverte : pas de choix de langue à proposer. */}
            {routing.locales.length > 1 && <LanguageSwitcher />}
            {children ?? (
              <Link href="/connexion" className={LINK}>
                {t("common.login")}
              </Link>
            )}
            {/* Ordinateur : « Commencer » (premier pack de la grille) ; sur téléphone, dans le menu. */}
            {!children && (
              <Link
                href="/commander"
                className="group/cta inline-flex min-h-11 items-center gap-2 rounded-xl bg-[linear-gradient(120deg,var(--color-violet),var(--color-azure-dark))] px-5 text-[1.0625rem] font-medium text-white shadow-[0_10px_24px_-12px_rgba(91,90,255,.8)] transition hover:-translate-y-px hover:brightness-110 max-lg:hidden"
              >
                {t("home.cta")}
                <span aria-hidden="true" className="transition-transform group-hover/cta:translate-x-0.5">
                  →
                </span>
              </Link>
            )}
          </nav>
        </header>
      </HeaderShell>
    </>
  );
}
