import { describe, expect, it } from "vitest";
import { DEFAULT_GRID_PLANS, DEFAULT_PLATFORM_SETTINGS } from "@/config/defaults";
import { gridCard, gridComparison } from "@/modules/billing/grid";
import { crossedLevel } from "@/modules/billing/usage";
import messages from "../messages/fr.json";

const SOON = new Set<string>(DEFAULT_PLATFORM_SETTINGS.features_soon);
// Mécanismes de la grille vérifiés sur l'ancienne grille à trois packs (Starter, Pro, Business).
const GRID = ["starter", "pro", "business"].map((code) =>
  DEFAULT_GRID_PLANS.find((plan) => plan.code === code)!,
);
const [starter, pro, business] = GRID;
// Grille en vente : deux packs.
const ON_SALE = DEFAULT_GRID_PLANS.filter((plan) => plan.isPublic);

describe("grille à deux packs", () => {
  it("vend le Pro puis le Business ; aucun SMS inclus, rappels par SMS en option dans les deux", () => {
    expect(ON_SALE.map((plan) => plan.code)).toEqual(["pro-v2", "business-v2"]);
    const rows = gridComparison(ON_SALE, SOON).flatMap((group) => group.rows);
    const row = (key: string) => rows.find((item) => item.key === key)?.cells;
    expect(row("sms")).toBeUndefined();
    expect(row("smsOption")).toEqual([{ included: true }, { included: true }]);
    expect(row("members")).toEqual([
      { included: true, count: 2 },
      { included: true, count: 5 },
    ]);
    expect(row("documentInvoicing")).toEqual([{ included: false }, { included: true }]);
    expect(rows.find((item) => item.key === "documentQuotes")).toMatchObject({
      soon: false,
      cells: [{ included: false }, { included: true }],
    });
  });

  it("carte du Business : collaborateurs, factures et devis en plus", () => {
    const card = gridCard(ON_SALE[1], ON_SALE, SOON);
    expect(card.previous).toBe("pro-v2");
    const keys = card.included.map((line) => line.key);
    expect(keys).toEqual(expect.arrayContaining(["members", "documentInvoicing", "documentQuotes"]));
    expect(keys).not.toContain("smsOption");
    expect(gridCard(ON_SALE[0], ON_SALE, SOON).included.map((line) => line.key)).toContain("smsOption");
  });

  it("cartes : le plus important d'abord (site complet et collaborateurs ; collaborateurs et multilingue)", () => {
    const pro = gridCard(ON_SALE[0], ON_SALE, SOON).included.map((line) => line.key);
    expect(pro.slice(0, 2)).toEqual(["fullSite", "members"]);
    const business = gridCard(ON_SALE[1], ON_SALE, SOON).included;
    expect(business.slice(0, 2).map((line) => line.key)).toEqual(["members", "multilingual"]);
    expect(business[1].soon).toBe(true);
  });
});

describe("grille des packs : une seule source pour les cartes et le comparatif", () => {
  it("donne les quotas réglés, « illimité » ou « non inclus »", () => {
    const rows = gridComparison(GRID, SOON).flatMap((group) => group.rows);
    const row = (key: string) => rows.find((item) => item.key === key)!.cells;
    expect(row("bookings")).toEqual([
      { included: true, count: null },
      { included: true, count: null },
      { included: true, count: null },
    ]);
    expect(row("sms")).toEqual([
      { included: false },
      { included: true, count: 100 },
      { included: true, count: 100 },
    ]);
    expect(row("aiChatbot")).toEqual([
      { included: false },
      { included: true, count: 100 },
      { included: true, count: 500 },
    ]);
    // Starter : contacts clients illimités (la réservation en ligne ne s'arrête jamais).
    expect(row("customers")[0]).toEqual({ included: true, count: null });
    expect(row("photos")[0]).toEqual({ included: true, count: 50 });
    // Starter : site multipage (le site vitrine disparaît), nouvelles promesses incluses dans les trois packs.
    expect(rows.find((item) => item.key === "miniSite")).toBeUndefined();
    for (const key of [
      "fullSite",
      "onlinePayment",
      "whatsappSupport",
      "maintenance",
      "hosting",
      "favicon",
      "responsive",
      "technicalSupport247",
      "ticketSupport",
    ])
      expect(row(key), key).toEqual([{ included: true }, { included: true }, { included: true }]);
    // Pro et Business : cartes cadeaux, nom de domaine, e-mail d'anniversaire et export des données.
    for (const key of ["giftCards", "freeDomain", "birthdayOffer", "dataExport"])
      expect(row(key), key).toEqual([{ included: false }, { included: true }, { included: true }]);
  });

  it("range les lignes dans les treize catégories : boutique incluse dans les packs, Formation « Bientôt »", () => {
    const groups = gridComparison(GRID, SOON);
    expect(groups.map((group) => group.category)).toEqual([
      "site",
      "booking",
      "commerce",
      "formation",
      "crm",
      "documents",
      "marketing",
      "payments",
      "ai",
      "messaging",
      "stats",
      "hosting",
      "support",
    ]);
    const commerce = groups.find((group) => group.category === "commerce")!.rows[0];
    expect(commerce).toMatchObject({ key: "commerce", solution: null, soon: false });
    const formation = groups.find((group) => group.category === "formation")!.rows[0];
    expect(formation).toMatchObject({ solution: "formation", soon: true });
    // Documents : stockage affiché en Go (stocké en Mo), documents illimités en Business.
    const documents = groups.find((group) => group.category === "documents")!.rows;
    const storage = documents.find((row) => row.key === "documentStorage")!;
    expect(
      storage.cells.filter((cell) => cell.included).map((cell) => ("count" in cell ? cell.count : undefined)),
    ).toEqual([1, 5, 20]);
    expect(documents.find((row) => row.key === "documentStamps")!.cells.map((cell) => cell.included)).toEqual(
      GRID.map((plan) => Boolean(plan.features.documentStamps)),
    );
  });

  it("carte : ce que le pack ajoute au précédent, les fonctions annoncées à part", () => {
    const card = gridCard(business, GRID, SOON);
    expect(card.previous).toBe("pro");
    // Seule fonction annoncée montrée sur la carte : le site multilingue, avec « Bientôt ».
    expect(card.included.filter((line) => line.soon).map((line) => line.key)).toEqual(["multilingual"]);
    // Chatbot : inclus dans le Business, sans « Bientôt ».
    expect(card.included.map((line) => line.key)).toContain("aiChatbot");
    expect(card.upcoming.map((line) => line.key)).not.toContain("multilingual");
    expect(card.upcoming.map((line) => line.key)).not.toContain("aiChatbot");
    // Business : mêmes 100 SMS que le Pro, donc pas répétés sur sa carte.
    expect(card.included.map((line) => line.key)).not.toContain("sms");
    expect(gridCard(starter, GRID, SOON).missing.length).toBeLessThanOrEqual(3);
    // Pro : « Non inclus » ne liste que des fonctions disponibles aujourd'hui (3 au plus).
    const proCard = gridCard(pro, GRID, SOON);
    expect(proCard.upcoming.map((line) => line.key)).toEqual(["formation"]);
    expect(proCard.included.map((line) => line.key)).toContain("commerce");
    expect(proCard.missing.every((line) => !line.soon)).toBe(true);
    expect(proCard.missing).toHaveLength(3);
    // Accompagnement à la prise en main : inclus dès le Starter, donc pas répété sur le Pro.
    expect(gridCard(starter, GRID, SOON).included.map((line) => line.key)).toContain("setupAssistance");
    expect(gridCard(pro, GRID, SOON).included.map((line) => line.key)).not.toContain("setupAssistance");
    // Cartes cadeaux et nom de domaine : sur la carte Pro, sans être répétés sur le Business.
    expect(gridCard(pro, GRID, SOON).included.map((line) => line.key)).toEqual(
      expect.arrayContaining(["freeDomain", "giftCards"]),
    );
    expect(card.included.map((line) => line.key)).not.toContain("giftCards");
    expect(gridCard(starter, GRID, SOON).included.map((line) => line.key)).not.toContain("freeDomain");
    // Starter : ce qui fait choisir d'abord (site complet, équipe, réservations, paiement, site créé pour le client).
    expect(
      gridCard(starter, GRID, SOON)
        .included.slice(0, 5)
        .map((line) => line.key),
    ).toEqual(["fullSite", "members", "bookings", "onlinePayment", "siteCreation"]);
    // Le suivi client ne figure qu'au comparatif (il se confondait avec le fichier clients).
    expect(proCard.included.map((line) => line.key)).not.toContain("customerFollowUp");
  });

  it("chaque ligne a ses textes (comparatif et carte)", () => {
    const rows = messages.home.grid.rows as Record<string, { label: string; card: string }>;
    for (const group of gridComparison(GRID, SOON))
      for (const row of group.rows) expect(rows[row.key]?.label, row.key).toBeTruthy();
  });
});

describe("quotas mensuels : alertes", () => {
  it("prévient une fois au seuil, puis à 100 %", () => {
    expect(crossedLevel(79, 80, 100, 80)).toBe(80);
    expect(crossedLevel(80, 81, 100, 80)).toBeNull();
    expect(crossedLevel(99, 100, 100, 80)).toBe(100);
    expect(crossedLevel(70, 100, 100, 80)).toBe(100);
    expect(crossedLevel(0, 1, 0, 80)).toBeNull();
  });
});

describe("paiement à l'année", () => {
  it("12 mois moins les mois offerts", async () => {
    const { yearlyPriceCents, monthlyEquivalentCents, yearlySavingCents, parseInterval } =
      await import("@/modules/billing/yearly");
    expect(yearlyPriceCents(3990, 2)).toBe(39900);
    expect(yearlyPriceCents(7900, 0)).toBe(94800);
    expect(yearlyPriceCents(7900, 20)).toBe(7900);
    expect(monthlyEquivalentCents(39900)).toBe(3325);
    expect(yearlySavingCents(7900, 2)).toBe(15800);
    expect(parseInterval("year")).toBe("year");
    expect(parseInterval("autre")).toBe("month");
  });
});
