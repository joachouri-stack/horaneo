import type { Metadata } from "sharp";

/**
 * Photos HEIC des iPhone : les versions précompilées de sharp en lisent les informations
 * (format, taille) mais ne savent pas en décoder l'image (codec HEVC non fourni).
 * Elles sont donc d'abord converties en JPEG ; les autres images sont rendues telles quelles.
 * Renvoie null si la conversion échoue (fichier abîmé).
 */
export async function decodableImage(bytes: Uint8Array, metadata: Metadata): Promise<Uint8Array | null> {
  if (metadata.format !== "heif" || metadata.compression !== "hevc") return bytes;
  try {
    const { default: convert } = await import("heic-convert");
    return new Uint8Array(await convert({ buffer: bytes, format: "JPEG", quality: 0.92 }));
  } catch {
    return null;
  }
}
