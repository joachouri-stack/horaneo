import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Transaction } from "@/db/client";
import { businesses, serviceCategories, sitePages, tenants } from "@/db/schema";
import type { TenantBrand } from "@/db/schema";
import { pickLocalized, type Locale, type LocalizedText } from "@/i18n/locales";
import { setLocalized } from "@/modules/content/localized";
import { ensureSitePage } from "@/modules/content/pages";
import { AppError } from "@/modules/errors";
import { sameName } from "./menu-names";

/**
 * Menu du site, réglé par la gérante depuis « Mon site » : le nom de sa page dans le menu
 * (modèle Atelier), les catégories de prestations qui y ont un lien direct, et les pages
 * facultatives (L'établissement, Galerie, Avis) affichées ou non.
 */

/** Pages du site qui peuvent être retirées du menu (et du site). */
export const MENU_PAGE_KEYS = ["story", "about", "gallery", "testimonials"] as const;
export type MenuPageKey = (typeof MENU_PAGE_KEYS)[number];

/** Clés possibles d'un lien du menu. */
export const MENU_KEY =
  /^(?:(?:business|category):[0-9a-f-]{36}|shop|services|story|about|gallery|testimonials|practical|account|pro)$/;

/** Ce que montre le bloc « Menu du site » (lecture avec le rôle de la gérante). */
export async function siteMenuState(tx: Transaction, tenantId: string) {
  const [allBusinesses, categories, pages] = await Promise.all([
    tx
      .select({
        id: businesses.id,
        name: businesses.name,
        slug: businesses.slug,
        isPrimary: businesses.isPrimary,
        profile: businesses.profile,
      })
      .from(businesses)
      // Entreprise retirée du site : plus de lien vers sa page dans le menu.
      .where(and(eq(businesses.tenantId, tenantId), eq(businesses.isActive, true)))
      .orderBy(asc(businesses.createdAt)),
    tx
      .select({
        id: serviceCategories.id,
        businessId: serviceCategories.businessId,
        name: serviceCategories.name,
        inMenu: serviceCategories.inMenu,
        isTraining: serviceCategories.isTraining,
      })
      .from(serviceCategories)
      .where(eq(serviceCategories.tenantId, tenantId))
      .orderBy(asc(serviceCategories.sortOrder)),
    tx
      .select({ key: sitePages.pageKey, isPublished: sitePages.isPublished })
      .from(sitePages)
      .where(and(eq(sitePages.tenantId, tenantId), inArray(sitePages.pageKey, [...MENU_PAGE_KEYS]))),
  ]);
  return { businesses: allBusinesses, categories, pages };
}

export const siteMenuInput = z.object({
  /** Nom de sa page dans le menu (vide : pas dans le menu). Absent : inchangé. */
  businessTitle: z.string().trim().max(40).optional(),
  /** Catégories montrées dans le formulaire, et celles cochées. */
  categoryIds: z.array(z.uuid()).max(200).default([]),
  inMenu: z.array(z.uuid()).max(200).default([]),
  /** Pages facultatives montrées dans le formulaire, et celles cochées. */
  pageKeys: z.array(z.enum(MENU_PAGE_KEYS)).default([]),
  published: z.array(z.enum(MENU_PAGE_KEYS)).default([]),
  /**
   * Menu principal (entreprise principale seulement) : liens montrés dans le formulaire, dans
   * l'ordre choisi ; ceux à afficher ; noms changés (vide : nom par défaut).
   */
  order: z.array(z.string().regex(MENU_KEY)).max(300).optional(),
  shown: z.array(z.string().regex(MENU_KEY)).max(300).default([]),
  labels: z.record(z.string().regex(MENU_KEY), z.string().trim().max(40)).default({}),
});

/** Enregistre le menu (rôle plateforme : tout est filtré sur l'établissement et l'entreprise). */
export async function saveSiteMenu(
  tx: Transaction,
  tenantId: string,
  businessId: string,
  raw: z.input<typeof siteMenuInput>,
) {
  const input = siteMenuInput.parse(raw);
  const names = Object.values(input.labels).filter(Boolean).map(sameName);
  if (new Set(names).size !== names.length) throw new AppError("menu_duplicate_label");
  const [business] = await tx
    .select()
    .from(businesses)
    .where(and(eq(businesses.id, businessId), eq(businesses.tenantId, tenantId)));
  if (!business) throw new AppError("not_found");
  const [tenant] = await tx
    .select({ locale: tenants.defaultLocale })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  const locale = tenant?.locale ?? "fr";

  if (input.businessTitle !== undefined) {
    const profile = business.profile ?? {};
    await tx
      .update(businesses)
      .set({ profile: { ...profile, title: setLocalized(profile.title, locale, input.businessTitle) } })
      .where(eq(businesses.id, business.id));
  }

  // Catégories : celles de son entreprise (toutes, depuis le menu complet de l'entreprise principale).
  const checked = new Set(input.inMenu);
  for (const categoryId of input.categoryIds) {
    await tx
      .update(serviceCategories)
      .set({ inMenu: checked.has(categoryId) })
      .where(
        and(
          eq(serviceCategories.id, categoryId),
          eq(serviceCategories.tenantId, tenantId),
          // Menu complet (entreprise principale) : toutes les catégories du site ; sinon les siennes.
          ...(business.isPrimary && input.order ? [] : [eq(serviceCategories.businessId, business.id)]),
        ),
      );
  }

  // Menu principal : partagé, réglé depuis l'entreprise principale.
  if (business.isPrimary && input.order) {
    const [current] = await tx.select({ brand: tenants.brand }).from(tenants).where(eq(tenants.id, tenantId));
    const brand = current?.brand ?? {};
    const shown = new Set(input.shown);
    const labels: Record<string, LocalizedText> = {};
    for (const key of input.order) {
      const next = setLocalized(brand.menu?.labels?.[key], locale, input.labels[key] ?? "");
      if (Object.keys(next).length > 0) labels[key] = next;
    }
    await tx
      .update(tenants)
      .set({
        brand: {
          ...brand,
          menu: {
            order: input.order,
            // Catégories : leur interrupteur « dans le menu » (ci-dessus).
            visibility: Object.fromEntries(
              input.order.filter((key) => !key.startsWith("category:")).map((key) => [key, shown.has(key)]),
            ),
            labels,
          },
        },
      })
      .where(eq(tenants.id, tenantId));
  }

  // Pages du site : partagées, réglées depuis l'entreprise principale.
  if (business.isPrimary) {
    const visible = new Set(input.published);
    for (const pageKey of input.pageKeys) {
      await ensureSitePage(tx, tenantId, pageKey);
      await tx
        .update(sitePages)
        .set({ isPublished: visible.has(pageKey) })
        .where(and(eq(sitePages.tenantId, tenantId), eq(sitePages.pageKey, pageKey)));
    }
  }
}

/** Un lien possible du menu, avec son nom et sa visibilité par défaut. */
export type MenuCandidate = {
  key: string;
  href: string;
  label: string;
  /** Visible sans réglage de la gérante (catégorie : son interrupteur « dans le menu »). */
  visible: boolean;
  /** Catégorie de prestations : sa visibilité reste celle de la catégorie. */
  category?: boolean;
  /** Mes rendez-vous, Espace professionnel : toujours en fin de menu (téléphone). */
  last?: boolean;
  plain?: boolean;
  /** Où mène le lien (affiché dans l'éditeur du menu, pour ne pas confondre les liens). */
  kind?: "business" | "category" | "training" | "page" | "link";
  /** Page encore vide (« À propos » sans texte) : proposée dans l'éditeur, absente du site. */
  empty?: boolean;
};

export type SiteMenuConfig = NonNullable<TenantBrand["menu"]>;

/**
 * Applique les réglages de la gérante aux liens possibles : ordre choisi (les liens nouveaux
 * gardent leur place par défaut, à la suite), liens masqués, noms changés.
 */
export function arrangeMenu(candidates: MenuCandidate[], menu: SiteMenuConfig, locale: string) {
  const position = new Map((menu.order ?? []).map((key, index) => [key, index]));
  const indexed = candidates.map((item, index) => ({ item, index }));
  const sorted = indexed.sort((a, b) => {
    if (Boolean(a.item.last) !== Boolean(b.item.last)) return a.item.last ? 1 : -1;
    const pa = position.get(a.item.key);
    const pb = position.get(b.item.key);
    if (pa !== undefined && pb !== undefined) return pa - pb;
    if (pa !== undefined) return -1;
    if (pb !== undefined) return 1;
    return a.index - b.index;
  });
  // Un nom changé qui reprend le nom d'un autre lien (ex. une catégorie renommée « À propos »)
  // est ignoré : deux liens du même nom mèneraient à deux pages différentes.
  const defaults = new Map(candidates.map((item) => [sameName(item.label), item.key]));
  const taken = new Set<string>();
  return sorted.map(({ item }) => {
    let label = pickLocalized(menu.labels?.[item.key], locale as Locale);
    const name = sameName(label);
    const owner = defaults.get(name);
    if (label && ((owner !== undefined && owner !== item.key) || taken.has(name))) label = "";
    if (label) taken.add(name);
    const visible = item.category ? item.visible : (menu.visibility?.[item.key] ?? item.visible);
    return { ...item, label: label || item.label, defaultLabel: item.label, visible };
  });
}

/** Champs du menu principal envoyés par l'éditeur (ordre affiché, liens affichés, noms). */
export function menuFields(data: FormData) {
  if (!data.has("order")) return {};
  return {
    order: data.getAll("order").map(String),
    shown: data.getAll("shown").map(String),
    labels: Object.fromEntries(
      [...data.entries()]
        .filter(([name]) => name.startsWith("label:"))
        .map(([name, value]) => [name.slice("label:".length), String(value)]),
    ),
  };
}
