/**
 * Noms des polices d'un PDF (côté serveur et dans l'éditeur) : famille et
 * style d'après le nom PostScript, sans le préfixe de sous-ensemble.
 */

export type FontStyleName = { bold: boolean; italic: boolean };

/** Nom sans le préfixe de sous-ensemble (« ABCDEF+Calibri-Bold » → « Calibri-Bold »). */
export const withoutSubset = (name: string) => name.replace(/^[A-Z]{6}\+/, "");

/** Famille d'un nom PostScript : « Calibri-Bold » → « Calibri », « TimesNewRomanPS-BoldMT » → « Times New Roman ». */
export function familyOf(name: string) {
  const base = withoutSubset(name)
    .split(/[-,]/)[0]
    .replace(/(PS)?MT$|PS$/, "");
  return base.replace(/([a-z])([A-Z])/g, "$1 $2").trim();
}

/** Gras / italique d'après le nom de la police. */
export function styleOfName(name: string): FontStyleName {
  const clean = withoutSubset(name);
  return {
    bold: /bold|black|heavy|semibold|demi|,b\b/i.test(clean),
    italic: /italic|oblique|,i\b/i.test(clean),
  };
}

/** Police du même nom de famille au style voulu, parmi des noms connus. */
export function siblingName(names: Iterable<string>, name: string, style: FontStyleName): string | null {
  const list = [...names];
  const current = styleOfName(name);
  const wanted = withoutSubset(name).toLowerCase();
  if (current.bold === style.bold && current.italic === style.italic)
    return list.find((candidate) => withoutSubset(candidate).toLowerCase() === wanted) ?? null;
  const family = familyOf(name).toLowerCase();
  return (
    list.find((candidate) => {
      const found = styleOfName(candidate);
      return (
        familyOf(candidate).toLowerCase() === family &&
        found.bold === style.bold &&
        found.italic === style.italic
      );
    }) ?? null
  );
}
