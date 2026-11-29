"use client";

import type { PDFDocumentProxy } from "pdfjs-dist";

/** PDF.js chargé une seule fois, avec ses fichiers servis par Sirine (public/pdfjs). */
let pdfjsPromise: Promise<typeof import("pdfjs-dist")> | null = null;

export function loadPdfjs() {
  pdfjsPromise ??= import("pdfjs-dist").then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
    return pdfjs;
  });
  return pdfjsPromise;
}

/**
 * Ouvre un PDF depuis un lien signé : le fichier est téléchargé en entier
 * (quelques Mo au plus), puis lu par PDF.js.
 */
export async function openPdf(url: string, options: { fonts?: boolean } = {}): Promise<PDFDocumentProxy> {
  const [pdfjs, response] = await Promise.all([loadPdfjs(), fetch(url, { credentials: "same-origin" })]);
  if (!response.ok) throw new Error(`PDF introuvable (${response.status})`);
  const data = new Uint8Array(await response.arrayBuffer());
  return pdfjs.getDocument({
    data,
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    wasmUrl: "/pdfjs/wasm/",
    isEvalSupported: false,
    // Éditeur : PDF.js garde les tables de chaque police (aperçu dans la police du document).
    fontExtraProperties: Boolean(options.fonts),
  }).promise;
}
