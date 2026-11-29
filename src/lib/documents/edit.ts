import path from "node:path";
import { readFile } from "node:fs/promises";
import fontkit, { type Font } from "@pdf-lib/fontkit";
import {
  beginText,
  degrees,
  endText,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
  type PDFPage,
  type PDFRef,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setFillingRgbColor,
  setFontAndSize,
  setTextMatrix,
  StandardFonts,
  type PDFFont,
} from "pdf-lib";
import { z } from "zod";
import { familyOf } from "./font-names";
import { DocumentFonts, type FontRun } from "./pdf-fonts";
import { systemFont } from "./system-fonts";

/**
 * « Modifier » un PDF : la page d'origine n'est jamais réécrite. Une
 * modification pose un cache (de la couleur du fond) sur l'ancien texte et
 * écrit le nouveau par-dessus, avec la police du texte d'origine :
 * 1. la police incluse dans le PDF elle-même, si elle a toutes les lettres
 *    du nouveau texte (rendu identique au reste du document) ;
 * 2. sinon la même police installée sur le serveur (ou une police de mêmes
 *    dimensions : Carlito pour Calibri, Liberation pour Arial…) ;
 * 3. sinon une police standard des PDF de la même famille (Helvetica, Times,
 *    Courier), et DejaVu pour les lettres rares (cyrillique…).
 * Coordonnées en points PDF, origine en bas à gauche de la page (ligne de
 * base pour le texte).
 */

const number = z.number().finite();
const hex = z.string().regex(/^#[0-9a-f]{6}$/i);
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
    /** Nom de la police du texte remplacé dans le PDF (« ABCDEF+Calibri-Bold »), null pour un texte ajouté. */
    fontRef: z.string().max(200).nullable().default(null),
    bold: z.boolean().default(false),
    italic: z.boolean().default(false),
    color: hex.default("#111111"),
    /** Ancien texte à cacher, avec la couleur du fond. */
    cover: rect.nullable().default(null),
    coverColor: hex.default("#ffffff"),
  }),
  z.object({
    kind: z.literal("cover"),
    page: z.number().int().min(1).max(5000),
    ...rect.shape,
    color: hex.default("#ffffff"),
  }),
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
  const documentFonts = new DocumentFonts(pdf);
  const systemFonts = new Map<string, { pdfFont: PDFFont; font: Font } | null>();
  /** Police complète installée sur le serveur, si elle sait écrire tout le texte. */
  const fullFont = async (name: string, style: FontStyle, text: string) => {
    const key = `${familyOf(name)}|${style.bold}|${style.italic}`;
    if (!systemFonts.has(key)) {
      const bytes = await systemFont(familyOf(name), style);
      systemFonts.set(
        key,
        bytes
          ? {
              pdfFont: await pdf.embedFont(bytes, { features: { liga: false, clig: false, dlig: false } }),
              font: fontkit.create(bytes),
            }
          : null,
      );
    }
    const found = systemFonts.get(key);
    if (!found) return null;
    const missing = Array.from(text).some(
      (char) => char !== "\n" && !found.font.hasGlyphForCodePoint(char.codePointAt(0)!),
    );
    return missing ? null : found.pdfFont;
  };
  /** Nom de clé d'une police du document dans les ressources de la page. */
  const fontKeys = new Map<string, PDFName>();
  const fontKey = (page: PDFPage, index: number, ref: PDFRef) => {
    const key = `${index}:${ref.toString()}`;
    let name = fontKeys.get(key);
    if (!name) {
      name = page.node.newFontDictionary("SirFont", ref);
      fontKeys.set(key, name);
    }
    return name;
  };
  for (const edit of edits) {
    const page = pages[edit.page - 1];
    if (!page) throw new DocumentEditError("page");
    const rotation = page.getRotation().angle % 360;
    if (edit.kind === "cover") {
      page.drawRectangle({
        x: edit.x,
        y: edit.y,
        width: edit.width,
        height: edit.height,
        color: hexColor(edit.color),
      });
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
    if (edit.cover) page.drawRectangle({ ...edit.cover, color: hexColor(edit.coverColor) });
    // Espaces fines et tabulations : remplacées avant le choix de la police.
    const text = edit.text.replace(/[\u202f\u2007]/g, "\u00a0").replace(/\t/g, "    ");
    const style: FontStyle = { font: edit.font, bold: edit.bold, italic: edit.italic };
    const lines = text.replace(/\r\n?/g, "\n").split("\n");
    const lineHeight = edit.fontSize * 1.2;
    // Page tournée (/Rotate) : le texte suit la rotation pour rester droit à l'écran.
    const angle = ((rotation % 360) + 360) % 360;
    const positionOf = (index: number) => {
      const offset = index * lineHeight;
      return angle === 90
        ? { x: edit.x + offset, y: edit.y }
        : angle === 180
          ? { x: edit.x, y: edit.y + offset }
          : angle === 270
            ? { x: edit.x - offset, y: edit.y }
            : { x: edit.x, y: edit.y - offset };
    };
    const color = hexColor(edit.color);

    // 1. La police du PDF elle-même (ou sa variante grasse / italique présente dans le document).
    const own = edit.fontRef ? documentFonts.sibling(edit.fontRef, style) : null;
    const encoded = own ? lines.map((line) => documentFonts.encode(own, line)) : null;
    if (encoded && encoded.every((runs): runs is FontRun[] => runs !== null)) {
      const radians = (angle * Math.PI) / 180;
      const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
      encoded.forEach((runs, index) => {
        const first = runs.find((run) => run.kind === "text");
        if (!first) return;
        const { x, y } = positionOf(index);
        const operators: PDFOperator[] = [
          pushGraphicsState(),
          beginText(),
          setFillingRgbColor(color.red, color.green, color.blue),
          setTextMatrix(cos, sin, -sin, cos, x, y),
          setFontAndSize(fontKey(page, edit.page, first.ref), edit.fontSize),
        ];
        let current = first.ref;
        for (const run of runs) {
          if (run.kind === "gap") {
            operators.push(
              PDFOperator.of(PDFOperatorNames.ShowTextAdjusted, [
                pdf.context.obj([PDFNumber.of(-run.width * 1000)]),
              ]),
            );
            continue;
          }
          if (run.ref !== current) {
            operators.push(setFontAndSize(fontKey(page, edit.page, run.ref), edit.fontSize));
            current = run.ref;
          }
          operators.push(PDFOperator.of(PDFOperatorNames.ShowText, [PDFHexString.of(run.hex)]));
        }
        operators.push(endText(), popGraphicsState());
        page.pushOperators(...operators);
      });
      continue;
    }

    // 2. La même police complète (serveur), 3. sinon la police standard de la même famille.
    const full = edit.fontRef ? await fullFont(edit.fontRef, style, lines.join("\n")) : null;
    const { pdfFont, clean } = full
      ? { pdfFont: full, clean: lines.join("\n") }
      : await fontFor(style, lines.join("\n"));
    clean.split("\n").forEach((line, index) => {
      page.drawText(line, {
        ...positionOf(index),
        size: edit.fontSize,
        font: pdfFont,
        color,
        rotate: degrees(angle),
      });
    });
  }
  return pdf.save();
}
