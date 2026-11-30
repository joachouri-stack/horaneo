import { getTranslations } from "next-intl/server";
import type { SiteData } from "@/modules/site/data";
import { visibleSections } from "@/modules/site/data";
import { arrangeMenu, type MenuCandidate } from "@/modules/site/menu";
import { businessPath, categoryPath, SITE_PATHS } from "@/modules/site/paths";

type Site = NonNullable<SiteData>;

/**
 * Tous les liens que le menu principal peut montrer, dans leur ordre par défaut : pour le modèle
 * Atelier, la page de chaque professionnelle et les catégories de prestations ; sinon les pages
 * du site. Puis la boutique, Mes rendez-vous et l'espace professionnel.
 */
export async function menuCandidates(site: Site): Promise<MenuCandidate[]> {
  const t = await getTranslations("site");
  const sections = visibleSections(site);
  const shop: MenuCandidate[] =
    site.shopBusinessIds.length > 0
      ? [{ key: "shop", href: SITE_PATHS.shop, label: t("shop.title"), visible: true, kind: "page" as const }]
      : [];
  const end: MenuCandidate[] = [
    ...(site.features.customerSpace
      ? [
          {
            key: "account",
            href: SITE_PATHS.account,
            label: t("account.navLink"),
            visible: true,
            last: true,
            kind: "link" as const,
          },
        ]
      : []),
    {
      key: "pro",
      href: SITE_PATHS.pro,
      label: t("footer.pro"),
      visible: true,
      last: true,
      plain: true,
      kind: "link",
    },
  ];

  if (site.tenant.templateKey === "atelier") {
    const slugOf = (businessId: string) =>
      site.businesses.find((business) => business.id === businessId)?.slug;
    return [
      // Page de chaque professionnelle : dans le menu si elle a un titre (ex. « Esthétique »).
      ...site.businesses
        .filter((business) => business.slug)
        .map((business) => ({
          key: `business:${business.id}`,
          href: businessPath(business.slug!),
          label: business.title || business.name,
          visible: Boolean(business.title),
          kind: "business" as const,
        })),
      ...site.categories.map((category) => {
        const slug = slugOf(category.businessId);
        return {
          key: `category:${category.id}`,
          // Une formation a sa propre page ; sinon, la catégorie sur la page de la professionnelle.
          href: category.isTraining
            ? categoryPath(category.slug)
            : slug
              ? `${businessPath(slug)}#${category.slug}`
              : SITE_PATHS.services,
          label: category.name,
          visible: category.inMenu,
          category: true,
          kind: category.isTraining ? ("training" as const) : ("category" as const),
        };
      }),
      ...shop,
      // « À propos » : toujours proposée (une page vide n'apparaît pas sur le site).
      {
        key: "story",
        href: SITE_PATHS.story,
        label: t("atelier.nav.story"),
        visible: sections.story,
        kind: "page",
        empty: !sections.story,
      },
      ...(sections.about
        ? [
            {
              key: "about",
              href: SITE_PATHS.about,
              label: t("atelier.nav.about"),
              visible: true,
              kind: "page" as const,
            },
          ]
        : []),
      ...(sections.testimonials
        ? [
            {
              key: "testimonials",
              href: SITE_PATHS.testimonials,
              label: t("atelier.nav.testimonials"),
              visible: true,
              kind: "page" as const,
            },
          ]
        : []),
      {
        key: "practical",
        href: SITE_PATHS.practical,
        label: t("atelier.nav.practical"),
        visible: true,
        kind: "page",
      },
      ...end,
    ];
  }

  return [
    ...(["services", "story", "about", "gallery", "testimonials", "practical"] as const)
      // « À propos » : toujours proposée (une page vide n'apparaît pas sur le site).
      .filter((key) => sections[key] || key === "story")
      .map((key) => ({
        key,
        href: SITE_PATHS[key],
        label: t(`nav.${key}`),
        visible: sections[key],
        kind: "page" as const,
        empty: !sections[key],
      })),
    ...shop,
    ...end,
  ];
}

/** Menu du site tel que la gérante l'a réglé : `main` en haut sur ordinateur, `mobile` dans ☰. */
export async function siteMenu(site: Site) {
  const items = arrangeMenu(await menuCandidates(site), site.tenant.menu, site.locale).filter(
    (item) => item.visible && !item.empty,
  );
  const links = items.map((item) => ({
    href: item.href,
    label: item.label,
    plain: item.plain,
    last: item.last,
  }));
  return { main: links.filter((link) => !link.last), mobile: links };
}
