import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { DOCUMENT_MAX_BYTES } from "@/config/documents";

/**
 * Préparation d'un fichier importé dans les documents :
 * - le vrai format est lu dans le contenu (jamais seulement dans le nom) ;
 * - un PDF est gardé tel quel (nombre de pages relevé) ;
 * - une photo (JPG, PNG, WEBP, HEIC d'iPhone) est redressée, débarrassée de ses
 *   données cachées (position GPS…) et mise dans un PDF au format A4.
 */

export type DocumentFileErrorCode = "empty" | "too_large" | "unsupported" | "damaged";

export class DocumentFileError extends Error {
  constructor(public code: DocumentFileErrorCode) {
    super(`Fichier refusé : ${code}`);
  }
}

export type PreparedDocument = {
  body: Uint8Array;
  mimeType: "application/pdf";
  /** Nombre de pages ; inconnu pour un PDF chiffré qui demande un mot de passe. */
  pageCount: number | null;
  /** Le fichier envoyé était une photo, convertie en PDF. */
  converted: boolean;
  /** PDF protégé par un mot de passe ou des restrictions. */
  encrypted?: boolean;
};

type Kind = "pdf" | "jpeg" | "png" | "webp" | "heic" | null;

function startsWith(bytes: Uint8Array, signature: number[], offset = 0) {
  return signature.every((value, index) => bytes[offset + index] === value);
}

/** Format réel d'après les premiers octets du fichier. */
export function sniffDocumentKind(bytes: Uint8Array): Kind {
  // « %PDF » peut être précédé de quelques octets (tolérance des lecteurs PDF).
  const head = Buffer.from(bytes.subarray(0, 1024)).toString("latin1");
  if (head.includes("%PDF-")) return "pdf";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return "png";
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8))
    return "webp";
  // Conteneur ISO (ftyp) des photos HEIC/HEIF d'iPhone.
  if (startsWith(bytes, [0x66, 0x74, 0x79, 0x70], 4)) {
    const brand = Buffer.from(bytes.subarray(8, 12)).toString("latin1");
    if (["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"].includes(brand)) return "heic";
  }
  return null;
}

/** Page A4 en points PDF (1/72 de pouce). */
const A4 = { short: 595.28, long: 841.89 };
const MARGIN = 24;

/**
 * Ajoute une photo au PDF. « photo » : posée sur une page A4 avec une marge ;
 * « scan » (page déjà recadrée par le scanner) : la page a la largeur d'un A4
 * et la hauteur de l'image, sans marge.
 */
async function addImagePage(
  pdf: PDFDocument,
  bytes: Uint8Array,
  kind: Exclude<Kind, "pdf" | null>,
  layout: "photo" | "scan",
) {
  let source = Buffer.from(bytes);
  if (kind === "heic") {
    // Les versions précompilées de sharp ne lisent pas le HEIC : conversion préalable en JPEG.
    const { default: convert } = await import("heic-convert");
    source = Buffer.from(await convert({ buffer: new Uint8Array(source), format: "JPEG", quality: 0.9 }));
  }
  // Redressée, limitée à 3000 px (lisible, poids raisonnable), métadonnées retirées, en JPEG.
  const { data, info } = await sharp(source, { limitInputPixels: 80_000_000 })
    .rotate()
    .resize({ width: 3000, height: 3000, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 85, mozjpeg: true })
    .toBuffer({ resolveWithObject: true });
  const image = await pdf.embedJpg(data);
  if (layout === "scan") {
    const width = info.width > info.height ? A4.long : A4.short;
    const height = (width * info.height) / info.width;
    pdf.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
    return;
  }
  const landscape = info.width > info.height;
  const [pageWidth, pageHeight] = landscape ? [A4.long, A4.short] : [A4.short, A4.long];
  const scale = Math.min((pageWidth - MARGIN * 2) / info.width, (pageHeight - MARGIN * 2) / info.height);
  const width = info.width * scale;
  const height = info.height * scale;
  const page = pdf.addPage([pageWidth, pageHeight]);
  page.drawImage(image, { x: (pageWidth - width) / 2, y: (pageHeight - height) / 2, width, height });
}

async function imageToPdf(bytes: Uint8Array, kind: Exclude<Kind, "pdf" | null>): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  await addImagePage(pdf, bytes, kind, "photo");
  return pdf.save();
}

/** Pages du scanner (photos déjà recadrées) réunies dans un seul PDF, dans l'ordre. */
export async function scanPagesToPdf(pages: Uint8Array[], maxPages: number): Promise<PreparedDocument> {
  if (pages.length === 0) throw new DocumentFileError("empty");
  if (pages.length > maxPages) throw new DocumentFileError("too_large");
  const total = pages.reduce((sum, page) => sum + page.length, 0);
  if (total > DOCUMENT_MAX_BYTES) throw new DocumentFileError("too_large");
  const pdf = await PDFDocument.create();
  for (const page of pages) {
    const kind = sniffDocumentKind(page);
    if (!kind || kind === "pdf") throw new DocumentFileError("unsupported");
    try {
      await addImagePage(pdf, page, kind, "scan");
    } catch {
      throw new DocumentFileError("damaged");
    }
  }
  const body = await pdf.save();
  if (body.length > DOCUMENT_MAX_BYTES * 2) throw new DocumentFileError("too_large");
  return { body, mimeType: "application/pdf", pageCount: pages.length, converted: true };
}

export async function prepareDocumentFile(bytes: Uint8Array): Promise<PreparedDocument> {
  if (bytes.length === 0) throw new DocumentFileError("empty");
  if (bytes.length > DOCUMENT_MAX_BYTES) throw new DocumentFileError("too_large");
  const kind = sniffDocumentKind(bytes);
  if (!kind) throw new DocumentFileError("unsupported");
  if (kind === "pdf") {
    try {
      // PDF protégé par un mot de passe : accepté, il reste protégé.
      const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
      return {
        body: bytes,
        mimeType: "application/pdf",
        pageCount: pdf.getPageCount(),
        converted: false,
        encrypted: pdf.isEncrypted,
      };
    } catch {
      // PDF chiffré que la bibliothèque ne sait pas lire (ex. AES-256 avec objets compressés) :
      // accepté tel quel, il reste protégé jusqu'à ce que la protection soit enlevée.
      if (hasEncryptDictionary(bytes))
        return {
          body: bytes,
          mimeType: "application/pdf",
          pageCount: null,
          converted: false,
          encrypted: true,
        };
      throw new DocumentFileError("damaged");
    }
  }
  try {
    const body = await imageToPdf(bytes, kind);
    if (body.length > DOCUMENT_MAX_BYTES * 2) throw new DocumentFileError("too_large");
    return { body, mimeType: "application/pdf", pageCount: 1, converted: true };
  } catch (error) {
    if (error instanceof DocumentFileError) throw error;
    throw new DocumentFileError("damaged");
  }
}

/** Le PDF déclare un chiffrement (entrée /Encrypt de sa table de références). */
export function hasEncryptDictionary(bytes: Uint8Array): boolean {
  // La déclaration est à la fin du fichier (dernière table de références) ou dans l'en-tête linéarisé.
  const tail = Buffer.from(bytes.subarray(Math.max(0, bytes.length - 64 * 1024))).toString("latin1");
  const head = Buffer.from(bytes.subarray(0, 64 * 1024)).toString("latin1");
  return /\/Encrypt\s+\d+\s+\d+\s+R/.test(tail) || /\/Encrypt\s+\d+\s+\d+\s+R/.test(head);
}
