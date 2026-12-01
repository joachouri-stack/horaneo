/**
 * Texte « À propos » écrit d'un bloc par la gérante, lu comme une page structurée :
 * - une ligne courte finissant par « : » (« Laïla : ») ouvre une partie, avec ce nom pour titre ;
 * - les lignes courtes qui suivent (métier, années d'expérience…) forment l'accroche ;
 * - les paragraphes suivent ; une dernière phrase courte devient la phrase de fin.
 * Rien n'est imposé : un texte sans ces repères s'affiche en simples paragraphes.
 */

export type StorySection = {
  heading?: string;
  /** Première ligne courte : le métier, mis en avant sous le titre. */
  tagline?: string;
  /** Lignes courtes suivantes : points forts. */
  highlights: string[];
  paragraphs: string[];
  /** Dernière phrase courte, mise en valeur. */
  closing?: string;
};

const HEADING_MAX = 40;
const SHORT_MAX = 90;
const CLOSING_MAX = 140;

export function storySections(text: string): StorySection[] {
  const blocks = text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .flatMap((block) => {
      const lines = block
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      // Lignes courtes séparées d'un simple retour : chacune compte à part.
      return lines.every((line) => line.length <= SHORT_MAX) ? lines : [lines.join(" ")];
    })
    .filter(Boolean);

  const sections: StorySection[] = [];
  let current: StorySection | null = null;
  for (const block of blocks) {
    const heading = /^(.{1,40}?)\s*:$/.exec(block);
    if (heading && block.length <= HEADING_MAX + 1) {
      current = { heading: heading[1], highlights: [], paragraphs: [] };
      sections.push(current);
      continue;
    }
    if (!current) {
      current = { highlights: [], paragraphs: [] };
      sections.push(current);
    }
    const intro = current.paragraphs.length === 0 && block.length <= SHORT_MAX;
    if (intro && current.heading && current.tagline === undefined) current.tagline = block;
    else if (intro && current.heading) current.highlights.push(block);
    else current.paragraphs.push(block);
  }

  for (const section of sections) {
    const last = section.paragraphs.at(-1);
    if (section.paragraphs.length >= 2 && last && last.length <= CLOSING_MAX) {
      section.closing = last;
      section.paragraphs = section.paragraphs.slice(0, -1);
    }
  }
  return sections;
}
