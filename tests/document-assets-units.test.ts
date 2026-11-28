import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { AssetImageError, prepareAssetImage } from "@/lib/documents/assets";
import { applyDocumentEdits } from "@/lib/documents/edit";

/** Photo de signature : fond blanc, trait sombre au milieu. */
async function signaturePhoto() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="120"><rect width="300" height="120" fill="#f8f8f4"/><path d="M20 80 C80 10, 140 110, 280 40" stroke="#1a1a2e" stroke-width="8" fill="none"/></svg>`;
  return new Uint8Array(await sharp(Buffer.from(svg)).jpeg().toBuffer());
}

describe("documents : tampons, signatures et images", () => {
  it("rend le fond clair transparent et garde le trait", async () => {
    const prepared = await prepareAssetImage(await signaturePhoto(), { removeBackground: true });
    const { data, info } = await sharp(prepared.body).raw().toBuffer({ resolveWithObject: true });
    expect(info.channels).toBe(4);
    const alphaAt = (x: number, y: number) => data[(y * info.width + x) * 4 + 3];
    expect(alphaAt(5, 5)).toBe(0); // papier
    let opaque = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] === 255) opaque += 1;
    expect(opaque).toBeGreaterThan(100); // encre
  });

  it("refuse un fichier qui n'est pas une image", async () => {
    await expect(
      prepareAssetImage(new TextEncoder().encode("bonjour"), { removeBackground: false }),
    ).rejects.toBeInstanceOf(AssetImageError);
  });

  it("pose une image dans le PDF à l'endroit choisi", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([595, 842]);
    const image = await prepareAssetImage(await signaturePhoto(), { removeBackground: true });
    const refs: string[] = [];
    const edited = await applyDocumentEdits(
      await doc.save(),
      [
        {
          kind: "image",
          page: 1,
          x: 400,
          y: 80,
          width: 150,
          height: 60,
          ref: "signature:019b0757-638c-49a5-9e38-f2043138cd01",
        },
      ],
      async (edit) => {
        refs.push(edit.ref);
        return image.body;
      },
    );
    expect(refs).toEqual(["signature:019b0757-638c-49a5-9e38-f2043138cd01"]);
    const pdf = await PDFDocument.load(edited);
    expect(pdf.getPageCount()).toBe(1);
    // L'image est bien intégrée au PDF.
    expect(Buffer.from(edited).includes(Buffer.from("/Subtype /Image"))).toBe(true);
  });
});
