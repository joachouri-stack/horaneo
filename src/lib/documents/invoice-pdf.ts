import fontkit, { type Font } from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { InvoiceLine } from "@/db/schema";
import { fontBytes, printable } from "./edit";

/**
 * PDF d'une facture ou d'un avoir : en-tête de l'entreprise, cliente, lignes,
 * totaux (HT, TVA par taux, TTC) ou mention de la franchise de TVA, puis les
 * mentions de bas de page. Textes et montants mis en forme par l'appelant.
 */

export type InvoicePdf = {
  title: string;
  /** Lignes sous le titre (numéro, date, facture annulée par un avoir…). */
  meta: string[];
  seller: { name: string; lines: string[] };
  customer: { heading: string; lines: string[] };
  columns: { label: string; quantity: string; unit: string; vat: string | null; total: string };
  lines: { label: string; quantity: string; unit: string; vat: string | null; total: string }[];
  /** Totaux, le dernier en gras (« Total TTC »). */
  totals: [string, string][];
  /** Mentions sous les totaux (franchise de TVA, motif de l'avoir…). */
  notes: string[];
  /** Cadre vide pour la signature de la cliente (devis : « Bon pour accord »), sous les mentions. */
  signature?: { heading: string; lines: string[] };
  /** Logo de l'entreprise (PNG), au-dessus de son nom. */
  logo?: Uint8Array | null;
  footer: string[];
};

type FontPair = { pdf: PDFFont; font: Font };

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 48;
const INK = rgb(0.07, 0.09, 0.18);
const SOFT = rgb(0.36, 0.39, 0.47);
const LINE = rgb(0.86, 0.87, 0.91);
const BAND = rgb(0.95, 0.96, 0.98);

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
    out.push(line);
  }
  return out;
}

export async function buildInvoicePdf(input: InvoicePdf): Promise<Uint8Array> {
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

  let page: PDFPage = pdf.addPage(A4);
  let y = A4[1] - MARGIN;
  const width = A4[0] - MARGIN * 2;
  const newPage = () => {
    page = pdf.addPage(A4);
    y = A4[1] - MARGIN;
  };
  const ensure = (height: number) => {
    if (y - height < MARGIN + 40) newPage();
  };
  const text = (
    value: string,
    x: number,
    options: {
      size?: number;
      font?: FontPair;
      color?: ReturnType<typeof rgb>;
      align?: "left" | "right";
      maxWidth?: number;
    } = {},
  ) => {
    const font = options.font ?? regular;
    const size = options.size ?? 10;
    const clean = printable(value, font.font);
    const shown =
      options.maxWidth && font.pdf.widthOfTextAtSize(clean, size) > options.maxWidth
        ? wrap(clean, font.pdf, size, options.maxWidth)
        : [clean];
    for (const [index, line] of shown.entries()) {
      const lineWidth = font.pdf.widthOfTextAtSize(line, size);
      page.drawText(line, {
        x: options.align === "right" ? x - lineWidth : x,
        y: y - index * (size + 3),
        size,
        font: font.pdf,
        color: options.color ?? INK,
      });
    }
    return shown.length * (size + 3);
  };

  // En-tête : l'entreprise à gauche (logo, nom, coordonnées), le titre et les références à droite.
  const top = y;
  if (input.logo) {
    try {
      const image = await pdf.embedPng(input.logo);
      // Logo tenu dans 150 × 60 points, proportions gardées.
      const scale = Math.min(150 / image.width, 60 / image.height, 1);
      const logoHeight = image.height * scale;
      page.drawImage(image, {
        x: MARGIN,
        y: y - logoHeight + 10,
        width: image.width * scale,
        height: logoHeight,
      });
      y -= logoHeight + 6;
    } catch {
      // Image illisible : la pièce reste émise, sans logo.
    }
  }
  text(input.seller.name, MARGIN, { size: 15, font: bold, maxWidth: width / 2 });
  y -= 22;
  for (const line of input.seller.lines)
    y -= text(line, MARGIN, { size: 9, color: SOFT, maxWidth: width / 2 });
  const leftBottom = y;
  y = top;
  text(input.title, A4[0] - MARGIN, { size: 18, font: bold, align: "right" });
  y -= 24;
  for (const line of input.meta) {
    text(line, A4[0] - MARGIN, { size: 10, align: "right" });
    y -= 14;
  }
  y = Math.min(y, leftBottom) - 22;

  // Cliente, dans un encadré à droite.
  const boxX = MARGIN + width / 2 + 10;
  const boxWidth = width / 2 - 10;
  const customerLines = input.customer.lines.flatMap((line) =>
    wrap(printable(line, regular.font), regular.pdf, 10, boxWidth - 24),
  );
  const boxHeight = 30 + customerLines.length * 13;
  page.drawRectangle({ x: boxX, y: y - boxHeight, width: boxWidth, height: boxHeight, color: BAND });
  const saved = y;
  y -= 18;
  text(input.customer.heading, boxX + 12, { size: 8, font: bold, color: SOFT });
  y -= 14;
  for (const line of customerLines) {
    text(line, boxX + 12, { size: 10 });
    y -= 13;
  }
  y = saved - boxHeight - 28;

  // Tableau des lignes.
  const hasVat = input.columns.vat !== null;
  const cols = {
    label: MARGIN + 8,
    quantity: MARGIN + width * (hasVat ? 0.56 : 0.62),
    unit: MARGIN + width * (hasVat ? 0.72 : 0.8),
    vat: MARGIN + width * 0.84,
    total: MARGIN + width - 8,
  };
  const labelWidth = width * (hasVat ? 0.46 : 0.52);
  const header = () => {
    page.drawRectangle({ x: MARGIN, y: y - 8, width, height: 24, color: BAND });
    y += 0;
    text(input.columns.label, cols.label, { size: 8.5, font: bold, color: SOFT });
    text(input.columns.quantity, cols.quantity, { size: 8.5, font: bold, color: SOFT, align: "right" });
    text(input.columns.unit, cols.unit, { size: 8.5, font: bold, color: SOFT, align: "right" });
    if (hasVat) text(input.columns.vat!, cols.vat, { size: 8.5, font: bold, color: SOFT, align: "right" });
    text(input.columns.total, cols.total, { size: 8.5, font: bold, color: SOFT, align: "right" });
    y -= 26;
  };
  header();
  for (const line of input.lines) {
    const labelLines = wrap(printable(line.label, regular.font), regular.pdf, 10, labelWidth);
    const height = labelLines.length * 13 + 16;
    if (y - height < MARGIN + 40) {
      newPage();
      header();
    }
    const rowTop = y;
    for (const part of labelLines) {
      text(part, cols.label, { size: 10 });
      y -= 13;
    }
    y = rowTop;
    text(line.quantity, cols.quantity, { size: 10, align: "right" });
    text(line.unit, cols.unit, { size: 10, align: "right" });
    if (hasVat && line.vat) text(line.vat, cols.vat, { size: 10, align: "right" });
    text(line.total, cols.total, { size: 10, align: "right" });
    // Trait sous la ligne (sous les jambages du texte), puis ligne suivante.
    const separator = rowTop - (labelLines.length - 1) * 13 - 7;
    page.drawLine({
      start: { x: MARGIN, y: separator },
      end: { x: MARGIN + width, y: separator },
      color: LINE,
      thickness: 0.6,
    });
    y = separator - 16;
  }

  // Totaux, alignés à droite.
  y -= 12;
  ensure(input.totals.length * 18 + 20);
  for (const [index, [label, value]] of input.totals.entries()) {
    const last = index === input.totals.length - 1;
    if (last) {
      page.drawRectangle({
        x: MARGIN + width * 0.55,
        y: y - 7,
        width: width * 0.45,
        height: 24,
        color: BAND,
      });
      y -= 2;
    }
    text(label, MARGIN + width * 0.58, { size: last ? 11 : 10, font: last ? bold : regular });
    text(value, cols.total, { size: last ? 11 : 10, font: last ? bold : regular, align: "right" });
    y -= 18;
  }

  // Mentions.
  y -= 10;
  for (const note of input.notes) {
    const lines = wrap(printable(note, regular.font), regular.pdf, 9.5, width);
    ensure(lines.length * 13);
    for (const line of lines) {
      text(line, MARGIN, { size: 9.5 });
      y -= 13;
    }
    y -= 4;
  }

  // Cadre de signature, à droite : titre, consignes, puis place libre pour signer.
  if (input.signature) {
    const sigWidth = width / 2 - 10;
    const sigX = MARGIN + width - sigWidth;
    const sigLines = input.signature.lines.flatMap((line) =>
      wrap(printable(line, regular.font), regular.pdf, 8.5, sigWidth - 24),
    );
    const sigHeight = 30 + sigLines.length * 12 + 70;
    y -= 12;
    ensure(sigHeight);
    page.drawRectangle({
      x: sigX,
      y: y - sigHeight,
      width: sigWidth,
      height: sigHeight,
      borderColor: LINE,
      borderWidth: 1,
    });
    const sigTop = y;
    y -= 18;
    text(input.signature.heading, sigX + 12, { size: 8, font: bold, color: SOFT });
    y -= 14;
    for (const line of sigLines) {
      text(line, sigX + 12, { size: 8.5, color: SOFT });
      y -= 12;
    }
    y = sigTop - sigHeight - 10;
  }

  // Bas de page : sur chaque page.
  const footerLines = input.footer.flatMap((line) =>
    wrap(printable(line, regular.font), regular.pdf, 7.5, width),
  );
  const pages = pdf.getPages();
  for (const [index, current] of pages.entries()) {
    let footerY = MARGIN - 4 + footerLines.length * 10;
    for (const line of footerLines) {
      const lineWidth = regular.pdf.widthOfTextAtSize(line, 7.5);
      current.drawText(line, {
        x: (A4[0] - lineWidth) / 2,
        y: footerY,
        size: 7.5,
        font: regular.pdf,
        color: SOFT,
      });
      footerY -= 10;
    }
    if (pages.length > 1) {
      const label = `${index + 1} / ${pages.length}`;
      current.drawText(label, {
        x: A4[0] - MARGIN - regular.pdf.widthOfTextAtSize(label, 7.5),
        y: MARGIN - 16,
        size: 7.5,
        font: regular.pdf,
        color: SOFT,
      });
    }
  }
  return pdf.save();
}

/** Totaux d'une facture : TTC, puis HT et TVA par taux (prix saisis TTC). */
export function invoiceTotals(lines: InvoiceLine[]) {
  const byRate = new Map<number, number>();
  let total = 0;
  for (const line of lines) {
    const amount = Math.round(line.unitCents * line.quantity);
    total += amount;
    byRate.set(line.vatRate, (byRate.get(line.vatRate) ?? 0) + amount);
  }
  const rates = [...byRate.entries()]
    .sort(([a], [b]) => b - a)
    .map(([rate, ttc]) => {
      const ht = Math.round((ttc * 10000) / (10000 + rate));
      return { rate, ttc, ht, vat: ttc - ht };
    });
  const vat = rates.reduce((sum, item) => sum + item.vat, 0);
  return { total, vat, ht: total - vat, rates };
}
