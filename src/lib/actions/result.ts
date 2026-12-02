import { ZodError } from "zod";
import { AppError, type AppErrorCode } from "@/modules/errors";

/** Résultat d'une action de formulaire : succès, ou erreur avec un code traduisible. */
export type ActionResult<T = undefined> =
  | { ok: true; data?: T; message?: string }
  | {
      ok: false;
      error: AppErrorCode;
      field?: string;
      fields?: string[];
      /** Champs refusés parce que trop longs : leur longueur maximale (message « Trop long »). */
      maxLengths?: Record<string, number>;
    };

/** Transforme une erreur métier ou de validation en résultat ; relance les autres. */
export function toActionError(error: unknown): ActionResult<never> {
  if (error instanceof AppError) return { ok: false, error: error.code, field: error.field };
  if (error instanceof ZodError) {
    const fields = [...new Set(error.issues.map((issue) => String(issue.path[0] ?? "")))].filter(Boolean);
    // Texte trop long : la limite est donnée, pour dire « 300 caractères au plus » et non « mal rempli ».
    const maxLengths: Record<string, number> = {};
    for (const issue of error.issues) {
      const field = String(issue.path[0] ?? "");
      if (field && issue.code === "too_big" && issue.origin === "string")
        maxLengths[field] = Number(issue.maximum);
    }
    return {
      ok: false,
      error: "invalid",
      field: fields[0],
      fields,
      ...(Object.keys(maxLengths).length > 0 ? { maxLengths } : {}),
    };
  }
  throw error;
}
