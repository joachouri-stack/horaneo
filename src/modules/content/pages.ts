import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Transaction } from "@/db/client";
import { assets, sitePages, tenants } from "@/db/schema";
import type { LocalizedText } from "@/i18n/locales";
import { AppError } from "@/modules/errors";
import { retireAsset } from "@/modules/media/assets";
import { setLocalized } from "./localized";

/**
 * Contenu des pages du site d'un client (modèle bien-être). Chaque page a ses
 * champs ; les textes sont traduisibles. L'affichage arrive à l'étape 5.
 */

export const SITE_PAGE_KEYS = [
  "home",
  "about",
  "team",
  "gallery",
  "testimonials",
  "practical",
  "legal",
  /** « À propos » : page à part (histoire, parcours), en plus de L'établissement. */
  "story",
] as const;
export type SitePageKey = (typeof SITE_PAGE_KEYS)[number];

/** Champs texte de chaque page (tous facultatifs). */
export const PAGE_TEXT_FIELDS = {
  home: [
    "tagline",
    "intro",
    // Modèle Atelier : fin du titre en italique, petite étiquette au-dessus.
    "taglineAccent",
    "badge",
  ],
  about: ["title", "body"],
  team: ["intro"],
  gallery: ["intro"],
  testimonials: ["intro"],
  practical: ["access"],
  legal: ["extra", "credit"],
  story: ["title", "body"],
} as const satisfies Record<SitePageKey, readonly string[]>;

/** Photo associée à certaines pages. */
export const PAGE_PHOTO_FIELD: Partial<Record<SitePageKey, string>> = {
  home: "coverAssetId",
  about: "photoAssetId",
  story: "photoAssetId",
};

export type PageContent = Record<string, LocalizedText | string | null | undefined>;

/**
 * Textes que la gérante modifie elle-même depuis son espace (« Mon site » →
 * « Textes de présentation ») ; les mentions légales et le référencement
 * restent à l'administratrice.
 */
export const MANAGER_PAGE_KEYS = ["home", "about", "practical", "story"] as const;

export const pageTextsInput = z.object({
  pageKey: z.enum(MANAGER_PAGE_KEYS),
  texts: z.record(z.string(), z.string().max(5000)),
});

/** Remplace, dans la langue donnée, les champs texte reçus d'une page. */
function mergeTexts(
  page: { content: unknown },
  pageKey: SitePageKey,
  texts: Record<string, string>,
  locale: string,
) {
  const content: PageContent = { ...((page.content as PageContent) ?? {}) };
  for (const field of PAGE_TEXT_FIELDS[pageKey]) {
    if (field in texts) {
      content[field] = setLocalized(content[field] as LocalizedText | undefined, locale, texts[field]);
    }
  }
  return content;
}

/**
 * Page ajoutée après la création du site (ex. « À propos ») : créée vide au premier
 * enregistrement. Rôle plateforme (la gérante ne crée pas de page elle-même).
 */
export async function ensureSitePage(tx: Transaction, tenantId: string, pageKey: SitePageKey) {
  await tx.insert(sitePages).values({ tenantId, pageKey, content: {} }).onConflictDoNothing();
}

async function loadPage(tx: Transaction, tenantId: string, pageKey: SitePageKey) {
  const [tenant] = await tx
    .select({ locale: tenants.defaultLocale })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  if (!tenant) throw new AppError("not_found");
  const [page] = await tx
    .select()
    .from(sitePages)
    .where(and(eq(sitePages.tenantId, tenantId), eq(sitePages.pageKey, pageKey)));
  if (!page) throw new AppError("not_found");
  return { page, locale: tenant.locale };
}

/** Textes d'une page modifiés par la gérante : seul le contenu change (ni photo, ni référencement, ni publication). */
export async function updatePageTexts(
  tx: Transaction,
  tenantId: string,
  raw: z.input<typeof pageTextsInput>,
) {
  const input = pageTextsInput.parse(raw);
  const { page, locale } = await loadPage(tx, tenantId, input.pageKey);
  const [updated] = await tx
    .update(sitePages)
    .set({ content: mergeTexts(page, input.pageKey, input.texts, locale) })
    .where(eq(sitePages.id, page.id))
    .returning();
  return updated;
}

export const pageUpdateInput = z.object({
  pageKey: z.enum(SITE_PAGE_KEYS),
  texts: z.record(z.string(), z.string().max(5000)),
  seoTitle: z.string().trim().max(70).optional(),
  seoDescription: z.string().trim().max(170).optional(),
  photoAssetId: z.uuid().nullable().optional(),
  isPublished: z.boolean().optional(),
});

export async function getPages(tx: Transaction, tenantId: string) {
  return tx.select().from(sitePages).where(eq(sitePages.tenantId, tenantId));
}

export async function updatePage(tx: Transaction, tenantId: string, raw: z.input<typeof pageUpdateInput>) {
  const input = pageUpdateInput.parse(raw);
  const { page, locale } = await loadPage(tx, tenantId, input.pageKey);
  const content = mergeTexts(page, input.pageKey, input.texts, locale);
  const photoField = PAGE_PHOTO_FIELD[input.pageKey];
  if (photoField && input.photoAssetId !== undefined) content[photoField] = input.photoAssetId;

  const [updated] = await tx
    .update(sitePages)
    .set({
      content,
      seoTitle:
        input.seoTitle !== undefined ? setLocalized(page.seoTitle, locale, input.seoTitle) : page.seoTitle,
      seoDescription:
        input.seoDescription !== undefined
          ? setLocalized(page.seoDescription, locale, input.seoDescription)
          : page.seoDescription,
      isPublished: input.isPublished ?? page.isPublished,
    })
    .where(eq(sitePages.id, page.id))
    .returning();
  return updated;
}

/**
 * Grande photo de l'accueil changée par la gérante : la nouvelle photo (déjà envoyée) prend la
 * place de l'ancienne, qui est retirée (restaurable quelques jours) si elle ne sert plus ailleurs.
 */
export async function replaceHomeCover(tx: Transaction, tenantId: string, assetId: string) {
  await replacePagePhoto(tx, tenantId, "home", assetId);
}

/**
 * Photo d'une page (grande photo de l'accueil, photo de « À propos ») changée ou retirée par la
 * gérante : l'ancienne est retirée (restaurable quelques jours) si elle ne sert plus ailleurs.
 */
export async function replacePagePhoto(
  tx: Transaction,
  tenantId: string,
  pageKey: "home" | "story",
  assetId: string | null,
) {
  if (assetId) {
    const [asset] = await tx
      .select({ id: assets.id })
      .from(assets)
      .where(and(eq(assets.id, assetId), eq(assets.tenantId, tenantId), eq(assets.status, "active")));
    if (!asset) throw new AppError("not_found");
  }
  const field = PAGE_PHOTO_FIELD[pageKey]!;
  const { page } = await loadPage(tx, tenantId, pageKey);
  const content: PageContent = { ...((page.content as PageContent) ?? {}) };
  const previous = typeof content[field] === "string" ? (content[field] as string) : null;
  content[field] = assetId;
  await tx.update(sitePages).set({ content }).where(eq(sitePages.id, page.id));
  if (!previous || previous === assetId) return;
  // L'ancienne photo sert peut-être encore ailleurs (autre page) : on la garde.
  const others = await tx
    .select({ content: sitePages.content })
    .from(sitePages)
    .where(eq(sitePages.tenantId, tenantId));
  const stillUsed = others.some((other) =>
    Object.values((other.content as PageContent) ?? {}).some((value) => value === previous),
  );
  const [old] = await tx
    .select({ kind: assets.kind, status: assets.status })
    .from(assets)
    .where(and(eq(assets.id, previous), eq(assets.tenantId, tenantId)));
  if (!stillUsed && old?.kind === "cover" && old.status === "active") {
    await retireAsset(tx, tenantId, previous, assetId);
  }
}
