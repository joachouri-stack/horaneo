import sharp, { type Metadata } from "sharp";
import { decodableImage } from "@/lib/images/heic";

/**
 * Images posées dans les documents (tampons, signatures, images importées) :
 * format réel contrôlé, orientation du téléphone respectée, données cachées
 * retirées, taille limitée, PNG. Pour un tampon ou une signature
 * photographiés, le fond clair (papier) devient transparent.
 */

export class AssetImageError extends Error {
  constructor(public code: "empty" | "too_large" | "unsupported") {
    super(`Image refusée : ${code}`);
  }
}

export const ASSET_MAX_BYTES = 5 * 1024 * 1024;
const ACCEPTED = new Set(["jpeg", "png", "webp", "heif", "gif", "tiff", "avif"]);

export type PreparedAsset = { body: Uint8Array; width: number; height: number };

export async function prepareAssetImage(
  bytes: Uint8Array,
  options: { removeBackground: boolean; maxSide?: number },
): Promise<PreparedAsset> {
  if (bytes.length === 0) throw new AssetImageError("empty");
  if (bytes.length > ASSET_MAX_BYTES) throw new AssetImageError("too_large");
  let metadata: Metadata;
  try {
    metadata = await sharp(bytes).metadata();
  } catch {
    throw new AssetImageError("unsupported");
  }
  if (!metadata.format || !ACCEPTED.has(metadata.format)) throw new AssetImageError("unsupported");
  // 800 px : net à l'impression pour un tampon ou une signature de quelques centimètres.
  const maxSide = options.maxSide ?? 800;
  const source = await decodableImage(bytes, metadata);
  if (!source) throw new AssetImageError("unsupported");
  const { data, info } = await sharp(source, { limitInputPixels: 50_000_000 })
    .rotate()
    .resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (options.removeBackground) {
    // Papier clair → transparent, progressivement (bords de l'encre adoucis).
    for (let i = 0; i < data.length; i += 4) {
      const light = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const alpha = light >= 215 ? 0 : light <= 150 ? 255 : Math.round(((215 - light) / 65) * 255);
      data[i + 3] = Math.min(data[i + 3], alpha);
      // Pixel invisible : couleur neutre (le PNG se compresse bien mieux).
      if (data[i + 3] === 0) data[i] = data[i + 1] = data[i + 2] = 255;
    }
  }
  const body = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    // Palette de couleurs : léger, sans perte visible pour un tampon ou une signature.
    .png({ compressionLevel: 9, palette: true, quality: 90, effort: 8 })
    .toBuffer();
  return { body: new Uint8Array(body), width: info.width, height: info.height };
}
