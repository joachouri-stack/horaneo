import type { Messages } from "@/i18n/messages";

/**
 * Connaissance de l'assistant de l'administration : tous les textes de l'interface
 * (libellés des réglages, aides, questions fréquentes…), chacun avec sa clé, qui dit
 * où il se trouve (« admin.settings.… » : Admin → Réglages, « manager.… » : espace
 * gérante…). Recherche par mots, sans accents ni majuscules.
 */

export type TextEntry = { key: string; text: string };

/** Mots trop courants pour aider à trouver (« le », « comment »…). */
const STOP_WORDS = new Set(
  "les des une est que qui pour dans par sur avec pas plus mon mes ton tes son ses nous vous ils elles leur leurs aux comment quoi quel quelle quels quelles faire peux peut veux etre avoir cette ces cet tout tous toute toutes sans mais donc car alors aussi tres bien".split(
    " ",
  ),
);

export function normalize(value: string) {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Tous les textes, à plat : « admin.settings.tabs.prix » → « Prix ». */
export function flattenTexts(messages: Messages, prefix = ""): TextEntry[] {
  return Object.entries(messages).flatMap(([key, value]) =>
    typeof value === "string"
      ? [{ key: `${prefix}${key}`, text: value }]
      : flattenTexts(value, `${prefix}${key}.`),
  );
}

function words(query: string) {
  return [
    ...new Set(
      normalize(query)
        .split(/[^a-z0-9]+/)
        .filter((word) => word.length >= 3 && !STOP_WORDS.has(word)),
    ),
  ];
}

/**
 * Textes les plus proches de la recherche : un mot trouvé dans le texte compte double,
 * dans la clé simple ; un mot trouvé en début de mot (« acompte » pour « acomptes ») compte.
 */
export function searchTexts(entries: TextEntry[], query: string, limit = 25): TextEntry[] {
  const wanted = words(query);
  if (wanted.length === 0) return [];
  const scored: { entry: TextEntry; score: number }[] = [];
  for (const entry of entries) {
    const text = normalize(entry.text);
    const key = normalize(entry.key);
    let score = 0;
    for (const word of wanted) {
      const stem = word.length > 5 ? word.slice(0, -1) : word;
      if (text.includes(stem)) score += 2;
      if (key.includes(stem)) score += 1;
    }
    if (score > 0) scored.push({ entry, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.entry.key.length - b.entry.key.length)
    .slice(0, limit)
    .map(({ entry }) => entry);
}

/** Résultat lisible par le modèle : une ligne par texte, coupée si elle est très longue. */
export function formatResults(results: TextEntry[]) {
  if (results.length === 0) return "Aucun texte trouvé pour cette recherche.";
  return results
    .map(({ key, text }) => `${key} : ${text.length > 300 ? `${text.slice(0, 299)}…` : text}`)
    .join("\n");
}
