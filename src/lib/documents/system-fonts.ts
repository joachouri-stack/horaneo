import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { DOCUMENT_FONT_ALIASES, DOCUMENT_FONT_LOOKUP_MS } from "@/config/documents";

/**
 * Police complète installée sur le serveur (fontconfig) pour une famille et
 * un style : sert quand la police incluse dans le PDF n'a pas toutes les
 * lettres. Seule une police de la même famille (ou de mêmes dimensions,
 * DOCUMENT_FONT_ALIASES) est acceptée : sinon, null.
 */
const cache = new Map<string, Promise<Uint8Array | null>>();

function match(pattern: string): Promise<{ file: string; families: string[] } | null> {
  return new Promise((resolve) => {
    execFile(
      "fc-match",
      ["-f", "%{file}\n%{family}", pattern],
      { timeout: DOCUMENT_FONT_LOOKUP_MS },
      (error, stdout) => {
        if (error) return resolve(null);
        const [file, families = ""] = stdout.split("\n");
        resolve(
          file ? { file, families: families.split(",").map((name) => name.trim().toLowerCase()) } : null,
        );
      },
    );
  });
}

export function systemFont(family: string, style: { bold: boolean; italic: boolean }) {
  const wanted = DOCUMENT_FONT_ALIASES[family.toLowerCase()] ?? family;
  const key = `${wanted}|${style.bold}|${style.italic}`;
  let found = cache.get(key);
  if (!found) {
    found = (async () => {
      if (!/^[\p{L}\p{N} ]{1,60}$/u.test(wanted)) return null;
      const result = await match(`${wanted}:weight=${style.bold ? 200 : 80}:slant=${style.italic ? 100 : 0}`);
      if (!result || !result.families.includes(wanted.toLowerCase())) return null;
      if (!/\.(ttf|otf)$/i.test(result.file)) return null;
      try {
        return new Uint8Array(await readFile(result.file));
      } catch {
        return null;
      }
    })();
    cache.set(key, found);
  }
  return found;
}
