import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Transaction } from "@/db/client";
import { businesses, serviceCategories, sitePages, tenants } from "@/db/schema";
import { setLocalized } from "@/modules/content/localized";
import { ensureSitePage } from "@/modules/content/pages";
import { AppError } from "@/modules/errors";

/**
 * Menu du site, réglé par la gérante depuis « Mon site » : le nom de sa page dans le menu
 * (modèle Atelier), les catégories de prestations qui y ont un lien direct, et les pages
 * facultatives (L'établissement, Galerie, Avis) affichées ou non.
 */

/** Pages du site qui peuvent être retirées du menu (et du site). */
export const MENU_PAGE_KEYS = ["story", "about", "gallery", "testimonials"] as const;
export type MenuPageKey = (typeof MENU_PAGE_KEYS)[number];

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
      .where(eq(businesses.tenantId, tenantId))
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
});

/** Enregistre le menu (rôle plateforme : tout est filtré sur l'établissement et l'entreprise). */
export async function saveSiteMenu(
  tx: Transaction,
  tenantId: string,
  businessId: string,
  raw: z.input<typeof siteMenuInput>,
) {
  const input = siteMenuInput.parse(raw);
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

  // Catégories de son entreprise seulement.
  const checked = new Set(input.inMenu);
  for (const categoryId of input.categoryIds) {
    await tx
      .update(serviceCategories)
      .set({ inMenu: checked.has(categoryId) })
      .where(
        and(
          eq(serviceCategories.id, categoryId),
          eq(serviceCategories.tenantId, tenantId),
          eq(serviceCategories.businessId, business.id),
        ),
      );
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
