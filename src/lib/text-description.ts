/**
 * Description saisie par la gérante, prête à afficher : espaces en trop retirés dans chaque
 * ligne, lignes vides multiples ramenées à une seule, retours à la ligne gardés.
 */
export function tidyDescription(text: string) {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
