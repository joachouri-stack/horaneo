/** Deux noms de lien du menu identiques, à la casse et aux espaces près. */
export function sameName(label: string) {
  return label.trim().replace(/\s+/g, " ").toLocaleLowerCase("fr");
}
