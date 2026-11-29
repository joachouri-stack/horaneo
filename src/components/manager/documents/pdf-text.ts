import { familyOf, siblingName, withoutSubset, type FontStyleName } from "@/lib/documents/font-names";

/**
 * Éditeur : aperçu d'un texte modifié dans la police même du document.
 * PDF.js charge chaque police incluse dans le PDF comme police d'écran
 * (son nom interne, « g_d0_f1 »), mais en déplaçant ses lettres : on écrit
 * donc, pour chaque lettre, le caractère que PDF.js lui a donné. Le serveur
 * fait le même choix en enregistrant (src/lib/documents/edit.ts).
 */

type RawFont = {
  name?: unknown;
  toUnicode?: { _map?: unknown };
  toFontChar?: unknown;
  charProcOperatorList?: unknown;
};

export type LoadedFont = {
  id: string;
  name: string;
  codes: Map<string, number>;
  longest: number;
  glyph: (code: number) => number | undefined;
  /** Police dessinée par PDF.js (Type3) : pas utilisable comme police d'écran. */
  drawable: boolean;
};

export function readLoadedFont(id: string, raw: unknown): LoadedFont | null {
  const font = raw as RawFont | null;
  if (!font || typeof font.name !== "string") return null;
  const map = font.toUnicode?._map;
  const codes = new Map<string, number>();
  if (map && typeof map === "object")
    for (const [code, text] of Object.entries(map as Record<string, unknown>))
      if (typeof text === "string" && text && !codes.has(text)) codes.set(text, Number(code));
  const chars = (font.toFontChar ?? {}) as Record<string, unknown>;
  return {
    id,
    name: font.name,
    codes,
    longest: Math.max(1, ...[...codes.keys()].map((key) => key.length)),
    glyph: (code) => {
      const value = chars[code];
      return typeof value === "number" ? value : undefined;
    },
    drawable: !font.charProcOperatorList,
  };
}

/** Morceau d'aperçu : lettres déjà converties pour la police d'écran de PDF.js, ou texte normal. */
export type PreviewSpan = { fontId: string | null; text: string };

export class FontRegistry {
  private readonly fonts = new Map<string, LoadedFont>();

  add(font: LoadedFont) {
    this.fonts.set(font.id, font);
  }

  get size() {
    return this.fonts.size;
  }

  /** Police du document pour ce texte et ce style (variante grasse ou italique si le document l'a). */
  pick(name: string, style: FontStyleName) {
    return siblingName(
      [...this.fonts.values()].map((font) => font.name),
      name,
      style,
    );
  }

  /** Lettres du texte dans la police du document ; null si une lettre manque partout. */
  encode(name: string, text: string): PreviewSpan[] | null {
    const key = withoutSubset(name).toLowerCase();
    const list = [...this.fonts.values()]
      .filter((font) => withoutSubset(font.name).toLowerCase() === key && font.drawable)
      .sort((a, b) => Number(b.name === name) - Number(a.name === name));
    if (list.length === 0) return null;
    const spans: PreviewSpan[] = [];
    const chars = Array.from(text);
    let index = 0;
    while (index < chars.length) {
      let found: { fontId: string; glyph: string; length: number } | null = null;
      for (const font of list) {
        for (let length = Math.min(font.longest, chars.length - index); length > 0; length -= 1) {
          const piece = chars.slice(index, index + length).join("");
          const variants = piece === " " ? [" ", "\u00a0"] : piece === "\u00a0" ? ["\u00a0", " "] : [piece];
          const code = variants
            .map((variant) => font.codes.get(variant))
            .find((value) => value !== undefined);
          const glyph = code === undefined ? undefined : font.glyph(code);
          if (glyph !== undefined) {
            found = { fontId: font.id, glyph: String.fromCodePoint(glyph), length };
            break;
          }
        }
        if (found) break;
      }
      if (!found) {
        if (chars[index] === " " || chars[index] === "\u00a0") {
          spans.push({ fontId: null, text: " " });
          index += 1;
          continue;
        }
        return null;
      }
      const last = spans[spans.length - 1];
      if (last && last.fontId === found.fontId) last.text += found.glyph;
      else spans.push({ fontId: found.fontId, text: found.glyph });
      index += found.length;
    }
    return spans;
  }
}

/** Polices d'écran de repli, proches de celles qu'utilise le serveur (même famille, ou de mêmes dimensions). */
export function fallbackFamily(name: string | null, generic: "sans" | "serif" | "mono") {
  const base =
    generic === "serif"
      ? '"Times New Roman", Times, "Liberation Serif", serif'
      : generic === "mono"
        ? '"Courier New", Courier, "Liberation Mono", monospace'
        : 'Helvetica, Arial, "Liberation Sans", sans-serif';
  if (!name) return base;
  const family = familyOf(name).replace(/["\\]/g, "");
  return family ? `"${family}", ${base}` : base;
}

const toHex = (value: number) => Math.round(value).toString(16).padStart(2, "0");

/**
 * Couleurs d'un texte d'après l'image de la page : le fond (couleur la plus
 * fréquente sur le bord de la zone) et l'encre (pixels les plus éloignés du fond).
 */
export function sampleColors(
  canvas: HTMLCanvasElement,
  box: { left: number; top: number; width: number; height: number },
): { text: string; background: string } | null {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context || !canvas.clientWidth) return null;
  const ratio = canvas.width / canvas.clientWidth;
  const x = Math.max(0, Math.floor(box.left * ratio));
  const y = Math.max(0, Math.floor(box.top * ratio));
  const width = Math.min(canvas.width - x, Math.ceil(box.width * ratio));
  const height = Math.min(canvas.height - y, Math.ceil(box.height * ratio));
  if (width < 2 || height < 2) return null;
  let data: Uint8ClampedArray;
  try {
    data = context.getImageData(x, y, width, height).data;
  } catch {
    return null;
  }
  const at = (px: number, py: number) => {
    const offset = (py * width + px) * 4;
    return [data[offset], data[offset + 1], data[offset + 2]] as const;
  };
  // Fond : couleur la plus fréquente sur le contour (arrondie).
  const counts = new Map<string, { count: number; rgb: readonly [number, number, number] }>();
  const vote = (rgb: readonly [number, number, number]) => {
    const key = rgb.map((value) => value >> 3).join(",");
    const entry = counts.get(key) ?? { count: 0, rgb };
    entry.count += 1;
    counts.set(key, entry);
  };
  for (let px = 0; px < width; px += 1) {
    vote(at(px, 0));
    vote(at(px, height - 1));
  }
  for (let py = 0; py < height; py += 1) {
    vote(at(0, py));
    vote(at(width - 1, py));
  }
  const background = [...counts.values()].sort((a, b) => b.count - a.count)[0].rgb;
  // Encre : moyenne des pixels les plus éloignés du fond.
  const pixels: { distance: number; rgb: readonly [number, number, number] }[] = [];
  for (let py = 0; py < height; py += 1)
    for (let px = 0; px < width; px += 1) {
      const rgb = at(px, py);
      const distance = Math.hypot(rgb[0] - background[0], rgb[1] - background[1], rgb[2] - background[2]);
      pixels.push({ distance, rgb });
    }
  const farthest = Math.max(...pixels.map((pixel) => pixel.distance));
  const ink = pixels.filter((pixel) => pixel.distance >= farthest * 0.8 && pixel.distance > 40);
  const hex = (rgb: readonly [number, number, number]) => `#${rgb.map(toHex).join("")}`;
  if (ink.length === 0) return { text: "#111111", background: hex(background) };
  const average = [0, 1, 2].map(
    (channel) => ink.reduce((sum, pixel) => sum + pixel.rgb[channel], 0) / ink.length,
  ) as [number, number, number];
  return { text: hex(average), background: hex(background) };
}
