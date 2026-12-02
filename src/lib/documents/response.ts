import { downloadName } from "@/modules/documents/documents";

/** Réponse d'un fichier de document : jamais mise en cache, jamais référencée. */
export function documentFileResponse(input: {
  body: Uint8Array;
  title: string;
  mimeType?: string;
  disposition: "inline" | "attachment";
  /** Ajouté au nom du fichier (« contrat (PDF-A).pdf »). */
  suffix?: string;
}): Response {
  const name = downloadName(input.suffix ? `${input.title} (${input.suffix})` : input.title);
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "");
  return new Response(new Uint8Array(input.body), {
    headers: {
      "content-type": input.mimeType ?? "application/pdf",
      "content-length": String(input.body.length),
      "content-disposition": `${input.disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex",
      // Ces réponses échappent au proxy (chemin avec un point) : jamais affichées dans le cadre
      // d'un autre site.
      "x-frame-options": "SAMEORIGIN",
      "content-security-policy": "frame-ancestors 'self'",
    },
  });
}

/** Erreur d'un appel de fichier : code traduit (errors.*) lu par le navigateur. */
export function documentErrorResponse(code: string, status: number): Response {
  return Response.json({ error: code }, { status, headers: { "cache-control": "no-store" } });
}
