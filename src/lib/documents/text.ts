import path from "node:path";

/**
 * Texte d'un PDF (pour la recherche) : lu côté serveur avec PDF.js. Un PDF
 * sans texte (photo, scan) ou illisible renvoie une chaîne vide.
 */
export async function extractPdfText(bytes: Uint8Array, maxChars = 200_000): Promise<string> {
  try {
    const { getDocument, VerbosityLevel } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const pdf = await getDocument({
      data: new Uint8Array(bytes),
      useWorkerFetch: false,
      isEvalSupported: false,
      disableFontFace: true,
      verbosity: VerbosityLevel.ERRORS,
      standardFontDataUrl: `${path.join(process.cwd(), "node_modules/pdfjs-dist/standard_fonts")}/`,
    }).promise;
    const parts: string[] = [];
    let length = 0;
    for (let number = 1; number <= pdf.numPages && length < maxChars; number += 1) {
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : " ") : ""))
        .join("")
        .replace(/[ \t]+/g, " ")
        .trim();
      parts.push(text);
      length += text.length;
      page.cleanup();
    }
    await pdf.destroy();
    return parts
      .join("\n\n")
      .replace(/\u0000/g, "")
      .slice(0, maxChars)
      .trim();
  } catch {
    return "";
  }
}
