import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  type PDFDocument,
} from "pdf-lib";
import { siblingName, withoutSubset, type FontStyleName } from "./font-names";

/**
 * Polices déjà présentes dans un PDF, réutilisées pour écrire un texte
 * modifié exactement comme le reste du document : on écrit les codes de la
 * police d'origine (retrouvés grâce à sa table « ToUnicode »), sans
 * l'inclure une deuxième fois. Une police incluse ne contient souvent que
 * les lettres déjà utilisées : les sous-ensembles d'une même police
 * (« ABCDEF+Calibri », « GHIJKL+Calibri ») sont réunis, et si une lettre
 * manque partout, l'appelant passe à une police de remplacement.
 */

type Codec = {
  ref: PDFRef;
  name: string;
  /** Octets par code (2 pour une police composite « Identity-H »). */
  bytes: 1 | 2;
  /** Texte → code (plus longue suite d'abord : ligatures « fi », « ti »). */
  codes: Map<string, number>;
  longest: number;
  /** Chasse d'un code, en fraction de la taille du texte. */
  width: (code: number) => number;
};

/** Morceau de ligne écrit avec une police du document, ou un blanc sans glyphe. */
export type FontRun =
  { kind: "text"; ref: PDFRef; hex: string; width: number; bytes: 1 | 2 } | { kind: "gap"; width: number };

const hexToText = (hex: string) => {
  const units: number[] = [];
  for (let index = 0; index + 4 <= hex.length; index += 4)
    units.push(Number.parseInt(hex.slice(index, index + 4), 16));
  if (hex.length === 2) units.push(Number.parseInt(hex, 16));
  return String.fromCharCode(...units);
};

/** Table « ToUnicode » lue à l'envers : texte → code. */
export function parseToUnicode(cmap: string): Map<string, number> {
  const map = new Map<string, number>();
  const add = (text: string, code: number) => {
    if (text && !map.has(text)) map.set(text, code);
  };
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g))
      add(hexToText(pair[2]), Number.parseInt(pair[1], 16));
  }
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const range of block[1].matchAll(
      /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]*)>|\[([^\]]*)\])/g,
    )) {
      const low = Number.parseInt(range[1], 16);
      const high = Math.min(Number.parseInt(range[2], 16), low + 0xffff);
      if (range[3] !== undefined) {
        const start = hexToText(range[3]);
        if (!start) continue;
        const head = start.slice(0, -1);
        const last = start.charCodeAt(start.length - 1);
        for (let code = low; code <= high; code += 1)
          add(head + String.fromCharCode(last + code - low), code);
      } else {
        const targets = [...range[4].matchAll(/<([0-9a-fA-F]*)>/g)];
        targets.forEach((target, index) => {
          if (low + index <= high) add(hexToText(target[1]), low + index);
        });
      }
    }
  }
  return map;
}

const numberAt = (array: PDFArray | undefined, index: number) => {
  const value = array?.get(index);
  return value instanceof PDFNumber ? value.asNumber() : undefined;
};

function streamText(stream: unknown): string | null {
  try {
    if (stream instanceof PDFRawStream)
      return new TextDecoder("latin1").decode(decodePDFRawStream(stream).decode());
    if (stream instanceof PDFStream) return new TextDecoder("latin1").decode(stream.getContents());
  } catch {
    return null;
  }
  return null;
}

/** Lit une police du document ; null si on ne sait pas écrire avec (pas de table ToUnicode…). */
function readCodec(ref: PDFRef, dict: PDFDict): Codec | null {
  const baseFont = dict.lookupMaybe(PDFName.of("BaseFont"), PDFName)?.decodeText();
  const subtype = dict.lookupMaybe(PDFName.of("Subtype"), PDFName)?.decodeText();
  if (!baseFont || !subtype) return null;
  const toUnicode = streamText(dict.lookup(PDFName.of("ToUnicode")));
  if (!toUnicode) return null;
  const codes = parseToUnicode(toUnicode);
  if (codes.size === 0) return null;
  const longest = Math.max(...[...codes.keys()].map((key) => key.length));

  if (subtype === "Type0") {
    const encoding = dict.lookupMaybe(PDFName.of("Encoding"), PDFName)?.decodeText();
    if (encoding !== "Identity-H") return null;
    const descendant = dict.lookupMaybe(PDFName.of("DescendantFonts"), PDFArray)?.lookup(0, PDFDict);
    if (!descendant) return null;
    const fallback = descendant.lookupMaybe(PDFName.of("DW"), PDFNumber)?.asNumber() ?? 1000;
    const widths = new Map<number, number>();
    const w = descendant.lookupMaybe(PDFName.of("W"), PDFArray);
    if (w) {
      let index = 0;
      while (index < w.size()) {
        const first = w.lookup(index);
        const next = w.lookup(index + 1);
        if (!(first instanceof PDFNumber)) break;
        if (next instanceof PDFArray) {
          for (let offset = 0; offset < next.size(); offset += 1) {
            const value = next.lookup(offset);
            if (value instanceof PDFNumber) widths.set(first.asNumber() + offset, value.asNumber());
          }
          index += 2;
        } else {
          const last = next instanceof PDFNumber ? next.asNumber() : first.asNumber();
          const value = w.lookup(index + 2);
          const width = value instanceof PDFNumber ? value.asNumber() : fallback;
          for (let code = first.asNumber(); code <= Math.min(last, first.asNumber() + 0xffff); code += 1)
            widths.set(code, width);
          index += 3;
        }
      }
    }
    return {
      ref,
      name: baseFont,
      bytes: 2,
      codes,
      longest,
      width: (code) => (widths.get(code) ?? fallback) / 1000,
    };
  }

  if (subtype !== "TrueType" && subtype !== "Type1" && subtype !== "MMType1" && subtype !== "Type3")
    return null;
  // Codes sur un octet : on ne garde que ceux-là.
  for (const [text, code] of codes) if (code > 255) codes.delete(text);
  const firstChar = dict.lookupMaybe(PDFName.of("FirstChar"), PDFNumber)?.asNumber() ?? 0;
  const widths = dict.lookupMaybe(PDFName.of("Widths"), PDFArray);
  const missing =
    dict
      .lookupMaybe(PDFName.of("FontDescriptor"), PDFDict)
      ?.lookupMaybe(PDFName.of("MissingWidth"), PDFNumber)
      ?.asNumber() ?? 0;
  // Type3 : chasses dans l'espace des glyphes (FontMatrix), pas en millièmes.
  const unit =
    subtype === "Type3"
      ? (numberAt(dict.lookupMaybe(PDFName.of("FontMatrix"), PDFArray), 0) ?? 0.001)
      : 0.001;
  return {
    ref,
    name: baseFont,
    bytes: 1,
    codes,
    longest,
    width: (code) => {
      const value = widths?.lookup(code - firstChar);
      return (value instanceof PDFNumber ? value.asNumber() : missing) * unit;
    },
  };
}

/** Toutes les polices du document qu'on sait réutiliser, rangées par nom. */
export class DocumentFonts {
  private readonly byName = new Map<string, Codec[]>();

  constructor(pdf: PDFDocument) {
    for (const [ref, object] of pdf.context.enumerateIndirectObjects()) {
      if (!(object instanceof PDFDict)) continue;
      if (object.lookupMaybe(PDFName.of("Type"), PDFName)?.decodeText() !== "Font") continue;
      let codec: Codec | null = null;
      try {
        codec = readCodec(ref, object);
      } catch {
        codec = null;
      }
      if (!codec) continue;
      const key = withoutSubset(codec.name).toLowerCase();
      const list = this.byName.get(key) ?? [];
      list.push(codec);
      this.byName.set(key, list);
    }
  }

  /** Police de même famille au style voulu (« Calibri » en gras → « Calibri-Bold »), si le document l'a. */
  sibling(name: string, style: FontStyleName): string | null {
    return siblingName(
      [...this.byName.values()].map((list) => list[0].name),
      name,
      style,
    );
  }

  has(name: string) {
    return this.byName.has(withoutSubset(name).toLowerCase());
  }

  /**
   * Texte → morceaux à écrire avec la police d'origine (sous-ensemble exact
   * d'abord, puis les autres de la même police). Null si une lettre manque.
   */
  encode(name: string, text: string): FontRun[] | null {
    const list = [...(this.byName.get(withoutSubset(name).toLowerCase()) ?? [])];
    if (list.length === 0) return null;
    list.sort((a, b) => Number(b.name === name) - Number(a.name === name));
    const runs: FontRun[] = [];
    let index = 0;
    const chars = Array.from(text);
    while (index < chars.length) {
      let matched: { codec: Codec; code: number; length: number } | null = null;
      for (const codec of list) {
        for (let length = Math.min(codec.longest, chars.length - index); length > 0; length -= 1) {
          const piece = chars.slice(index, index + length).join("");
          const variants = piece === " " ? [" ", " "] : piece === " " ? [" ", " "] : [piece];
          const code = variants
            .map((variant) => codec.codes.get(variant))
            .find((value) => value !== undefined);
          if (code !== undefined) {
            matched = { codec, code, length };
            break;
          }
        }
        if (matched) break;
      }
      if (!matched) {
        // Espace sans glyphe (fréquent dans les PDF de navigateur) : un blanc d'un quart de taille.
        if (chars[index] === " " || chars[index] === " ") {
          runs.push({ kind: "gap", width: 0.25 });
          index += 1;
          continue;
        }
        return null;
      }
      const { codec, code, length } = matched;
      const hex = code
        .toString(16)
        .padStart(codec.bytes * 2, "0")
        .toUpperCase();
      const last = runs[runs.length - 1];
      if (last?.kind === "text" && last.ref === codec.ref) {
        last.hex += hex;
        last.width += codec.width(code);
      } else runs.push({ kind: "text", ref: codec.ref, hex, width: codec.width(code), bytes: codec.bytes });
      index += length;
    }
    return runs;
  }
}
