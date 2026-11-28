// Copie dans public/ les fichiers utilisés dans le navigateur par la rubrique Documents,
// servis par Sirine lui-même (aucun site extérieur). Lancé avant chaque build :
// - public/ocr : lecture du texte du scanner (tesseract.js) ;
// - public/pdfjs : visionneuse et éditeur des PDF (PDF.js : moteur, polices standard, encodages).
import { copyFile, cp, mkdir, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const target = path.resolve("public/ocr");
const tesseract = path.dirname(require.resolve("tesseract.js/package.json"));
const core = path.dirname(
  createRequire(path.join(tesseract, "package.json")).resolve("tesseract.js-core/package.json"),
);

await mkdir(path.join(target, "core"), { recursive: true });
await mkdir(path.join(target, "lang"), { recursive: true });
await copyFile(path.join(tesseract, "dist/worker.min.js"), path.join(target, "worker.min.js"));
for (const file of await readdir(core)) {
  // Moteur « LSTM » seulement (celui qu'utilise le scanner), avec et sans SIMD.
  if (/^tesseract-core(-simd)?-lstm\.wasm\.js$/.test(file))
    await copyFile(path.join(core, file), path.join(target, "core", file));
}
for (const lang of ["fra"]) {
  const data = path.dirname(require.resolve(`@tesseract.js-data/${lang}/package.json`));
  await copyFile(
    path.join(data, "4.0.0_best_int", `${lang}.traineddata.gz`),
    path.join(target, "lang", `${lang}.traineddata.gz`),
  );
}
const pdfjs = path.dirname(require.resolve("pdfjs-dist/package.json"));
const viewer = path.resolve("public/pdfjs");
await mkdir(viewer, { recursive: true });
await copyFile(path.join(pdfjs, "build/pdf.worker.min.mjs"), path.join(viewer, "pdf.worker.min.mjs"));
await cp(path.join(pdfjs, "cmaps"), path.join(viewer, "cmaps"), { recursive: true });
await cp(path.join(pdfjs, "standard_fonts"), path.join(viewer, "standard_fonts"), { recursive: true });
await cp(path.join(pdfjs, "wasm"), path.join(viewer, "wasm"), { recursive: true });
console.log("Fichiers de la rubrique Documents copiés dans public/ocr et public/pdfjs.");
