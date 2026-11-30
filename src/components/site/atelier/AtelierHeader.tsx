import { ctaLabelKey, siteCta } from "@/modules/site/cta";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { SiteData } from "@/modules/site/data";
import { visibleSections } from "@/modules/site/data";
import { businessPath, categoryPath, SITE_PATHS } from "@/modules/site/paths";
import { AccountLink, accountMenuLink, ProLink, proMenuLink } from "../AccountLink";
import { CartLink } from "@/components/shop/CartLink";
import { MobileMenu } from "../MobileMenu";
import { SiteImage } from "../SiteImage";
import { NavLinks } from "./NavLinks";
import { PillLink } from "./ui";

type Site = NonNullable<SiteData>;

async function shopLabel() {
  return (await getTranslations("site.shop"))("title");
}

/**
 * Liens du menu : la page de chaque professionnelle, les catégories choisies
 * pour le menu (ex. « Formations »), puis l'institut, les avis, les infos pratiques.
 */
export async function atelierLinks(site: Site) {
  const t = await getTranslations("site.atelier.nav");
  const sections = visibleSections(site);
  const slugOf = (businessId: string) => site.businesses.find((business) => business.id === businessId)?.slug;
  return [
    ...site.businesses
      .filter((business) => business.slug && business.title)
      .map((business) => ({ href: businessPath(business.slug!), label: business.title })),
    ...site.categories
      .filter((category) => category.inMenu)
      .map((category) => {
        const slug = slugOf(category.businessId);
        return {
          // Une formation a sa propre page ; sinon, la catégorie sur la page de la professionnelle.
          href: category.isTraining
            ? categoryPath(category.slug)
            : slug
              ? `${businessPath(slug)}#${category.slug}`
              : SITE_PATHS.services,
          label: category.name,
        };
      }),
    // Boutique ouverte (produits en vente, paiement prêt).
    ...(site.shopBusinessIds.length > 0 ? [{ href: SITE_PATHS.shop, label: await shopLabel() }] : []),
    ...(sections.story ? [{ href: SITE_PATHS.story, label: t("story") }] : []),
    ...(sections.about ? [{ href: SITE_PATHS.about, label: t("about") }] : []),
    ...(sections.testimonials ? [{ href: SITE_PATHS.testimonials, label: t("testimonials") }] : []),
    { href: SITE_PATHS.practical, label: t("practical") },
  ];
}

/**
 * Cadrage du logo dans son médaillon rond : un logo à peu près carré remplit le rond ; un logo
 * en largeur (nom écrit en entier) est montré en entier, avec une marge, au lieu d'être coupé.
 */
export function logoFit(logo: { width: number | null; height: number | null }) {
  const ratio = logo.width && logo.height ? logo.width / logo.height : 1;
  return ratio > 0.8 && ratio < 1.25 ? "h-full w-full object-cover" : "h-full w-full object-contain p-[12%]";
}

/** Logo dans un médaillon rond, suivi du nom en lettres fines. */
export function AtelierBrand({ site, size = "md" }: { site: Site; size?: "md" | "lg" }) {
  // Rond assez grand pour un logo détaillé (illustration + texte) reste lisible.
  const medal = size === "lg" ? "h-20 w-20" : "h-14 w-14 sm:h-[4.25rem] sm:w-[4.25rem]";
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
  const links = await atelierLinks(site);
  const mobileLinks = [...links, ...(await accountMenuLink(site)), ...(await proMenuLink())];
  return (
    <header className="sticky top-0 z-30 border-b border-site-border bg-site-bg/95 backdrop-blur">
      <a
        href="#contenu"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:rounded focus:bg-site-bg focus:px-3 focus:py-2"
      >
        {t("skipToContent")}
      </a>
      <div className="relative mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-8">
        <Link
          href={SITE_PATHS.home}
          aria-label={`${site.tenant.name} — ${t("homeLabel")}`}
          className="min-w-0 text-site-text"
        >
          <AtelierBrand site={site} />
        </Link>
        <nav aria-label={t("menu")} className="hidden lg:block">
          <NavLinks links={links} />
        </nav>
        <div className="flex items-center gap-2">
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
          <MobileMenu links={mobileLinks} hideFrom="lg" />
        </div>
      </div>
    </header>
  );
}
