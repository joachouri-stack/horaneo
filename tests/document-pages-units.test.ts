import { degrees, PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { buildPdfFromLayout, PageLayoutError } from "@/lib/documents/pages";
import { extractPdfText } from "@/lib/documents/text";

const A = "019b0757-638c-49a5-9e38-f2043138cd01";
const B = "019b0757-638c-49a5-9e38-f2043138cd02";

async function pdf(label: string, count: number, rotation = 0) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= count; i += 1) {
    const page = doc.addPage([400, 600]);
    page.drawText(`${label}${i}`, { x: 50, y: 500, size: 20, font });
    page.setRotation(degrees(rotation));
  }
  return doc.save();
}

const order = async (bytes: Uint8Array) =>
  (await extractPdfText(bytes)).split(/\s+/).filter((word) => /^[AB]\d$/.test(word));

describe("documents : organisation des pages", () => {
  it("réordonne, tourne, duplique et retire", async () => {
    const sources = new Map([[A, await pdf("A", 3, 90)]]);
    const built = await buildPdfFromLayout(sources, [
      { documentId: A, page: 3, rotate: 0 },
      { documentId: A, page: 1, rotate: 90 },
      { documentId: A, page: 1, rotate: 0 },
    ]);
    expect(built.pageCount).toBe(3);
    expect(await order(built.body)).toEqual(["A3", "A1", "A1"]);
    const result = await PDFDocument.load(built.body);
    // Rotation ajoutée à celle d'origine (90° + 90°).
    expect(result.getPages().map((page) => page.getRotation().angle)).toEqual([90, 180, 90]);
  });

  it("fusionne les pages de deux documents dans l'ordre choisi", async () => {
    const sources = new Map([
      [A, await pdf("A", 2)],
      [B, await pdf("B", 2)],
    ]);
    const built = await buildPdfFromLayout(sources, [
      { documentId: A, page: 1 },
      { documentId: B, page: 2 },
      { documentId: A, page: 2 },
      { documentId: B, page: 1 },
    ]);
    expect(await order(built.body)).toEqual(["A1", "B2", "A2", "B1"]);
  });

  it("refuse une page qui n'existe pas, un document inconnu ou une liste vide", async () => {
    const sources = new Map([[A, await pdf("A", 1)]]);
    await expect(buildPdfFromLayout(sources, [{ documentId: A, page: 2 }])).rejects.toBeInstanceOf(
      PageLayoutError,
    );
    await expect(buildPdfFromLayout(sources, [{ documentId: B, page: 1 }])).rejects.toBeInstanceOf(
      PageLayoutError,
    );
    await expect(buildPdfFromLayout(sources, [])).rejects.toThrow();
    await expect(buildPdfFromLayout(sources, [{ documentId: A, page: 1, rotate: 45 }])).rejects.toThrow();
  });
});
