import { PDFDict, PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { applyDocumentEdits, DocumentEditError } from "@/lib/documents/edit";
import { extractPdfText } from "@/lib/documents/text";

async function invoice() {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  page.drawText("Total TTC 980,00 EUR", { x: 60, y: 700, size: 14, font });
  return pdf.save();
}

describe("documents : « Modifier » un PDF", () => {
  it("écrit € , espaces insécables et cyrillique, lisibles dans le PDF (test « 1 250,00 € — массаж »)", async () => {
    const edited = await applyDocumentEdits(await invoice(), [
      { kind: "text", page: 1, x: 60, y: 650, text: "1 250,00 € — массаж", fontSize: 14 },
      {
        kind: "text",
        page: 1,
        x: 60,
        y: 600,
        text: "Ligne 1\nLigne 2",
        fontSize: 12,
        bold: true,
        color: "#c0392b",
      },
    ]);
    // Police réduite aux lettres utilisées : le PDF reste léger.
    expect(edited.length).toBeLessThan(60_000);
    const text = (await extractPdfText(edited)).replace(/\s+/g, " ");
    expect(text).toContain("1 250,00 € — массаж");
    expect(text).toContain("Ligne 1");
    expect(text).toContain("Ligne 2");
    expect(text).toContain("Total TTC 980,00 EUR");
  });

  it("garde la famille du texte d'origine : Helvetica, Times, Courier, gras et italique ; DejaVu pour les caractères rares", async () => {
    const edited = await applyDocumentEdits(await invoice(), [
      { kind: "text", page: 1, x: 60, y: 650, text: "Facture n° 12 – réglée", fontSize: 12 },
      {
        kind: "text",
        page: 1,
        x: 60,
        y: 620,
        text: "Contrat signé",
        fontSize: 12,
        font: "serif",
        bold: true,
      },
      { kind: "text", page: 1, x: 60, y: 590, text: "Réf. 0042", fontSize: 12, font: "mono", italic: true },
      { kind: "text", page: 1, x: 60, y: 560, text: "массаж", fontSize: 12, font: "serif" },
    ]);
    const loaded = await PDFDocument.load(edited);
    const fonts = loaded.context
      .enumerateIndirectObjects()
      .map(([, object]) => object)
      .filter(
        (object): object is PDFDict =>
          object instanceof PDFDict && object.get(PDFName.of("Type")) === PDFName.of("Font"),
      )
      .map((dict) => String(dict.get(PDFName.of("BaseFont"))));
    expect(fonts).toEqual(expect.arrayContaining(["/Helvetica", "/Times-Bold", "/Courier-Oblique"]));
    expect(fonts.join(" ")).toMatch(/DejaVuSerif/);
    const text = (await extractPdfText(edited)).replace(/\s+/g, " ");
    expect(text).toContain("Facture n° 12 – réglée");
    expect(text).toContain("Contrat signé");
    expect(text).toContain("массаж");
  });

  it("remplace un texte : cache blanc posé, nouveau texte écrit, nombre de pages inchangé", async () => {
    const edited = await applyDocumentEdits(await invoice(), [
      {
        kind: "text",
        page: 1,
        x: 60,
        y: 700,
        text: "Total TTC 1 250,00 €",
        fontSize: 14,
        cover: { x: 58, y: 696, width: 160, height: 18 },
      },
      { kind: "cover", page: 1, x: 0, y: 0, width: 10, height: 10 },
    ]);
    const pdf = await PDFDocument.load(edited);
    expect(pdf.getPageCount()).toBe(1);
    expect(await extractPdfText(edited)).toContain("1 250,00 €");
  });

  it("refuse une page qui n'existe pas et des modifications invalides", async () => {
    await expect(
      applyDocumentEdits(await invoice(), [{ kind: "cover", page: 3, x: 0, y: 0, width: 5, height: 5 }]),
    ).rejects.toBeInstanceOf(DocumentEditError);
    await expect(applyDocumentEdits(await invoice(), [])).rejects.toThrow();
    await expect(
      applyDocumentEdits(await invoice(), [{ kind: "text", page: 1, x: 0, y: 0, text: "x", fontSize: 1 }]),
    ).rejects.toThrow();
  });
});
