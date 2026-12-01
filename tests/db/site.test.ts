import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { withPlatform, withTenant } from "@/db/access";
import { assets, sitePages, tenants } from "@/db/schema";
import type { Transaction } from "@/db/client";
import { createLocalStorage } from "@/lib/storage/local";
import type { FileStorage } from "@/lib/storage/types";
import { saveCategory, saveService } from "@/modules/catalog/services";
import {
  replaceHomeCover,
  restoreHomeCover,
  replacePagePhoto,
  restorePreviousVersion,
  updatePage,
  updatePageTexts,
} from "@/modules/content/pages";
import { saveTestimonial } from "@/modules/content/testimonials";
import { retireAsset, uploadAsset, uploadLogo } from "@/modules/media/assets";
import { replaceOpeningHours } from "@/modules/schedule/opening-hours";
import { setOnlineBooking } from "@/modules/booking/settings";
import { siteCta } from "@/modules/site/cta";
import { heroSecondPhoto, loadSiteData, visibleSections } from "@/modules/site/data";
import { sitemapPaths } from "@/modules/site/seo";
import { categoryPath, SITE_PATHS } from "@/modules/site/paths";
import { createTenant } from "@/modules/tenants/create";
import { changePlan, setBrandPalette } from "@/modules/tenants/update";
import { BRAND_PALETTES } from "@/config/site";
import { hasTestDatabase, openAppDb, openTestDb, pgErrorCode, type TestDb } from "../setup/db";

/** Ce qu'affiche le site d'un client, lu avec le rôle du tenant (comme en vrai). */
describe.skipIf(!hasTestDatabase)("site d'un client : données affichées", () => {
  let owner: TestDb;
  let app: TestDb;
  let store: FileStorage;
  let dir: string;
  let n = 0;

  beforeAll(async () => {
    owner = await openTestDb();
    app = openAppDb();
    dir = await mkdtemp(path.join(tmpdir(), "horaneo-site-"));
    store = createLocalStorage(dir);
  });

  afterAll(async () => {
    await app?.$client.end();
    await owner?.$client.end();
    await rm(dir, { recursive: true, force: true });
  });

  const platform = <T>(fn: (tx: Transaction) => Promise<T>) => withPlatform(fn, app);
  const load = (tenantId: string) => withTenant(tenantId, (tx) => loadSiteData(tx, tenantId), app);
  const png = async () =>
    new Uint8Array(
      await sharp({ create: { width: 300, height: 200, channels: 3, background: "#88aa99" } })
        .png()
        .toBuffer(),
    );

  async function newTenant(planCode: string) {
    n += 1;
    const slug = `site-${n}-${Date.now().toString(36)}`;
    const { tenant } = await platform((tx) =>
      createTenant(tx, { name: `Institut ${n}`, slug, planCode, managerEmail: `${slug}@example.com` }),
    );
    return tenant;
  }

  it("site complet : catégories, prestations actives, pages avec contenu", async () => {
    const tenant = await newTenant("serenite");
    const category = await platform((tx) => saveCategory(tx, tenant.id, { name: "Soins du visage" }));
    await platform((tx) =>
      saveService(tx, tenant.id, {
        name: "Soin éclat",
        categoryId: category.id,
        durationMinutes: 45,
        price: "59",
      }),
    );
    await platform((tx) =>
      saveService(tx, tenant.id, { name: "Ancien soin", durationMinutes: 30, price: "20", isActive: false }),
    );
    await platform((tx) =>
      saveService(tx, tenant.id, { name: "Sans catégorie", durationMinutes: 30, price: "25" }),
    );
    await platform((tx) => updatePage(tx, tenant.id, { pageKey: "home", texts: { tagline: "Bienvenue" } }));
    await platform((tx) =>
      replaceOpeningHours(tx, tenant.id, [{ weekday: 2, opensAt: "10:00", closesAt: "19:00" }]),
    );

    const site = (await load(tenant.id))!;
    expect(site.features.fullSite).toBe(true);
    expect(site.categories).toHaveLength(1);
    expect(site.categories[0]).toMatchObject({ name: "Soins du visage", slug: "soins-du-visage" });
    expect(site.categories[0].services.map((s) => s.name)).toEqual(["Soin éclat"]);
    expect(site.uncategorized.map((s) => s.name)).toEqual(["Sans catégorie"]);
    expect(site.services.map((s) => s.name)).not.toContain("Ancien soin");
    expect(site.pages.home?.texts.tagline).toBe("Bienvenue");
    expect(site.openingHours).toMatchObject([{ weekday: 2, opensAt: "10:00", closesAt: "19:00" }]);

    // Pas encore de galerie, d'équipe ni d'avis : ces pages sont masquées.
    expect(visibleSections(site)).toEqual({
      services: true,
      story: false,
      about: false,
      gallery: false,
      testimonials: false,
      practical: true,
    });
    expect(sitemapPaths(site, visibleSections(site), SITE_PATHS, categoryPath)).toEqual([
      "/",
      "/prestations",
      "/prestations/soins-du-visage",
      "/infos-pratiques",
      "/mentions-legales",
      "/confidentialite",
      "/conditions-annulation",
    ]);
  });

  it("réservation en ligne coupée : le site devient une vitrine (appeler au lieu de réserver)", async () => {
    const tenant = await newTenant("essentiel");
    const service = await platform((tx) =>
      saveService(tx, tenant.id, { name: "Coupe", durationMinutes: 30, price: "25" }),
    );
    await owner.update(tenants).set({ phone: "+33612345678" }).where(eq(tenants.id, tenant.id));
    let site = (await load(tenant.id))!;
    expect(siteCta(site)).toEqual({ kind: "book", href: SITE_PATHS.booking });
    expect(siteCta(site, { serviceId: service.id })?.href).toBe(
      `${SITE_PATHS.booking}?prestation=${service.id}`,
    );

    await withTenant(tenant.id, (tx) => setOnlineBooking(tx, tenant.id, false), app);
    site = (await load(tenant.id))!;
    expect(site.bookingEnabled).toBe(false);
    expect(siteCta(site)).toEqual({ kind: "call", href: "tel:+33612345678" });
    const [shown] = site.services;
    expect(shown).toMatchObject({
      name: "Coupe",
      priceCents: 2500,
      isOnlineBookable: true,
      bookOnline: false,
    });
  });

  it("galerie : photos actives seulement ; page masquable par l'administratrice", async () => {
    const tenant = await newTenant("serenite");
    const kept = await platform(async (tx) =>
      uploadAsset(tx, store, tenant.id, {
        bytes: await png(),
        kind: "gallery",
        uploadedByUserId: null,
        alt: "Salle",
      }),
    );
    const removed = await platform(async (tx) =>
      uploadAsset(tx, store, tenant.id, { bytes: await png(), kind: "gallery", uploadedByUserId: null }),
    );
    await platform((tx) => retireAsset(tx, tenant.id, removed.id));
    let site = (await load(tenant.id))!;
    expect(site.gallery.map((photo) => photo.key)).toEqual([kept.storageKey]);
    expect(site.gallery[0].alt).toBe("Salle");
    // Photo sans description : le nom de l'établissement (et sa ville) à la place.
    const plain = await platform(async (tx) =>
      uploadAsset(tx, store, tenant.id, { bytes: await png(), kind: "gallery", uploadedByUserId: null }),
    );
    site = (await load(tenant.id))!;
    expect(site.gallery.find((photo) => photo.key === plain.storageKey)?.alt).toContain(site.tenant.name);
    await platform((tx) => retireAsset(tx, tenant.id, plain.id));
    site = (await load(tenant.id))!;
    expect(visibleSections(site).gallery).toBe(true);

    await platform((tx) => updatePage(tx, tenant.id, { pageKey: "gallery", texts: {}, isPublished: false }));
    site = (await load(tenant.id))!;
    expect(visibleSections(site).gallery).toBe(false);
  });

  it("logo : la gérante le change elle-même, sans pouvoir toucher au reste de la fiche", async () => {
    const tenant = await newTenant("serenite");
    const first = await withTenant(
      tenant.id,
      async (tx) => uploadLogo(tx, store, tenant.id, await png(), null),
      app,
    );
    const second = await withTenant(
      tenant.id,
      async (tx) => uploadLogo(tx, store, tenant.id, await png(), null),
      app,
    );
    const [row] = await platform((tx) => tx.select().from(tenants).where(eq(tenants.id, tenant.id)));
    expect(row.brand.logoAssetId).toBe(second.assetId);
    expect(second.assetId).not.toBe(first.assetId);
    // Seule l'apparence est modifiable avec le rôle du tenant.
    expect(
      await pgErrorCode(
        withTenant(
          tenant.id,
          (tx) => tx.update(tenants).set({ name: "Autre nom" }).where(eq(tenants.id, tenant.id)),
          app,
        ),
      ),
    ).toBe("42501");
  });

  it("grande photo de l'accueil : la nouvelle remplace l'ancienne, mise de côté et récupérable", async () => {
    const tenant = await newTenant("serenite");
    const asManager = <T>(fn: (tx: Transaction) => Promise<T>) => withTenant(tenant.id, fn, app);
    const upload = () =>
      asManager(async (tx) =>
        uploadAsset(tx, store, tenant.id, { bytes: await png(), kind: "cover", uploadedByUserId: null }),
      );
    const first = await upload();
    await asManager((tx) => replaceHomeCover(tx, tenant.id, first.id));
    expect((await load(tenant.id))!.pages.home?.photo?.key).toBe(first.storageKey);
    const second = await upload();
    await asManager((tx) => replaceHomeCover(tx, tenant.id, second.id));
    expect((await load(tenant.id))!.pages.home?.photo?.key).toBe(second.storageKey);
    const [old] = await owner.select().from(assets).where(eq(assets.id, first.id));
    expect(old).toMatchObject({ status: "replaced", replacedById: second.id });
    expect(old.purgeAfter).not.toBeNull();
    // Photo d'un autre site : refusée.
    const other = await newTenant("serenite");
    await expect(
      withTenant(other.id, (tx) => replaceHomeCover(tx, other.id, second.id), app),
    ).rejects.toThrow();
  });

  it("grande photo retirée récemment : remise en place d'un geste, l'actuelle mise de côté", async () => {
    const tenant = await newTenant("serenite");
    const asManager = <T>(fn: (tx: Transaction) => Promise<T>) => withTenant(tenant.id, fn, app);
    const upload = () =>
      asManager(async (tx) =>
        uploadAsset(tx, store, tenant.id, { bytes: await png(), kind: "cover", uploadedByUserId: null }),
      );
    const first = await upload();
    await asManager((tx) => replaceHomeCover(tx, tenant.id, first.id));
    const second = await upload();
    await asManager((tx) => replaceHomeCover(tx, tenant.id, second.id));
    // La première, mise de côté, revient sur l'accueil ; la deuxième part à son tour.
    await asManager((tx) => restoreHomeCover(tx, tenant.id, first.id));
    expect((await load(tenant.id))!.pages.home?.photo?.key).toBe(first.storageKey);
    const [now] = await owner.select().from(assets).where(eq(assets.id, first.id));
    expect(now.status).toBe("active");
    const [previous] = await owner.select().from(assets).where(eq(assets.id, second.id));
    expect(previous.status).toBe("replaced");
    // Photo d'un autre site : refusée.
    const other = await newTenant("serenite");
    await expect(
      withTenant(other.id, (tx) => restoreHomeCover(tx, other.id, second.id), app),
    ).rejects.toThrow();
  });

  it("photo de « À propos » : ajoutée par la gérante, remplacée, puis retirée", async () => {
    const tenant = await newTenant("serenite");
    const asManager = <T>(fn: (tx: Transaction) => Promise<T>) => withTenant(tenant.id, fn, app);
    const upload = () =>
      asManager(async (tx) =>
        uploadAsset(tx, store, tenant.id, { bytes: await png(), kind: "cover", uploadedByUserId: null }),
      );
    const first = await upload();
    await asManager((tx) => replacePagePhoto(tx, tenant.id, "story", first.id));
    expect((await load(tenant.id))!.pages.story?.photo?.key).toBe(first.storageKey);
    const second = await upload();
    await asManager((tx) => replacePagePhoto(tx, tenant.id, "story", second.id));
    expect((await load(tenant.id))!.pages.story?.photo?.key).toBe(second.storageKey);
    const [old] = await owner.select().from(assets).where(eq(assets.id, first.id));
    expect(old.status).toBe("replaced");
    await asManager((tx) => replacePagePhoto(tx, tenant.id, "story", null));
    expect((await load(tenant.id))!.pages.story?.photo).toBeNull();
  });

  it("petite photo de l'accueil : choisie à part, sinon celle de L'établissement", async () => {
    const tenant = await newTenant("serenite");
    const asManager = <T>(fn: (tx: Transaction) => Promise<T>) => withTenant(tenant.id, fn, app);
    const upload = () =>
      asManager(async (tx) =>
        uploadAsset(tx, store, tenant.id, { bytes: await png(), kind: "cover", uploadedByUserId: null }),
      );
    const small = await upload();
    await asManager((tx) => replacePagePhoto(tx, tenant.id, "home", small.id, "secondPhotoAssetId"));
    let site = (await load(tenant.id))!;
    expect(heroSecondPhoto(site)?.key).toBe(small.storageKey);
    // Retour en arrière : plus de petite photo choisie.
    await asManager((tx) => restorePreviousVersion(tx, tenant.id, "home"));
    site = (await load(tenant.id))!;
    expect(site.pages.home?.secondPhoto).toBeNull();
    // Emplacement inconnu : refusé.
    await expect(
      asManager((tx) => replacePagePhoto(tx, tenant.id, "home", small.id, "autre")),
    ).rejects.toThrow();
  });

  it("revenir à la version précédente de l'accueil : textes et photo d'avant", async () => {
    const tenant = await newTenant("serenite");
    const asManager = <T>(fn: (tx: Transaction) => Promise<T>) => withTenant(tenant.id, fn, app);
    const upload = () =>
      asManager(async (tx) =>
        uploadAsset(tx, store, tenant.id, { bytes: await png(), kind: "cover", uploadedByUserId: null }),
      );
    const original = await upload();
    await asManager((tx) => replaceHomeCover(tx, tenant.id, original.id));
    await asManager((tx) =>
      updatePageTexts(tx, tenant.id, { pageKey: "home", texts: { tagline: "Accroche d'origine" } }),
    );
    // La gérante change tout.
    const messy = await upload();
    await asManager((tx) => replaceHomeCover(tx, tenant.id, messy.id));
    await asManager((tx) =>
      updatePageTexts(tx, tenant.id, { pageKey: "home", texts: { tagline: "N'importe quoi" } }),
    );
    // Deux retours en arrière : le texte, puis la photo.
    await asManager((tx) => restorePreviousVersion(tx, tenant.id, "home"));
    let site = (await load(tenant.id))!;
    expect(site.pages.home?.texts.tagline).toBe("Accroche d'origine");
    expect(site.pages.home?.photo?.key).toBe(messy.storageKey);
    await asManager((tx) => restorePreviousVersion(tx, tenant.id, "home"));
    site = (await load(tenant.id))!;
    expect(site.pages.home?.photo?.key).toBe(original.storageKey);
    const [back] = await owner.select().from(assets).where(eq(assets.id, original.id));
    expect(back.status).toBe("active");
    const [dropped] = await owner.select().from(assets).where(eq(assets.id, messy.id));
    expect(dropped.status).toBe("replaced");
    // Jusqu'au tout début : plus de version précédente.
    await asManager((tx) => restorePreviousVersion(tx, tenant.id, "home"));
    await asManager((tx) => restorePreviousVersion(tx, tenant.id, "home"));
    await expect(asManager((tx) => restorePreviousVersion(tx, tenant.id, "home"))).rejects.toThrow();
  });

  it("textes de présentation : la gérante les modifie, sans toucher au référencement ni à la publication", async () => {
    const tenant = await newTenant("serenite");
    await withTenant(
      tenant.id,
      (tx) =>
        updatePageTexts(tx, tenant.id, { pageKey: "home", texts: { tagline: "Votre parenthèse beauté" } }),
      app,
    );
    const site = (await load(tenant.id))!;
    expect(JSON.stringify(site)).toContain("Votre parenthèse beauté");
    // Mentions légales : pas depuis l'espace gérante.
    await expect(
      withTenant(
        tenant.id,
        (tx) => updatePageTexts(tx, tenant.id, { pageKey: "legal" as "home", texts: {} }),
        app,
      ),
    ).rejects.toThrow();
    // La publication d'une page reste à l'administratrice.
    expect(
      await pgErrorCode(
        withTenant(
          tenant.id,
          (tx) => tx.update(sitePages).set({ isPublished: false }).where(eq(sitePages.tenantId, tenant.id)),
          app,
        ),
      ),
    ).toBe("42501");
  });

  it("couleurs : la gérante choisit une palette proposée, rien d'autre", async () => {
    const tenant = await newTenant("serenite");
    const start = { primary: "#a0525e", secondary: "#f2d9dc" };
    await platform((tx) =>
      tx
        .update(tenants)
        .set({ brand: { colors: start } })
        .where(eq(tenants.id, tenant.id)),
    );
    const colorsOf = async () =>
      (await platform((tx) => tx.select().from(tenants).where(eq(tenants.id, tenant.id))))[0].brand.colors;
    await withTenant(tenant.id, (tx) => setBrandPalette(tx, tenant.id, { palette: "sage" }), app);
    await withTenant(tenant.id, (tx) => setBrandPalette(tx, tenant.id, { palette: "navy" }), app);
    expect(await colorsOf()).toMatchObject(BRAND_PALETTES.navy);
    // Les couleurs de départ restent proposées : on peut toujours y revenir.
    await withTenant(tenant.id, (tx) => setBrandPalette(tx, tenant.id, { palette: "original" }), app);
    expect(await colorsOf()).toMatchObject(start);
    await expect(
      withTenant(tenant.id, (tx) => setBrandPalette(tx, tenant.id, { palette: "#ff00ff" }), app),
    ).rejects.toThrow();
  });

  it("fiche Basic : une seule page, pas d'avis, signature du SaaS", async () => {
    const tenant = await newTenant("essentiel");
    await platform((tx) => saveTestimonial(tx, tenant.id, { authorName: "Camille", text: "Super" }));
    expect((await load(tenant.id))!.testimonials).toHaveLength(1);

    await platform((tx) => changePlan(tx, tenant.id, "basic"));
    const site = (await load(tenant.id))!;
    expect(site.features).toEqual({
      fullSite: false,
      testimonials: false,
      brandingFooter: true,
      promotions: false,
      googleReviews: false,
      giftCards: false,
      // Basic : pas d'espace des clientes (le lien de l'e-mail suffit).
      customerSpace: false,
      // Ni boutique (solution Commerce).
      commerce: false,
      // Ni chatbot.
      aiChatbot: false,
    });
    expect(site.shopBusinessIds).toEqual([]);
    expect(site.testimonials).toEqual([]);
    expect(Object.values(visibleSections(site)).every((visible) => !visible)).toBe(true);
    expect(sitemapPaths(site, visibleSections(site), SITE_PATHS, categoryPath)).toEqual([
      "/",
      "/mentions-legales",
      "/confidentialite",
      "/conditions-annulation",
    ]);
  });

  it("un site ne peut lire que ses propres données", async () => {
    const mine = await newTenant("serenite");
    const other = await newTenant("serenite");
    await platform((tx) => saveService(tx, other.id, { name: "Secret", durationMinutes: 30, price: "10" }));
    // Avec le rôle du tenant « mine », les données de « other » sont invisibles.
    expect(await withTenant(mine.id, (tx) => loadSiteData(tx, other.id), app)).toBeNull();
    expect((await load(other.id))!.services.map((s) => s.name)).toEqual(["Secret"]);
  });

  it("adresse principale du site", async () => {
    const tenant = await newTenant("basic");
    expect((await load(tenant.id))!.primaryHostname).toBe(`${tenant.slug}.horaneo.com`);
  });
});
