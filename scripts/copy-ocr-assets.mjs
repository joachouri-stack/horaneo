// Copie les fichiers de la lecture du texte (scanner des documents) dans public/ocr :
// servis par Sirine lui-même, sans dépendre d'un site extérieur. Lancé avant chaque build.
import { copyFile, mkdir, readdir } from "node:fs/promises";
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
console.log("Fichiers de lecture du texte copiés dans public/ocr.");
