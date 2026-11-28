import { degrees, PDFDocument } from "pdf-lib";
import { z } from "zod";

/**
 * Organisation des pages : un nouveau PDF est construit à partir d'une liste
 * ordonnée de pages, chacune tirée d'un document (celui qu'on organise ou un
 * autre, pour une fusion), avec une rotation en plus. Une page peut figurer
 * deux fois (copie) ; une page absente de la liste est retirée.
 */

export const pageLayoutInput = z
  .array(
    z.object({
      documentId: z.uuid(),
      /** Numéro de la page dans son document (1 = première). */
      page: z.number().int().min(1).max(5000),
      /** Quart(s) de tour ajouté(s), sens des aiguilles d'une montre. */
      rotate: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).default(0),
    }),
  )
  .min(1)
  .max(1000);
export type PageLayout = z.infer<typeof pageLayoutInput>;

export class PageLayoutError extends Error {
  constructor(public code: "protected" | "damaged" | "page") {
    super(`Organisation des pages impossible : ${code}`);
  }
}

/** Documents utilisés par la liste (pour les charger une fois chacun). */
export function layoutDocumentIds(layout: PageLayout): string[] {
  return [...new Set(layout.map((entry) => entry.documentId))];
}

export async function buildPdfFromLayout(
  sources: Map<string, Uint8Array>,
  rawLayout: unknown,
): Promise<{ body: Uint8Array; pageCount: number }> {
  const layout = pageLayoutInput.parse(rawLayout);
  const loaded = new Map<string, PDFDocument>();
  for (const id of layoutDocumentIds(layout)) {
    const bytes = sources.get(id);
    if (!bytes) throw new PageLayoutError("page");
    try {
      loaded.set(id, await PDFDocument.load(bytes, { updateMetadata: false }));
    } catch (error) {
      if (error instanceof Error && /encrypt/i.test(error.message)) throw new PageLayoutError("protected");
      throw new PageLayoutError("damaged");
    }
  }
  const output = await PDFDocument.create();
  for (const entry of layout) {
    const source = loaded.get(entry.documentId)!;
    if (entry.page > source.getPageCount()) throw new PageLayoutError("page");
    const [copy] = await output.copyPages(source, [entry.page - 1]);
    const angle = (copy.getRotation().angle + entry.rotate) % 360;
    copy.setRotation(degrees(angle));
    output.addPage(copy);
  }
  return { body: await output.save(), pageCount: layout.length };
}
