import { ctaLabelKey, siteCta } from "@/modules/site/cta";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { SiteData } from "@/modules/site/data";
import { SITE_PATHS } from "@/modules/site/paths";
import { AccountLink, ProLink } from "../AccountLink";
import { siteMenu } from "../menuLinks";
import { CartLink } from "@/components/shop/CartLink";
import { MobileMenu } from "../MobileMenu";
import { SiteImage } from "../SiteImage";
import { NavLinks } from "./NavLinks";
import { PillLink } from "./ui";

type Site = NonNullable<SiteData>;

/**
 * Cadrage du logo dans son médaillon rond : un logo à peu près carré remplit le rond ; un logo
 * en largeur (nom écrit en entier) est montré en entier, avec une marge, au lieu d'être coupé.
 */
export function logoFit(logo: { width: number | null; height: number | null }) {
  const ratio = logo.width && logo.height ? logo.width / logo.height : 1;
  return ratio > 0.8 && ratio < 1.25 ? "h-full w-full object-cover" : "h-full w-full object-contain p-[12%]";
}

/**
 * Logo en largeur (il contient déjà le nom, ex. « Ma Beauté Institut ») : affiché seul, sans
 * médaillon ni nom à côté. Un logo à peu près carré garde son médaillon et le nom.
 */
export function isWideLogo(logo: { width: number | null; height: number | null } | null | undefined) {
  return Boolean(logo?.width && logo.height && logo.width / logo.height >= 1.6);
}

/** Logo dans un médaillon rond, suivi du nom en lettres fines ; logo en largeur : seul. */
export function AtelierBrand({ site, size = "md" }: { site: Site; size?: "md" | "lg" }) {
  // Rond assez grand pour un logo détaillé (illustration + texte) reste lisible.
  // Logo bien visible dans l'en-tête (détails fins lisibles sur téléphone) sans couper le nom.
  const medal = size === "lg" ? "h-20 w-20" : "h-[4.25rem] w-[4.25rem] sm:h-[4.75rem] sm:w-[4.75rem]";
  if (site.logo && isWideLogo(site.logo)) {
    // Pied de page (fond foncé) : posé sur une carte claire pour rester lisible.
    return size === "lg" ? (
      <span className="inline-flex rounded-2xl bg-white px-4 py-3 shadow-sm">
        <SiteImage
          image={site.logo}
          alt={site.tenant.name}
          sizes="240px"
          className="h-16 w-auto max-w-[14rem] object-contain"
        />
      </span>
    ) : (
      <SiteImage
        image={site.logo}
        alt=""
        sizes="(min-width: 640px) 260px, 200px"
        priority
        className="h-14 w-auto max-w-[11.5rem] object-contain sm:h-16 sm:max-w-[16rem]"
      />
    );
  }
  return (
    <span className="flex min-w-0 items-center gap-3">
      {site.logo && (
        <span
          className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-white shadow-sm ${medal}`}
        >
          <SiteImage image={site.logo} alt="" sizes="80px" priority className={logoFit(site.logo)} />
        </span>
      )}
      <span
        className={`font-site-display text-xl font-medium sm:text-[1.7rem] ${size === "md" ? "truncate lg:text-2xl xl:text-[1.7rem]" : "leading-tight"}`}
      >
        {site.tenant.name}
      </span>
    </span>
  );
}

export async function AtelierHeader({ site, showBook = true }: { site: Site; showBook?: boolean }) {
  const t = await getTranslations("site");
  const cta = siteCta(site);
  // Menu réglé par la gérante (« Mon site » → Menu du site).
  const { main: links, mobile: mobileLinks } = await siteMenu(site);
  // Logo en largeur : centré sur téléphone, le menu ☰ à gauche ; à gauche sur ordinateur.
  const wide = isWideLogo(site.logo);
  return (
    <header className="sticky top-0 z-30 border-b border-site-border bg-site-bg/95 backdrop-blur">
      <a
        href="#contenu"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:rounded focus:bg-site-bg focus:px-3 focus:py-2"
      >
        {t("skipToContent")}
      </a>
      <div
        className={`relative mx-auto max-w-7xl px-4 py-3 sm:px-8 ${
          wide
            ? "grid grid-cols-[1fr_auto_1fr] items-center gap-2 lg:flex lg:justify-between lg:gap-4"
            : "flex items-center justify-between gap-4"
        }`}
      >
        {wide && <MobileMenu links={mobileLinks} hideFrom="lg" />}
        <Link
          href={SITE_PATHS.home}
          aria-label={`${site.tenant.name} — ${t("homeLabel")}`}
          className="flex min-h-11 min-w-0 items-center text-site-text"
        >
          <AtelierBrand site={site} />
        </Link>
        <nav aria-label={t("menu")} className="hidden lg:block">
          <NavLinks links={links} />
        </nav>
        <div className={`flex items-center gap-2 ${wide ? "justify-self-end" : ""}`}>
          <ProLink />
          <AccountLink site={site} />
          {site.shopBusinessIds.length > 0 && <CartLink />}
          {showBook && cta && (
            <span className="hidden sm:block">
              <PillLink href={cta.href} size="sm">
                {t(ctaLabelKey(cta))}
              </PillLink>
            </span>
          )}
          {!wide && <MobileMenu links={mobileLinks} hideFrom="lg" />}
        </div>
      </div>
    </header>
  );
}
