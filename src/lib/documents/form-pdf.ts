import fontkit, { type Font } from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { fontBytes, printable } from "./edit";

/**
 * PDF d'un formulaire rempli : en-tête (entreprise, titre, cliente, date),
 * texte d'introduction, questions et réponses, signature, puis la piste
 * d'audit (date, adresse IP, appareil). Textes mis en forme par l'appelant.
 */

export type FormPdf = {
  business: string;
  title: string;
  /** Lignes sous le titre (cliente, rendez-vous, date). */
  meta: string[];
  intro: string;
  answers: { label: string; value: string }[];
  signature: { heading: string; image: Uint8Array; caption: string } | null;
  audit: { heading: string; lines: string[] };
};

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 50;
const INK = rgb(0.07, 0.09, 0.18);
const SOFT = rgb(0.36, 0.39, 0.47);
const LINE = rgb(0.86, 0.87, 0.91);

type FontPair = { pdf: PDFFont; font: Font };

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width || !line) line = next;
      else {
        out.push(line);
        line = word;
      }
    }
    while (font.widthOfTextAtSize(line, size) > width && line.length > 1) {
      let cut = line.length - 1;
      while (cut > 1 && font.widthOfTextAtSize(line.slice(0, cut), size) > width) cut -= 1;
      out.push(line.slice(0, cut));
      line = line.slice(cut);
    }
    out.push(line);
  }
  return out;
}

export async function buildFormPdf(input: FormPdf): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const load = async (weight: "regular" | "bold"): Promise<FontPair> => {
    const bytes = await fontBytes(weight);
    return { pdf: await pdf.embedFont(bytes, { subset: true }), font: fontkit.create(bytes) };
  };
  const regular = await load("regular");
  const bold = await load("bold");
  pdf.setTitle(input.title);
  pdf.setProducer("");
  pdf.setCreator("");
  const width = A4[0] - MARGIN * 2;
  let page: PDFPage = pdf.addPage(A4);
  let y = A4[1] - MARGIN;
  const ensure = (height: number) => {
    if (y - height < MARGIN) {
      page = pdf.addPage(A4);
      y = A4[1] - MARGIN;
    }
  };
  const paragraph = (
    text: string,
    options: { size?: number; font?: FontPair; color?: ReturnType<typeof rgb>; after?: number } = {},
  ) => {
    const font = options.font ?? regular;
    const size = options.size ?? 10.5;
    for (const line of wrap(printable(text, font.font), font.pdf, size, width)) {
      ensure(size + 4);
      page.drawText(line, { x: MARGIN, y: y - size, size, font: font.pdf, color: options.color ?? INK });
      y -= size + 4;
    }
    y -= options.after ?? 0;
  };

  paragraph(input.business.toUpperCase(), { size: 9, font: bold, color: SOFT, after: 6 });
  paragraph(input.title, { size: 18, font: bold, after: 6 });
  for (const line of input.meta) paragraph(line, { size: 10, color: SOFT });
  y -= 12;
  if (input.intro.trim()) paragraph(input.intro, { size: 10.5, after: 12 });

  for (const answer of input.answers) {
    ensure(40);
    page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + width, y }, color: LINE, thickness: 0.6 });
    y -= 10;
    paragraph(answer.label, { size: 9.5, font: bold, color: SOFT, after: 2 });
    paragraph(answer.value, { size: 11, after: 8 });
  }

  if (input.signature) {
    const image = await pdf.embedPng(input.signature.image);
    const scale = Math.min(200 / image.width, 70 / image.height, 1);
    ensure(120);
    y -= 8;
    paragraph(input.signature.heading, { size: 9.5, font: bold, color: SOFT, after: 4 });
    page.drawImage(image, {
      x: MARGIN,
      y: y - image.height * scale,
      width: image.width * scale,
      height: image.height * scale,
    });
    y -= image.height * scale + 6;
    paragraph(input.signature.caption, { size: 9, color: SOFT });
  }

  y -= 16;
  ensure(30 + input.audit.lines.length * 12);
  page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + width, y }, color: LINE, thickness: 0.6 });
  y -= 10;
  paragraph(input.audit.heading, { size: 8.5, font: bold, color: SOFT, after: 2 });
  for (const line of input.audit.lines) paragraph(line, { size: 8.5, color: SOFT });
  return pdf.save();
}
