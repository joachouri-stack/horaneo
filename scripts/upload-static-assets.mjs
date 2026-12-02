// Envoie les fichiers de .next/static (JS, CSS, polices) dans un bucket Cloudflare R2 public,
// lancé après `next build`. Le site les charge ensuite depuis STATIC_ASSETS_URL (assetPrefix).
//
// Pourquoi : pendant une mise en ligne, l'ancienne et la nouvelle version du site répondent
// quelques secondes en même temps. Si les CSS et JS ne viennent que du serveur, une page de
// l'une peut demander un fichier que l'autre n'a pas (page sans style). Dans le bucket, les
// fichiers de toutes les versions restent disponibles : leurs noms sont uniques (empreinte du
// contenu), aucune version n'écrase l'autre.
//
// Sans STATIC_ASSETS_URL : rien n'est envoyé, le site sert ses fichiers lui-même (comme avant).
// Avec STATIC_ASSETS_URL mais sans clé R2 : la construction échoue, pour ne jamais mettre en
// ligne un site qui chercherait ses fichiers dans un bucket vide.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { AwsClient } from "aws4fetch";

const assetsUrl = process.env.STATIC_ASSETS_URL?.trim().replace(/\/$/, "");
if (!assetsUrl) {
  console.log("STATIC_ASSETS_URL vide : fichiers statiques servis par le site (aucun envoi).");
  process.exit(0);
}

const config = {
  accountId: process.env.STATIC_R2_ACCOUNT_ID,
  accessKeyId: process.env.STATIC_R2_ACCESS_KEY_ID,
  secretAccessKey: process.env.STATIC_R2_SECRET_ACCESS_KEY,
  bucket: process.env.STATIC_R2_BUCKET,
};
const missing = Object.entries({
  STATIC_R2_ACCOUNT_ID: config.accountId,
  STATIC_R2_ACCESS_KEY_ID: config.accessKeyId,
  STATIC_R2_SECRET_ACCESS_KEY: config.secretAccessKey,
  STATIC_R2_BUCKET: config.bucket,
})
  .filter(([, value]) => !value)
  .map(([name]) => name);
if (missing.length > 0) {
  console.error(`STATIC_ASSETS_URL est défini mais il manque : ${missing.join(", ")}.`);
  process.exit(1);
}

const CONTENT_TYPES = {
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
};
const contentTypeOf = (file) => CONTENT_TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";

async function listFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
}

const staticDir = path.resolve(".next/static");
const files = await listFiles(staticDir);
if (files.length === 0) {
  console.error(`Aucun fichier dans ${staticDir} : lancer \`next build\` avant cet envoi.`);
  process.exit(1);
}

const client = new AwsClient({
  accessKeyId: config.accessKeyId,
  secretAccessKey: config.secretAccessKey,
  service: "s3",
  region: "auto",
});
const endpoint = `https://${config.accountId}.r2.cloudflarestorage.com/${config.bucket}`;
const keyOf = (file) => `_next/static/${path.relative(staticDir, file).split(path.sep).join("/")}`;
const encodeKey = (key) => key.split("/").map(encodeURIComponent).join("/");

// Chaque fichier est renvoyé à chaque construction (même s'il existe déjà) : sa date d'envoi
// reste récente, ce qui permet une règle de suppression des fichiers anciens sur le bucket.
async function upload(file) {
  const key = keyOf(file);
  const body = await readFile(file);
  for (let attempt = 1; ; attempt++) {
    const response = await client.fetch(`${endpoint}/${encodeKey(key)}`, {
      method: "PUT",
      body,
      headers: {
        "content-type": contentTypeOf(file),
        "cache-control": "public, max-age=31536000, immutable",
      },
    });
    if (response.ok) return;
    if (attempt >= 3) throw new Error(`R2 a refusé ${key} (${response.status})`);
    await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
  }
}

const queue = [...files];
const workers = Array.from({ length: 16 }, async () => {
  for (let file = queue.shift(); file; file = queue.shift()) await upload(file);
});
try {
  await Promise.all(workers);
} catch (error) {
  console.error(`Envoi des fichiers statiques dans R2 impossible : ${error.cause?.message ?? error.message}`);
  process.exit(1);
}

// Vérification : un fichier CSS doit être lisible à l'adresse publique, sinon le site
// s'afficherait sans style. En cas d'échec, la construction s'arrête et l'ancienne version reste en ligne.
const probe = files.find((file) => file.endsWith(".css")) ?? files[0];
const probeUrl = `${assetsUrl}/${encodeKey(keyOf(probe))}`;
const check = await fetch(probeUrl, { method: "HEAD" });
if (!check.ok) {
  console.error(
    `Fichiers envoyés, mais ${probeUrl} répond ${check.status} : vérifier le domaine public du bucket.`,
  );
  process.exit(1);
}
console.log(
  `${files.length} fichiers statiques envoyés dans R2 (${config.bucket}), servis par ${assetsUrl}.`,
);
