import fontkit, { type Font } from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { fontBytes, printable } from "./edit";

/**
 * Version signée d'un document : les signatures sont posées à leur
 * emplacement (avec le nom et la date en dessous), puis un certificat est
 * ajouté à la fin (piste d'audit : qui, quand, d'où, empreinte du document).
 * Les textes viennent de l'appelant (traductions).
 */

export type SignedField = {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Image PNG de la signature. */
  image: Uint8Array;
  /** Ligne sous la signature (« Signé par … le … »). */
  caption: string;
};

export type Certificate = {
  title: string;
  intro: string;
  /** Lignes « libellé : valeur » du document (titre, empreinte, demande…). */
  details: [string, string][];
  signersTitle: string;
  /** Un bloc par personne : nom, puis lignes « libellé : valeur ». */
  signers: { heading: string; lines: [string, string][] }[];
  eventsTitle: string;
  events: string[];
  footer: string;
};

type Fonts = { regular: { pdf: PDFFont; font: Font }; bold: { pdf: PDFFont; font: Font } };

/** Texte coupé en lignes qui tiennent dans la largeur donnée. */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width || !line) line = next;
      else {
        lines.push(line);
        line = word;
      }
    }
    // Mot plus long que la ligne (empreinte) : coupé par morceaux.
    while (font.widthOfTextAtSize(line, size) > width && line.length > 1) {
      let cut = line.length - 1;
      while (cut > 1 && font.widthOfTextAtSize(line.slice(0, cut), size) > width) cut -= 1;
      lines.push(line.slice(0, cut));
      line = line.slice(cut);
    }
    lines.push(line);
  }
  return lines;
}

export async function buildSignedPdf(source: Uint8Array, fields: SignedField[], certificate: Certificate) {
  const pdf = await PDFDocument.load(source, { updateMetadata: false });
  pdf.registerFontkit(fontkit);
  const load = async (weight: "regular" | "bold") => {
    const bytes = await fontBytes(weight);
    return { pdf: await pdf.embedFont(bytes, { subset: true }), font: fontkit.create(bytes) };
  };
  const fonts: Fonts = { regular: await load("regular"), bold: await load("bold") };
  const pages = pdf.getPages();
  const grey = rgb(0.35, 0.38, 0.45);

  for (const field of fields) {
    const page = pages[field.page - 1] ?? pages[pages.length - 1];
    const image = await pdf.embedPng(field.image);
    // L'image garde ses proportions dans l'emplacement prévu.
    const scale = Math.min(field.width / image.width, field.height / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    page.drawImage(image, {
      x: field.x + (field.width - width) / 2,
      y: field.y + (field.height - height) / 2,
      width,
      height,
    });
    const caption = printable(field.caption, fonts.regular.font);
    const size = 6.5;
    const lines = wrap(caption, fonts.regular.pdf, size, Math.max(field.width, 120));
    lines.forEach((line, index) =>
      page.drawText(line, {
        x: field.x,
        y: field.y - 8 - index * (size + 1.5),
        size,
        font: fonts.regular.pdf,
        color: grey,
      }),
    );
  }

  // Certificat : une ou plusieurs pages A4 ajoutées à la fin.
  const margin = 50;
  const width = 595.28 - margin * 2;
  let page: PDFPage = pdf.addPage([595.28, 841.89]);
  let y = 841.89 - margin;
  const ensure = (space: number) => {
    if (y - space < margin) {
      page = pdf.addPage([595.28, 841.89]);
      y = 841.89 - margin;
    }
  };
  const write = (
    text: string,
    options: { size: number; bold?: boolean; color?: ReturnType<typeof rgb>; gap?: number },
  ) => {
    const font = options.bold ? fonts.bold : fonts.regular;
    for (const line of wrap(printable(text, font.font), font.pdf, options.size, width)) {
      ensure(options.size + 4);
      page.drawText(line, {
        x: margin,
        y: y - options.size,
        size: options.size,
        font: font.pdf,
        color: options.color,
      });
      y -= options.size + 4;
    }
    y -= options.gap ?? 0;
  };
  const row = ([label, value]: [string, string]) => write(`${label} : ${value}`, { size: 9.5 });

  write(certificate.title, { size: 18, bold: true, gap: 6 });
  write(certificate.intro, { size: 10, color: grey, gap: 10 });
  certificate.details.forEach(row);
  y -= 12;
  write(certificate.signersTitle, { size: 13, bold: true, gap: 4 });
  for (const signer of certificate.signers) {
    ensure(60);
    write(signer.heading, { size: 11, bold: true });
    signer.lines.forEach(row);
    y -= 8;
  }
  write(certificate.eventsTitle, { size: 13, bold: true, gap: 4 });
  certificate.events.forEach((event) => write(event, { size: 9 }));
  y -= 12;
  write(certificate.footer, { size: 8.5, color: grey });
  return { body: await pdf.save(), pageCount: pdf.getPageCount() };
}
