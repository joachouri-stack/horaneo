import { describe, expect, it } from "vitest";
import {
  applyFilter,
  detectDocumentQuad,
  homography,
  rotateQuarter,
  warpPerspective,
  type Pixels,
  type Quad,
} from "@/lib/documents/scan";
import { foldText, suggestCategory } from "@/lib/documents/suggest";

/** Photo de test : fond sombre, feuille blanche aux coins donnés (quadrilatère convexe). */
function photo(width: number, height: number, quad: Quad): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  const inside = (x: number, y: number) =>
    quad.every((a, i) => {
      const b = quad[(i + 1) % 4];
      return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) >= 0;
    });
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const value = inside(x + 0.5, y + 0.5) ? 245 : 40;
      const i = (y * width + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = value;
      data[i + 3] = 255;
    }
  return { data, width, height };
}

describe("scanner : repérage et redressement", () => {
  const sheet: Quad = [
    { x: 80, y: 60 },
    { x: 330, y: 90 },
    { x: 310, y: 440 },
    { x: 60, y: 420 },
  ];

  it("repère les quatre coins d'une feuille claire sur un fond sombre", () => {
    const { quad, found } = detectDocumentQuad(photo(400, 500, sheet));
    expect(found).toBe(true);
    quad.forEach((corner, i) => {
      expect(Math.abs(corner.x - sheet[i].x)).toBeLessThan(8);
      expect(Math.abs(corner.y - sheet[i].y)).toBeLessThan(8);
    });
  });

  it("sans feuille visible : coins par défaut, à ajuster", () => {
    const blank = photo(200, 200, [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ]);
    expect(detectDocumentQuad(blank).found).toBe(false);
  });

  it("l'homographie envoie les coins de la page sur ceux de la feuille", () => {
    const map = homography(sheet, 250, 350);
    const corners = [map(0, 0), map(250, 0), map(250, 350), map(0, 350)];
    corners.forEach((corner, i) => {
      expect(corner.x).toBeCloseTo(sheet[i].x, 5);
      expect(corner.y).toBeCloseTo(sheet[i].y, 5);
    });
  });

  it("la page redressée ne contient que la feuille (blanche d'un bord à l'autre)", () => {
    const page = warpPerspective(photo(400, 500, sheet), sheet);
    let dark = 0;
    for (let i = 0; i < page.data.length; i += 4) if (page.data[i] < 128) dark += 1;
    expect(dark / (page.width * page.height)).toBeLessThan(0.02);
    expect(page.height).toBeGreaterThan(page.width);
  });

  it("pivote d'un quart de tour et passe en noir et blanc", () => {
    const image = photo(4, 2, [
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 2, y: 2 },
      { x: 0, y: 2 },
    ]);
    const turned = rotateQuarter(image);
    expect([turned.width, turned.height]).toEqual([2, 4]);
    const bw = applyFilter(photo(400, 500, sheet), "bw");
    expect(new Set(Array.from(bw.data).filter((_, i) => i % 4 === 0))).toEqual(new Set([0, 255]));
  });
});

describe("scanner : catégorie proposée", () => {
  const categories = [
    { id: "f", name: "Factures", keywords: ["facture", "total ttc", "tva"] },
    { id: "d", name: "Devis", keywords: ["devis", "bon pour accord"] },
    { id: "c", name: "Contrats signés", keywords: [] },
  ];

  it("propose la catégorie dont les mots reviennent le plus", () => {
    expect(suggestCategory("FACTURE n° 12 — Total TTC : 120 € — TVA 20 %", categories)).toBe("f");
    expect(suggestCategory("Devis valable 30 jours. Bon pour accord.", categories)).toBe("d");
    expect(suggestCategory("Le présent contrat est conclu entre…", categories)).toBe("c");
    expect(suggestCategory("Bonjour", categories)).toBeNull();
    expect(foldText("  Décharge  ÉPILATION ")).toBe("decharge epilation");
  });
});
