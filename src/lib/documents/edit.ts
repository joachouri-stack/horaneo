import path from "node:path";
import { readFile } from "node:fs/promises";
import fontkit, { type Font } from "@pdf-lib/fontkit";
import { degrees, PDFDocument, rgb, type PDFFont } from "pdf-lib";
import { z } from "zod";

/**
 * « Modifier » un PDF : la page d'origine n'est jamais réécrite. Une
 * modification pose un cache blanc sur l'ancien texte et écrit le nouveau
 * par-dessus, avec une police complète (DejaVu Sans : accents, €, espaces
 * insécables, cyrillique…), réduite aux lettres utilisées. Coordonnées en points PDF, origine en bas à
 * gauche de la page (ligne de base pour le texte).
 */

const number = z.number().finite();
const rect = z.object({
  x: number,
  y: number,
  width: number.min(0).max(5000),
  height: number.min(0).max(5000),
});

export const documentEditInput = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("text"),
    page: z.number().int().min(1).max(5000),
    x: number,
    y: number,
    text: z.string().max(2000),
    fontSize: number.min(4).max(144),
    bold: z.boolean().default(false),
    color: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .default("#111111"),
    /** Ancien texte à cacher (cache blanc). */
    cover: rect.nullable().default(null),
  }),
  z.object({ kind: z.literal("cover"), page: z.number().int().min(1).max(5000), ...rect.shape }),
  z.object({
    kind: z.literal("image"),
    page: z.number().int().min(1).max(5000),
    ...rect.shape,
    /** « stamp:<id> », « signature:<id> » (enregistrés) ou « upload » (image envoyée avec la modification). */
    ref: z.string().regex(/^((stamp|signature):[0-9a-f-]{36}|upload)$/i),
    /** Image envoyée (base64), pour « upload » seulement. */
    data: z.string().max(7_000_000).optional(),
  }),
]);
export const documentEditsInput = z.array(documentEditInput).min(1).max(500);
export type DocumentEdit = z.infer<typeof documentEditInput>;
export type ImageEdit = Extract<DocumentEdit, { kind: "image" }>;
/** Fichier (PNG ou JPEG) d'une image posée ; fourni par le module (droits vérifiés). */
export type ImageResolver = (edit: ImageEdit) => Promise<Uint8Array>;

export class DocumentEditError extends Error {
  constructor(public code: "protected" | "damaged" | "page") {
    super(`Modification impossible : ${code}`);
  }
}

const FONT_FILES = {
  regular: "node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf",
  bold: "node_modules/dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf",
} as const;
const fontCache = new Map<string, Buffer>();

export async function fontBytes(weight: keyof typeof FONT_FILES) {
  let bytes = fontCache.get(weight);
  if (!bytes) {
    bytes = await readFile(path.join(process.cwd(), FONT_FILES[weight]));
    fontCache.set(weight, bytes);
  }
  return bytes;
}

/** Caractères absents de la police remplacés (jamais de carré vide dans le PDF). */
export function printable(text: string, font: Font): string {
  return Array.from(text.replace(/\r\n?/g, "\n"))
    .map((char) => {
      if (char === "\n") return char;
      const code = char.codePointAt(0)!;
      if (font.hasGlyphForCodePoint(code)) return char;
      if (code === 0x202f || code === 0x2007) return font.hasGlyphForCodePoint(0xa0) ? " " : " ";
      if (code === 0x09) return "    ";
      return "?";
    })
    .join("");
}

function hexColor(value: string) {
  const n = Number.parseInt(value.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** Applique les modifications ; renvoie le nouveau PDF. */
export async function applyDocumentEdits(
  source: Uint8Array,
  rawEdits: unknown,
  resolveImage: ImageResolver = async () => {
    throw new DocumentEditError("damaged");
  },
): Promise<Uint8Array> {
  const edits = documentEditsInput.parse(rawEdits);
  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(source, { updateMetadata: false });
  } catch (error) {
    if (error instanceof Error && /encrypt/i.test(error.message)) throw new DocumentEditError("protected");
    throw new DocumentEditError("damaged");
  }
  pdf.registerFontkit(fontkit);
  const pages = pdf.getPages();
  const embedded = new Map<string, { pdfFont: PDFFont; font: Font }>();
  const fontFor = async (bold: boolean) => {
    const key = bold ? "bold" : "regular";
    let found = embedded.get(key);
    if (!found) {
      const bytes = await fontBytes(key);
      found = { pdfFont: await pdf.embedFont(bytes, { subset: true }), font: fontkit.create(bytes) };
      embedded.set(key, found);
    }
    return found;
  };
  const white = rgb(1, 1, 1);
  for (const edit of edits) {
    const page = pages[edit.page - 1];
    if (!page) throw new DocumentEditError("page");
    const rotation = page.getRotation().angle % 360;
    if (edit.kind === "cover") {
      page.drawRectangle({ x: edit.x, y: edit.y, width: edit.width, height: edit.height, color: white });
      continue;
    }
    if (edit.kind === "image") {
      const bytes = await resolveImage(edit);
      const isPng = bytes[0] === 0x89 && bytes[1] === 0x50;
      const image = isPng ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
      // Page tournée : l'image suit la rotation pour rester droite à l'écran.
      const turn = ((rotation % 360) + 360) % 360;
      const box =
        turn === 90
          ? { x: edit.x + edit.width, y: edit.y, width: edit.height, height: edit.width }
          : turn === 180
            ? { x: edit.x + edit.width, y: edit.y + edit.height, width: edit.width, height: edit.height }
            : turn === 270
              ? { x: edit.x, y: edit.y + edit.height, width: edit.height, height: edit.width }
              : { x: edit.x, y: edit.y, width: edit.width, height: edit.height };
      page.drawImage(image, { ...box, rotate: degrees(turn) });
      continue;
    }
    if (edit.cover) page.drawRectangle({ ...edit.cover, color: white });
    const { pdfFont, font } = await fontFor(edit.bold);
    const lines = printable(edit.text, font).split("\n");
    const lineHeight = edit.fontSize * 1.2;
    // Page tournée (/Rotate) : le texte suit la rotation pour rester droit à l'écran.
    const angle = ((rotation % 360) + 360) % 360;
    lines.forEach((line, index) => {
      const offset = index * lineHeight;
      const position =
        angle === 90
          ? { x: edit.x + offset, y: edit.y }
          : angle === 180
            ? { x: edit.x, y: edit.y + offset }
            : angle === 270
              ? { x: edit.x - offset, y: edit.y }
              : { x: edit.x, y: edit.y - offset };
      page.drawText(line, {
        ...position,
        size: edit.fontSize,
        font: pdfFont,
        color: hexColor(edit.color),
        rotate: degrees(angle),
      });
    });
  }
  return pdf.save();
}
