/**
 * Catégorie proposée pour un document d'après son texte : chaque catégorie
 * gagne un point par mot repéré (son propre nom, et pour les catégories de
 * départ, les mots de DOCUMENT_CATEGORY_KEYWORDS). Aucune proposition sans
 * mot repéré.
 */

/** Minuscules, sans accents ni espaces en double : « Décharge » → « decharge ». */
export function foldText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** Mot singulier d'un nom de catégorie (« Factures » → « facture »). */
function stems(name: string): string[] {
  return foldText(name)
    .split(/[^a-z0-9']+/)
    .filter((word) => word.length >= 4 && !["avec", "pour", "dans", "clientes", "clients"].includes(word))
    .map((word) => word.replace(/s$/, ""));
}

export function suggestCategory(
  text: string,
  categories: { id: string; name: string; keywords?: string[] }[],
): string | null {
  const haystack = foldText(text);
  if (!haystack) return null;
  let best: { id: string; score: number } | null = null;
  for (const category of categories) {
    const words = [...stems(category.name), ...(category.keywords ?? []).map(foldText)];
    let score = 0;
    for (const word of new Set(words)) {
      if (!word) continue;
      let from = 0;
      for (;;) {
        const at = haystack.indexOf(word, from);
        if (at < 0) break;
        score += 1;
        from = at + word.length;
      }
    }
    if (score > 0 && (!best || score > best.score)) best = { id: category.id, score };
  }
  return best?.id ?? null;
}
