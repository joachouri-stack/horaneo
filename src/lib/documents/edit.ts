import path from "node:path";
import { readFile } from "node:fs/promises";
import fontkit, { type Font } from "@pdf-lib/fontkit";
import { degrees, PDFDocument, rgb, StandardFonts, type PDFFont } from "pdf-lib";
import { z } from "zod";

/**
 * « Modifier » un PDF : la page d'origine n'est jamais réécrite. Une
 * modification pose un cache blanc sur l'ancien texte et écrit le nouveau
 * par-dessus, dans la famille de police du texte d'origine : sans
 * empattements (Helvetica, comme Arial), avec empattements (Times) ou à
 * chasse fixe (Courier), en gras ou en italique. Ce sont les polices
 * standard des PDF ; un caractère qu'elles n'ont pas (cyrillique…) fait
 * passer la ligne en DejaVu de la même famille. Coordonnées en points PDF,
 * origine en bas à gauche de la page (ligne de base pour le texte).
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
    /** Famille du texte d'origine : sans empattements, avec empattements, chasse fixe. */
    font: z.enum(["sans", "serif", "mono"]).default("sans"),
    bold: z.boolean().default(false),
    italic: z.boolean().default(false),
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

const FONT_DIR = "node_modules/dejavu-fonts-ttf/ttf";
const FONT_FILES = {
  regular: "DejaVuSans.ttf",
  bold: "DejaVuSans-Bold.ttf",
  "sans-italic": "DejaVuSans-Oblique.ttf",
  "sans-bold-italic": "DejaVuSans-BoldOblique.ttf",
  serif: "DejaVuSerif.ttf",
  "serif-bold": "DejaVuSerif-Bold.ttf",
  "serif-italic": "DejaVuSerif-Italic.ttf",
  "serif-bold-italic": "DejaVuSerif-BoldItalic.ttf",
  mono: "DejaVuSansMono.ttf",
  "mono-bold": "DejaVuSansMono-Bold.ttf",
  "mono-italic": "DejaVuSansMono-Oblique.ttf",
  "mono-bold-italic": "DejaVuSansMono-BoldOblique.ttf",
} as const;
type FontFile = keyof typeof FONT_FILES;
const fontCache = new Map<string, Buffer>();

export async function fontBytes(weight: FontFile) {
  let bytes = fontCache.get(weight);
  if (!bytes) {
    bytes = await readFile(path.join(process.cwd(), FONT_DIR, FONT_FILES[weight]));
    fontCache.set(weight, bytes);
  }
  return bytes;
}

export type FontStyle = { font: "sans" | "serif" | "mono"; bold: boolean; italic: boolean };

/** Police standard des PDF (rendue partout sans être incluse) pour une famille et un style. */
const STANDARD: Record<FontStyle["font"], [StandardFonts, StandardFonts, StandardFonts, StandardFonts]> = {
  // Ordre : normal, gras, italique, gras italique.
  sans: [
    StandardFonts.Helvetica,
    StandardFonts.HelveticaBold,
    StandardFonts.HelveticaOblique,
    StandardFonts.HelveticaBoldOblique,
  ],
  serif: [
    StandardFonts.TimesRoman,
    StandardFonts.TimesRomanBold,
    StandardFonts.TimesRomanItalic,
    StandardFonts.TimesRomanBoldItalic,
  ],
  mono: [
    StandardFonts.Courier,
    StandardFonts.CourierBold,
    StandardFonts.CourierOblique,
    StandardFonts.CourierBoldOblique,
  ],
};

/** Fichier DejaVu de la même famille et du même style (repli pour les caractères rares). */
function dejaVuFile(style: FontStyle): FontFile {
  const suffix = `${style.bold ? "-bold" : ""}${style.italic ? "-italic" : ""}`;
  if (style.font === "sans")
    return suffix === "" ? "regular" : suffix === "-bold" ? "bold" : (`sans${suffix}` as FontFile);
  return `${style.font}${suffix}` as FontFile;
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
  const embedded = new Map<string, PDFFont>();
  const fallbacks = new Map<string, { pdfFont: PDFFont; font: Font }>();
  /** Police standard du style demandé, si elle sait écrire toute la ligne ; sinon DejaVu. */
  const fontFor = async (style: FontStyle, text: string) => {
    const name = STANDARD[style.font][(style.bold ? 1 : 0) + (style.italic ? 2 : 0)];
    let standard = embedded.get(name);
    if (!standard) {
      standard = await pdf.embedFont(name);
      embedded.set(name, standard);
    }
    try {
      standard.encodeText(text.replace(/\n/g, ""));
      return { pdfFont: standard, clean: text.replace(/\r\n?/g, "\n") };
    } catch {
      const file = dejaVuFile(style);
      let found = fallbacks.get(file);
      if (!found) {
        const bytes = await fontBytes(file);
        found = { pdfFont: await pdf.embedFont(bytes, { subset: true }), font: fontkit.create(bytes) };
        fallbacks.set(file, found);
      }
      return { pdfFont: found.pdfFont, clean: printable(text, found.font) };
    }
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
    // Espaces fines et tabulations : remplacées avant le choix de la police.
    const text = edit.text.replace(/[\u202f\u2007]/g, "\u00a0").replace(/\t/g, "    ");
    const { pdfFont, clean } = await fontFor({ font: edit.font, bold: edit.bold, italic: edit.italic }, text);
    const lines = clean.split("\n");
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
